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

import {tileUtils} from '@here/xyz-maps-core';
import {sampleHeightMap, type HeightMapTileData} from './HeightMapTileCache';
import type {RenderTile} from './RenderTile';

type TerrainHeightSource = { heightMap: HeightMapTileData, x: number, y: number, z: number, id: number };
type TerrainSourceTile = {
    buffer: Pick<RenderTile['buffer'], 'heightMap'>;
    data: Pick<RenderTile['data'], 'terrainTileQuadkey'>;
};

/**
 * Selects the finest active heightmap at a world position and samples its raw elevation.
 * Stable source IDs and a version let the collision handler cache heights per label.
 *
 * @internal
 * @hidden
 */
export class TerrainHeightSources {
    private sources: TerrainHeightSource[] = [];
    private sourcesByData = new WeakMap<Float32Array, TerrainHeightSource>();
    private nextId = 0;
    private revision = 0;

    get version(): number {
        return this.revision;
    }

    private getTerrainSource(heightMap: HeightMapTileData, quadkey: string): TerrainHeightSource {
        let known = this.sourcesByData.get(heightMap.data);
        // A direct heightmap belongs to one data tile, even when used as a preview.
        if (!known || known.heightMap !== heightMap) {
            const [z, y, x] = tileUtils.quadToGrid(quadkey);
            this.sourcesByData.set(heightMap.data, known = {heightMap, x, y, z, id: ++this.nextId});
        }
        return known;
    }

    setTerrainHeightSources(tiles: readonly TerrainSourceTile[]) {
        let count = 0;
        let changed = false;
        for (const tile of tiles) {
            const heightMap = tile.buffer.heightMap;
            if (!heightMap?.data) continue;
            const source = this.getTerrainSource(heightMap, tile.data.terrainTileQuadkey);
            if (this.sources[count] !== source) {
                this.sources[count] = source;
                changed = true;
            }
            count++;
        }
        if (changed || this.sources.length !== count) {
            this.sources.length = count;
            this.revision++;
        }
    }

    // At tile borders, the left and top edges are inclusive.
    getTerrainSourceAt(x: number, y: number): number | undefined {
        let id: number;
        let z = -1;
        for (const source of this.sources) {
            const size = 1 << source.z;
            if (source.z > z && Math.floor(x * size) == source.x && Math.floor(y * size) == source.y) {
                id = source.id;
                z = source.z;
            }
        }
        return id;
    }

    // Raw height in meters at a normalized world position.
    sampleTerrainSource(id: number, x: number, y: number): number | null {
        for (const source of this.sources) {
            if (source.id !== id) continue;
            const {data, size, tileSize = 1, padding = 0} = source.heightMap;
            const scale = 1 << source.z;
            return sampleHeightMap(data,
                size || Math.round(Math.sqrt(data.length)),
                tileSize,
                (x * scale - source.x) * tileSize,
                (y * scale - source.y) * tileSize,
                0, 0, 1,
                padding
            );
        }
        return null;
    }
}
