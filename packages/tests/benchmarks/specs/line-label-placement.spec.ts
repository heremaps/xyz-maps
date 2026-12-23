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
import {LocalProvider, TileLayer, type GeoJSONCoordinate, type Tile} from '@here/xyz-maps-core';
import {Layer, Layers} from '../../../display/src/displays/Layers';
import {LineFactory} from '../../../display/src/displays/webgl/buffer/factory/LineFactory';
import {CollisionHandler} from '../../../display/src/displays/webgl/collision/CollisionHandler';
import {GraphicsDevice} from '../../../display/src/displays/webgl/device/GraphicsDevice';
import {connectedStreets, mixedStreets, streetPoint, streetTiles} from './streetFixtures';

declare const __XYZ_BENCH_WARMUP__: number;

const TILE_SIZE = 512;
const TILES_PER_SAMPLE = 1024;
const SAMPLES = 15;

// Measures straight-label placement from geographic lines through tile-space collision.
// Glyph generation, viewport collision and rendering are excluded.
it('measures straight label placement on roads', async () => {
    const device = new GraphicsDevice(document.createElement('canvas'), {});
    const factory = new LineFactory(device);
    const layer = new Layer(new TileLayer({provider: new LocalProvider()}), new Layers());
    layer.tileSize = TILE_SIZE;
    const tiles = streetTiles(64);
    const [west, south, , north] = tiles[0].bounds;
    const cityPoint = streetPoint(tiles[0]);
    const short = [cityPoint(0.15, 0.5), cityPoint(0.85, 0.55)];
    const grid = Array.from({length: 12}, (_, i) => {
        const t = (i + 1) / 13;
        return [
            [cityPoint(0.05, t), cityPoint(0.5, t + 0.01), cityPoint(0.95, t)],
            [cityPoint(t, 0.05), cityPoint(t, 0.95)]
        ];
    }).flat();
    const networkTiles = tiles.slice(0, 4);
    // Measure eight of the 48 tiles the long roads span to stress placement when only a small fraction is visible.
    const denseStart = 20;
    const denseTiles = tiles.slice(denseStart, denseStart + 8);
    const denseNetwork = [
        ...Array.from({length: 24}, (_, row) => ({
            width: [64, 88, 112, 144][row % 4],
            coordinates: Array.from({length: 577}, (_, i) => {
                const x = i / 12;
                const y = 0.10 + row * 0.034 + 0.045 * Math.sin(x * 1.2) + 0.018 * Math.sin(x * 2.8 + row * 0.24);
                return cityPoint(x, y);
            })
        })),
        ...Array.from({length: 17}, (_, i) => {
            const x = denseStart + 0.2 + i * 0.47;
            const bend = i % 2 ? 0.12 : -0.12;
            return {width: [72, 96, 128][i % 3], coordinates: [
                cityPoint(x, 0.03), cityPoint(x + bend, 0.34), cityPoint(x + bend * 0.75, 0.69), cityPoint(x, 0.97)
            ]};
        })
    ];
    const farEast = tiles[tiles.length - 1].bounds[2];
    const long = Array.from({length: 128}, (_, i): GeoJSONCoordinate => [
        west + (farEast - west) * (i + 0.25) / 128,
        south + (north - south) * (0.5 + 0.15 * Math.sin(i / 3))
    ]);

    const withDefaultWidth = (coordinates: GeoJSONCoordinate[]) => ({coordinates, width: 96});
    const singleTile = tiles.slice(0, 1);
    const cases = [
        {kind: 'short', tiles: singleTile, roads: [withDefaultWidth(short)], tilesPerSample: 8192},
        {kind: 'street-grid', tiles: singleTile, roads: grid.map(withDefaultWidth)},
        {kind: 'mixed-streets', tiles: singleTile, roads: mixedStreets(cityPoint)},
        {kind: 'connected-streets', tiles: networkTiles, roads: connectedStreets(cityPoint)},
        {kind: 'connected-streets-dense', tiles: denseTiles, roads: denseNetwork, tilesPerSample: 128},
        {kind: 'long-unclipped', tiles, roads: [withDefaultWidth(long)]}
    ];
    const results = cases.map(({kind, tiles, roads, tilesPerSample = TILES_PER_SAMPLE}) => {
        let currentTile: Tile;
        const build = (place: (x: number, y: number, z: number | null, angle: number, slope: number) => void) => {
            const collisions = new CollisionHandler(null);
            for (const tile of tiles) {
                currentTile = tile;
                collisions.initTile(tile, layer);
                factory.initTile();
                for (const {coordinates, width} of roads) {
                    factory.initFeature(tile.z, TILE_SIZE);
                    factory.placeAtSegments(coordinates, false, tile, TILE_SIZE, collisions, 0, 256, 0, 0,
                        width, 16, true, true, 0, 1, place);
                }
                collisions.completeTile();
            }
        };
        const anchors: [string, number, number, number | null, number, number][] = [];
        build((x, y, z, angle, slope) => anchors.push([currentTile.quadkey, x, y, z, angle, slope]));
        expect(anchors.length).toBeGreaterThan(0);
        const sample = () => {
            let count = 0;
            const place = () => {
                count++;
            };
            const start = performance.now();
            const builds = tilesPerSample / tiles.length;
            for (let i = 0; i < builds; i++) build(place);
            const elapsed = performance.now() - start;
            expect(count).toBe(builds * anchors.length);
            return elapsed * 1000 / tilesPerSample;
        };
        for (let i = 0; i < __XYZ_BENCH_WARMUP__; i++) sample();
        const samplesUsPerTile = Array.from({length: SAMPLES}, sample);
        const medianUsPerTile = [...samplesUsPerTile].sort((a, b) => a - b)[Math.floor(SAMPLES / 2)];
        return {kind, tileCount: tiles.length, roadCount: roads.length, tilesPerSample,
            anchors, labelsPerTile: anchors.length / tiles.length, samplesUsPerTile, medianUsPerTile};
    });
    await commands.writeBufferBenchmark(JSON.stringify({
        workload: 'straight-placement-4', browser: navigator.userAgent, warmupBatches: __XYZ_BENCH_WARMUP__, results
    }));
});
