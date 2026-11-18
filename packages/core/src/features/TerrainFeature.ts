/*
 * Copyright (C) 2019-2025 HERE Europe B.V.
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
import {Feature} from './Feature';
import {GeoJSONCoordinate} from './GeoJSON';
import {TerrainTileProvider, TileLayer} from '@here/xyz-maps-core';


/**
 * @hidden
 * @internal
 */
export type TerrainTileHeightMapData = Uint16Array | Uint32Array | Float32Array;

/**
 * @hidden
 */
export type TerrainTileMesh = {
    vertices: Uint16Array | Uint32Array | Float32Array;
    indices: Uint16Array | Uint32Array;
    normals?: Int8Array | Int16Array | Float32Array;
    edgeIndices?: {
        left: Uint16Array | Uint32Array;
        right: Uint16Array | Uint32Array;
        top: Uint16Array | Uint32Array;
        bottom: Uint16Array | Uint32Array;
    }
}

/**
 * Shared metadata for mesh-backed and heightmap-only terrain features.
 *
 * @hidden
 * @internal
 */
export type TerrainTileFeatureCommonProperties = {
    /**
     * Indicates if the feature is a terrain tile.
     */
    readonly isTerrain: true;
    /**
     * Additional custom properties of the terrain feature.
     */
    [name: string]: any;

    /**
     * Source tile metadata.
     *
     * @internal
     * @hidden
     */
    source?: {
        type: string;
        tile: [number, number, number];
    };

    /**
     * Optional imagery attached to the terrain tile.
     *
     * @internal
     * @hidden
     */
    texture?: ImageData;

    /**
     * Whether the terrain uses its heightmap for rendering.
     *
     * @internal
     * @hidden
     */
    useHeightMap?: boolean;

    /**
     * Number of components per mesh vertex.
     *
     * @internal
     * @hidden
     */
    size?: number;

    /**
     * @internal
     * @hidden
     */
    heightMap?: TerrainTileHeightMapData;

    /**
     * Heightmap border padding in samples.
     *
     * @internal
     * @hidden
     */
    heightMapPadding?: number;

    /**
     * Minimum terrain altitude value present in the tile.
     * Represents the lowest elevation contained in the height data for this tile.
     * Units are the same as provided by the tile source (typically meters above mean sea level).
     *
     * @internal
     * @hidden
     */
    minAltitude: number;

    /**
     * Maximum terrain altitude value present in the tile.
     * Represents the highest elevation contained in the height data for this tile.
     * Units are the same as provided by the tile source (typically meters above mean sea level).
     *
     * @internal
     * @hidden
     */
    maxAltitude: number;

    /**
     * Minimum and maximum values used to construct the terrain mesh.
     *
     * @internal
     * @hidden
     */
    minHeight?: number;
    /**
     * @internal
     * @hidden
     */
    maxHeight?: number;

    /**
     * Serialized ElevationQuadTree data (Float32Array).
     * Contains pre-computed min/max/avg elevation statistics for child tile
     * subdivisions. Use ElevationQuadTree.deserialize() to reconstruct the tree
     * on the main thread.
     *
     * @internal
     * @hidden
     */
    elevationTree: Float32Array;

    /**
     * @internal
     * @hidden
     */
    quantizationRange?: number;
    /**
     * @internal
     * @hidden
     */
    quantizedMinHeight?: number;
    /**
     * @internal
     * @hidden
     */
    quantizedMaxHeight?: number;
    /**
     * @internal
     * @hidden
     */
    quantizationStep?: number;
    /**
     * @internal
     * @hidden
     */
    heightScale?: number;
    /**
     * @internal
     * @hidden
     */
    skirtHeight?: number;
}

/**
 * @hidden
 */
export type TerrainTileHeightMapOnly = {
    vertices?: never;
    indices?: never;
    normals?: never;
    edgeIndices?: never;
    heightMap: TerrainTileHeightMapData;
};


/**
 * The Properties of a Terrain Tile feature.
 */
export type TerrainTileFeatureProperties = TerrainTileFeatureCommonProperties &
    (TerrainTileMesh | TerrainTileHeightMapOnly);

/**
 * This Feature represents a Terrain Tile.
 */
export class TerrainTileFeature extends Feature<'Polygon'> {
    _provider: TerrainTileProvider;

    /**
     * The Properties of the Terrain Tile feature.
     * @inlineType TerrainTileFeatureProperties
     * @inlineType TerrainTileFeatureCommonProperties
     * @inlineType TerrainTileMesh
     * @inlineType TerrainTileHeightMapOnly
     * @inlineType TerrainTileHeightMapData
     */
    properties: TerrainTileFeatureProperties;

    /**
     * The geometry of a cluster feature is of type 'Polygon',
     * where the `coordinates` represent the geographical bounding box of the tile.
     */
    geometry: {
        type: 'Polygon',
        coordinates: GeoJSONCoordinate[][]
    };


    /**
     * @hidden
     * @internal
     *
     * Returns the height map array for the terrain tile.
     * The height map contains elevation data for each point in the tile.
     *
     * @returns {Uint16Array | Uint32Array | Float32Array | null}
     *          The height map array, or null if not available.
     */
    getHeightMap(): TerrainTileHeightMapData | null {
        return this.properties.heightMap || null;
    }

    /**
     * @hidden
     * @internal
     *
     * Returns the height value from the height map at the given normalized local tile coordinates.
     *
     * @param normalizedX - The normalized X coordinate (0.0 to 1.0).
     * @param normalizedY - The normalized Y coordinate (0.0 to 1.0).
     * @param interpolate - Whether to bilinearly interpolate neighboring heights.
     *
     * @returns The height value at the specified coordinates, or null if no height map is available.
     */
    getHeightAt(normalizedX: number, normalizedY: number): number | null {
        const heightMap = this.getHeightMap();
        if (!heightMap) return null;

        const size = Math.sqrt(heightMap.length);
        const padding = this.properties.heightMapPadding || 0;
        const max = size - 2 * padding - 1;
        const x = normalizedX <= 0 ? 0 : normalizedX >= 1 ? max : normalizedX * max;
        const y = normalizedY <= 0 ? 0 : normalizedY >= 1 ? max : normalizedY * max;
        const x0 = padding + Math.floor(x);
        const y0 = padding + Math.floor(y);
        return heightMap[y0 * size + x0];
    }
}
