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
import {Tile, type GeoJSONCoordinate} from '@here/xyz-maps-core';

type StreetPoint = (x: number, y: number) => GeoJSONCoordinate;

export function streetTiles(count: number) {
    return Array.from({length: count}, (_, x) => new Tile('12000000' + x.toString(2).padStart(6, '0'), 'vector', false));
}

export function streetPoint(tile: Tile): StreetPoint {
    const [west, south, east, north] = tile.bounds;
    return (x, y) => [west + x * (east - west), south + y * (north - south)];
}

export function mixedStreets(cityPoint: StreetPoint) {
    return Array.from({length: 48}, (_, i) => {
        const x = 0.06 + (i % 6) * 0.14;
        const y = 0.07 + Math.floor(i / 6) * 0.115;
        const span = [0.07, 0.16, 0.23][i % 3];
        const direction = i % 2 ? -1 : 1;
        const points = [2, 5, 9][Math.floor(i / 3) % 3];
        const coordinates = Array.from({length: points}, (_, j) => {
            const t = j / (points - 1);
            return cityPoint(x + span * t, y + direction * (0.025 * t + 0.04 * Math.sin(Math.PI * t)));
        });
        return {coordinates, width: [56, 96, 144, 176][i % 4]};
    });
}

export function connectedStreets(cityPoint: StreetPoint) {
    const highwayY = (x: number) => 0.53 + 0.10 * Math.sin(x * Math.PI / 2);
    return [
        {width: 144, coordinates: Array.from({length: 21}, (_, i) => {
            const x = i / 5;
            return cityPoint(x, highwayY(x));
        })},
        {width: 112, coordinates: Array.from({length: 17}, (_, i) => {
            const x = i / 4;
            return cityPoint(x, 0.22 + 0.04 * Math.sin(x * Math.PI));
        })},
        ...Array.from({length: 12}, (_, i) => {
            const x = 0.16 + i / 3;
            const junction = highwayY(x);
            return [
                {width: [64, 96, 128][i % 3], coordinates: [
                    cityPoint(x - 0.06, 0.08), cityPoint(x, 0.22 + 0.04 * Math.sin(x * Math.PI)),
                    cityPoint(x, junction), cityPoint(x + 0.08, 0.78), cityPoint(x + 0.1, 0.93)
                ]},
                {width: 80, coordinates: [
                    cityPoint(x, junction), cityPoint(x + 0.035, junction + 0.035),
                    cityPoint(x + 0.055, junction + 0.02)
                ]}
            ];
        }).flat()
    ];
}
