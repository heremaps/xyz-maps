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

import {TerrainHeightSources} from '../../../../display/src/displays/webgl/TerrainHeightSources';
import {describe, beforeEach, it, expect} from 'vitest';

// heightmap with size x size values, value(column, row)
const createHeightMap = (size: number, value: (column: number, row: number) => number) => {
    const data = new Float32Array(size * size);
    for (let row = 0; row < size; row++) {
        for (let column = 0; column < size; column++) {
            data[row * size + column] = value(column, row);
        }
    }
    return {data, size, tileSize: 256, padding: 0, min: 0, max: 0};
};

describe('Terrain height source of the collision detection', function() {
    let display: TerrainHeightSources;

    beforeEach(function() {
        display = new TerrainHeightSources();
    });

    // coarse parent tile (z1: 0/0 covers 0..0.5) and a finer child inside of it (z2: 1/1 covers 0.25..0.5)
    const parent = {buffer: {heightMap: createHeightMap(8, () => 100)}, data: {terrainTileQuadkey: '0'}};
    const child = {buffer: {heightMap: createHeightMap(8, (column) => column * 10)}, data: {terrainTileQuadkey: '03'}};

    it('uses the finest source that covers the position, independent of the order of the sources', function() {
        for (const sources of [[parent, child], [child, parent]]) {
            display.setTerrainHeightSources(sources);

            const parentId = display.getTerrainSourceAt(0.1, 0.1);
            const childId = display.getTerrainSourceAt(0.3, 0.3);

            expect(parentId).toBeDefined();
            expect(childId).toBeDefined();
            expect(childId).not.toBe(parentId);
            // the child overlaps the parent, the child is the finer source
            expect(display.getTerrainSourceAt(0.45, 0.45)).toBe(childId);
            // outside of all sources
            expect(display.getTerrainSourceAt(0.75, 0.75)).toBeUndefined();

            expect(display.sampleTerrainSource(parentId, 0.1, 0.1)).toBeCloseTo(100, 4);
        }
    });

    it('samples the heightmap in the coordinates of the tile it belongs to', function() {
        display.setTerrainHeightSources([parent, child]);
        const childId = display.getTerrainSourceAt(0.3, 0.3);

        // the values of the child increase from the left to the right border of the child tile (0.25 .. 0.5)
        const left = display.sampleTerrainSource(childId, 0.25, 0.3);
        const middle = display.sampleTerrainSource(childId, 0.375, 0.3);
        const right = display.sampleTerrainSource(childId, 0.5 - 1e-6, 0.3);

        expect(left).toBeLessThan(middle);
        expect(middle).toBeLessThan(right);
        expect(left).toBeGreaterThanOrEqual(0);
        expect(right).toBeLessThanOrEqual(70);
    });

    it('changes the version only if the sources change', function() {
        display.setTerrainHeightSources([parent, child]);
        const version = display.version;
        const childId = display.getTerrainSourceAt(0.3, 0.3);

        // same heightmaps -> same version and ids, e.g. the next frame
        display.setTerrainHeightSources([{...parent}, {...child}]);
        expect(display.version).toBe(version);
        expect(display.getTerrainSourceAt(0.3, 0.3)).toBe(childId);

        // the child is removed -> new version, the parent is the source at the position
        display.setTerrainHeightSources([parent]);
        expect(display.version).toBe(version + 1);
        expect(display.getTerrainSourceAt(0.3, 0.3)).toBe(display.getTerrainSourceAt(0.1, 0.1));

        // a new heightmap for the child tile gets a new id
        display.setTerrainHeightSources([parent, {...child, buffer: {heightMap: createHeightMap(8, () => 5)}}]);
        expect(display.version).toBe(version + 2);
        expect(display.getTerrainSourceAt(0.3, 0.3)).not.toBe(childId);
    });
});
