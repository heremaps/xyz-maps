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
import {expect, it} from 'vitest';
import {commands} from 'vitest/browser';
import {Tile, type GeoJSONCoordinate} from '@here/xyz-maps-core';
import type {BufferBatch} from '../../../display/src/displays/webgl/buffer/factory/BufferBatch';
import {LineFactory} from '../../../display/src/displays/webgl/buffer/factory/LineFactory';
import type {FlexAttribute} from '../../../display/src/displays/webgl/buffer/GeometryBuffer';
import {LineBuffer} from '../../../display/src/displays/webgl/buffer/types/LineBuffer';
import {GraphicsDevice} from '../../../display/src/displays/webgl/device/GraphicsDevice';

// Times outline and inline construction from the same complete line in each tile,
// reusing buffer capacity. Geometry snapshots, finalization and rendering are untimed.
declare const __XYZ_BENCH_WARMUP__: number;

const TILE_SIZE = 512;
const TILES_PER_SAMPLE = 1024;
const SAMPLES = 15;
const STROKE_WIDTHS = [12, 8];
const CASES = [
    {kind: 'short', points: 8, tileCount: 1},
    {kind: 'medium', points: 32, tileCount: 4},
    {kind: 'long', points: 128, tileCount: 64},
    {kind: 'extra-long', points: 1024, tileCount: 256}
];

function fixture(points: number, tileCount: number) {
    // Consecutive tiles in the same row, with the same unclipped polyline supplied to each tile.
    const tiles = Array.from({length: tileCount}, (_, x) => new Tile('120000' + x.toString(2).padStart(8, '0'), 'vector', false));
    const [west, south, firstEast, north] = tiles[0].bounds;
    const east = tiles[tileCount - 1].bounds[2];
    const inset = (firstEast - west) / 8;
    const coordinates = Array.from({length: points}, (_, i): GeoJSONCoordinate => [
        west + inset + (east - west - 2 * inset) * i / (points - 1),
        south + (north - south) * (0.5 + 0.15 * Math.sin(i))
    ]);
    return {coordinates, tiles};
}

function stroke(width: number) {
    const buffer = new LineBuffer();
    const batch: BufferBatch<'Line'> = {
        type: 'Line', zLayer: 0, depthTest: false, collision: false, resolvedStyle: null, buffer
    };
    const position = (buffer.flexAttributes.a_position as FlexAttribute).data;
    const normal = (buffer.flexAttributes.a_normal as FlexAttribute).data;
    return {width, batch, position, normal};
}

it('measures rebuilding outline and inline geometry from unclipped roads', async () => {
    const device = new GraphicsDevice(document.createElement('canvas'), {});
    const results = CASES.map(({kind, points, tileCount}) => {
        const {coordinates, tiles} = fixture(points, tileCount);
        const factory = new LineFactory(device);
        const jobs = tiles.map((tile) => ({tile, strokes: STROKE_WIDTHS.map(stroke)}));

        const buildRoads = () => {
            for (const {tile, strokes} of jobs) {
                factory.initTile();
                factory.initFeature(tile.z, TILE_SIZE);
                for (const {width, batch, position, normal} of strokes) {
                    position.length = normal.length = 0;
                    factory.createLine(coordinates, batch, tile, TILE_SIZE, false, null, 'round', 'round', width, false);
                }
            }
        };

        buildRoads();
        const geometry = jobs.map(({tile, strokes}) => ({
            quadkey: tile.quadkey,
            strokes: strokes.map(({width, position, normal}) => {
                expect(position.length).toBeGreaterThan(0);
                expect(normal.length).toBe(position.length * 2);
                return {
                    width,
                    position: Array.from(position.data.subarray(0, position.length)),
                    normal: Array.from(normal.data.subarray(0, normal.length))
                };
            })
        }));

        const sample = () => {
            const start = performance.now();
            for (let i = 0; i < TILES_PER_SAMPLE / tileCount; i++) buildRoads();
            return (performance.now() - start) * 1000 / TILES_PER_SAMPLE;
        };
        for (let i = 0; i < __XYZ_BENCH_WARMUP__; i++) sample();
        const samplesUsPerTile = Array.from({length: SAMPLES}, sample);
        const medianUsPerTile = [...samplesUsPerTile].sort((a, b) => a - b)[Math.floor(SAMPLES / 2)];
        return {
            kind, points, tileCount, tilesPerSample: TILES_PER_SAMPLE, samplesUsPerTile, medianUsPerTile, geometry
        };
    });
    await commands.writeBufferBenchmark(JSON.stringify({browser: navigator.userAgent, warmupBatches: __XYZ_BENCH_WARMUP__, results}));
});
