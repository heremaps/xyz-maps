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

import {FlexArray} from '../FlexArray';
import type {LineRanges} from './ProjectedLine';

export type Cap = 'round' | 'butt' | 'square';
export type Join = 'round' | 'bevel' | 'miter' | 'none';

const CAP_JOIN_ROUND = 'round';
const CAP_BUTT = 'butt';
const CAP_SQUARE = 'square';
const JOIN_MITER = 'miter';
const JOIN_BEVEL = 'bevel';
const SCALE = 8191;


const inverseLength = (x: number, y: number) => {
    const lengthSq = x * x + y * y;
    return lengthSq > 0 ? 1 / Math.sqrt(lengthSq) : 1;
};

const normalize = (p: number[]) => {
    const scale = inverseLength(p[0], p[1]);
    if (scale !== 1) {
        p[0] *= scale;
        p[1] *= scale;
    }
    return p;
};

const sameEdge = (edge: number[], data: ArrayLike<number>, offset = 0) =>
    edge[0] === data[offset] && edge[1] === data[offset + 1];

function appendQuad2D(out: FlexArray, x1: number, y1: number, x2: number, y2: number): number {
    const start = out.length;
    const data = out.reserve(12);

    // Keep A, B, A / A, B, B in sync with the endpoint updates when extending the quad.
    data[start] = data[start + 4] = data[start + 6] = x1;
    data[start + 1] = data[start + 5] = data[start + 7] = y1;
    data[start + 2] = data[start + 8] = data[start + 10] = x2;
    data[start + 3] = data[start + 9] = data[start + 11] = y2;
    out.length = start + 12;
    return start;
}

function appendQuad3D(out: FlexArray, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number): void {
    const start = out.length;
    const data = out.reserve(18);

    data[start] = data[start + 6] = data[start + 9] = x1;
    data[start + 1] = data[start + 7] = data[start + 10] = y1;
    data[start + 2] = data[start + 8] = data[start + 11] = z1;
    data[start + 3] = data[start + 12] = data[start + 15] = x2;
    data[start + 4] = data[start + 13] = data[start + 16] = y2;
    data[start + 5] = data[start + 14] = data[start + 17] = z2;
    out.length = start + 18;
}

function appendTriangleAt(out: FlexArray, x: number, y: number, z: false | number): void {
    const start = out.length;
    if (z === false) {
        const data = out.reserve(6);
        data[start] = data[start + 2] = data[start + 4] = x;
        data[start + 1] = data[start + 3] = data[start + 5] = y;
        out.length = start + 6;
    } else {
        const data = out.reserve(9);
        data[start] = data[start + 3] = data[start + 6] = x;
        data[start + 1] = data[start + 4] = data[start + 7] = y;
        data[start + 2] = data[start + 5] = data[start + 8] = z;
        out.length = start + 9;
    }
}

function appendQuadNormals(
    out: FlexArray,
    p1Up: number[], p1Down: number[], p2Up: number[], p2Down: number[],
    nUp: number[], nDown: number[]
): number {
    const start = out.length;
    const data = out.reserve(24);

    // Same vertex order as appendQuad2D: 1up, 2down, 1down / 1up, 2up, 2down.
    data[start] = data[start + 12] = p1Up[0];
    data[start + 1] = data[start + 13] = p1Up[1];
    data[start + 4] = data[start + 20] = p2Down[0];
    data[start + 5] = data[start + 21] = p2Down[1];
    data[start + 8] = p1Down[0];
    data[start + 9] = p1Down[1];
    data[start + 16] = p2Up[0];
    data[start + 17] = p2Up[1];

    data[start + 2] = data[start + 14] = data[start + 18] = nUp[0];
    data[start + 3] = data[start + 15] = data[start + 19] = nUp[1];
    data[start + 6] = data[start + 10] = data[start + 22] = nDown[0];
    data[start + 7] = data[start + 11] = data[start + 23] = nDown[1];
    out.length = start + 24;
    return start;
}

function appendRoundNormals(out: FlexArray, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
    const start = out.length;
    const data = out.reserve(12);

    // The extrusion and antialiasing normals are the same at each vertex.
    data[start] = data[start + 2] = x1;
    data[start + 1] = data[start + 3] = y1;
    data[start + 4] = data[start + 6] = x2;
    data[start + 5] = data[start + 7] = y2;
    data[start + 8] = data[start + 10] = x3;
    data[start + 9] = data[start + 11] = y3;
    out.length = start + 12;
}

function appendTriangleNormals(
    out: FlexArray,
    x1: number, y1: number, ax1: number, ay1: number,
    x2: number, y2: number, ax2: number, ay2: number,
    x3: number, y3: number, ax3: number, ay3: number
): void {
    const start = out.length;
    const data = out.reserve(12);
    data[start] = x1;
    data[start + 1] = y1;
    data[start + 2] = ax1;
    data[start + 3] = ay1;
    data[start + 4] = x2;
    data[start + 5] = y2;
    data[start + 6] = ax2;
    data[start + 7] = ay2;
    data[start + 8] = x3;
    data[start + 9] = y3;
    data[start + 10] = ax3;
    data[start + 11] = ay3;
    out.length = start + 12;
}

function appendFallbackJoinNormals(out: FlexArray, first: number[], second: number[], anX: number, anY: number): void {
    const start = out.length;
    const data = out.reserve(12);
    data[start] = data[start + 1] = data[start + 2] = data[start + 3] = 0;
    data[start + 4] = first[0];
    data[start + 5] = first[1];
    data[start + 6] = data[start + 10] = anX;
    data[start + 7] = data[start + 11] = anY;
    data[start + 8] = second[0];
    data[start + 9] = second[1];
    out.length = start + 12;
}

function appendTriangleDistance(out: FlexArray, distance: number): void {
    const start = out.length;
    const data = out.reserve(3);
    data[start] = data[start + 1] = data[start + 2] = distance;
    out.length = start + 3;
}

function appendQuadDistances(out: FlexArray, from: number, to: number): void {
    const start = out.length;
    const data = out.reserve(6);
    data[start] = data[start + 2] = data[start + 3] = from;
    data[start + 1] = data[start + 4] = data[start + 5] = to;
    out.length = start + 6;
}

const addCap = (cap: Cap, x: number, y: number, z: false | number, nx: number, ny: number, vertex: FlexArray, normal: FlexArray, dir = 1) => {
    if (cap == CAP_JOIN_ROUND) {
        appendTriangleAt(vertex, x, y, z);

        nx *= Math.SQRT2 * dir;
        ny *= Math.SQRT2 * dir;

        appendRoundNormals(normal,
            nx << 1 | 0, ny << 1 | 1, // p1.1
            nx << 1 | 1, ny << 1 | 0, // p1.2
            ny << 1 | 1, nx << 1 | 1 // p1.0
        );
    } else if (cap == CAP_SQUARE) {
        // -----------
        // | \       |
        // |   \     |
        // |     \   |
        // |       \ |
        // -----------
        if (z === false) {
            appendQuad2D(vertex, x, y, x, y);
        } else {
            appendQuad3D(vertex, x, y, z, x, y, z);
        }


        let sqNx = ny - nx;
        let sqNy = nx + ny;

        appendTriangleNormals(normal,
            nx << 1 | 0, ny << 1 | 1, 0, 0, // p1.2
            sqNy << 1 | 1, sqNx << 1 | 0, 0, 0, // p1.0
            nx << 1 | 1, ny << 1 | 0, 0, 0 // p1.1
        );
        appendTriangleNormals(normal,
            sqNx << 1 | 1, sqNy << 1 | 1, nx << 1 | 1, ny << 1 | 1, // p1.0
            sqNy << 1 | 1, sqNx << 1 | 0, nx << 1 | 1, ny << 1 | 1, // p1.0
            nx << 1 | 0, ny << 1 | 1, 0, 0 // p1.2
        );
    }
};


// const alignJoin = (normal, vertex) => {
//     // if (z1 != z2 && join == JOIN_BEVEL) {
//     console.log('first', first, 'last', last, c, 'prevLeft', prevLeft, z1, z2, z3);
//
//     debugger;
//     if (prevLeft) {
//         const _p1Down = [(prevEx + 2 * nx) << 1 | 1, (prevEy - 2 * ny) << 1 | 1];
//
//         normal.push(
//             prevEx << 1 | 1, prevEy << 1 | 1, nx << 1 | 1, ny << 1 | 1,
//             p1Down[0], p1Down[1], nx << 1 | 0, ny << 1 | 0,
//             _p1Down[0], _p1Down[1], nx << 1 | 0, ny << 1 | 0
//         );
//         p1Down = _p1Down;
//     } else {
//         const _p1Up = [(prevEx + 2 * nx) << 1 | 0, (prevEy - 2 * ny) << 1 | 0];
//         normal.push(
//             prevEx << 1 | 0, prevEy << 1 | 0, nx << 1 | 0, ny << 1 | 0,
//             p1Up[0], p1Up[1], nx << 1 | 1, ny << 1 | 1,
//             _p1Up[0], _p1Up[1], nx << 1 | 1, ny << 1 | 1
//         );
//         p1Up = _p1Up;
//     }
//     vertex.push(prevX2, prevY2, prevZ2, prevX2, prevY2, prevZ2, prevX2, prevY2, prevZ2);
// };


const addLineString = (
    vertex: FlexArray,
    normal: FlexArray,
    coordinates: Float32Array,
    lengthToSegments: Float32Array,
    vLength: number,
    dimensions: number,
    height: boolean | number,
    tileSize: number,
    removeTileBounds: boolean,
    cap: Cap,
    join: Join,
    strokeWidth: number,
    ranges: LineRanges,
    lengthToVertex?: FlexArray | false,
    isRing?: boolean,
    offset?: number,
    relStart = 0,
    relStop = 0
): number => {
    strokeWidth *= .5;

    const includeHeight = !!height;
    if (height === true && dimensions == 2) {
        height = 0;
    }

    const totalLineLength = lengthToSegments[vLength / dimensions - 1];
    let absStart = relStart * totalLineLength;
    let absStop = relStop * totalLineLength;

    if (relStart || relStop) {
        // can't be a ring anymore...
        isRing = false;
    }

    if (absStart && absStop && relStop < relStart) {
        const flip = absStart;
        absStart = absStop;
        absStop = flip;
    }
    if (offset) {
        cap = CAP_BUTT;
        // line offset currently only works with none or meter joins
        if (join != 'none') {
            join = JOIN_MITER;
        }
    }

    if (height) {
        cap = CAP_BUTT;
        join = 'none';
    }

    if (lengthToVertex) {
        cap = 'butt';
        join = 'miter';
    }

    const {offsets} = ranges;
    for (let i = 0; i < ranges.length; i += 2) {
        const start = isRing ? offsets[i] - dimensions : offsets[i];
        addSegments(vertex, dimensions, normal, coordinates, includeHeight,
            height, lengthToSegments, vLength, start, offsets[i + 1],
            tileSize, removeTileBounds, cap, cap, join, strokeWidth, lengthToVertex || undefined, absStart, absStop, offset, isRing
        );
    }

    return vertex.length;
};

const addSegments = (
    vertex: FlexArray,
    dimensions: number,
    normal: FlexArray,
    coordinates: Float32Array,
    includeHeight: boolean,
    height: boolean | number,
    lengthToSegments: Float32Array,
    totalLineCoords: number,
    start: number,
    end: number,
    tileSize: number,
    removeTileBounds: boolean,
    capStart: Cap,
    capStop: Cap,
    join: Join,
    strokeWidth: number,
    lengthToVertex: FlexArray | undefined,
    absStart?: number,
    absStop?: number,
    offset?: number,
    isRing?: boolean
) => {
    let i0 = start;
    let lengthSoFar = 0;

    if (start < 0) {
        // handle rings
        i0 = totalLineCoords - dimensions + start;
    } else {
        lengthSoFar = lengthToSegments[i0 / dimensions];
    }

    let x1 = coordinates[i0];
    let y1 = coordinates[i0 + 1];
    let z1 = height === true ? coordinates[i0 + 2] : <number>height;

    let vLength = end;
    let prevNUp;
    let prevNDown;
    let curJoin;
    let x2;
    let y2;
    let z2;
    let dx;
    let dy;
    let nx;
    let ny;
    let ex;
    let ey;
    let prevEx;
    let prevEy;
    let nUp;
    let p1Up;
    let p2Up;
    let nDown;
    let p1Down;
    let p2Down;
    let prevBisectorExceeds;
    let prevLeft;
    let prevCollinear = false;
    const omitStraightJoins = !includeHeight && (join === CAP_JOIN_ROUND || join === JOIN_BEVEL);
    const mergeStraightQuads = omitStraightJoins && !lengthToVertex && !offset &&
        !isRing && !removeTileBounds && !absStart && !absStop;
    let quadPosition = -1;
    let quadNormal = -1;
    // Reuse the join's lookahead normal for the next segment in 2D.
    const reuseNormal = !includeHeight;
    const needsLookahead = reuseNormal || join !== 'none';
    let lookaheadEndIndex = -1;
    let nextNx = 0;
    let nextNy = 0;
    let first = null;
    let prevX2 = null;
    let prevY2 = null;
    let prevZ2 = null;

    if (absStop && absStop < lengthSoFar) {
        // we can skip because of absolute stop.
        return lengthSoFar;
    }

    // skip first segment for ring geometries
    let skipSegment = isRing;


    for (let c = start + dimensions; c < vLength; c += dimensions) {
        let last = !isRing && c == vLength - dimensions;
        // console.log(c,'last?',last);

        let bisectorExceeds = false;
        let left;
        let collinear = false;

        x2 = coordinates[c];
        y2 = coordinates[c + 1];
        z2 = height === true ? coordinates[c + 2] : <number>height;

        curJoin = join;

        dx = x1 - x2;
        dy = y1 - y2;
        if (lookaheadEndIndex === c) {
            nx = nextNx;
            ny = nextNy;
        } else {
            const scale = inverseLength(dx, dy);
            nx = dy * scale;
            ny = dx * scale;
        }

        first = first == null;

        const prevLengthSoFar = lengthSoFar;
        lengthSoFar = lengthToSegments[c / dimensions];
        // const totalSegmentLength = // Math.sqrt(dx*dx+dy*dy);
        const totalSegmentLength = lengthSoFar - prevLengthSoFar;

        length = totalSegmentLength;

        if (
            removeTileBounds && (
                y1 == y2 && (y1 <= 0 || y1 >= tileSize) ||
                x1 == x2 && (x1 <= 0 || x1 >= tileSize)
            )) {
            skipSegment = true;
        }

        if (absStop) {
            if (absStop < lengthSoFar) {
                if (absStop >= prevLengthSoFar) {
                    const relStopSegment = (absStop - prevLengthSoFar) / totalSegmentLength;

                    x2 = x1 - dx * relStopSegment;
                    y2 = y1 - dy * relStopSegment;
                    z2 = z1;

                    length *= relStopSegment;

                    // if (offset) {
                    //     // optimize if relative stop position is located in dead section of offset line..
                    //     // ..and line would run in opposite direction
                    //     const relStartSegment = (absStart - prevLengthSoFar) / totalSegmentLength;
                    //     // start is not on same segment
                    //     if (relStartSegment < 0) {
                    //         if (prevLeft) {
                    //             if (length + offset < 0) return prevLengthSoFar;
                    //         } else {
                    //             if (length + offset > 0) return prevLengthSoFar;
                    //         }
                    //     }
                    // }

                    last = true;
                    // we can skip the following coordinates
                    vLength = 0;
                }
            }
        }


        if (absStart) {
            if (absStart < lengthSoFar) {
                if (absStart >= prevLengthSoFar) {
                    const relStartSegment = (absStart - prevLengthSoFar) / totalSegmentLength;
                    x1 = x1 - dx * relStartSegment;
                    y1 = y1 - dy * relStartSegment;
                    length *= (1 - relStartSegment);
                    first = true;
                }
            } else {
                x1 = x2;
                y1 = y2;
                z1 = z2;
                continue;
            }
        }


        if (first && last) {
            // single segment line -> we can skip joins
            join = 'none';
        }

        //          p1.1                        p2.1
        //         / *---------------------------* \
        //       /   ^             ^             |   \
        //      /    |n1           |n            |     \
        //     /     |             |             |      \
        // p1.0 --- p1 ------------------------- p2 --- p2.0
        //     \     |                           |     /
        //      \    |n2                         |    /
        //       \   v                           |   /
        //         \ *---------------------------* /
        //          p1.2                        p2.2


        if (!last && needsLookahead) {
            const j = c + dimensions < totalLineCoords ? c + dimensions : dimensions;
            const nextDx = x2 - coordinates[j];
            const nextDy = y2 - coordinates[j + 1];
            const scale = inverseLength(nextDx, nextDy);
            nextNx = nextDy * scale;
            nextNy = nextDx * scale;
            if (reuseNormal) {
                // The lookahead normally becomes the next segment, except at the ring wrap.
                lookaheadEndIndex = j;
            }

            ex = nextNx + nx;
            ey = -nextNy - ny;

            const turn = dx * nextDy - dy * nextDx;
            left = turn < 0;
            collinear = omitStraightJoins && turn === 0;
            // left = -nx * nextDx + ny * nextDy <0;

            // dot product
            const bisectorLength = 1 / (ex * nx - ey * ny);

            if (bisectorLength == Infinity) {
                // parallel
                bisectorExceeds = true;
                ex = 2;
                ey = 2;
            } else {
                // >2 -> >90deg
                // bisectorExceeds = bisectorLength > 2;
                bisectorExceeds = lengthToVertex
                    ? true // prevent dasharray distortion
                    : bisectorLength > 3;
                // if angle is to sharp and bisector length goes to infinity we cut the cone
                // // bisectorLength > 10 behaves exactly like canvas2d..
                // // ..but we cut earlier to prevent "cone explosion"
                if (join == JOIN_MITER) {
                    if (bisectorExceeds) {
                        curJoin = JOIN_BEVEL;
                    }
                }
                // if (bisectorLength > 2) {
                if (bisectorLength > 2) {
                    const scale = inverseLength(ex, ey);
                    ex = ex * scale * 2;
                    ey = ey * scale * 2;
                } else {
                    ex *= bisectorLength;
                    ey *= bisectorLength;
                }
            }
            ex *= -SCALE;
            ey *= -SCALE;
        }

        const unitNx = nx;
        const unitNy = ny;
        nx *= SCALE;
        ny *= SCALE;

        nUp = [-nx << 1 | 1, ny << 1 | 1];
        nDown = [nUp[0] ^ 1, nUp[1] ^ 1];

        p1Down = nDown;
        p2Down = nDown;
        p1Up = nUp;
        p2Up = nUp;

        // nUp = [-nx << 1 | 0, ny << 1 | 1];
        // nDown = [nUp[0], nUp[1] ^ 1];
        // p1Down = [-nx << 1 | 0, nDown[1]];
        // p2Down = [-nx << 1 | 1, nDown[1]];
        // p1Up = [-nx << 1 | 0, nUp[1]];
        // p2Up = [-nx << 1 | 1, nUp[1]];

        if (!skipSegment) {
            let skipJoin = false;
            if (join != 'none') {
                if (!last && curJoin == JOIN_MITER && vLength > 2 * dimensions /** 4**/) {
                    p2Down = [ex << 1 | 0, ey << 1 | 0];
                    p2Up = [ex << 1 | 1, ey << 1 | 1];
                }

                if (!first && !prevBisectorExceeds) {
                    if (prevLeft) {
                        p1Up = [prevEx << 1 | 1, prevEy << 1 | 1];
                        if (join == JOIN_MITER) {
                            p1Down = [prevEx << 1 | 0, prevEy << 1 | 0]; // miter
                        }
                    } else {
                        p1Down = [prevEx << 1 | 0, prevEy << 1 | 0];
                        if (join == JOIN_MITER) {
                            p1Up = [prevEx << 1 | 1, prevEy << 1 | 1]; // miter
                        }
                    }
                }


                if (!bisectorExceeds && !last) {
                    if (join != JOIN_MITER) {
                        let aEx = strokeWidth * ex / -SCALE;
                        let aEy = strokeWidth * ey / -SCALE;

                        if (left) {
                            aEx *= -1;
                            aEy *= -1;
                        }

                        let s = unitNy * aEx + unitNx * aEy;

                        if (length < s) {
                            bisectorExceeds = true;
                        } else if (left) {
                            p2Up = [ex << 1 | 1, ey << 1 | 1];
                        } else {
                            p2Down = [ex << 1 | 0, ey << 1 | 0];
                        }
                    }
                }


                // if (hasZ && join == JOIN_BEVEL) {
                // if (!bisectorExceeds && z1 != z2 && join == JOIN_BEVEL && !last ) {
                //     if (left) {
                //         const _p2Down = [(ex + 2 * nx) << 1 | 1, (ey - 2 * ny) << 1 | 1];
                //         // const _p2Up = [(ex + 2 * nx) << 1 | 0, (ey - 2 * ny) << 1 | 0];
                //         normal.push(
                //             p2Down[0], p2Down[1], 0, 0,
                //             p2Up[0], p2Up[1], 0, 0,
                //             _p2Down[0], _p2Down[1], 0, 0
                //         );
                //         p2Down = _p2Down;
                //     } else {
                //         const _p2Up = [(ex + 2 * nx) << 1 | 0, (ey - 2 * ny) << 1 | 0];
                //         // const _p2Up = [(ex + 2 * nx) << 1 | 0, (ey - 2 * ny) << 1 | 0];
                //         normal.push(
                //             p2Down[0], p2Down[1], 0, 0,
                //             p2Up[0], p2Up[1], 0, 0,
                //             _p2Up[0], _p2Up[1], 0, 0
                //         );
                //         p2Up = _p2Up;
                //     }
                //     vertex.push(x2, y2, z2, x2, y2, z2, x2, y2, z2);
                // }

                // There is no gap to fill when straight segments meet at the same edges.
                skipJoin = !first && prevCollinear && !prevBisectorExceeds &&
                    nUp[0] === prevNUp[0] && nUp[1] === prevNUp[1];
                if ((!first || last) && lengthSoFar && !skipJoin) {
                    if (join == CAP_JOIN_ROUND) {
                        if (prevLeft) {
                            // Cone
                            // 1---2
                            //  \ /
                            //   3
                            appendRoundNormals(normal,
                                prevNDown[0], prevNDown[1],
                                p1Down[0], p1Down[1],
                                prevEx << 1 | 0, prevEy << 1 | 0
                            );
                        } else {
                            // Cone
                            //   1
                            //  / \
                            // 3---2
                            appendRoundNormals(normal,
                                prevEx << 1 | 1, prevEy << 1 | 1,
                                p1Up[0], p1Up[1],
                                prevNUp[0], prevNUp[1]
                            );
                        }

                        appendTriangleAt(vertex, prevX2, prevY2, includeHeight && prevZ2);
                        if (lengthToVertex !== undefined) {
                            appendTriangleDistance(lengthToVertex, prevLengthSoFar);
                        }
                    }

                    if (!first) {
                        if (!prevBisectorExceeds) {
                            if (join != JOIN_MITER) {
                                let an = normalize([prevEx, prevEy]); // alias normal
                                an[0] *= SCALE;
                                an[1] *= SCALE;

                                if (prevLeft) {
                                    //   1
                                    //  / \
                                    // 3---2
                                    if (join == JOIN_BEVEL) {
                                        // allow antialias for bevel join
                                        appendTriangleNormals(normal,
                                            prevEx << 1 | 1, prevEy << 1 | 1, an[0] << 1 | 1, an[1] << 1 | 1,
                                            p1Down[0], p1Down[1], an[0] << 1 | 0, an[1] << 1 | 0,
                                            prevNDown[0], prevNDown[1], an[0] << 1 | 0, an[1] << 1 | 0
                                        );
                                    } else {
                                        appendTriangleNormals(normal,
                                            prevEx << 1 | 1, prevEy << 1 | 1, an[0] << 1 | 1, an[1] << 1 | 1,
                                            p1Down[0], p1Down[1], p1Down[0], p1Down[1],
                                            prevNDown[0], prevNDown[1], prevNDown[0], prevNDown[1]
                                        );
                                    }
                                } else {
                                    // 3---1
                                    //  \ /
                                    //   2
                                    if (join == JOIN_BEVEL) {
                                        // allow antialias for bevel join
                                        appendTriangleNormals(normal,
                                            p1Up[0], p1Up[1], an[0] << 1 | 1, an[1] << 1 | 1,
                                            prevEx << 1 | 0, prevEy << 1 | 0, an[0] << 1 | 0, an[1] << 1 | 0,
                                            prevNUp[0], prevNUp[1], an[0] << 1 | 1, an[1] << 1 | 1
                                        );
                                    } else {
                                        appendTriangleNormals(normal,
                                            p1Up[0], p1Up[1], p1Up[0], p1Up[1],
                                            prevEx << 1 | 0, prevEy << 1 | 0, an[0] << 1 | 0, an[1] << 1 | 0,
                                            prevNUp[0], prevNUp[1], prevNUp[0], prevNUp[1]
                                        );
                                    }
                                }

                                appendTriangleAt(vertex, prevX2, prevY2, includeHeight && prevZ2);
                                if (lengthToVertex !== undefined) {
                                    appendTriangleDistance(lengthToVertex, prevLengthSoFar);
                                }

                                // if (hasZ && join == JOIN_BEVEL) {
                                // if (z1 != z2 && join == JOIN_BEVEL) {
                                //     // console.log('first', first, 'last', last, c, 'prevLeft', prevLeft, z1, z2, z3);
                                //     if (prevLeft) {
                                //         const _p1Down = [(prevEx + 2 * nx) << 1 | 1, (prevEy - 2 * ny) << 1 | 1];
                                //         normal.push(
                                //             prevEx << 1 | 1, prevEy << 1 | 1, nx << 1 | 1, ny << 1 | 1,
                                //             p1Down[0], p1Down[1], nx << 1 | 0, ny << 1 | 0,
                                //             _p1Down[0], _p1Down[1], nx << 1 | 0, ny << 1 | 0
                                //         );
                                //         p1Down = _p1Down;
                                //     } else {
                                //         const _p1Up = [(prevEx + 2 * nx) << 1 | 0, (prevEy - 2 * ny) << 1 | 0];
                                //         normal.push(
                                //             prevEx << 1 | 0, prevEy << 1 | 0, nx << 1 | 0, ny << 1 | 0,
                                //             p1Up[0], p1Up[1], nx << 1 | 1, ny << 1 | 1,
                                //             _p1Up[0], _p1Up[1], nx << 1 | 1, ny << 1 | 1
                                //         );
                                //         p1Up = _p1Up;
                                //     }
                                //     vertex.push(prevX2, prevY2, prevZ2, prevX2, prevY2, prevZ2, prevX2, prevY2, prevZ2);
                                // }
                                // if (hasZ && join == JOIN_BEVEL) {
                                //     console.log(c,'prevLeft',prevLeft, z1, z2 ,z3);
                                //     if (prevLeft) {
                                //         const _p1Down = [(prevEx + 2 * nx) << 1 | 1, (prevEy - 2 * ny) << 1 | 1];
                                //
                                //         normal.push(
                                //             prevEx << 1 | 1, prevEy << 1 | 1, an[0] << 1 | 1, an[1] << 1 | 1,
                                //             p1Down[0], p1Down[1], an[0] << 1 | 0, an[1] << 1 | 0,
                                //             _p1Down[0], _p1Down[1], an[0] << 1 | 0, an[1] << 1 | 0
                                //         );
                                //         p1Down = _p1Down;
                                //     } else {
                                //         const _p1Up = [(prevEx + 2 * nx) << 1 | 0, (prevEy - 2 * ny) << 1 | 0];
                                //         normal.push(
                                //             prevEx << 1 | 0, prevEy << 1 | 0, an[0] << 1 | 0, an[1] << 1 | 0,
                                //             p1Up[0], p1Up[1], an[0] << 1 | 1, an[1] << 1 | 1,
                                //             _p1Up[0], _p1Up[1], an[0] << 1 | 1, an[1] << 1 | 1
                                //         );
                                //         p1Up = _p1Up;
                                //     }
                                //     vertex.push(prevX2, prevY2, prevZ2, prevX2, prevY2, prevZ2, prevX2, prevY2, prevZ2);
                                // }
                            }
                        } else if (!offset) {
                            // alias normal: no alias for round joins
                            let anX = 0;
                            let anY = 0;

                            if (join != CAP_JOIN_ROUND) {
                                let an = normalize([ex, ey]);
                                anX = an[0] * SCALE;
                                anY = an[1] * SCALE;
                            }

                            anX = anX << 1 | 1;
                            anY = anY << 1 | 1;

                            appendFallbackJoinNormals(normal,
                                prevLeft ? nDown : prevNUp,
                                prevLeft ? prevNDown : nUp,
                                anX,
                                anY
                            );

                            appendTriangleAt(vertex, prevX2, prevY2, includeHeight && prevZ2);
                            if (lengthToVertex !== undefined) {
                                appendTriangleDistance(lengthToVertex, prevLengthSoFar);
                            }
                        }
                    }
                }
            }


            if (mergeStraightQuads && skipJoin && quadPosition >= 0 &&
                sameEdge(nUp, p1Up) && sameEdge(nDown, p1Down) && sameEdge(nUp, p2Up) && sameEdge(nDown, p2Down) &&
                sameEdge(nUp, normal.data, quadNormal) && sameEdge(nDown, normal.data, quadNormal + 4) &&
                sameEdge(nDown, normal.data, quadNormal + 8) && sameEdge(nUp, normal.data, quadNormal + 16)
            ) {
                // Both quads have the same edges; move the three copies of the old endpoint.
                const positions = vertex.data;
                positions[quadPosition + 2] = positions[quadPosition + 8] = positions[quadPosition + 10] = x2;
                positions[quadPosition + 3] = positions[quadPosition + 9] = positions[quadPosition + 11] = y2;
            } else {
                quadNormal = appendQuadNormals(normal, p1Up, p1Down, p2Up, p2Down, nUp, nDown);
                if (includeHeight) {
                    appendQuad3D(vertex, x1, y1, z1, x2, y2, z2);
                } else {
                    quadPosition = appendQuad2D(vertex, x1, y1, x2, y2);
                }
            }

            if (first) {
                addCap(capStart, x1, y1, includeHeight && z1, nx, ny, vertex, normal);
            }

            if (last) {
                addCap(capStop, x2, y2, includeHeight && z2, -nx, -ny, vertex, normal);
            }

            if (lengthToVertex !== undefined) {
                appendQuadDistances(lengthToVertex, prevLengthSoFar, lengthSoFar);
            }
        }

        skipSegment = false;

        prevNUp = nUp;
        prevNDown = nDown;
        prevEx = ex;
        prevEy = ey;

        prevX2 = x2;
        prevY2 = y2;
        prevZ2 = z2;

        x1 = x2;
        y1 = y2;
        z1 = z2;

        prevLeft = left;
        prevBisectorExceeds = bisectorExceeds;
        prevCollinear = collinear;
    }
};

export {addLineString, normalize};
