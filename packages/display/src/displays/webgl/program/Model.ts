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
import vertexShader from '../glsl/model_vertex.glsl';
// @ts-ignore
import fragmentShader from '../glsl/model_fragment.glsl';

import type {ModelBuffer} from '../buffer/types/ModelBuffer';
import Program, {getMacroBitCount, ShaderMacroDefines} from './Program';
import {GLStates} from './GLStates';

import {Texture} from '../Texture';
import {GraphicsDevice} from '../device/GraphicsDevice';

export const MODEL_MACRO = {
    DIFFUSE: 1 << 0,
    SPECULAR: 1 << 1,
    NORMAL_MAP: 1 << 2,
    SHININESS_MAP: 1 << 3,
    MODEL_ALPHA_MASK: 1 << 4,
    MODEL_ALPHA_BLEND: 1 << 5,
    OPACITY_MAP: 1 << 6,
    FRAGMENT_TILE_CLIP: 1 << 7
} as const;

// Terrain macros extend this local range in the same shader-program family.
export const MODEL_MACRO_BITS = getMacroBitCount(MODEL_MACRO);


class ModelProgram<Buffer extends ModelBuffer = ModelBuffer> extends Program<Buffer> {
    static override readonly supportsFog = true;
    name = 'Model';

    /**
     * Whether the specular highlights are driven by the buffer's own material uniforms.
     * Subclasses sourcing their material from the render state override this.
     */
    protected static usesBufferSpecular(buffer: ModelBuffer): boolean {
        return (buffer.uniforms.illumination as number ?? 2) > 1 &&
            (buffer.uniforms.shininess as number) > 0;
    }

    static getBufferMacroMask(buffer: ModelBuffer) {
        const {uniforms} = buffer;
        let localMask = 0;
        if (buffer.fragmentTileClip) {
            localMask |= MODEL_MACRO.FRAGMENT_TILE_CLIP;
        }
        if ((uniforms.illumination as number ?? 2) > 0) {
            localMask |= MODEL_MACRO.DIFFUSE;
        }
        if ((uniforms.normalMap as Texture).width > 1) {
            localMask |= MODEL_MACRO.NORMAL_MAP;
        }
        if (this.usesBufferSpecular(buffer)) {
            localMask |= MODEL_MACRO.SPECULAR;
            if (uniforms.shininessMap instanceof Texture) {
                localMask |= MODEL_MACRO.SHININESS_MAP;
            }
        }
        if (buffer.alphaMode === 'mask') {
            localMask |= MODEL_MACRO.MODEL_ALPHA_MASK;
        } else if (buffer.alphaMode === 'blend') {
            localMask |= MODEL_MACRO.MODEL_ALPHA_BLEND;
        }
        if (uniforms.opacityMap) {
            localMask |= MODEL_MACRO.OPACITY_MAP;
        }
        return this.addLocalMacroMask(super.getBufferMacroMask(buffer), localMask);
    }

    static getMacrosFromMask(mask: number): ShaderMacroDefines {
        return this.addLocalMacroDefines(mask, MODEL_MACRO, super.getMacrosFromMask(mask));
    }

    glStates = new GLStates({
        scissor: false,
        blend: false,
        depth: true
    });

    constructor(device: GraphicsDevice, devicePixelRation: number, macros?: ShaderMacroDefines) {
        super(device, devicePixelRation, macros);

        this.vertexShaderSrc = vertexShader;
        this.fragmentShaderSrc = fragmentShader;
    }

    draw(geoBuffer: Buffer, isPreview?: boolean) {
        if (isPreview) {
            this.device.applyPolygonOffsetState(true, 1, 1);
        }
        super.draw(geoBuffer);
    }
}

export default ModelProgram;
