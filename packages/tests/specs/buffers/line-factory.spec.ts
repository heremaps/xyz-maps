/*
 * Copyright (C) 2026 HERE Europe B.V.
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
import {afterEach, describe, expect, it, vi} from 'vitest';
import {GeoJSONCoordinate, Tile} from '@here/xyz-maps-core';
import type {BufferBatch} from '../../../display/src/displays/webgl/buffer/factory/BufferBatch';
import {LineFactory} from '../../../display/src/displays/webgl/buffer/factory/LineFactory';
import {ProjectedLine} from '../../../display/src/displays/webgl/buffer/geometry/ProjectedLine';
import {GLRender} from '../../../display/src/displays/webgl/GLRender';
import {HeightMapTileCache} from '../../../display/src/displays/webgl/HeightMapTileCache';

function projectedTile() {
    const tile = new Tile('12222222222222', 'vector', true);
    vi.spyOn(tile, 'lon2x').mockImplementation((x) => x);
    vi.spyOn(tile, 'lat2y').mockImplementation((y) => y);
    return tile;
}

function withLineFactory(check: (factory: LineFactory, tile: Tile) => void) {
    const renderer = new GLRender({});
    renderer.init(document.createElement('canvas'), 1, new HeightMapTileCache());
    try {
        check(new LineFactory(renderer.device), projectedTile());
    } finally {
        renderer.destroy();
    }
}

function withProjectedLine(check: (line: ProjectedLine, tile: Tile) => void) {
    const line = new ProjectedLine();
    line.reset(14, 256);
    check(line, projectedTile());
}

afterEach(() => vi.restoreAllMocks());

describe('2D line joins', () => {
    it.each(['round', 'bevel'] as const)('merges straight %s sections but keeps turns, reversals and caps', (join) => {
        withLineFactory((factory, tile) => {
            const triangles = (coordinates: GeoJSONCoordinate[], stop?: number) => {
                const batch: BufferBatch<'Line'> = {
                    type: 'Line', zLayer: 0, depthTest: false, collision: false, resolvedStyle: null
                };
                factory.initFeature(14, 256);
                return factory.createLine(coordinates, batch, tile, 256, false, null, 'round', join, 8, false, undefined, undefined, stop) / 6;
            };

            expect(triangles([[20, 40], [50, 40], [70, 40], [110, 40]])).toBe(4);
            expect(triangles([[10, 16], [22, 32], [34, 48], [58, 80]])).toBe(4);
            expect(triangles([[20, 40], [50, 40], [70, 40], [110, 40]], 0.9)).toBe(8);
            expect(triangles([[10, 60], [20, 40], [40, 40], [60, 40], [80, 40], [100, 40], [120, 40], [140, 55]]))
                .toBe(join === 'round' ? 16 : 14);
            expect(triangles([[20, 40], [50, 40], [80, 40.125]])).toBe(join === 'round' ? 8 : 7);
            expect(triangles([[20, 40], [70, 40], [40, 40]])).toBe(join === 'round' ? 8 : 7);
        });
    });
});

describe('Reusable line projection storage', () => {
    it('does not reserve scratch bytes until a line needs projection', () => {
        withProjectedLine((line) => {
            expect(line.pixels.byteLength + line.lineLength.byteLength).toBe(0);
        });
    });

    for (const dimensions of [2, 3]) {
        it(`preserves every projected coordinate and cumulative length beyond the old ${dimensions}D limits`, () => {
            withProjectedLine((line, tile) => {
                const count = 132100;
                const coordinates: GeoJSONCoordinate[] = Array.from({length: count}, (_, i) =>
                    dimensions === 3 ? [10 + i % 200, i % 2 ? 20 : 30, i] : [10 + i % 200, i % 2 ? 20 : 30]);
                expect(line.project(coordinates, tile)).toBe(count * dimensions);
                const {pixels, lineLength: lengths} = line;
                expect(pixels.length).toBeGreaterThanOrEqual(count * dimensions);
                expect(lengths.length).toBeGreaterThanOrEqual(count);
                let distance = 0;
                let mismatch = -1;
                for (let i = 0; i < count; i++) {
                    const coordinate = coordinates[i];
                    if (i) {
                        const previous = coordinates[i - 1];
                        const dx = coordinate[0] - previous[0];
                        const dy = coordinate[1] - previous[1];
                        distance += Math.sqrt(dx * dx + dy * dy);
                    }
                    if (pixels[i * dimensions] !== coordinate[0] || pixels[i * dimensions + 1] !== coordinate[1] ||
                        dimensions === 3 && pixels[i * dimensions + 2] !== coordinate[2] ||
                        lengths[i] !== Math.fround(distance)) {
                        mismatch = i;
                        break;
                    }
                }
                expect(mismatch, 'first incomplete coordinate or cumulative length').toBe(-1);
            });
        });
    }

    it('reuses capacity across smaller features, dimension changes and repeated styles', () => {
        withProjectedLine((line, tile) => {
            line.project([[1, 2, 3], [4, 6, 8]], tile);
            const {pixels, lineLength: lengths} = line;
            expect(pixels.byteLength + lengths.byteLength).toBeLessThan(4096);
            expect(line.project([[100, 100], [200, 200]], tile)).toBe(6);
            expect(Array.from(pixels.subarray(0, 6))).toEqual([1, 2, 3, 4, 6, 8]);
            line.reset(14, 256);
            expect(line.project([[10, 20], [13, 24]], tile)).toBe(4);
            expect(line.pixels).toBe(pixels);
            expect(line.lineLength).toBe(lengths);
            expect(Array.from(pixels.subarray(0, 4))).toEqual([10, 20, 13, 24]);
            expect(Array.from(lengths.subarray(0, 2))).toEqual([0, 5]);
        });
    });
});

describe('Line clipping ranges', () => {
    it('keeps crossings with both endpoints outside and separates reentry into its own range', () => {
        withProjectedLine((line, tile) => {
            line.project([[-40, 100], [300, 100], [350, 120], [100, 130], [100, 200], [100, 300]], tile);
            const {offsets, length} = line.getRanges();
            expect(offsets.slice(0, length)).toEqual([0, 4, 4, 12]);
        });
    });

    it('keeps clipping storage when the next line has fewer ranges', () => {
        withProjectedLine((line, tile) => {
            line.project([[-40, 100], [300, 100], [350, 120], [100, 130]], tile);
            const ranges = line.getRanges();
            expect(ranges.length).toBe(4);
            line.reset(14, 256);
            line.project([[0, 0], [100, 100]], tile);
            expect(line.getRanges()).toBe(ranges);
            expect(ranges.length).toBe(2);
            expect(ranges.offsets.length).toBe(4);
        });
    });

    it('renders both styles but does not carry their clipping ranges into the next feature', () => {
        withLineFactory((factory, tile) => {
            const crossing: GeoJSONCoordinate[] = [[-40, 100], [300, 100]];
            const outside: GeoJSONCoordinate[] = [[-40, -40], [300, -40]];
            const build = (coordinates: GeoJSONCoordinate[], width: number) => {
                const batch: BufferBatch<'Line'> = {
                    type: 'Line', zLayer: 0, depthTest: false, collision: false, resolvedStyle: null
                };
                return factory.createLine(coordinates, batch, tile, 256, false, null, 'round', 'round', width, false);
            };

            factory.initFeature(14, 256);
            expect(build(crossing, 12)).toBeGreaterThan(0);
            expect(build(crossing, 8)).toBeGreaterThan(0);
            factory.initFeature(14, 256);
            expect(build(outside, 12)).toBe(0);
            expect(build(outside, 8)).toBe(0);
            factory.initFeature(14, 256);
            expect(build(crossing, 8)).toBeGreaterThan(0);
        });
    });

    it('grows existing storage before projecting a larger feature and reuses it afterwards', () => {
        withProjectedLine((line, tile) => {
            line.project([[1, 2], [4, 6]], tile);
            const {pixels, lineLength: lengths} = line;
            line.reset(14, 256);
            const coordinates: GeoJSONCoordinate[] = Array.from({length: 200}, (_, i) => [10 + i, 20, i]);
            expect(line.project(coordinates, tile)).toBe(600);
            const {pixels: grownPixels, lineLength: grownLengths} = line;
            expect(grownPixels).not.toBe(pixels);
            expect(grownLengths).not.toBe(lengths);
            expect(Array.from(grownPixels.subarray(597, 600))).toEqual([209, 20, 199]);
            expect(grownLengths[199]).toBe(199);
            line.reset(14, 256);
            expect(line.project([[10, 20, 3], [13, 24, 8]], tile)).toBe(6);
            expect(line.pixels).toBe(grownPixels);
            expect(line.lineLength).toBe(grownLengths);
            expect(Array.from(grownPixels.subarray(0, 6))).toEqual([10, 20, 3, 13, 24, 8]);
            expect(Array.from(grownLengths.subarray(0, 2))).toEqual([0, 5]);
        });
    });
});
