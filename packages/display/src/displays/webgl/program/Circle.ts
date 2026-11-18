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
import vertexShader from '../glsl/circle_vertex.glsl';
// @ts-ignore
import fragmentShader from '../glsl/circle_fragment.glsl';

import type {PointBuffer} from '../buffer/types/PointBuffer';
import Program, {ShaderMacroDefines} from './Program';
import {GLStates} from './GLStates';

import {GraphicsDevice} from '../device/GraphicsDevice';

class CircleProgram extends Program<PointBuffer> {
    name = 'Circle';

    glStates = new GLStates({
        scissor: false,
        blend: false,
        depth: true
    });

    constructor(device: GraphicsDevice, devicePixelRation: number, macros?: ShaderMacroDefines) {
        super(device, devicePixelRation, macros);

        this.mode = device.gl.TRIANGLES;
        this.vertexShaderSrc = vertexShader;
        this.fragmentShaderSrc = fragmentShader;
    }

    // pass(pass: string) {
    //     // circle using discard in shader is slow if used in combination with depth testing (DEPTH_WRITEMASK).
    //     // If we use alpha pass that is pre ordered by zIndex we can skip DEPTH_WRITEMASK -> faster.
    //     return pass == 'alpha';
    // }
}

export default CircleProgram;
