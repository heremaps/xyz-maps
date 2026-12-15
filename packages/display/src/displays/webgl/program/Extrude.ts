/*
 * Copyright (C) 2019-2022 HERE Europe B.V.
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

// @ts-ignore
import vertexShader from '../glsl/extrude_vertex.glsl';
// @ts-ignore
import fragmentShader from '../glsl/fill_fragment.glsl';

import type {ExtrudeBuffer} from '../buffer/types/ExtrudeBuffer';
import Program, {ShaderMacroDefines} from './Program';
import {GLStates} from './GLStates';

import {GraphicsDevice} from '../device/GraphicsDevice';
import {PASS} from '../RenderPass';
import {RenderTile} from '../RenderTile';

const EXTRUDE_MACRO = {
    SPECULAR: 1 << 0
} as const;

class ExtrudeProgram extends Program<ExtrudeBuffer> {
    static override readonly supportsFog = true;
    name = 'Extrude';

    glStates = new GLStates({
        scissor: false,
        blend: false,
        depth: true
    });

    static getBufferMacroMask(buffer: ExtrudeBuffer) {
        const sharedMask = super.getBufferMacroMask(buffer);
        const localMask = buffer.uniforms.specular ? EXTRUDE_MACRO.SPECULAR : 0;
        return this.addLocalMacroMask(sharedMask, localMask);
    }

    static getMacrosFromMask(mask: number): ShaderMacroDefines {
        return this.addLocalMacroDefines(mask, EXTRUDE_MACRO, super.getMacrosFromMask(mask));
    }

    constructor(device: GraphicsDevice, devicePixelRation: number, macros?: ShaderMacroDefines) {
        super(device, devicePixelRation, macros);

        this.mode = device.gl.TRIANGLES;
        this.vertexShaderSrc = vertexShader;
        this.fragmentShaderSrc = fragmentShader;
    }

    configureRenderState(renderItem: RenderTile, pass: PASS) {
        super.configureRenderState(renderItem, pass);
        // handle coplanar lines and polygons (stroke of extruded polygons)
        this.device.applyPolygonOffsetState(true, 1, 1);
    }

    draw(geoBuffer: ExtrudeBuffer) {
        super.draw(geoBuffer);
        this.device.applyPolygonOffsetState(false);
    }
}

export default ExtrudeProgram;
