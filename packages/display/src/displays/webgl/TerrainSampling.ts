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

import type {TextureOptions} from './Texture';
import type {GraphicsDevice} from './device/GraphicsDevice';

// Set true to enable hardware bilinear filtering for terrain normals.
export const USE_HARDWARE_LINEAR_NORMAL_SAMPLING = false;

export function supportsHardwareLinearNormalSampling(device: GraphicsDevice): boolean {
    return USE_HARDWARE_LINEAR_NORMAL_SAMPLING &&
        !!device.extensions.getExtension('OES_texture_float_linear');
}

export function getTerrainHeightMapTextureOptions(device: GraphicsDevice): TextureOptions {
    if (!supportsHardwareLinearNormalSampling(device)) return {};

    return {
        // Keep terrain samples on level 0; the normal shader computes its own four offsets.
        mipMaps: false,
        minFilter: device.gl.LINEAR,
        magFilter: device.gl.LINEAR
    };
}
