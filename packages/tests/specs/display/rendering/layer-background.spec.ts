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

import {waitForViewportReady} from 'displayUtils';
import {expectCanvasPixelColor, prepare} from 'utils';
import {Map} from '@here/xyz-maps-display';
import dataset from './layer-background.json';
import {describe, beforeAll, afterAll, it, expect, vi} from 'vitest';

describe('Layer background', function() {
    let display;
    let mapContainer;
    let preparedData;

    let globalBackgroundcolor = '#ff0000';

    beforeAll(async () => {
        display = new Map(document.getElementById('map'), {
            // @ts-ignore
            renderOptions: {
                preserveDrawingBuffer: true
            },
            center: {longitude: 70, latitude: 21},
            zoomlevel: 18
        });

        mapContainer = display.getContainer();

        await waitForViewportReady(display);
    });

    afterAll(async () => {
        display.destroy();
    });

    it('validate default background color', async () => {
        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#ffffff');
    });

    it('change display background color StyleValueFunction', async () => {
        display.setBackgroundColor((zoom)=>'blue');

        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#0000ff');
    });

    it('change display background color ZoomRangeMap', async () => {
        display.setBackgroundColor({1: 'blue', 20: 'red'});

        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#e4001b');
    });

    it('change display background color', async () => {
        display.setBackgroundColor(globalBackgroundcolor);

        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, globalBackgroundcolor);
    });

    it('add a layer without background color', async () => {
        preparedData = await prepare(dataset);

        expect(display.getLayers()).toHaveLength(0);

        let newLayer = preparedData.getLayers('Layer1');

        await waitForViewportReady(display, [newLayer], () => {
            display.addLayer(newLayer);
        });

        expect(display.getLayers()).toHaveLength(1);

        // validate default background color is white
        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, globalBackgroundcolor);

        display.setBackgroundColor('blue');
        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#0000ff');

        display.setBackgroundColor(globalBackgroundcolor);
        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, globalBackgroundcolor);

        display.removeLayer(newLayer);
    });

    it('add a layer with background color', async () => {
        // @ts-ignore
        dataset.layers[1].style = {
            backgroundColor: '#0000ff'
        };

        preparedData = await prepare(dataset);

        expect(display.getLayers()).toHaveLength(0);

        let newLayer = preparedData.getLayers('Layer2');

        await waitForViewportReady(display, [newLayer], () => {
            display.addLayer(newLayer);
        });

        expect(display.getLayers()).toHaveLength(1);

        // validate default background color is white
        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#0000ff');
    });

    it('keep explicit layer background when changing global background', async () => {
        display.setBackgroundColor('yellow');

        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#0000ff');

        display.setBackgroundColor(globalBackgroundcolor);
    });

    it('apply the last of multiple style changes without a manual refresh', async () => {
        let layer = display.getLayers(0);
        let style = layer.getStyle();
        const updateGrid = vi.spyOn(display._display, 'updateGrid');

        try {
            style.backgroundColor = '#0000ff';
            layer.setStyle(style);
            style.backgroundColor = '#00ff00';
            layer.setStyle(style);
            expect(updateGrid).not.toHaveBeenCalled();

            await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#00ff00');
            expect(updateGrid).not.toHaveBeenCalled();
        } finally {
            updateGrid.mockRestore();
        }
    });

    it('use current global background after removing layer background', async () => {
        let layer = display.getLayers(0);
        let style = layer.getStyle();
        delete style.backgroundColor;

        layer.setStyle(style);

        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, globalBackgroundcolor);

        display.setBackgroundColor('blue');
        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#0000ff');

        display.setBackgroundColor(globalBackgroundcolor);
    });

    it('updates and clears the layer background without rebuilding tiles', async () => {
        const layer = display.getLayers(0);
        const getTile = vi.spyOn(layer, 'getTile');
        try {
            layer.updateStyle({backgroundColor: '#0000ff'});
            await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, '#0000ff');
            layer.updateStyle({backgroundColor: undefined});
            await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, globalBackgroundcolor);
            expect(getTile).not.toHaveBeenCalled();
        } finally {
            getTile.mockRestore();
        }
    });

    it('remove Layer and validate global background color is set', async () => {
        display.removeLayer(display.getLayers(0));

        await expectCanvasPixelColor(mapContainer, {x: 400, y: 300}, globalBackgroundcolor);
    });
});
