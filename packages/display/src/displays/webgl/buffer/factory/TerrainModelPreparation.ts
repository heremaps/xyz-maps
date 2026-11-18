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
import type {GraphicsDevice} from '../../device/GraphicsDevice';
import type {ModelData} from '@here/xyz-maps-core';
import type {TerrainGridGeometry} from '../../TerrainGridGeometry';
import {getTerrainHeightMapTextureOptions} from '../../TerrainSampling';
import type {ModelPreparationOptions, ResourceModelData, ResourceModelGeometry} from './ModelResourceCache';

export class TerrainModelPreparation {
    private readonly options: ModelPreparationOptions;
    private gridGeometries?: ResourceModelGeometry[];

    constructor(device: GraphicsDevice, private terrainGrid: TerrainGridGeometry) {
        this.options = {textureOptions: {uHeightMap: getTerrainHeightMapTextureOptions(device)}};
    }

    prepare(data: ModelData, heightmapOnly: boolean): {data: ResourceModelData; options: ModelPreparationOptions} {
        if (heightmapOnly) {
            if (!this.gridGeometries) {
                const grid = this.terrainGrid.get();
                this.gridGeometries = [{
                    position: grid.positionAttr.data,
                    index: grid.indexDescriptor.data,
                    size: 2,
                    bbox: grid.bbox,
                    sharedGeometry: {
                        attributes: {
                            a_position: grid.positionAttr,
                            a_color: {value: [1, 1, 1, 1]},
                            a_tangent: {value: [1, 0, 0]}
                        },
                        index: grid.indexDescriptor,
                        get wireframeIndex() {
                            return grid.wireframeDescriptor;
                        }
                    }
                }];
            }

            data = {
                ...data,
                geometries: this.gridGeometries
            };
        }
        return {
            data,
            options: this.options
        };
    }
}
