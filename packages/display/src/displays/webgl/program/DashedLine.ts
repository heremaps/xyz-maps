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
import vertexShader from '../glsl/line_vertex.glsl';
// @ts-ignore
import fragmentShader from '../glsl/line_fragment.glsl';

import type {LineBuffer} from '../buffer/types/LineBuffer';
import Program, {ShaderMacroDefines} from './Program';
import {GLStates} from './GLStates';

import {GraphicsDevice} from '../device/GraphicsDevice';

const DASHED_LINE_MACRO = {
    DASH_ARRAY: 1 << 0,
    DASH_PATTERN: 1 << 1,
    DASH_TEXTURE: 1 << 2
} as const;

class DashedLineProgram extends Program<LineBuffer> {
    static getBufferMacroMask(buffer: LineBuffer) {
        const {uniforms} = buffer;
        let localMask = DASHED_LINE_MACRO.DASH_ARRAY;
        if (uniforms.u_dashPattern) {
            localMask |= DASHED_LINE_MACRO.DASH_PATTERN;
        }
        if (uniforms.u_dashTexture) {
            localMask |= DASHED_LINE_MACRO.DASH_TEXTURE;
        }
        return this.addLocalMacroMask(0, localMask);
    }

    static getMacrosFromMask(mask: number): ShaderMacroDefines {
        return this.addLocalMacroDefines(mask, DASHED_LINE_MACRO, super.getMacrosFromMask(mask));
    }

    name = 'DashedLine';

    glStates = new GLStates({
        blend: true,
        scissor: true,
        depth: true
    });

    constructor(device: GraphicsDevice, devicePixelRation: number, macros: ShaderMacroDefines = {}) {
        super(device, devicePixelRation, macros);

        this.mode = device.gl.TRIANGLES;
        this.vertexShaderSrc = vertexShader;
        this.fragmentShaderSrc = fragmentShader;
    }
}

export default DashedLineProgram;
