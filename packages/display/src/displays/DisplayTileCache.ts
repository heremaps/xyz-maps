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

import BasicTile from './BasicTile';

import {LRU} from '@here/xyz-maps-common';


abstract class DisplayTileCache<T extends BasicTile = BasicTile> {
    protected readonly tiles: LRU<T>;

    constructor(size: number) {
        this.tiles = new LRU(size);
    }

    abstract create(quadkey: string, layers: any[]): T

    setMaxSize(size: number) {
        this.tiles.setSize(size);
    }

    getMaxSize() {
        return this.tiles.max;
    }

    get(quadkey: string) {
        return this.tiles.get(quadkey);
    };

    peek(quadkey: string): T | undefined {
        return this.tiles._[quadkey]?.data;
    }

    forEach(fnc: (dTile: T) => void) {
        return this.tiles.forEach(fnc);
    };
}

export default DisplayTileCache;
