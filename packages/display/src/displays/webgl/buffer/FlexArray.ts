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

import {isTypedArray, type TypedArray, type TypedArrayConstructor} from './glType';

export interface SimpleArray<T> {
    length: number;

    push(...value: T[]): number;
}

export class FlexArray implements SimpleArray<number> {
    size: number;
    data: TypedArray;
    length: number = 0;

    constructor(Array: TypedArrayConstructor | TypedArray, size: number = 128) {
        if (isTypedArray(Array)) {
            this.data = Array as TypedArray;
            this.length = this.size = this.data.length;
        } else {
            this.data = new (Array as TypedArrayConstructor)(this.size = size);
        }
    }

    get(index: number): number {
        return this.data[index];
    }

    set(data: ArrayLike<number> | number[], offset: number = 0) {
        if (!Number.isInteger(offset) || offset < 0) throw new RangeError('FlexArray offset must be a nonnegative integer.');
        const {length} = data;
        const end = offset + length;
        this.reserve(Math.max(0, end - this.length));
        this.data.set(data, offset);
        this.length = Math.max(this.length, end);
    }

    push(...args);
    push(value: number): number {
        const values = arguments.length;

        this.reserve(values);

        for (let a = 0; a < values; a++) {
            this.data[this.length++] = arguments[a];
        }
        return this.length;
    }

    reserve(size: number): TypedArray {
        const {data} = this;
        const free = this.size - this.length;
        const needed = size - free;
        if (needed > 0) {
            this.size += Math.max(needed, this.size);
            const Array = data.constructor as TypedArrayConstructor;
            this.data = new Array(this.size);
            if (this.length) {
                this.data.set(data);
            }
        }
        return this.data;
    }

    trim(): TypedArray {
        // return this.data = this.data.subarray(0,this.length);
        let {size, length} = this;
        if (size != length) {
            this.data = this.data.slice(0, length);
        }
        return this.data;
    }
}
