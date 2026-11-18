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

import {HTTPWorker} from '../../loaders/webworker/HTTPWorker';
import {getGeoBounds, tileXYToQuadKey} from '../../tile/TileUtils';
import {TransferableCollector} from '../../loaders/webworker/TransferableCollector';
import {RTINMeshBuilder, RTINMesh} from './RTINMeshBuilder';
import {quantizeVertexData, computeEdgeIndices, computeMeshNormals} from './terrainUtils';
import {extendHeightMapWithFullClamping, decodeHeights, cropHeightMap, clampHeightmap} from './heightmapUtils';
import {TerrainTileFeature} from '../../features/TerrainFeature';
import {XYZTerra} from './XYZTerra';
import {TerrainTileLoaderOptions} from './TerrainWorkerLoader';
import {StyleZoomRange} from '../../styles/LayerStyle';
import {GeoJSONFeature} from '../../features/GeoJSON';
import webMercator from '../../projection/webMercator';

declare const self: Worker;

const ENABLE_SKIRTS = true;
// use 15 bit for height values, so that we can use the MSB to flag skirt vertices
const QUANTIZED_RANGE = 32767;
const QUANTIZED_MIN_HEIGHT = -500;
const QUANTIZED_MAX_HEIGHT = 9000;

type QuantizeOptions = {
    quantizedRange?: number,
    quantizedMinHeight?: number,
    quantizedMaxHeight?: number
};

const createTerrainFeature = (
    x: number, y: number, z: number,
    sourceFormat: string = 'binary',
    indices?: ArrayLike<number>,
    vertices?: ArrayLike<number>
): GeoJSONFeature => {
    let quadkey = tileXYToQuadKey(z, y, x);
    const bounds = getGeoBounds(z, y, x);
    const [minLon, minLat, maxLon, maxLat] = bounds;
    return {
        id: quadkey,
        type: 'Feature',
        properties: {
            isTerrain: true,
            size: 3,
            source: {
                type: sourceFormat,
                tile: [x, y, z]
            },
            indices,
            vertices
        },
        geometry: {
            type: 'Polygon',
            coordinates: [[
                [minLon, maxLat],
                [maxLon, maxLat],
                [maxLon, minLat],
                [minLon, minLat],
                [minLon, maxLat]
            ]]
        }
    };
};

const terrainFactories = {
    stride: 2,
    meshBuilder: {},
    get(size: number): RTINMeshBuilder {
        return this.meshBuilder[size] ||= new RTINMeshBuilder(size, this.stride);
    }
};

// Heightmaps must already be clamped by the input preparation path.
const createMeshFromHeightMap = (heightMap: ArrayLike<number>, maxError: number = 1): RTINMesh => {
    const heightMapSize = Math.sqrt(heightMap.length);

    const meshBuilder = terrainFactories.get(heightMapSize);
    const mesh = meshBuilder.triangulate(heightMap, {
        maxError,
        enableSkirts: ENABLE_SKIRTS,
        maxEdgeDetails: false,
        vertexArrayType: Uint16Array
    });
    return mesh;
};


const quantizeMesh = (mesh: RTINMesh, heightMap: Float32Array) => {
    const heightMapSize = Math.sqrt(heightMap.length);
    const tileSize = heightMapSize % 2 == 0 ? heightMapSize : heightMapSize - 1;
    const quantizedHeightRange = QUANTIZED_MAX_HEIGHT - QUANTIZED_MIN_HEIGHT;
    const includeHeight = false;

    mesh.vertices = quantizeVertexData(
        mesh.vertices,
        mesh.vertexSize,
        includeHeight,
        QUANTIZED_RANGE / tileSize,
        (h) => (h - QUANTIZED_MIN_HEIGHT) * QUANTIZED_RANGE / quantizedHeightRange,
        mesh.vertexSize !== 3 && heightMap
    ) as typeof mesh.vertices;

    mesh.vertexSize = includeHeight ? 3 : 2;

    if (mesh.skirtToMainVertexMap && heightMap) {
        for (const [i] of mesh.skirtToMainVertexMap) {
            mesh.vertices[i * mesh.vertexSize] |= 0x8000; // MSB 16 Bit
        }
    }
    return mesh.vertices;
};

export function createHeightmapTerrainFeature(
    x: number, y: number, z: number,
    heightMap: { data: Float32Array, padding: number }
): TerrainTileFeature {
    const feature = createTerrainFeature(x, y, z, 'terrarium');
    const properties = feature.properties;
    properties.useHeightMap = true;
    properties.size = 2;
    properties.minHeight = 0;
    properties.maxHeight = 0;
    properties.minAltitude = 0;
    properties.maxAltitude = 0;
    return prepareFeature(feature, z, heightMap);
}

function prepareFeature(feature,
    zoom: number,
    heightMap?: { data: Float32Array, padding: number },
    skirtToMainVertexMap?: Map<number, number>,
    quantizeOptions?: QuantizeOptions
): TerrainTileFeature {
    if (feature) {
        const {properties} = feature;
        quantizeOptions ||= {};
        const quantizedRange = quantizeOptions.quantizedRange ?? QUANTIZED_RANGE;
        const quantizedMinHeight = quantizeOptions.quantizedMinHeight ?? QUANTIZED_MIN_HEIGHT;
        const quantizedMaxHeight = quantizeOptions.quantizedMaxHeight ?? QUANTIZED_MAX_HEIGHT;
        const quantizedHeightRange = quantizedMaxHeight - quantizedMinHeight;
        properties.quantizationRange ??= quantizedRange;
        properties.quantizedMinHeight ??= heightMap ? 0 : quantizedMinHeight;
        properties.quantizedMaxHeight ??= quantizedMaxHeight;
        properties.quantizationStep ??= quantizedHeightRange / quantizedRange;
        properties.heightScale ??= heightMap ? 1 : (quantizedMaxHeight - quantizedMinHeight) / quantizedRange;
        // Relative skirt height as a percentage of the total height range (used to reduce visual cracks at tile edges)
        properties.skirtHeight = ENABLE_SKIRTS ? 0.2 : 0;

        if (heightMap) {
            const {data, padding} = heightMap;
            properties.heightMapPadding = padding;
            properties.heightMap = padding
                ? extendHeightMapWithFullClamping(data, padding)
                : data;
        }

        if (properties.vertices && properties.indices) {
            prepareMesh(feature, !heightMap, skirtToMainVertexMap);
        }
    }
    return feature;
}

function prepareMesh(feature, computeNormals: boolean, skirtToMainVertexMap?: Map<number, number>) {
    const {properties} = feature;
    if (Array.isArray(properties.indices)) {
        const max = properties.indices.reduce((a, b) => Math.max(a, b), -Infinity);
        properties.indices = new (max > 65535 ? Uint32Array : Uint16Array)(properties.indices);
    }
    if (Array.isArray(properties.vertices)) {
        properties.vertices = new Uint16Array(properties.vertices);
    }
    if (computeNormals) {
        const minLat = feature.geometry.coordinates[0][3][1];
        const maxLat = feature.geometry.coordinates[0][4][1];
        const centerLat = (minLat + maxLat) / 2;
        const worldSize = Math.pow(2, feature.id.length) * 256;
        const meterPerPixel = webMercator.earthCircumference(centerLat) / worldSize;
        computeTerrainNormals(properties, meterPerPixel, skirtToMainVertexMap);
    }
    computeTerrainEdges(properties, skirtToMainVertexMap);
}

type EdgeIndices = { left: Uint16Array, right: Uint16Array, top: Uint16Array, bottom: Uint16Array };
type TerrainMeshProperties = {
    vertices: Float32Array | Uint32Array | Uint16Array | Uint8Array,
    indices: Uint16Array | Uint32Array,
    size: number // vertex component size
}

const computeTerrainEdges = (
    properties: TerrainMeshProperties & {
        edgeIndices?: EdgeIndices
    },
    skirtToMainVertexMap?: Map<number, number>
): EdgeIndices => {
    return properties.edgeIndices ||= computeEdgeIndices(
        properties.vertices,
        properties.size,
        properties.indices.constructor as typeof Uint16Array,
        QUANTIZED_RANGE,
        skirtToMainVertexMap
    );
};

function computeTerrainNormals(
    properties: TerrainMeshProperties & {
        normals?: Int8Array | Int16Array | Int32Array | Float32Array
    },
    meterPerPixel: number,
    skirtToMainVertexMap?: Map<number, number>
): Int8Array | Int16Array | Int32Array | Float32Array {
    properties.normals ||= computeMeshNormals({
        vertex: properties.vertices,
        index: properties.indices,
        skipIndices: skirtToMainVertexMap,
        scaleXY: meterPerPixel
    });

    if (skirtToMainVertexMap) {
        for (const [i, j] of skirtToMainVertexMap) {
            const i3 = i * 3;
            const j3 = j * 3;
            properties.normals[i3] = properties.normals[j3];
            properties.normals[i3 + 1] = properties.normals[j3 + 1];
            properties.normals[i3 + 2] = properties.normals[j3 + 2];
        }
    }
    return properties.normals;
}


const getImageDataFromImageBitmap = (imageBitmap: ImageBitmap): ImageData => {
    const offscreenCanvas = new OffscreenCanvas(imageBitmap.width, imageBitmap.height);
    const ctx = offscreenCanvas.getContext('2d');
    ctx.drawImage(imageBitmap, 0, 0);
    return ctx.getImageData(0, 0, imageBitmap.width, imageBitmap.height);
};


class TerrainWorker extends HTTPWorker {
    private encoding: string;

    private decodeScale: number;
    private decodeOffset: number;
    private maxGeometricError: StyleZoomRange<number>;
    private heightMapPadding: number;
    private generateHeightmapMesh: boolean;

    constructor(options: TerrainTileLoaderOptions = {}) {
        options = {responseType: 'json', ...options};
        super(options);
        this.encoding = options.encoding || 'terrarium';
        this.decodeScale = options.heightScale ?? 1;
        this.decodeOffset = options.heightOffset ?? 0;
        this.maxGeometricError = options.maxGeometricError;
        this.heightMapPadding = options.heightMapPadding ?? 0;
        this.generateHeightmapMesh = options.generateHeightmapMesh ?? true;
        this.registerCustomMsgHandler('setMaxGeometricError');
        this.registerCustomMsgHandler('createMeshFromHeightMap');
    }

    setMaxGeometricError(maxGeometricError: StyleZoomRange<number>) {
        this.maxGeometricError = maxGeometricError;
    }

    createMeshFromHeightMap(data: { zoom: number, centerLatitude: number, heightMap: Float32Array, error: number }) {
        let heightMap = data.heightMap;
        const croppedHeightMap = cropHeightMap(heightMap, 1, 1, 1, 1);
        clampHeightmap(croppedHeightMap, QUANTIZED_MIN_HEIGHT, QUANTIZED_MAX_HEIGHT);
        const mesh = createMeshFromHeightMap(croppedHeightMap, data.error);
        const indices = mesh.indices;
        const vertices = quantizeMesh(mesh, croppedHeightMap);
        const worldSize = Math.pow(2, data.zoom) * 256;
        const meterPerPixel = webMercator.earthCircumference(data.centerLatitude) / worldSize;
        const prepared = {vertices, indices, size: mesh.vertexSize};
        const normals = computeTerrainNormals(prepared, meterPerPixel, mesh.skirtToMainVertexMap);

        return {
            data: {vertices, indices, normals, heightMap},
            transfer: [vertices, indices, normals, heightMap].map((a) => a.buffer)
        };
    }

    process(data: any, x: number, y: number, z: number): {
        data: TerrainTileFeature,
        transfer: any[]
    } {
        const transfer = new TransferableCollector();
        let feature;
        let skirtToMainVertexMap: Map<number, number>;
        const encoding = this.encoding;
        let heightMapData = null;

        if (data instanceof ArrayBuffer) {
            const {indices, vertices} = XYZTerra.decode(data);
            feature = createTerrainFeature(x, y, z, encoding, indices, vertices);
            data = [feature];
        } else if (data instanceof ImageBitmap) {
            const heightMap = decodeHeights(
                getImageDataFromImageBitmap(data),
                encoding,
                'extrapolate',
                this.decodeScale,
                this.decodeOffset,
                [QUANTIZED_MIN_HEIGHT, QUANTIZED_MAX_HEIGHT]
            );
            heightMapData = heightMap.data;

            data = createTerrainFeature(x, y, z, encoding);

            const terrainProperties: { [name: string]: any } = {
                useHeightMap: true,
                size: 2,
                minHeight: heightMap.min,
                maxHeight: heightMap.max,
                minAltitude: heightMap.min,
                maxAltitude: heightMap.max,
                elevationTree: heightMap.elevationTree
            };

            if (this.generateHeightmapMesh) {
                const mesh = createMeshFromHeightMap(heightMapData, this.maxGeometricError?.[z]);
                terrainProperties.indices = mesh.indices;
                terrainProperties.vertices = quantizeMesh(mesh, heightMapData);
                skirtToMainVertexMap = mesh.skirtToMainVertexMap;
            }

            Object.assign(data.properties, terrainProperties);
            feature = data;
        } else {
            feature = data.type == 'Feature' ? data : data.features[0];
        }

        if (feature) {
            prepareFeature(feature, z, feature.properties.useHeightMap && {
                data: heightMapData || feature.properties.heightMap,
                padding: this.heightMapPadding
            }, skirtToMainVertexMap);

            transfer.add(feature.properties);
        }
        return {data, transfer: transfer.getTransferables()};
    }
}

export default {
    id: 'TerrainWorker',
    Worker: TerrainWorker
};
