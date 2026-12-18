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
import {LocalProvider, TileLayer, webMercator} from '@here/xyz-maps-core';
import {mapInstances} from '../../../MapInstances';
import type Display from '../Display';
import type {CollisionData} from './CollisionHandler';

// draws the collision bounding boxes into the map
export class CollisionDebug {
    private layers: TileLayer[];
    private skipNextRefresh: boolean;
    private display: Display;

    constructor(display: Display) {
        this.display = display;
    }

    enable(enabled: boolean) {
        if (enabled) {
            if (!this.layers) {
                setTimeout(() => {
                    const map = mapInstances.find((map) => (map as any)._display == this.display);
                    this.layers = Array(2).fill(0).map(() => new TileLayer({
                        pointerEvents: false,
                        min: 2,
                        max: 28,
                        tileSize: 512,
                        provider: new LocalProvider({}),
                        adaptiveGrid: true,
                        style: {
                            zLayer: 1e5,
                            styleGroups: {
                                box: [{
                                    zIndex: 0, type: 'Rect', strokeWidth: 2,
                                    stroke: ({properties}) => properties.color,
                                    width: ({properties}) => properties.width,
                                    height: ({properties}) => properties.height,
                                    collide: true,
                                    altitude: true
                                }]
                            },
                            assign() {
                                return 'box';
                            }
                        }
                    }));
                    this.layers.forEach((layer) => {
                        map.addLayer(layer);
                        this.display.layers.get(layer).skipDbgGrid = true;
                    });
                }, 0);
            }
        } else if (this.layers) {
            this.layers.forEach((l) => l.getProvider().clear());
        }
    }

    // clears the boxes of the collision detection phase 2 every other update
    refresh() {
        if (this.skipNextRefresh = !this.skipNextRefresh) {
            this.layers[1].getProvider().clear();
        }
    }

    boxes(bbox: CollisionData, z: boolean | number, color?: string, worldSize?: number) {
        const map = mapInstances[mapInstances.length - 1];
        const phase1 = typeof z == 'number';

        for (let box of bbox.boxes) {
            let w = (box.maxX - box.minX) * .5;
            let h = (box.maxY - box.minY) * .5;
            const altitude = bbox.cz as number ?? 0;
            const coordinates = [0, 0, altitude];
            if (phase1) {
                // collision detection phase 1 (world-pixels)
                coordinates[0] = webMercator.x2lon(box.maxX - w, 1);
                coordinates[1] = webMercator.y2lat(box.maxY - h, 1);

                worldSize ||= 256 << z;
                w *= worldSize;
                h *= worldSize;
            } else {
                // collision detection phase 2 (projected screen-pixels), unprojected at the height the box was projected with
                const geo = map.pixelToGeo(box.minX + w, box.minY + h, altitude);
                coordinates[0] = geo.longitude;
                coordinates[1] = geo.latitude;

                color = z ? 'orange' : 'green';
            }

            this.layers[Number(!phase1)].addFeature({
                type: 'Feature',
                geometry: {type: 'Point', coordinates},
                properties: {color, width: w * 2, height: h * 2}
            });
        }
    }
}
