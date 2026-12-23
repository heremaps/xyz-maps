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
import {expect, it} from 'vitest';
import {commands} from 'vitest/browser';
import {FlexArray} from '../../../display/src/displays/webgl/buffer/FlexArray';
import {addLineString} from '../../../display/src/displays/webgl/buffer/geometry/addLineString';
import {ProjectedLine} from '../../../display/src/displays/webgl/buffer/geometry/ProjectedLine';
import {connectedStreets, mixedStreets, streetPoint, streetTiles} from './streetFixtures';

declare const __XYZ_BENCH_WARMUP__: number;

const TILE_SIZE = 512;
const TILES_PER_SAMPLE = 2048;
const SAMPLES = 15;

function roadCases() {
    const tiles = streetTiles(4);
    const tile = tiles[0];
    const cityPoint = streetPoint(tile);
    const [west, south, east, north] = tile.bounds;
    const elevate = (roads: {coordinates: GeoJSONCoordinate[]}[]) => roads.map(({coordinates}) =>
        coordinates.map(([lon, lat]): GeoJSONCoordinate => {
            const x = (lon - west) / (east - west);
            const y = (lat - south) / (north - south);
            return [lon, lat, 80 + Math.round(28 * Math.sin(x * Math.PI / 2) + 32 * y)];
        })
    );
    const grid = Array.from({length: 24}, (_, road) => ({
        coordinates: Array.from({length: 17}, (_, point) => {
            const along = 0.05 + 0.9 * point / 16;
            const across = (road % 12 + 1) / 13;
            return road < 12 ? cityPoint(along, across) : cityPoint(across, along);
        })
    }));
    const mountain = [
        // A flat approach and successive switchbacks up to the pass.
        [[0.06, 0.18, 360], [0.14, 0.18, 360], [0.24, 0.19, 360], [0.39, 0.2, 370],
            [0.57, 0.22, 407], [0.67, 0.23, 426], [0.69, 0.25, 430], [0.67, 0.27, 432],
            [0.55, 0.28, 444], [0.37, 0.29, 473], [0.29, 0.3, 489], [0.28, 0.32, 492],
            [0.3, 0.34, 494], [0.45, 0.36, 510], [0.58, 0.39, 532], [0.62, 0.46, 544]],
        [[0.62, 0.46, 544], [0.65, 0.55, 553], [0.67, 0.62, 553], [0.69, 0.68, 545],
            [0.76, 0.76, 525], [0.82, 0.85, 523], [0.92, 0.93, 500]],
        [[0.24, 0.19, 360], [0.26, 0.13, 356], [0.34, 0.08, 346], [0.42, 0.06, 346]],
        [[0.37, 0.29, 473], [0.32, 0.41, 472], [0.24, 0.44, 474], [0.18, 0.42, 478],
            [0.15, 0.35, 484], [0.1, 0.32, 485]],
        [[0.67, 0.62, 553], [0.58, 0.65, 557], [0.49, 0.65, 562], [0.44, 0.71, 565],
            [0.44, 0.79, 565], [0.37, 0.85, 566], [0.24, 0.9, 565]]
    ].map((road) => road.map(([x, y, z]) => [...cityPoint(x, y), z]));
    return [
        {kind: 'mixed-streets', tiles: [tile], roads: elevate(mixedStreets(cityPoint))},
        {kind: 'connected-streets', tiles, roads: elevate(connectedStreets(cityPoint))},
        {kind: 'mountain-pass', tiles: [tile], roads: mountain},
        {kind: 'straight-streets', tiles: [tile], roads: elevate(grid)}
    ];
}

function projectRoads(tile: Tile, roads: GeoJSONCoordinate[][]) {
    return roads.flatMap((coordinates) => {
        const line = new ProjectedLine();
        line.reset(tile.z, TILE_SIZE);
        line.project(coordinates, tile);
        const ranges = line.getRanges();
        return ranges.length ? [{line, ranges}] : [];
    });
}

async function tileGeometry(tile: Tile, positions: FlexArray, normals: FlexArray, elevated: boolean) {
    const vertices = positions.length / (elevated ? 3 : 2);
    expect(vertices).toBeGreaterThan(0);
    expect(vertices % 3).toBe(0);
    expect(normals.length).toBe(vertices * 4);
    expect(positions.data.subarray(0, positions.length).every(Number.isFinite)).toBe(true);
    if (elevated) {
        expect(positions.data[2]).toBeGreaterThan(0);
        expect(positions.data.subarray(2, positions.length).some((z, i) => i % 3 === 0 && z !== positions.data[2])).toBe(true);
    }
    return {
        tile: tile.quadkey, vertices, positions: await fingerprint(positions), normals: await fingerprint(normals)
    };
}

async function fingerprint(attribute: FlexArray) {
    const data = new Uint8Array(attribute.data.buffer, attribute.data.byteOffset, attribute.length * attribute.data.BYTES_PER_ELEMENT);
    const digest = await crypto.subtle.digest('SHA-256', data.slice());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Times addLineString with preprojected roads, precomputed tile ranges and reused output capacity.
// Shared label-placement fixtures cover mixed and connected streets; the mountain pass and grid stress grades and straight joins.
// Elevated lines currently use butt caps and no joins, so compare each scenario to its own baseline.
// Review any changes to per-tile vertex counts or fingerprints before replacing a baseline.
// From the repo root, use a separate profile to keep any baseline from before merging straight sections:
// pnpm -C packages/tests bench baseline line-triangulation --profile street-network-merged
// pnpm -C packages/tests bench compare line-triangulation --profile street-network-merged
it('measures triangulation of planar and elevated roads in a tile', async () => {
    const results = [];
    for (const {kind, tiles, roads} of roadCases()) {
        for (const elevated of [false, true]) {
            const coordinates = elevated ? roads : roads.map((road) => road.map(([lon, lat]) => [lon, lat]));
            const jobs = tiles.map((tile) => ({
                tile, roads: projectRoads(tile, coordinates), positions: new FlexArray(Float32Array), normals: new FlexArray(Int16Array)
            }));
            const triangulateTiles = () => {
                for (const {roads, positions, normals} of jobs) {
                    positions.length = normals.length = 0;
                    for (const {line, ranges} of roads) {
                        addLineString(
                            positions, normals, line.pixels, line.lineLength, line.coordinateCount, line.dimensions,
                            elevated, TILE_SIZE, false, 'round', 'round', 8, ranges
                        );
                    }
                }
            };

            triangulateTiles();
            const sample = () => {
                const start = performance.now();
                for (let i = 0; i < TILES_PER_SAMPLE / tiles.length; i++) triangulateTiles();
                return (performance.now() - start) * 1000 / TILES_PER_SAMPLE;
            };
            for (let i = 0; i < __XYZ_BENCH_WARMUP__; i++) sample();
            const samplesUsPerTile = Array.from({length: SAMPLES}, sample);

            const geometry = await Promise.all(jobs.map(({tile, positions, normals}) => tileGeometry(tile, positions, normals, elevated)));
            results.push({
                kind: `${kind}-${elevated ? '3d' : '2d'}`,
                roadCount: roads.length,
                pointCount: roads.reduce((sum, road) => sum + road.length, 0),
                tileCount: tiles.length,
                tilesPerSample: TILES_PER_SAMPLE,
                samplesUsPerTile,
                medianUsPerTile: [...samplesUsPerTile].sort((a, b) => a - b)[Math.floor(SAMPLES / 2)],
                geometry
            });
        }
    }
    await commands.writeBufferBenchmark(JSON.stringify({
        browser: navigator.userAgent, workload: 3, warmupBatches: __XYZ_BENCH_WARMUP__, results
    }));
});
