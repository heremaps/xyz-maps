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
import {describe, expect, it} from 'vitest';
import Program, {
    getMacroBitCount,
    SHARED_MACRO,
    SHARED_MACRO_BITS
} from '../../../display/src/displays/webgl/program/Program';
import BoxProgram from '../../../display/src/displays/webgl/program/Box';
import DashedLineProgram from '../../../display/src/displays/webgl/program/DashedLine';
import ExtrudeProgram from '../../../display/src/displays/webgl/program/Extrude';
import ModelProgram, {MODEL_MACRO, MODEL_MACRO_BITS} from '../../../display/src/displays/webgl/program/Model';
import PolygonProgram from '../../../display/src/displays/webgl/program/Polygon';
import SphereProgram from '../../../display/src/displays/webgl/program/Sphere';
import TerrainProgram, {TERRAIN_MACRO} from '../../../display/src/displays/webgl/program/Terrain';
import type {BoxBuffer} from '../../../display/src/displays/webgl/buffer/types/BoxBuffer';
import type {ExtrudeBuffer} from '../../../display/src/displays/webgl/buffer/types/ExtrudeBuffer';
import type {LineBuffer} from '../../../display/src/displays/webgl/buffer/types/LineBuffer';
import type {ModelBuffer} from '../../../display/src/displays/webgl/buffer/types/ModelBuffer';
import type {PolygonBuffer} from '../../../display/src/displays/webgl/buffer/types/PolygonBuffer';
import type {TerrainModelBuffer} from '../../../display/src/displays/webgl/buffer/types/TerrainModelBuffer';
import type {GraphicsDevice} from '../../../display/src/displays/webgl/device/GraphicsDevice';

describe('Program-local shader macros', () => {
    it('keeps the composed terrain registry within the positive mask bit range', () => {
        const registries = [SHARED_MACRO, MODEL_MACRO, TERRAIN_MACRO];
        for (const registry of registries) {
            expect(new Set(Object.values(registry)).size).toBe(Object.keys(registry).length);
            for (const value of Object.values(registry)) {
                expect(value).toBeGreaterThan(0);
                expect(value & (value - 1)).toBe(0);
            }
        }
        expect(SHARED_MACRO_BITS + MODEL_MACRO_BITS + getMacroBitCount(TERRAIN_MACRO)).toBeLessThanOrEqual(31);
    });

    it('keeps shared macros in the low bits and resolves terrain occlusion from both masks', () => {
        const sharedMask = SHARED_MACRO.USE_HEIGHTMAP | SHARED_MACRO.TERRAIN_OCCLUSION;

        expect(Program.getMacrosFromMask(sharedMask)).toEqual({
            USE_HEIGHTMAP: SHARED_MACRO.USE_HEIGHTMAP,
            TERRAIN_OCCLUSION: SHARED_MACRO.TERRAIN_OCCLUSION
        });
        expect(Program.resolveMacroMask(sharedMask, 0) & SHARED_MACRO.TERRAIN_OCCLUSION).toBe(0);
        expect(
            Program.resolveMacroMask(sharedMask, SHARED_MACRO.TERRAIN_OCCLUSION) &
            SHARED_MACRO.TERRAIN_OCCLUSION
        ).toBe(SHARED_MACRO.TERRAIN_OCCLUSION);
    });

    it('decodes reused local bit positions using each program registry', () => {
        const box = {uniforms: {specular: [1, 1, 1]}} as unknown as BoxBuffer;
        const polygon = {uniforms: {specular: [1, 1, 1]}} as unknown as PolygonBuffer;
        const boxMask = BoxProgram.getBufferMacroMask(box);
        const polygonMask = PolygonProgram.getBufferMacroMask(polygon);

        expect(boxMask).toBe(polygonMask);
        expect(BoxProgram.getMacrosFromMask(boxMask)).toEqual({SPECULAR: 1});
        expect(PolygonProgram.getMacrosFromMask(polygonMask)).toEqual({SPECULAR: 1});

        const extrude = {uniforms: {specular: [1, 1, 1]}} as unknown as ExtrudeBuffer;
        const extrudeMask = ExtrudeProgram.getBufferMacroMask(extrude);
        expect(extrudeMask).toBe(boxMask);
        expect(ExtrudeProgram.getMacrosFromMask(extrudeMask)).toEqual({SPECULAR: 1});

        const line = {
            uniforms: {u_dashPattern: [1, 2], u_dashTexture: {}}
        } as unknown as LineBuffer;
        const lineMask = DashedLineProgram.getBufferMacroMask(line);
        expect(DashedLineProgram.getMacrosFromMask(lineMask)).toEqual({
            DASH_ARRAY: 1,
            DASH_PATTERN: 2,
            DASH_TEXTURE: 4
        });

        const gl = {STATIC_DRAW: 0x88e4, TRIANGLES: 0x0004};
        const sphere = new SphereProgram({gl} as unknown as GraphicsDevice, 1);
        expect(Reflect.get(sphere, 'macros')).toMatchObject({SPHERE: 1});
    });

    it('composes terrain macros after inherited model macros and gates normal filtering', () => {
        const model = {
            uniforms: {
                illumination: 1,
                normalMap: {width: 1},
                shininess: 0
            },
            fragmentTileClip: true,
            alphaMode: 'mask',
            heightMapRef: true
        } as unknown as ModelBuffer;
        expect(ModelProgram.getMacrosFromMask(ModelProgram.getBufferMacroMask(model))).toEqual({
            USE_HEIGHTMAP: SHARED_MACRO.USE_HEIGHTMAP,
            DIFFUSE: MODEL_MACRO.DIFFUSE,
            MODEL_ALPHA_MASK: MODEL_MACRO.MODEL_ALPHA_MASK,
            FRAGMENT_TILE_CLIP: MODEL_MACRO.FRAGMENT_TILE_CLIP
        });

        const terrain = {...model, heightMap: {}} as unknown as TerrainModelBuffer;
        const terrainMask = TerrainProgram.getBufferMacroMask(terrain);
        const terrainMacros = TerrainProgram.getMacrosFromMask(terrainMask);
        expect(terrainMacros).toMatchObject({
            DIFFUSE: MODEL_MACRO.DIFFUSE,
            TERRAIN_MODEL_HM: TERRAIN_MACRO.TERRAIN_MODEL_HM,
            OVERLAY_MAP: TERRAIN_MACRO.OVERLAY_MAP
        });
        expect(terrainMacros).not.toHaveProperty('USE_HEIGHTMAP');

        const previousLighting = TerrainProgram.terrainLightingInFragment;
        TerrainProgram.terrainLightingInFragment = true;
        try {
            const renderMask = TerrainProgram.getRenderMacroMask({
                resolution: [],
                capabilities: {linearFloatTextureFiltering: true},
                features: {}
            }, false);
            expect(TerrainProgram.getMacrosFromMask(renderMask)).toMatchObject({
                TERRAIN_NORMAL_LINEAR_FILTER: TERRAIN_MACRO.TERRAIN_NORMAL_LINEAR_FILTER,
                TERRAIN_LIGHTING_FRAGMENT: TERRAIN_MACRO.TERRAIN_LIGHTING_FRAGMENT
            });
            const noTerrainMacros = TerrainProgram.getMacrosFromMask(
                TerrainProgram.resolveMacroMask(0, renderMask)
            );
            expect(noTerrainMacros).not.toHaveProperty('TERRAIN_NORMAL_LINEAR_FILTER');
            expect(noTerrainMacros).not.toHaveProperty('TERRAIN_LIGHTING_FRAGMENT');
            expect(TerrainProgram.getMacrosFromMask(
                TerrainProgram.resolveMacroMask(terrainMask, renderMask)
            )).toMatchObject({
                TERRAIN_NORMAL_LINEAR_FILTER: TERRAIN_MACRO.TERRAIN_NORMAL_LINEAR_FILTER,
                TERRAIN_LIGHTING_FRAGMENT: TERRAIN_MACRO.TERRAIN_LIGHTING_FRAGMENT
            });
            const unsupportedMask = TerrainProgram.getRenderMacroMask({
                resolution: [],
                capabilities: {linearFloatTextureFiltering: false},
                features: {}
            }, false);
            expect(TerrainProgram.getMacrosFromMask(
                TerrainProgram.resolveMacroMask(terrainMask, unsupportedMask)
            )).not.toHaveProperty('TERRAIN_NORMAL_LINEAR_FILTER');
        } finally {
            TerrainProgram.terrainLightingInFragment = previousLighting;
        }
    });
});
