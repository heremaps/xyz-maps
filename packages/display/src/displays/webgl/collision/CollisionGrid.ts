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

export type BBox = {
    minX: number,
    maxX: number,
    minY: number,
    maxY: number
};

// boxes of the visible collision data in a uniform grid, a query only checks the boxes in the cells it overlaps
export class CollisionGrid {
    private static readonly CELL_SIZE = 64;
    // boxes that cover more cells are not stored in the grid cells
    private static readonly MAX_CELLS = 16;
    private all: BBox[] = [];
    private cells = new Map<number, BBox[]>();
    private large: BBox[] = [];
    // number of boxes that are in the grid
    private indexed = 0;

    private static cell(v: number) {
        return Math.max(-32768, Math.min(32767, Math.floor(v / CollisionGrid.CELL_SIZE)));
    }

    private static key(x: number, y: number) {
        return (x + 32768) * 65536 + y + 32768;
    }

    private static overlaps(a: BBox, b: BBox) {
        return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
    }

    private static hits(box: BBox, boxes: BBox[]) {
        for (const other of boxes) {
            if (CollisionGrid.overlaps(box, other)) {
                return true;
            }
        }
        return false;
    }

    add({boxes}: { boxes: BBox[] }) {
        for (const box of boxes) this.all.push(box);
    }

    private index() {
        const {all, cells} = this;
        for (; this.indexed < all.length; this.indexed++) {
            const box = all[this.indexed];
            const x0 = CollisionGrid.cell(box.minX);
            const x1 = CollisionGrid.cell(box.maxX);
            const y0 = CollisionGrid.cell(box.minY);
            const y1 = CollisionGrid.cell(box.maxY);
            if ((x1 - x0 + 1) * (y1 - y0 + 1) > CollisionGrid.MAX_CELLS) {
                this.large.push(box);
                continue;
            }
            for (let x = x0; x <= x1; x++) {
                for (let y = y0; y <= y1; y++) {
                    const key = CollisionGrid.key(x, y);
                    const cell = cells.get(key);
                    if (cell) cell.push(box); else cells.set(key, [box]);
                }
            }
        }
    }

    intersects({boxes}: { boxes: BBox[] }): boolean {
        this.index();
        for (const box of boxes) {
            const x0 = CollisionGrid.cell(box.minX);
            const x1 = CollisionGrid.cell(box.maxX);
            const y0 = CollisionGrid.cell(box.minY);
            const y1 = CollisionGrid.cell(box.maxY);
            if ((x1 - x0 + 1) * (y1 - y0 + 1) > CollisionGrid.MAX_CELLS) {
                if (CollisionGrid.hits(box, this.all)) {
                    return true;
                }
                continue;
            }
            if (CollisionGrid.hits(box, this.large)) {
                return true;
            }
            for (let x = x0; x <= x1; x++) {
                for (let y = y0; y <= y1; y++) {
                    const cell = this.cells.get(CollisionGrid.key(x, y));
                    if (cell && CollisionGrid.hits(box, cell)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }
}
