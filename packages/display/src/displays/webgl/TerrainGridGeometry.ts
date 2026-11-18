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
import {GeometryBuffer, ElementsDrawCmd, IndexData} from './buffer/GeometryBuffer';
import {Attribute} from './buffer/Attribute';

/**
 * Shared geometry owned by the renderer for its full lifetime.
 * Infinite refs keep tile eviction from releasing it; renderer teardown explicitly deletes GPU resources.
 *
 *  @internal
 *  @hidden
 */
export class TerrainGridGeometry {
    static readonly DEFAULT_RESOLUTION = 80;

    private entries = new Map<string, TerrainGridEntry>();

    get(resolution = TerrainGridGeometry.DEFAULT_RESOLUTION, skirt = true): TerrainGridEntry {
        const key = `${resolution}${skirt?'S':''}`;
        let entry = this.entries.get(key);
        if (entry) return entry;
        const edge = resolution + 1;
        const surfaceCount = edge * edge;
        const border: number[] = [];
        if (skirt) {
            for (let x = 0; x <= resolution; x++) border.push(x);
            for (let y = 1; y <= resolution; y++) border.push(y * edge + resolution);
            for (let x = resolution - 1; x >= 0; x--) border.push(resolution * edge + x);
            for (let y = resolution - 1; y > 0; y--) border.push(y * edge);
        }
        const position = new Uint16Array((surfaceCount + border.length) * 2);
        for (let y = 0; y < edge; y++) {
            for (let x = 0; x < edge; x++) {
                const i = (y * edge + x) * 2;
                position[i] = Math.round(x / resolution * 32767);
                position[i + 1] = Math.round(y / resolution * 32767);
            }
        }
        const indices = new (surfaceCount + border.length > 65536 ? Uint32Array : Uint16Array)(
            resolution * resolution * 6 + border.length * 6
        );

        let offset = 0;
        for (let y = 0; y < resolution; y++) {
            for (let x = 0; x < resolution; x++) {
                const a = y * edge + x;
                const b = a + 1;
                const c = a + edge;
                const d = c + 1;
                indices.set((x + y) & 1 ? [a, c, b, b, c, d] : [a, d, b, a, c, d], offset);
                offset += 6;
            }
        }
        for (let b = 0; b < border.length; b++) {
            const a = border[b];
            const next = (b + 1) % border.length;
            position[(surfaceCount + b) * 2] = position[a * 2] | 0x8000;
            position[(surfaceCount + b) * 2 + 1] = position[a * 2 + 1];
            indices.set([border[next], surfaceCount + next, a, a, surfaceCount + next, surfaceCount + b], offset);
            offset += 6;
        }
        const buffer = new GeometryBuffer(indices, 'Terrain');
        buffer.addAttribute('a_position', {data: position, size: 2, stride: 0});
        const positionAttr = buffer.attributes.a_position as Attribute;
        positionAttr.ref = Infinity;
        const indexDescriptor = (buffer.groups[0] as ElementsDrawCmd).index;
        indexDescriptor.ref = Infinity;
        entry = new TerrainGridEntry(positionAttr, indexDescriptor, resolution);
        this.entries.set(key, entry);
        return entry;
    }

    destroy(release: (entry: TerrainGridEntry) => void): void {
        for (const entry of this.entries.values()) release(entry);
        this.entries.clear();
    }
}

export class TerrainGridEntry {
    readonly bbox = [0, 0, 0, 32767, 32767, 0];
    private wireframe?: IndexData;

    constructor(
        readonly positionAttr: Attribute,
        readonly indexDescriptor: IndexData,
        readonly resolution: number
    ) {
    }

    get wireframeDescriptor(): IndexData {
        if (!this.wireframe) {
            const buffer = new GeometryBuffer(
                GeometryBuffer.generateWireframeIndices(this.indexDescriptor.data), 'Terrain'
            );
            this.wireframe = (buffer.groups[0] as ElementsDrawCmd).index;
            this.wireframe.ref = Infinity;
        }
        return this.wireframe;
    }

    get indices(): IndexData[] {
        return this.wireframe ? [this.indexDescriptor, this.wireframe] : [this.indexDescriptor];
    }
}
