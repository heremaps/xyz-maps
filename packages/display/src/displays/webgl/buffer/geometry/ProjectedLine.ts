/*
 * Copyright (C) 2019-2026 HERE Europe B.V.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * SPDX-License-Identifier: Apache-2.0
 * License-Filename: LICENSE
 */

import type {GeoJSONCoordinate, Tile} from '@here/xyz-maps-core';

const EMPTY = new Float32Array(0);
const TILE_CLIP_MARGIN = 16;

enum OutCode {
    LEFT = 1,
    RIGHT = 2,
    BOTTOM = 4,
    TOP = 8
}

const computeOutCode = (x: number, y: number, min: number, max: number): number => {
    const horizontal = x < min ? OutCode.LEFT : x > max ? OutCode.RIGHT : 0;
    const vertical = y < min ? OutCode.BOTTOM : y > max ? OutCode.TOP : 0;
    return horizontal | vertical;
};

export type LineRanges = {
    // [start, end, start, end, ...] offsets into pixels; each end is exclusive.
    readonly offsets: readonly number[];
    readonly length: number; // Number of valid entries in offsets, not the number of pairs.
};

export class ProjectedLine {
    // Scratch data is valid until the next reset/project cycle.
    pixels = EMPTY;
    lineLength = EMPTY;
    coordinateCount = 0;
    dimensions: number;
    private tileSize: number;
    private minPointDistanceSq = 1;
    private readonly ranges: {offsets: number[]; length: number} = {offsets: [], length: 0};
    private rangesReady = false;

    reset(zoom: number, tileSize: number) {
        this.tileSize = tileSize;
        // allow more precision in case tiles are getting zoomed very close (zoomlevel 20+)
        this.minPointDistanceSq = zoom >= 20 - Number(tileSize == 512) ? 0.0001 : 1;
        this.coordinateCount = 0;
        this.rangesReady = false;
    }

    project(coordinates: GeoJSONCoordinate[], tile: Tile): number {
        if (this.coordinateCount) return this.coordinateCount;

        const dimensions = typeof coordinates[0][2] == 'number' ? 3 : 2;
        const hasZ = dimensions === 3;
        this.ensureCapacity(coordinates.length);

        const {pixels, lineLength, minPointDistanceSq, tileSize} = this;
        let coordinateCount = 0;
        let pointCount = 0;
        let distance = 0;
        let lastX: number;
        let lastY: number;
        let lastZ: number;

        for (let i = 0; i < coordinates.length; i++) {
            const coordinate = coordinates[i];
            const x = tile.lon2x(coordinate[0], tileSize);
            const y = tile.lat2y(coordinate[1], tileSize);
            const z = coordinate[2] || 0;
            const dx = pointCount ? lastX - x : 0;
            const dy = pointCount ? lastY - y : 0;
            const distanceSq = dx * dx + dy * dy;

            if (!pointCount || distanceSq >= minPointDistanceSq || (hasZ && z != lastZ)) {
                pixels[coordinateCount++] = x;
                pixels[coordinateCount++] = y;
                if (hasZ) pixels[coordinateCount++] = z;
                if (pointCount) distance += Math.sqrt(distanceSq);
                lineLength[pointCount++] = distance;
                lastX = x;
                lastY = y;
                lastZ = z;
            }
        }

        this.dimensions = dimensions;
        this.coordinateCount = coordinateCount;
        return coordinateCount;
    }

    getRanges(): LineRanges {
        if (!this.rangesReady) {
            this.computeRanges();
            this.rangesReady = true;
        }
        return this.ranges;
    }

    private ensureCapacity(pointCount: number) {
        if (pointCount > this.lineLength.length) {
            const capacity = Math.max(pointCount, this.lineLength.length * 2, 128);
            this.pixels = new Float32Array(3 * capacity);
            this.lineLength = new Float32Array(capacity);
        }
    }

    private computeRanges() {
        const {pixels, coordinateCount, dimensions, tileSize, ranges} = this;
        const {offsets} = ranges;
        const max = tileSize + TILE_CLIP_MARGIN;
        const min = -TILE_CLIP_MARGIN;
        let outCode0 = computeOutCode(pixels[0], pixels[1], min, max);
        let start = -1;
        let used = 0;

        for (let i0 = 0, i1 = dimensions; i1 < coordinateCount; i0 = i1, i1 += dimensions) {
            let x0 = pixels[i0];
            let y0 = pixels[i0 + 1];
            let x1 = pixels[i1];
            let y1 = pixels[i1 + 1];
            const nextOutCode = computeOutCode(x1, y1, min, max);
            let outCode1 = nextOutCode;

            // Cohen-Sutherland: test the intersection but keep offsets into the original line.
            while (true) {
                if (!(outCode0 | outCode1)) {
                    if (start < 0) start = i0;
                    if (nextOutCode) {
                        offsets[used++] = start;
                        offsets[used++] = i1 + dimensions;
                        start = -1;
                    }
                    break;
                }
                if (outCode0 & outCode1) break;

                const outCode = outCode0 || outCode1;
                let x: number;
                let y: number;
                if (outCode & (OutCode.TOP | OutCode.BOTTOM)) {
                    y = outCode & OutCode.TOP ? max : min;
                    x = x0 + (x1 - x0) * ((y - y0) / (y1 - y0));
                } else {
                    x = outCode & OutCode.RIGHT ? max : min;
                    y = y0 + (y1 - y0) * ((x - x0) / (x1 - x0));
                }
                const clippedOutCode = computeOutCode(x, y, min, max);
                if (outCode0) {
                    outCode0 = clippedOutCode;
                    x0 = x;
                    y0 = y;
                } else {
                    outCode1 = clippedOutCode;
                    x1 = x;
                    y1 = y;
                }
            }
            outCode0 = nextOutCode;
        }
        if (start >= 0) {
            offsets[used++] = start;
            offsets[used++] = coordinateCount;
        }
        ranges.length = used;
    }
}
