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
import {describe, expect, it, vi} from 'vitest';
import {GLRender} from '../../../display/src/displays/webgl/GLRender';
import {Texture} from '../../../display/src/displays/webgl/Texture';
import {HeightMapTileCache} from '../../../display/src/displays/webgl/HeightMapTileCache';
import {TerrainFBOPlanner} from '../../../display/src/displays/webgl/TerrainFBOPlanner';
import {ElementsDrawCmd, GeometryBuffer} from '../../../display/src/displays/webgl/buffer/GeometryBuffer';
import {TerrainModelBuffer} from '../../../display/src/displays/webgl/buffer/types/TerrainModelBuffer';
import {ModelResourceCache} from '../../../display/src/displays/webgl/buffer/factory/ModelResourceCache';
import {TerrainModelPreparation} from '../../../display/src/displays/webgl/buffer/factory/TerrainModelPreparation';
import {ModelBufferFactory} from '../../../display/src/displays/webgl/buffer/factory/ModelBufferFactory';
import {FeatureBufferBuilder} from '../../../display/src/displays/webgl/buffer/factory/FeatureBufferBuilder';
import {FeatureBufferBuildTask} from '../../../display/src/displays/webgl/buffer/factory/FeatureBufferBuildTask';
import {Layer, Layers} from '../../../display/src/displays/Layers';
import {LocalProvider, Tile, TileLayer, ModelData, LayerStyle, tileUtils} from '@here/xyz-maps-core';
import {Expression, ExpressionMode, ExpressionParser} from '@here/xyz-maps-common';
import {Attribute} from '../../../display/src/displays/webgl/buffer/Attribute';
import {TerrainTileLayerStyle} from '../../../core/src/layers/terrain/TerrainStyle';
import TerrainWorker, {createHeightmapTerrainFeature} from '../../../core/src/providers/TerrainProvider/TerrainWorker';
import TerrainTileLoader from '../../../core/src/providers/TerrainProvider/TerrainWorkerLoader';
import {RTINMeshBuilder} from '../../../core/src/providers/TerrainProvider/RTINMeshBuilder';
import {ElevationQuadTree} from '../../../core/src/providers/TerrainProvider/ElevationQuadTree';
import {decodeHeights, extendHeightMapWithFullClamping} from '../../../core/src/providers/TerrainProvider/heightmapUtils';
import {computeEdgeIndices, quantizeVertexData} from '../../../core/src/providers/TerrainProvider/terrainUtils';
import {terrainFixtureUrl} from '../../src/utils/terrainPicking';

const setup = () => {
    const renderer = new GLRender({});
    const cache = new HeightMapTileCache();
    renderer.init(document.createElement('canvas'), 1, cache);
    return {renderer, cache};
};

const syntheticSetup = () => {
    const {renderer, cache} = setup();
    const release = vi.fn((buffer) => renderer.releaseSyntheticTerrainBuffer(buffer));
    const planner = new TerrainFBOPlanner(cache, 4096, renderer.device, release, renderer.terrainGrid);
    const sources: TerrainModelBuffer[] = [];
    const source = () => {
        const buffer = new TerrainModelBuffer({position: [0, 0, 1, 0, 0, 1], size: 2, normal: false} as any);
        buffer.addInstance(0, 0, 0);
        buffer.finalize('Terrain');
        buffer.heightMap = {data: new Float32Array(9), size: 3, tileSize: 256, min: 0, max: 0};
        sources.push(buffer);
        return buffer;
    };
    return {
        renderer, cache, release, planner, source,
        cleanup() {
            planner.destroy();
            sources.forEach((buffer) => renderer.releaseGeometryBuffer(buffer, '12'));
            renderer.destroy();
        }
    };
};

describe('Renderer-owned terrain grid', () => {
    it('prepares terrain sampling without acquiring a grid for existing meshes', () => {
        const {renderer} = setup();
        const getGrid = vi.spyOn(renderer.terrainGrid, 'get');
        const preparation = new TerrainModelPreparation(renderer.device, renderer.terrainGrid);
        const data: ModelData = {
            geometries: [],
            faces: [{geometryIndex: 0, material: 'terrain'}]
        };
        try {
            const mesh = preparation.prepare(data, false);
            expect(mesh.data).toBe(data);
            expect(mesh.options.textureOptions).toHaveProperty('uHeightMap');
            expect(getGrid).not.toHaveBeenCalled();

            const prepared = preparation.prepare(data, true);
            expect(getGrid).toHaveBeenCalledTimes(1);
            const grid = getGrid.mock.results[0].value;
            const geometry = prepared.data.geometries[0];
            expect(geometry.position).toBe(grid.positionAttr.data);
            expect(geometry.index).toBe(grid.indexDescriptor.data);
            expect(geometry.sharedGeometry.attributes.a_position).toBe(grid.positionAttr);
            expect(geometry.sharedGeometry.index).toBe(grid.indexDescriptor);
            expect(prepared.data.faces[0].geometryIndex).toBe(0);
            expect(prepared.data.faces).toBe(data.faces);
            expect(data.faces[0].geometryIndex).toBe(0);
            expect(data.geometries).toEqual([]);
            expect(prepared.options).toBe(mesh.options);
            const repeated = preparation.prepare(data, true);
            expect(repeated.options).toBe(prepared.options);
            expect(repeated.data.geometries).toBe(prepared.data.geometries);
            const normalized = preparation.prepare(prepared.data, true);
            expect(normalized.data.faces).toBe(prepared.data.faces);
        } finally {
            getGrid.mockRestore();
            renderer.destroy();
        }
    });

    it('refreshes preview uniforms while retaining VAOs and static binding calculations', () => {
        const {planner, source, release, cleanup} = syntheticSetup();
        const buffer = source();
        buffer.addUniform('diffuse', [1, 0, 0]);
        const offset = vi.spyOn(tileUtils, 'getQuadkeyOffset');
        const key = vi.spyOn(HeightMapTileCache, 'quadkeyToKey');
        try {
            const preview = planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            preview.compileUniforms(0);
            preview.macroMask = 123;
            const clear = vi.spyOn(preview, 'clearUniformCache');
            const add = vi.spyOn(preview, 'addUniform');
            offset.mockClear();
            key.mockClear();
            for (let i = 0; i < 10; i++) {
                expect(planner['getSyntheticTerrainBuffer']('120', '12', buffer)).toBe(preview);
                expect(preview.compileUniforms(0).fromCache).toBe(false);
            }
            expect(preview.getUniformData().diffuse).toEqual([1, 0, 0]);
            expect(preview.macroMask).toBeUndefined();
            expect(clear).toHaveBeenCalledTimes(10);
            expect(add).not.toHaveBeenCalled();
            expect(release).not.toHaveBeenCalled();
            expect(offset).not.toHaveBeenCalled();
            expect(key).not.toHaveBeenCalled();
            const replacement = source();
            replacement.heightMap = buffer.heightMap;
            replacement.addUniform('diffuse', [0, 1, 0]);
            expect(planner['getSyntheticTerrainBuffer']('120', '12', replacement)).toBe(preview);
            expect(preview.compileUniforms(0).uniforms.diffuse).toEqual([0, 1, 0]);
            expect(offset).not.toHaveBeenCalled();
            expect(key).not.toHaveBeenCalled();
        } finally {
            offset.mockRestore();
            key.mockRestore();
            cleanup();
        }
    });

    it('recycles synthetic cache entries not used in the current planning frame', () => {
        const {planner, source, release, cleanup} = syntheticSetup();
        const buffer = source();
        try {
            const stale = planner['getSyntheticTerrainBuffer']('120', '12', buffer, 1);
            const active = planner['getSyntheticTerrainBuffer']('123', '12', buffer, 1);
            expect(planner['syntheticCache'].get('120').lastUsedFrame).toBe(1);

            planner['getSyntheticTerrainBuffer']('123', '12', buffer, 2);
            planner['recycleStaleSyntheticBuffers'](2);

            expect(planner['syntheticCache'].has('120')).toBe(false);
            expect(planner['syntheticCache'].get('123').lastUsedFrame).toBe(2);
            expect(planner['syntheticCache'].get('123').buffer).toBe(active);
            expect(release).toHaveBeenCalledTimes(1);
            expect(stale).not.toBe(active);
        } finally {
            cleanup();
        }
    });

    it('refreshes source uniforms without removing derived uniforms, including compiled removals and pooled reuse', () => {
        const {planner, source, cleanup} = syntheticSetup();
        const buffer = source();
        buffer.addUniform('optional', 1);
        buffer.addUniform('diffuse', [1, 0, 0]);
        try {
            const preview = planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            preview.addUniform('u_overlayUVTransform', [0, 0, 1]);
            preview.compileUniforms(0);
            delete buffer.uniforms.optional;
            buffer.uniforms.added = 7;
            buffer.uniforms.diffuse = [0, 1, 0];
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            expect(preview.getUniform('optional')).toBeUndefined();
            expect(preview.compileUniforms(0).uniforms).toMatchObject({
                added: 7, diffuse: [0, 1, 0], u_overlayUVTransform: [0, 0, 1]
            });
            expect(preview.getUniformData()).not.toHaveProperty('optional');
            const replacement = source();
            replacement.heightMap = buffer.heightMap;
            replacement.addUniform('optional', 2);
            planner['getSyntheticTerrainBuffer']('120', '12', replacement);
            expect(preview.compileUniforms(0).uniforms.optional).toBe(2);
            expect(preview.getUniformData()).not.toHaveProperty('added');
            expect(preview.getUniformData()).not.toHaveProperty('diffuse');
            expect(preview.getUniformData()).toHaveProperty('u_overlayUVTransform');
            planner['clearSourceReferences'](preview);
            planner['syntheticCache'].delete('120');
            planner['syntheticPool'].release(preview);
            const pooled = planner['getSyntheticTerrainBuffer']('123', '12', buffer);
            expect(pooled).toBe(preview);
            expect(pooled.compileUniforms(0).uniforms).not.toHaveProperty('optional');
            expect(pooled.getUniformData()).not.toHaveProperty('u_overlayUVTransform');
        } finally {
            cleanup();
        }
    });

    it('refreshes in-place vectors, matrices, expression pairs and large arrays', () => {
        const {planner, source, cleanup} = syntheticSetup();
        const buffer = source();
        const color = [1, 0, 0];
        const matrix = new Float32Array(9);
        const large = new Float32Array(32);
        const parser = new ExpressionParser({}, {zoom: 14});
        const expression = parser.evaluate(['+', 2, ['zoom']], {}, ExpressionMode.dynamic) as Expression;
        const pair: (Expression | number)[] = [1, 0];
        buffer.addUniform('diffuse', color);
        buffer.addUniform('u_normalMatrix', matrix);
        buffer.addUniform('pair', pair);
        try {
            const preview = planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            preview.compileUniforms(0);
            color[1] = 0.5;
            matrix[8] = 2;
            pair[0] = expression;
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            const compiled = preview.compileUniforms(0);
            expect(compiled.fromCache).toBe(false);
            expect(compiled.uniforms.diffuse).toEqual([1, 0.5, 0]);
            expect(compiled.uniforms.u_normalMatrix[8]).toBe(2);
            expect(compiled.uniforms.pair).toEqual([16, 0]);
            const resolve = vi.spyOn(expression, 'resolve').mockReturnValueOnce(18);
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            expect(preview.compileUniforms(0).uniforms.pair).toEqual([18, 0]);
            resolve.mockRestore();
            pair[0] = 4;
            pair[1] = 3;
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            expect(preview.compileUniforms(0).uniforms.pair).toBe(pair);
            buffer.addUniform('large', large);
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            preview.compileUniforms(0);
            large[31] = 9;
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            expect(preview.compileUniforms(0).uniforms.large[31]).toBe(9);
            expect(preview.compileUniforms(0).fromCache).toBe(true);
        } finally {
            cleanup();
        }
    });

    it('synchronizes render state, mutable texture macros, attribute replacements and heightmap transitions', () => {
        const {renderer, cache, planner, source, release, cleanup} = syntheticSetup();
        const buffer = source();
        const texture = new Texture(renderer.device, {data: new Uint8Array(4), width: 1, height: 1});
        buffer.addUniform('normalMap', texture);
        try {
            cache.set('12', buffer.heightMap);
            const preview = planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            const transform = preview.heightMapRef !== 'required' && preview.heightMapRef.transform;
            preview.resolveHeightMap();
            expect(preview.getHeightMap()).toBe(buffer.heightMap);
            preview.macroMask = 123;
            texture.width = 2;
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            expect(preview.macroMask).toBeUndefined();
            preview.macroMask = 123;
            buffer.alphaMode = 'mask';
            buffer.alphaCutoff = 0.4;
            buffer.fragmentTileClip = true;
            buffer.pass = 2;
            buffer.depth = true;
            buffer.blend = true;
            buffer.cullFace(1029);
            buffer.pointerEvents = true;
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            expect(preview).toMatchObject({
                alphaMode: 'mask', alphaCutoff: 0.4, fragmentTileClip: true,
                pass: 2, depth: true, blend: true, pointerEvents: true
            });
            expect(preview.cullFace()).toBe(1029);
            expect(preview.macroMask).toBeUndefined();
            expect(release).not.toHaveBeenCalled();
            const attribute = buffer.attributes.a_modelMatrix as Attribute;
            (attribute.data as Float32Array)[0] = 2;
            attribute.dirty = true;
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            expect(preview.attributes.a_modelMatrix).toBe(attribute);
            expect(release).not.toHaveBeenCalled();
            for (const name of ['a_modelMatrix', 'a_offset']) {
                preview.groups[0].vao = renderer.device.vaoManager.createVAO();
                buffer.attributes[name] = {...buffer.attributes[name]};
                planner['getSyntheticTerrainBuffer']('120', '12', buffer);
                expect(preview.groups[0].vao).toBeNull();
                expect(preview.attributes[name]).toBe(buffer.attributes[name]);
            }
            expect(release).toHaveBeenCalledTimes(2);
            buffer.heightMap = {...buffer.heightMap, data: new Float32Array(9).fill(5)};
            cache.set('12', buffer.heightMap);
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            preview.resolveHeightMap();
            expect(preview.getHeightMap()).toBe(buffer.heightMap);
            expect(preview.heightMapRef !== 'required' && preview.heightMapRef.transform).toBe(transform);
            buffer.heightMap = undefined;
            buffer.heightMapRef = {terrainTileKey: HeightMapTileCache.quadkeyToKey('12')};
            buffer.terrainCache = cache;
            planner['getSyntheticTerrainBuffer']('120', '12', buffer);
            expect(preview.getHeightMap()).toBe(cache.get('12'));
            planner['getSyntheticTerrainBuffer']('120', '1', buffer);
            expect(preview.heightMapRef).toMatchObject({
                terrainTileKey: HeightMapTileCache.quadkeyToKey('1'),
                geometryTileKey: HeightMapTileCache.quadkeyToKey('120')
            });
            expect(Array.from(transform)).toEqual([0, 0.5, 0.25]);
        } finally {
            texture.width = 1;
            cleanup();
        }
    });

    it('shares renderer-owned geometry across tiles and previews until explicit teardown', () => {
        const {renderer, cache} = setup();
        const resources = new ModelResourceCache(renderer.device);
        const preparation = new TerrainModelPreparation(renderer.device, renderer.terrainGrid);
        const factory = new ModelBufferFactory(resources);
        const planner = new TerrainFBOPlanner(cache, 4096, renderer.device,
            (buffer) => renderer.releaseSyntheticTerrainBuffer(buffer), renderer.terrainGrid);
        const remaining = new Set<GeometryBuffer>();
        const build = (id: string, showWireframe = true) => {
            const prepared = preparation.prepare({
                geometries: [], faces: [{geometryIndex: 0, material: 'terrain'}],
                materials: {terrain: {uHeightMap: 'heights'}},
                textures: {heights: {data: new Float32Array(9), width: 3, height: 3}}
            } as unknown as ModelData, true);
            resources.initModel(id, prepared.data, prepared.options);
            const bucket = factory.createModelBuffer(id, undefined, undefined, undefined, undefined, TerrainModelBuffer);
            factory.addPosition(bucket, 0, 0, 0);
            const buffer = bucket.get(0);
            buffer.finalize('Terrain');
            factory.configureStyle(buffer, {showWireframe, scaleByAltitude: false} as Parameters<ModelBufferFactory['configureStyle']>[1], 1, false);
            remaining.add(buffer);
            return buffer;
        };
        const grid = renderer.terrainGrid.get();
        const indexGPU = renderer.device.gl.createBuffer();
        const positionGPU = renderer.device.gl.createBuffer();
        const wireGPU = renderer.device.gl.createBuffer();
        renderer['buffers'].set(grid.indexDescriptor, indexGPU);
        renderer['buffers'].set(grid.positionAttr, positionGPU);
        const generateWireframe = vi.spyOn(GeometryBuffer, 'generateWireframeIndices');
        const deleted = vi.spyOn(renderer.device.gl, 'deleteBuffer');
        const drop = (buffer: GeometryBuffer) => {
            renderer.releaseGeometryBuffer(buffer);
            remaining.delete(buffer);
        };
        try {
            const disabled = build('disabled', false);
            expect(grid.indices).toHaveLength(1);
            expect(disabled.groups).toHaveLength(1);
            expect(generateWireframe).not.toHaveBeenCalled();
            drop(disabled);
            const a = build('a');
            const b = build('b');
            const instanceGPU = renderer.device.gl.createBuffer();
            renderer['buffers'].set(a.attributes.a_modelMatrix, instanceGPU);
            const vao = renderer.device.vaoManager.createVAO();
            a.groups[0].vao = vao;
            const deleteVAO = vi.spyOn(renderer.device.vaoManager, 'deleteVAO');
            const texture = a.getUniform('uHeightMap') as Texture;
            const destroyTexture = vi.spyOn(texture, 'destroy');
            renderer['buffers'].set(grid.wireframeDescriptor, wireGPU);
            expect(generateWireframe).toHaveBeenCalledTimes(1);
            expect(a.groups).toHaveLength(2);
            expect(b.groups).toHaveLength(2);
            const preview = planner['getSyntheticTerrainBuffer']('120', '12', b);
            const resolution = grid.resolution;
            const skirtVertexCount = resolution * 4;
            expect(grid.positionAttr.data.length).toBe(((resolution + 1) ** 2 + skirtVertexCount) * 2);
            expect(grid.indexDescriptor.length).toBe((resolution ** 2 + skirtVertexCount) * 6);
            for (const buffer of [a, b, preview]) {
                expect(buffer.attributes.a_position).toBe(grid.positionAttr);
                expect((buffer.groups[0] as ElementsDrawCmd).index).toBe(grid.indexDescriptor);
            }
            expect((a.groups[1] as ElementsDrawCmd).index).toBe(grid.wireframeDescriptor);
            expect((b.groups[1] as ElementsDrawCmd).index).toBe(grid.wireframeDescriptor);
            expect(a.attributes.a_modelMatrix).not.toBe(b.attributes.a_modelMatrix);
            expect(a.getUniform('uHeightMap')).not.toBe(b.getUniform('uHeightMap'));
            expect(grid.positionAttr.ref).toBe(Infinity);
            drop(a);
            expect(deleted.mock.calls.filter(([buffer]) => buffer === instanceGPU)).toHaveLength(1);
            expect(renderer['buffers'].has(a.attributes.a_modelMatrix)).toBe(false);
            expect(deleteVAO).toHaveBeenCalledWith(vao);
            expect(a.groups[0].vao).toBeNull();
            expect(destroyTexture).toHaveBeenCalledTimes(1);
            expect(grid.positionAttr.ref).toBe(Infinity);
            expect(renderer['buffers'].get(grid.indexDescriptor)).toBe(indexGPU);
            expect(renderer['buffers'].get(grid.positionAttr)).toBe(positionGPU);
            const c = build('c');
            expect(c.attributes.a_position).toBe(b.attributes.a_position);
            drop(c);
            planner.destroy();
            drop(b);
            expect(grid.positionAttr.ref).toBe(Infinity);
            expect(grid.indexDescriptor.ref).toBe(Infinity);
            expect(grid.wireframeDescriptor.ref).toBe(Infinity);
            const d = build('d');
            expect(d.attributes.a_position).toBe(grid.positionAttr);
            drop(d);
            for (const [descriptor, gpu] of [
                [grid.positionAttr, positionGPU], [grid.indexDescriptor, indexGPU], [grid.wireframeDescriptor, wireGPU]
            ] as const) {
                expect(renderer['buffers'].get(descriptor)).toBe(gpu);
                expect(deleted.mock.calls.filter(([buffer]) => buffer === gpu)).toHaveLength(0);
            }
            resources.destroy();
            renderer.destroy();
            renderer.terrainGrid.destroy(() => {
                throw new Error('Shared geometry was already destroyed');
            });
            for (const gpu of [indexGPU, positionGPU, wireGPU]) {
                expect(deleted.mock.calls.filter(([buffer]) => buffer === gpu)).toHaveLength(1);
            }
            expect(renderer['buffers'].has(grid.positionAttr)).toBe(false);
            expect(renderer['buffers'].has(grid.indexDescriptor)).toBe(false);
            expect(renderer['buffers'].has(grid.wireframeDescriptor)).toBe(false);
        } finally {
            generateWireframe.mockRestore();
            remaining.forEach((buffer) => renderer.releaseGeometryBuffer(buffer));
            planner.destroy();
            resources.destroy();
        }
    });

    it('tears down unused variants without creating lazy wireframes or deleting unuploaded buffers', () => {
        const {renderer} = setup();
        const uploaded = renderer.terrainGrid.get(16, false);
        const unuploaded = renderer.terrainGrid.get(32);
        const positionGPU = renderer.device.gl.createBuffer();
        const indexGPU = renderer.device.gl.createBuffer();
        renderer['buffers'].set(uploaded.positionAttr, positionGPU);
        renderer['buffers'].set(uploaded.indexDescriptor, indexGPU);
        const deleted = vi.spyOn(renderer.device.gl, 'deleteBuffer');
        const generateWireframe = vi.spyOn(GeometryBuffer, 'generateWireframeIndices');
        try {
            renderer.destroy();
            expect(generateWireframe).not.toHaveBeenCalled();
            expect(uploaded.indices).toHaveLength(1);
            expect(unuploaded.indices).toHaveLength(1);
            for (const gpu of [positionGPU, indexGPU]) {
                expect(deleted.mock.calls.filter(([buffer]) => buffer === gpu)).toHaveLength(1);
            }
            expect(deleted.mock.calls.some(([buffer]) => buffer === undefined)).toBe(false);
            expect(renderer['buffers'].has(uploaded.positionAttr)).toBe(false);
            expect(renderer['buffers'].has(uploaded.indexDescriptor)).toBe(false);
            renderer.terrainGrid.destroy(() => {
                throw new Error('Shared geometry was already destroyed');
            });
        } finally {
            generateWireframe.mockRestore();
        }
    });

    it('refreshes reused preview state and invalidates VAOs on source replacement with the same DEM', () => {
        const {renderer, cache} = setup();
        const release = vi.fn((buffer) => renderer.releaseSyntheticTerrainBuffer(buffer));
        const planner = new TerrainFBOPlanner(cache, 4096, renderer.device, release, renderer.terrainGrid);
        const source = () => {
            const b = new TerrainModelBuffer({position: [0, 0, 1, 0, 0, 1], size: 2, normal: false} as any);
            b.addInstance(0, 0, 0);
            b.finalize('Terrain');
            return b;
        };
        const a = source();
        const b = source();
        a.heightMap = b.heightMap = {data: new Float32Array(9), size: 3, tileSize: 256, min: 0, max: 0};
        try {
            a.addUniform('diffuse', [1, 0, 0]);
            const preview = planner['getSyntheticTerrainBuffer']('120', '12', a);
            const group = preview.groups[0];
            const vao = renderer.device.vaoManager.createVAO();
            group.vao = vao;
            a.addUniform('diffuse', [0, 1, 0]);
            a.depth = true;
            expect(planner['getSyntheticTerrainBuffer']('120', '12', a)).toBe(preview);
            expect(preview.getUniform('diffuse')).toEqual([0, 1, 0]);
            expect(preview.depth).toBe(true);
            expect(group.vao).toBe(vao);
            b.addUniform('diffuse', [0, 0, 1]);
            expect(planner['getSyntheticTerrainBuffer']('120', '12', b)).toBe(preview);
            expect(group.vao).toBeNull();
            expect(preview.attributes.a_modelMatrix).toBe(b.attributes.a_modelMatrix);
            expect(preview.getUniform('diffuse')).toEqual([0, 0, 1]);
        } finally {
            planner.destroy();
            renderer.releaseGeometryBuffer(a, '12');
            renderer.releaseGeometryBuffer(b, '12');
            renderer.destroy();
        }
    });

    it.each(['heightmap', 'mesh', 'partial', 'missing', 'generic'] as const)(
        'builds terrain-only fallback without replacing supplied geometry: %s', (kind) => {
            const {renderer} = setup();
            const builder = new FeatureBufferBuilder(renderer.device, null, 1, renderer.terrainGrid);
            const provider = new LocalProvider();
            const layer = new TileLayer({provider});
            layer.setStyle(new TerrainTileLayerStyle());
            const tile = new Tile('122', 'vector', true);
            tile.provider = provider;
            const feature = createHeightmapTerrainFeature(tile.x, tile.y, tile.z,
                {data: new Float32Array(9), padding: 0});
            const indices = new Uint16Array([0, 2, 1]);
            if (kind === 'mesh' || kind === 'partial') {
                feature.properties.vertices = new Uint16Array([0, 0, 32767, 0, 0, 32767]);
                if (kind === 'mesh') feature.properties.indices = indices;
            }
            if (kind === 'missing') delete feature.properties.heightMap;
            if (kind === 'generic') {
                layer.setStyle({
                    styleGroups: {model: [{type: 'Model', zIndex: 0,
                        model: {geometries: [], faces: [{geometryIndex: 0, material: 'terrain'}]}}]},
                    assign: () => 'model'
                } as unknown as LayerStyle);
            }
            tile.data = [layer.addFeature(feature)];
            const task = new FeatureBufferBuildTask({builder});
            let buffers: GeometryBuffer[] = [];
            try {
                const input = task.init({tile, displayLayer: new Layer(layer, new Layers())});
                while (task.exec(input)) {/* Drain task chunks. */}
                buffers = task.onDone(input).buffers;
                if (kind === 'heightmap' || kind === 'mesh') {
                    expect(buffers).toHaveLength(1);
                    expect(buffers[0]).toBeInstanceOf(TerrainModelBuffer);
                    expect(buffers[0].heightMap.data).toBe(feature.properties.heightMap);
                    if (kind === 'heightmap') {
                        expect(buffers[0].attributes.a_position).toBe(renderer.terrainGrid.get().positionAttr);
                    } else {
                        expect(buffers[0].index()).toBe(indices);
                        expect(buffers[0].attributes.a_position).not.toBe(renderer.terrainGrid.get().positionAttr);
                    }
                } else expect(buffers).toHaveLength(0);
            } finally {
                buffers.forEach((buffer) => renderer.releaseGeometryBuffer(buffer, tile.quadkey));
                builder.destroy();
                provider.clear();
                renderer.destroy();
            }
        }
    );
});

describe('Heightmap-only worker payload', () => {
    it('loads below-minimum placeholders as heightmaps with finite zero-altitude bounds', () => {
        const loader = Object.create(TerrainTileLoader.prototype) as TerrainTileLoader;
        Object.assign(loader, {min: 2});
        const success = vi.fn();
        loader.load(new Tile('1', 'vector', true), success);
        expect(success).toHaveBeenCalledTimes(1);
        const p = success.mock.calls[0][0].properties;
        expect(p.vertices).toBeUndefined();
        expect(p.indices).toBeUndefined();
        expect(p.normals).toBeUndefined();
        expect(p.heightMap).toHaveLength(9);
        expect(p.minAltitude).toBe(0);
        expect(p.maxAltitude).toBe(0);
        expect(p.useHeightMap).toBe(true);
    });

    it('records meshless worker time and transfer cost against the former RTIN pipeline on the same hill DEM', async () => {
        const bitmap = await createImageBitmap(await (await fetch(terrainFixtureUrl())).blob());
        const worker = new TerrainWorker.Worker({
            encoding: 'terrarium', heightScale: 1, heightOffset: 0, heightMapPadding: 1,
            generateHeightmapMesh: false
        });
        const builder = new RTINMeshBuilder(513, 2);
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        const baseline = () => {
            ctx.drawImage(bitmap, 0, 0);
            const decoded = decodeHeights(ctx.getImageData(0, 0, bitmap.width, bitmap.height), 'terrarium',
                'extrapolate', 1, 0);
            const heights = decoded.data;
            for (let i = 0; i < heights.length; i++) heights[i] = Math.max(-500, Math.min(9000, heights[i]));
            const mesh = builder.triangulate(heights, {
                maxError: 0.2, enableSkirts: true, maxEdgeDetails: false, vertexArrayType: Uint16Array
            });
            mesh.vertices = quantizeVertexData(mesh.vertices, mesh.vertexSize, false, 32767 / 512,
                (h) => (h + 500) * 32767 / 9500, heights) as typeof mesh.vertices;
            mesh.vertexSize = 2;
            for (const [i] of mesh.skirtToMainVertexMap) mesh.vertices[i * 2] |= 0x8000;
            const edges = computeEdgeIndices(mesh.vertices, 2, mesh.indices.constructor as typeof Uint16Array,
                32767, mesh.skirtToMainVertexMap);
            const arrays = [mesh.vertices, mesh.indices, ...Object.values(edges),
                extendHeightMapWithFullClamping(heights, 1), decoded.elevationTree];
            return {
                bytes: arrays.reduce((sum, array) => sum + array.byteLength, 0),
                vertices: mesh.vertices.length / 2,
                triangles: mesh.indices.length / 3
            };
        };
        try {
            baseline();
            worker.process(bitmap, 1, 1, 2);
            const before: number[] = [];
            const after: number[] = [];
            let old: ReturnType<typeof baseline>;
            let current: ReturnType<typeof worker.process>;
            for (let i = 0; i < 9; i++) {
                let start = performance.now();
                old = baseline();
                before.push(performance.now() - start);
                start = performance.now();
                current = worker.process(bitmap, 1, 1, 2);
                after.push(performance.now() - start);
            }
            const median = (times: number[]) => times.sort((a, b) => a - b)[times.length >> 1];
            const bytes = current.transfer.reduce((sum, buffer) => sum + buffer.byteLength, 0);
            expect(bytes).toBeLessThan(old.bytes);
            console.info('Terrain hill DEM 512x512, error=0.2, 9 warm samples (reconstructed legacy baseline):',
                JSON.stringify({beforeMs: median(before), afterMs: median(after),
                    beforeBytes: old.bytes, afterBytes: bytes,
                    rtinVertices: old.vertices, rtinTriangles: old.triangles,
                    gridVertices: 4481, gridTriangles: 8704}));
        } finally {
            bitmap.close();
        }
    });

    it('generates RTIN meshes by default and preserves clamped statistics, padding and flat bounds', async () => {
        const canvas = new OffscreenCanvas(16, 16);
        const ctx = canvas.getContext('2d');
        const image = ctx.createImageData(16, 16);
        for (let i = 0; i < image.data.length; i += 4) {
            image.data.set(i === 0 ? [0, 0, 0, 255] : [255, 255, 0, 255], i);
        }
        ctx.putImageData(image, 0, 0);
        const bitmap = await createImageBitmap(canvas);
        const worker = new TerrainWorker.Worker({
            encoding: 'terrarium', heightScale: 1, heightOffset: 0, heightMapPadding: 1
        });
        const triangulate = vi.spyOn(RTINMeshBuilder.prototype, 'triangulate');
        try {
            const {data, transfer} = worker.process(bitmap, 1, 1, 2);
            const p = data.properties;
            expect(triangulate).toHaveBeenCalledTimes(1);
            if (!p.vertices || !p.indices || !p.edgeIndices) {
                throw new Error('Image heightmap did not include its RTIN mesh');
            }
            expect(p.vertices.length).toBeGreaterThan(0);
            expect(p.indices.length).toBeGreaterThan(0);
            expect(p.normals).toBeUndefined();
            expect(p.heightMap).toHaveLength(19 * 19);
            expect(p.heightMapPadding).toBe(1);
            expect(p.size).toBe(2);
            expect(p.minAltitude).toBe(-500);
            expect(p.maxAltitude).toBe(9000);
            expect(p.minHeight).toBe(p.minAltitude);
            expect(p.maxHeight).toBe(p.maxAltitude);
            expect(new Set(transfer).size).toBe(transfer.length);
            expect(transfer).toContain(p.heightMap.buffer);
            expect(transfer).toContain(p.elevationTree.buffer);
            expect(transfer).toContain(p.vertices.buffer);
            expect(transfer).toContain(p.indices.buffer);
            for (const edge of Object.values(p.edgeIndices)) {
                expect(transfer).toContain(edge.buffer);
            }
            const tree = ElevationQuadTree.deserialize(p.elevationTree);
            expect(tree).toBeDefined();
            const flat = createHeightmapTerrainFeature(1, 1, 2, {data: new Float32Array(9), padding: 0});
            expect(flat.properties.vertices).toBeUndefined();
            expect(flat.properties.indices).toBeUndefined();
            expect(flat.properties.minAltitude).toBe(0);
            expect(flat.properties.maxAltitude).toBe(0);
            const mesh = worker.createMeshFromHeightMap({
                heightMap: new Float32Array(19 * 19), zoom: 2, centerLatitude: 0, error: 1
            });
            expect(triangulate).toHaveBeenCalledTimes(2);
            expect(mesh.data.vertices.length).toBeGreaterThan(0);
            expect(mesh.data.indices.length).toBeGreaterThan(0);
        } finally {
            triangulate.mockRestore();
            bitmap.close();
        }
    });

    it('keeps raster heightmaps meshless when generateHeightmapMesh is false', async () => {
        const canvas = new OffscreenCanvas(16, 16);
        const ctx = canvas.getContext('2d');
        const image = ctx.createImageData(16, 16);
        for (let i = 0; i < image.data.length; i += 4) {
            image.data.set(i === 0 ? [0, 0, 0, 255] : [255, 255, 0, 255], i);
        }
        ctx.putImageData(image, 0, 0);
        const bitmap = await createImageBitmap(canvas);
        const worker = new TerrainWorker.Worker({
            encoding: 'terrarium', heightScale: 1, heightOffset: 0, heightMapPadding: 1,
            generateHeightmapMesh: false
        });
        const triangulate = vi.spyOn(RTINMeshBuilder.prototype, 'triangulate');
        try {
            const {data, transfer} = worker.process(bitmap, 1, 1, 2);
            const p = data.properties;
            expect(triangulate).not.toHaveBeenCalled();
            expect(p.vertices).toBeUndefined();
            expect(p.indices).toBeUndefined();
            expect(p.edgeIndices).toBeUndefined();
            expect(p.heightMap).toHaveLength(19 * 19);
            expect(p.heightMapPadding).toBe(1);
            expect(p.minAltitude).toBe(-500);
            expect(p.maxAltitude).toBe(9000);
            expect(transfer).toHaveLength(2);
            expect(transfer).toContain(p.heightMap.buffer);
            expect(transfer).toContain(p.elevationTree.buffer);
        } finally {
            triangulate.mockRestore();
            bitmap.close();
        }
    });
});
