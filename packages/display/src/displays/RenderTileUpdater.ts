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

import BasicDisplay from './BasicDisplay';
import {Tile, Feature, TileLayer, GeoJSONBBox, GeoJSONCoordinate} from '@here/xyz-maps-core';

const overlapsAnyQuadkey = (quadkey: string, clearedQuadkeys: string[]): boolean => {
    for (const cleared of clearedQuadkeys) {
        if (quadkey.length > cleared.length ? quadkey.startsWith(cleared) : cleared.startsWith(quadkey)) {
            return true;
        }
    }
    return false;
};

class RenderTileUpdater {
    constructor(private readonly display: BasicDisplay) {
    }

    private updateCachedRenderTile(feature: Feature, tile: Tile, layer: TileLayer): boolean {
        const displayTile = this.display.getDisplayTile(tile.quadkey);
        if (!displayTile) return false;
        this.display.updateTile(tile, displayTile, layer, feature);
        return true;
    }

    updateFeatureTiles(feature: Feature, tiles: Iterable<Tile>, layer: TileLayer): void {
        for (const tile of tiles) {
            this.updateCachedRenderTile(feature, tile, layer);
        }
    }

    updateGeometry(
        feature: Feature,
        prevBBox: GeoJSONBBox,
        _prevCoordinates: GeoJSONCoordinate | GeoJSONCoordinate[] | GeoJSONCoordinate[][] | GeoJSONCoordinate[][][],
        layer: TileLayer
    ): void {
        const provider = layer.getProvider();
        const previousTiles = provider.getCachedTiles(prevBBox);
        const tiles = new Set(provider.getCachedTiles(feature.getBBox()));
        for (const tile of previousTiles) tiles.add(tile);
        this.updateFeatureTiles(feature, tiles, layer);
    }

    updateFeatureStyle(feature: Feature, layer: TileLayer): void {
        for (const tile of feature.getProvider().getCachedTiles(feature.getBBox())) {
            if (!this.updateCachedRenderTile(feature, tile, layer) && 'preview' in tile && tile.preview) {
                // clear tile preview to make sure display creates up to date preview...
                tile.preview = undefined;
            }
        }
    }

    invalidateLayerTiles(layer: TileLayer, clearedQuadkeys: string[] | null): void {
        clearedQuadkeys ??= [];
        const display = this.display;
        const index = display.layers.indexOf(layer);

        display.displayTileCache.forEach((dTile) => {
            if (!clearedQuadkeys.length || overlapsAnyQuadkey(dTile.quadkey, clearedQuadkeys)) {
                dTile.clear(index);
                dTile.ready(index, false);
                dTile.cancelTasks(layer);
                dTile.luTs = null;
            }
        });
        display.update();
    }
}

export default RenderTileUpdater;
