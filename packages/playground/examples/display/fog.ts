import {TerrainTileLayer, TerrainTileLayerStyle, TileLayer, ImageProvider} from '@here/xyz-maps-core';
import {Map} from '@here/xyz-maps-display';

const enabled = document.querySelector<HTMLInputElement>('#enabled');
const color = document.querySelector<HTMLInputElement>('#color');
const near = document.querySelector<HTMLInputElement>('#near');
const far = document.querySelector<HTMLInputElement>('#far');
const skyBlend = document.querySelector<HTMLInputElement>('#sky-blend');

const getFog = (): TerrainTileLayerStyle['fog'] => enabled.checked
    ? {color: color.value, range: [near.valueAsNumber, far.valueAsNumber], skyBlend: skyBlend.valueAsNumber}
    : undefined;

const style = new TerrainTileLayerStyle({
    fog: getFog(),
    light: [
        {type: 'ambient', color: 'white', intensity: 0.45},
        {type: 'directional', color: 'white', direction: [0, 1, 1], intensity: 0.75}
    ]
});

const terrain = new TerrainTileLayer({
    name: 'Terrain',
    min: 2,
    maxDataZoom: 15,
    elevation: {
        url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
        attribution: {
            label: 'AWS Terrain',
            url: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md'
        },
        encoding: 'terrarium',
        min: 8
    },
    style
});

const map = new Map(document.getElementById('map'), {
    center: {longitude: 138.7277362, latitude: 35.3629274},
    zoomlevel: 13,
    singleWorldView: true,
    maxPitch: 90,
    pitch: 75,
    rotate: 90,
    behavior: {rotate: true, pitch: true},
    layers: [terrain, new TileLayer({
        name: 'Satellite Imagery',
        min: 1,
        max: 20,
        tileSize: 512,
        provider: new ImageProvider({
            url: `https://maps.hereapi.com/v3/base/mc/{z}/{x}/{y}/jpeg?apikey=${YOUR_API_KEY}&style=satellite.day&size=512`,
            attribution: '2025 HERE, Maxar'
        })
    })]
});

const controls = document.querySelector<HTMLFormElement>('#fog');
const sliders = [near, far, skyBlend].map((input) => ({
    input,
    output: document.querySelector<HTMLOutputElement>(`#${input.id}-value`)
}));

const syncControls = () => {
    color.disabled = !enabled.checked;
    for (const {input, output} of sliders) {
        input.disabled = !enabled.checked;
        output.value = input.valueAsNumber.toFixed(2);
    }
};

syncControls();
controls.addEventListener('submit', (event) => event.preventDefault());
controls.addEventListener('input', (event) => {
    // Keep both scales fixed and clamp only the slider being moved.
    if (near.valueAsNumber >= far.valueAsNumber) {
        if (event.target === near) {
            near.value = (far.valueAsNumber - 0.01).toFixed(2);
        } else if (event.target === far) {
            far.value = (near.valueAsNumber + 0.01).toFixed(2);
        }
    }
    syncControls();
    terrain.getRuntimeStyle().setFog(getFog());
    map.refresh();
});
