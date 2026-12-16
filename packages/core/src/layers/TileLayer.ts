/*
 * Copyright (C) 2019-2022 HERE Europe B.V.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *    http://www.apache.org/licenses/LICENSE-2.0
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

import defaultStylesDef from '../styles/default';
import {RuntimeLayerStyle} from '../styles/RuntimeLayerStyle';
import {LayerStyle, Style} from '../styles/LayerStyle';
import {TileLayerOptions, DataUnavailableFallback} from './TileLayerOptions';
import TileProvider from '../providers/TileProvider/TileProvider';
import {RemoteTileProvider} from '../providers/RemoteTileProvider/RemoteTileProvider';
import {FeatureProvider} from '../providers/FeatureProvider';
import {Tile} from '../tile/Tile';
import {Feature} from '../features/Feature';
import {GeoPoint} from '../geo/GeoPoint';
import {GeoRect} from '../geo/GeoRect';
import {GeoJSONBBox, GeoJSONCoordinate, GeoJSONFeature, GeoJSONFeatureCollection} from '../features/GeoJSON';
import {Layer} from './Layer';
import {DataSourceAttribution} from './DataSourceAttribution';
import {ImageProvider} from '../providers/ImageProvider';

const REMOVE_FEATURE_EVENT = 'featureRemove';
const ADD_FEATURE_EVENT = 'featureAdd';
const MODIFY_FEATURE_COORDINATES_EVENT = 'featureCoordinatesChange';
const STYLEGROUP_CHANGE_EVENT = 'styleGroupChange';
const STYLE_CHANGE_EVENT = 'styleChange';
const VIEWPORT_READY_EVENT = 'viewportReady';
const CLEAR_EVENT = 'clear';
const DEFAULT_TILE_SIZE = 256;

export const DEFAULT_LAYER_MIN_ZOOM = 15;
export const DEFAULT_LAYER_MAX_ZOOM = 32;

let UNDEF;

export function getProviderZoomOffset(tileSize: number) {
    return Math.round(Math.log(tileSize) / Math.log(2) - 8);
}

/**
 * TileLayer
 */
export class TileLayer extends Layer {
    protected _p: TileProvider[] = [];

    private _fp: FeatureProvider;

    private _runtimeStyle: RuntimeLayerStyle = null;
    // pointer events active
    private _pev = true;

    // private _l: Listeners;

    protected __type = 'Layer';

    /**
     * default tile margin in pixel
     */
    protected margin: number;

    public tileSize: number;

    tiled: boolean;

    levelOffset: number;

    custom: boolean = false;

    /**
     * Indicates whether the layer supports adaptive tile loading.
     *
     * When enabled, tiles are dynamically selected from higher zoom levels
     * based on their distance, improving performance and rendering efficiency.
     * This is particularly useful for high pitch map views, as it enhances
     * viewing distance and clarity.
     *
     * @hidden
     * @internal
     */
    adaptiveGrid: boolean;

    /**
     * Maximum zoom level at which actual tile data is available from the data source.
     * When the map is zoomed beyond this level, the display loads tiles at maxDataZoom and scales them up.
     *
     * @defaultValue Same as {@link max}
     */
    maxDataZoom: number;

    /**
     * Defines how the display handles tiles without usable data,
     * for example when the remote source returns an HTTP 404 or a network error.
     *
     * @defaultValue 'none'
     *
     * @hidden
     * @internal
     */
    public dataUnavailableFallback: DataUnavailableFallback;

    private attribution: DataSourceAttribution[];

    /**
     * @param options - options to configure the TileLayer
     */
    constructor(options: TileLayerOptions) {
        const {pointerEvents, attribution} = options;
        delete options.pointerEvents;
        delete options.attribution;

        super({
            min: DEFAULT_LAYER_MIN_ZOOM,
            max: DEFAULT_LAYER_MAX_ZOOM,
            margin: 20,
            tiled: true,
            adaptiveGrid: false,
            ...options
        });
        const layer = this;

        layer.maxDataZoom ??= layer.max;
        layer.dataUnavailableFallback ??= 'none';

        layer.attribution = attribution ? Array.isArray(attribution)
            ? attribution
            : typeof attribution === 'string'
                ? [{label: attribution}]
                : [attribution]
            : [];

        [
            ADD_FEATURE_EVENT,
            'featuresAdd',
            REMOVE_FEATURE_EVENT,
            'featuresRemove',
            MODIFY_FEATURE_COORDINATES_EVENT,
            CLEAR_EVENT,
            STYLEGROUP_CHANGE_EVENT,
            VIEWPORT_READY_EVENT,
            STYLE_CHANGE_EVENT
            // ,'tap', 'pointerup', 'pointerenter', 'pointerleave', 'dbltap', 'pointerdown', 'pressmove', 'pointermove'
        ].forEach(((eventType) => layer._l.addEvent(eventType)));

        if (typeof pointerEvents == 'boolean') {
            layer.pointerEvents(pointerEvents);
        }


        const providerCfg = options.providers || options.provider;
        let tileSize = DEFAULT_TILE_SIZE;

        const setProvider = (min, max, provider) => {
            for (let z = min; z <= max; z++) {
                layer._p[z] = provider;
            }
        };

        if (providerCfg instanceof Array) {
            for (let prov of providerCfg) {
                setProvider(prov.min, prov.max, prov.provider);
            }
        } else {
            if (this.tileSize) {
                tileSize = providerCfg.size = this.tileSize;
            } else {
                tileSize = Math.max(tileSize, providerCfg.size);
            }
            const offset = Number(tileSize == 512);
            setProvider(layer.min - offset, layer.max - offset, providerCfg);
            layer._fp = providerCfg;
        }

        if (!this.tileSize && !(tileSize % 256)) {
            layer.tileSize = tileSize;
        }

        layer.levelOffset ??= getProviderZoomOffset(this.tileSize);

        layer._p.forEach((provider, i) => {
            if (provider) {
                const proxyEvents = [CLEAR_EVENT];
                if (provider.__type == 'FeatureProvider' || provider.__type == 'TINProvider') {
                    proxyEvents.push(ADD_FEATURE_EVENT, 'featuresAdd', REMOVE_FEATURE_EVENT, 'featuresRemove', MODIFY_FEATURE_COORDINATES_EVENT);
                }
                for (let proxyEvent of proxyEvents) {
                    provider.addEventListener(proxyEvent, layer._eventProxy, layer);
                }
            }
        });

        layer.setMargin(layer.getMargin());

        let style;
        // deprecated fallback
        const deprecatedProviderStyles = layer._fp && (<any> layer._fp).styles;

        if (style = options.style || (<any>options).styles || deprecatedProviderStyles || defaultStylesDef) {
            layer.setStyle(style);
        }


        ['style', 'styles', 'provider', 'providers'].forEach((prop) => {
            delete layer[prop];
        });

        if (this.getProvider() instanceof ImageProvider) {
            this.adaptiveGrid = options.adaptiveGrid ?? true;
        }
    }

    /**
     * Get provider(s) of this layer.
     */
    getProvider(level?: number): TileProvider {
        if (level) {
            return this._p[Math.floor(level) - this.levelOffset];
        }
        return this._fp;
    };

    /**
     * Add an EventListener to the layer.
     * Valid events: "featureAdd", "featureRemove", "featureCoordinatesChange", "clear", "styleGroupChange", "styleChange", and "viewportReady"
     *
     * The detail property of the Event gives additional information about the event.
     * detail.layer is a reference to the layer onto which the event was dispatched and is set for all events.
     *
     * @param type - A string representing the event type to listen for
     * @param listener - the listener function that will be called when an event of the specific type occurs
     */
    addEventListener(type: string, listener: (event: CustomEvent) => void)

    addEventListener(type: string, listener: (event: CustomEvent) => void, _c?) {
        if (this._l.isDefined(type)) {
            return super.addEventListener(type, listener, _c);
        }
        return this._fp?.addEventListener(type, listener, _c);
    };

    /**
     * Remove an EventListener from the layer.
     * Valid events: "featureAdd", "featureRemove", "featureCoordinatesChange", "clear", "styleGroupChange", "styleChange", and "viewportReady"
     *
     * @param type - A string which specifies the type of event for which to remove an event listener.
     * @param listener - The listener function of the event handler to remove from the TileLayer.
     */
    removeEventListener(type: string, listener: (event: CustomEvent) => void)

    removeEventListener(type: string, listener: (event: CustomEvent) => void, _c?) {
        if (this._l.isDefined(type)) {
            return super.removeEventListener(type, listener, _c);
        }
        return this._fp.removeEventListener(type, listener, _c);
    };

    private _eventProxy(ev: CustomEvent) {
        const {type, detail} = ev;
        detail.layer = this;

        if (type == REMOVE_FEATURE_EVENT) {
            debugger;
            // cleanup styles
            // delete this._cs[id];
            // this.setStyleGroup(detail.feature);
        }

        this._l.trigger(type, ev, true);
    }

    /**
     * Modify coordinates of a feature in the layer.
     *
     * @param feature - the Feature whose coordinates should be modified
     * @param coordinates - the modified coordinates to set. The coordinates must match features geometry type.
     */
    setFeatureCoordinates(feature: Feature, coordinates: GeoJSONCoordinate | GeoJSONCoordinate[] | GeoJSONCoordinate[][] | GeoJSONCoordinate[][][]) {
        return this._fp.setFeatureCoordinates(feature, coordinates);
    };

    /**
     * Add a feature to the layer.
     *
     * @param feature - the feature to be added to the layer
     * @param style - optional style the feature should be displayed with.
     *
     * @example
     * ```
     * // add a feature that will be displayed with the default style of the layer.
     * layer.addFeature({
     *    type: "Feature"
     *    geometry: {
     *        coordinates: [[-122.49373, 37.78202, 0], [-122.49263, 37.78602, 0]],
     *        type: "LineString"
     *    }
     * });
     * ```
     * @example
     * ```
     * // add a feature that will be displayed with a specific style.
     * layer.addFeature({
     *    type: "Feature"
     *    geometry: {
     *        coordinates: [[-122.49373, 37.78202, 0], [-122.49263, 37.78602, 0]],
     *        type: "LineString"
     *    }
     * }, [{
     *    zIndex: 0, type: "Line", stroke: "#DDCB97", "strokeWidth": 18
     * }]);
     * ```
     */
    addFeature(feature: GeoJSONFeature | Feature, style?: Style[]): Feature;
    /**
     * Add features to the layer.
     *
     * @param feature - the features to be added to the layer
     * @param style - optional style the features should be displayed with.
     *
     * @example
     * ```
     * // add multiple features to the layer.
     * layer.addFeature([{
     *    type: "Feature"
     *    geometry: {
     *        coordinates: [[-122.49373, 37.78202], [-122.49263, 37.78602]],
     *        type: "LineString"
     *    }
     * },{
     *    type: "Feature"
     *    geometry: {
     *        coordinates: [[-122.49375, 37.78203], [-122.49265, 37.78604]],
     *        type: "LineString"
     *    }
     * }]);
     * ```
     */
    addFeature(feature: GeoJSONFeatureCollection | GeoJSONFeature[], style?: Style[]): Feature[];

    addFeature(feature: GeoJSONFeature | Feature | GeoJSONFeatureCollection | GeoJSONFeature[], style?: Style[]): Feature | Feature[] {
        const prov = <FeatureProvider> this._fp;

        if (prov.addFeature) {
            const providerFeature = prov.addFeature(<Feature>feature);

            if (providerFeature && style) {
                this.setStyleGroup(providerFeature, style);
            }
            return providerFeature;
        }
    };


    /**
     * Remove feature(s) from the layer.
     *
     * @param feature - features that should be removed from the layer
     */
    removeFeature(feature: GeoJSONFeature | Feature | GeoJSONFeatureCollection | GeoJSONFeature[]) {
        const prov = <FeatureProvider> this._fp;
        if (prov.removeFeature) {
            return prov.removeFeature(feature);
        }
    };

    /**
     * Set StyleGroup the feature should be rendered with.
     * Pass styleGroup = false|null to hide the feature.
     * If no styleGroup is passed, custom feature style will be cleared and layer default style will be set.
     *
     * @param feature - the feature that's styleGroup should be set
     * @param styleGroup - the styleGroup that feature should be displayed with
     */
    setStyleGroup(feature: Feature, styleGroup?: Style[] | false | null): void;

    setStyleGroup(feature, styleGroup?, merge?) {
        if (this._runtimeStyle) {
            this.dispatchEvent(STYLEGROUP_CHANGE_EVENT, {
                feature,
                styleGroup: this._runtimeStyle.setStyleGroup(feature, styleGroup, merge)
            });
        }
    };

    /**
     * Get styleGroup for the feature.
     *
     * This method retrieves a StyleGroup for a given feature, optionally
     * based on the specified zoom level and whether to use the layer default styles.
     *
     * @param feature - The feature for which to get the styles.
     * @param zoomlevel - The zoom level to use for determining the styles.
     * This parameter should be set as it determines how styles are applied based on zoom.
     * It is only optional if the style definition supports being applied without a specific zoom level.
     * @param layerDefault - (Optional) A boolean indicating whether to use the layer's default styles.
     * If true, any custom styles set via {@link TileLayer.setStyleGroup} are ignored and the default layer styles are returned.
     * If false, the method will return the custom styles set for the feature if available;
     * otherwise, it returns the default layer styles. Default is false.
     *
     * @returns A readonly StyleGroup representing the styles for the given feature at the specified zoom level.
     * If no styles are found, a falsy value is returned, indicating that the feature is not displayed/visible.
     */
    getStyleGroup(feature: Feature, zoomlevel?: number, layerDefault?: boolean): readonly Style[] {
        return this._runtimeStyle?.getStyleGroup(feature, zoomlevel, layerDefault);
    };


    _getCustomStyleGroup(feature: Feature): Style[] {
        return this._runtimeStyle?.getCustomStyleGroup(feature);
    }

    /**
     * Search for feature(s) in the layer.
     *
     * @param options - configure the search
     * @example
     * ```
     * // searching by id:
     * layer.search({id: 1058507462})
     *
     * // remote search:
     * layer.search({
     *     id: 1058507462,
     *     remote: true, // force layer to do remote search if feature/search area is not cached locally
     *     onload: (result) => {...}
     * })
     * ```
     * @returns array of features
     */
    search(options: {
        /**
         * search a feature by id.
         */
        id: number | string,
        /**
         * Force the data provider(s) to do remote search if no result is found in local cache.
         */
        remote?: boolean,
        /**
         * Callback function for "remote" search.
         */
        onload?: (result: Feature | null) => void
        /**
         * Function to be called when a request of a "remote search" fails.
         */
        onerror?: (error: {
            /**
             * The name property represents a name for the type of error. The value is "NetworkError".
             */
            name: 'NetworkError',
            /**
             * The error message of the failing request.
             */
            message: string,
            /**
             * The responseText which contains the textual data received of the failing request.
             */
            responseText: string,
            /**
             * The numerical HTTP status code of the failing request.
             */
            status: number
        }) => void
    }): Feature;

    /**
     * Search for feature(s) in the layer.
     *
     * @param options - configure the search
     * @example
     * ```
     * // searching features by id:
     * layer.search({ids: [1058507462, 1058507464]})
     *
     * // searching by point and radius:
     * layer.search({
     *     point: {longitude: 72.84205, latitude: 18.97172},
     *     radius: 100
     * })
     *
     * // searching by Rect:
     * layer.search({
     *     rect:  {minLon: 72.83584, maxLat: 18.97299, maxLon: 72.84443, minLat: 18.96876}
     * })
     *
     * // remote search:
     * layer.search({
     *     rect:  {minLon: 72.83584, maxLat: 18.97299, maxLon: 72.84443, minLat: 18.96876},
     *     remote: true, // force layer to do remote search if feature/search area is not cached locally
     *     onload: (result) => {...}
     * })
     * ```
     * @returns array of features
     */
    search(options: {
        /**
         * Array of feature ids to search.
         */
        ids?: number[] | string[],
        /**
         * Geographical center point of the circle to search in. options.radius must be defined.
         */
        point?: GeoPoint,
        /**
         * Radius of the circle in meters, it is used in "point" search.
         */
        radius?: number,
        /**
         * Geographical Rectangle to search in. [minLon, minLat, maxLon, maxLat] | GeoRect.
         */
        rect?: GeoRect | GeoJSONBBox,
        /**
         * Force the data provider(s) to do remote search if no result is found in local cache.
         */
        remote?: boolean,
        /**
         * Callback function for "remote" search.
         */
        onload?: (result: Feature[] | null) => void
        /**
         * Function to be called when a request of a "remote search" fails.
         */
        onerror?: (error: {
            /**
             * The name property represents a name for the type of error. The value is "NetworkError".
             */
            name: 'NetworkError',
            /**
             * The error message of the failing request.
             */
            message: string,
            /**
             * The responseText which contains the textual data received of the failing request.
             */
            responseText: string,
            /**
             * The numerical HTTP status code of the failing request.
             */
            status: number
        }) => void
    }): Feature[];

    /**
     * Rectangle Search for feature(s) in the layer.
     * @param rect - Geographical Rectangle to search in. [minLon, minLat, maxLon, maxLat] | GeoRect.
     * @param options - configure the search
     *
     * @example
     * ```
     * layer.search({minLon: 72.83584, maxLat: 18.97299, maxLon: 72.84443, minLat: 18.96876})
     * // or:
     * layer.search([72.83584, 18.96876, 72.84443,18.97299])
     *
     * // remote search:
     * layer.search({ minLon: 72.83584, maxLat: 18.97299, maxLon: 72.84443, minLat: 18.96876 }, {
     *     remote: true, // force layer to do remote search if search area is not cached locally
     *     onload: (result) => {...}
     * })
     * ```
     */
    search(rect: GeoRect | GeoJSONBBox, options?: {
        /**
         * Force the data provider(s) to do remote search if no result is found in local cache.
         */
        remote?: boolean,
        /**
         * Callback function for "remote" search.
         */
        onload?: (result: Feature[] | null) => void
        /**
         * Function to be called when a request of a "remote search" fails.
         */
        onerror?: (error: {
            /**
             * The name property represents a name for the type of error. The value is "NetworkError".
             */
            name: 'NetworkError',
            /**
             * The error message of the failing request.
             */
            message: string,
            /**
             * The responseText which contains the textual data received of the failing request.
             */
            responseText: string,
            /**
             * The numerical HTTP status code of the failing request.
             */
            status: number
        }) => void
    }): Feature[];

    /**
     * Circle Search for feature(s) in the layer.
     * @param point - Geographical center point of the circle to search in. options.radius must be defined.
     * @param options - configure the search
     *
     * @example
     * ```
     * layer.search({longitude: 72.84205, latitude: 18.97172},{
     *  radius: 100
     * })
     * // or:
     * layer.search([72.84205, 18.97172], {
     *  radius: 100
     * })
     *
     * // remote search:
     * layer.search([72.84205, 18.97172], {
     *  radius: 100,
     *  remote: true, // force layer to do remote search if search area is not cached locally
     *  onload: function(result){
     *   // search result is only return in this callback function if features are not found in cache.
     *  }
     * })
     * ```
     */
    search(point: GeoPoint, options: {
        /**
         * the radius is mandatory for circle search.
         */
        radius?: number,
        /**
         * Force the data provider(s) to do remote search if no result is found in local cache.
         */
        remote?: boolean,
        /**
         * Callback function for "remote" search.
         */
        onload?: (result: Feature) => void
        /**
         * Function to be called when a request of a "remote search" fails.
         */
        onerror?: (error: {
            /**
             * The name property represents a name for the type of error. The value is "NetworkError".
             */
            name: 'NetworkError',
            /**
             * The error message of the failing request.
             */
            message: string,
            /**
             * The responseText which contains the textual data received of the failing request.
             */
            responseText: string,
            /**
             * The numerical HTTP status code of the failing request.
             */
            status: number
        }) => void
    }): Feature[];

    /**
     * Search for feature by id in the layer.
     *
     * @param id - id of the feature to search for
     * @param options - configure the search
     *
     * @example
     * ```typescript
     * layer.search(1058507462)
     *
     * // remote search:
     * layer.search(1058507462,{
     * remote: true, // force layer to do remote search if search area is not cached locally
     * onload: function(feature){
     *  // search result is only return in this callback function if features are not found in cache.
     * }
     * })
     * ```
     */
    search(id: string | number, options?: {
        /**
         * Force the data provider(s) to do remote search if no result is found in local cache.
         */
        remote?: boolean,
        /**
         * Callback function for "remote" search.
         */
        onload?: (result: Feature) => void
    }): Feature;

    search(options: GeoRect | GeoJSONBBox | GeoPoint | string | number | {
        id?: number | string,
        ids?: number[] | string[],
        point?: GeoPoint,
        radius?: number,
        rect?: GeoRect | GeoJSONBBox,
        remote?: boolean,
        onload?: (result: Feature | Feature[] | null) => void
        onerror?: (error: { name: 'NetworkError', message: string, responseText: string, status: number }) => void
    }, _options?): Feature | Feature[] {
        const prov = <FeatureProvider> this._fp;

        if (prov && prov.search) {
            return prov.search.apply(this._fp, arguments);
        }
    };

    /**
     * Get a tile by quadkey.
     *
     * @param quadkey - quadkey of the tile
     * @param callback - callback function
     * @returns the Tile is returned if its already cached locally
     */
    getTile(quadkey: string, callback: (tile: Tile) => void): Tile | undefined {
        const level = quadkey.length;
        const provider = this._p[level];

        if (provider) {
            return provider.getTile(quadkey, callback);
        }
    };

    cancelTile(tile: Tile | string, cb?) {
        const level = typeof tile == 'string'
            ? tile.length
            : tile.quadkey.length;

        const prov = <RemoteTileProvider> this._p[level];
        if (prov && prov.cancel) {
            return prov.cancel(tile, cb);
        }
    };

    /**
     * Get a locally cached tile by quadkey.
     *
     * @param quadkey - the quadkey of the tile
     */
    getCachedTile(quadkey: string): Tile {
        const level = quadkey.length;
        const prov = this._p[level];

        if (prov) {
            return prov.getCachedTile(quadkey);
        }
    };


    /**
     * Replaces the entire layer style and rebuilds its tile render buffers.
     * Tiles may briefly flicker while their buffers are rebuilt. For changes limited to
     * fog, lights, sky color, or background color, use {@link updateStyle} instead.
     * No manual refresh is needed.
     *
     * @param layerStyle - the layerStyle
     * @param keepCustom - keep and reuse custom set feature styles that have been set via {@link TileLayer.setStyleGroup}
     */
    setStyle(layerStyle: LayerStyle | RuntimeLayerStyle, keepCustom: boolean = false) {
        const _customFeatureStyles = keepCustom && this._runtimeStyle?.getCustomStyles();
        // const isFnc = (fnc) => typeof fnc == 'function';
        // if (!isFnc(layerStyle.getStyleGroup) || !isFnc(layerStyle.setStyleGroup)) {
        if (!(layerStyle instanceof RuntimeLayerStyle)) {
            layerStyle = new RuntimeLayerStyle(layerStyle);
        }

        (layerStyle as RuntimeLayerStyle).init?.(this, _customFeatureStyles);

        this._runtimeStyle = layerStyle as RuntimeLayerStyle;

        this.dispatchEvent(STYLE_CHANGE_EVENT, {style: layerStyle});
    };

    /**
     * Updates fog, lights, sky color, or background color without rebuilding tile
     * render buffers. Prefer this method for these properties to avoid the brief
     * flicker that can occur when {@link setStyle} replaces the entire style.
     *
     * Omitted properties are unchanged. Pass `undefined` to clear a property.
     * `lights` replaces all light groups. Only the bottom layer controls fog and sky color.
     */
    updateStyle(patch: Pick<LayerStyle, 'fog' | 'lights' | 'backgroundColor' | 'skyColor'>): void {
        const runtime = this._runtimeStyle;
        const style = runtime.getLayerStyle();
        if ('fog' in patch) {
            runtime.setFog(patch.fog);
            style.fog = runtime.fog;
        }
        if ('lights' in patch) {
            runtime.setLights(patch.lights);
            if (style !== runtime) style.lights = patch.lights;
        }
        if ('backgroundColor' in patch) {
            runtime.setBgColor(patch.backgroundColor);
            if (style !== runtime) style.backgroundColor = patch.backgroundColor;
        }
        if ('skyColor' in patch) {
            runtime.skyColor = style.skyColor = patch.skyColor;
        }
        this.dispatchEvent(STYLE_CHANGE_EVENT, {style: runtime, patch});
    }


    /**
     * Get the active runtime style instance of this layer.
     *
     * While {@link TileLayer.getStyle} returns the declarative style definition,
     * the returned instance is the processed style the layer is rendering with.
     * It provides runtime mutation methods such as `setLights`, whose changes
     * are applied immediately. Call `map.repaint()` afterwards to render them.
     *
     * @returns The active, mutable runtime style instance.
     *
     * @hidden
     * @internal
     */
    getRuntimeStyle(): RuntimeLayerStyle {
        return this._runtimeStyle;
    };

    /**
     * Get the active runtime style instance of this layer.
     *
     * @returns The active runtime style instance.
     *
     * @deprecated Use {@link TileLayer.getRuntimeStyle} instead.
     * @hidden
     * @internal
     */
    getStyleManager(): RuntimeLayerStyle {
        return this.getRuntimeStyle();
    };

    /**
     * Get the declarative style definition of this layer.
     */
    getStyle(): LayerStyle {
        return this._runtimeStyle.getLayerStyle();
    };

    getMargin() {
        return this.margin;
    };

    /**
     * Set the tile margin in pixel.
     *
     * @param tileMargin - the tileMargin
     */
    setMargin(tileMargin: number = 0) {
        tileMargin = Number(tileMargin);

        const providers = this._p;
        let p = providers.length;

        while (p--) {
            if (providers[p]) {
                providers[p].setMargin(tileMargin);
            }
        }

        return this.margin = tileMargin;
    };


    /**
     * Enable or disable pointer-event triggering for all features of the layer.
     *
     * @param active - boolean to enable or disable posinter-events.
     *
     * @returns boolean indicating if pointer-event triggering is active or disabled.
     */
    pointerEvents(active?: boolean): boolean {
        if (active != UNDEF) {
            this._pev = !!active;
        }

        return this._pev;
    };


    // /**
    //  * Get the attribution information from all unique tile providers in the layer.
    //  *
    //  * @param cb - Callback function that receives an array of attribution strings.
    //  */
    getAttribution(cb: (attribution: DataSourceAttribution[]) => void) {
        const unique = this._p.filter((v, i, self) => self.indexOf(v) === i);
        const attribution = [...this.attribution];
        let i = 0;
        let prov: TileProvider;
        const done = (c) => {
            if (c.length) {
                attribution.push(...c);
            }
            if (!--i) {
                cb?.(attribution);
            }
        };

        while (prov = unique.pop()) {
            if (prov?.getAttribution) {
                i++;
                prov.getAttribution(done);
            }
        }
    };

    getStyleDefinitions(): LayerStyle['definitions'] {
        return this._runtimeStyle?.getDefinitions();
    }

    override _initZoom(zoomlevel: number) {
        this.getRuntimeStyle().initZoom(zoomlevel);
    }
}

// deprecated fallback..
(<any>TileLayer.prototype).modifyFeatureCoordinates = TileLayer.prototype.setFeatureCoordinates;
