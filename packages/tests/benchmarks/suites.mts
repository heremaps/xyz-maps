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
import {execFileSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';
import {fileURLToPath} from 'node:url';

type Timing = [label: string, value: number, unit: string];
type Comparison = {baselineFile: string; candidateFile: string};
type Suite<Report> = {
    description: string;
    outputFile?: string;
    requiresChromium?: boolean;
    supportsProfiling?: boolean;
    timings(report: Report): Timing[];
    print(report: Report): void;
    check(before: Report, after: Report, files: Comparison): void;
};

function defineSuite<Report>(suite: Suite<Report>): Suite<unknown> {
    // Reports are parsed at the JSON boundary; each reader is paired with its producing spec.
    return {
        ...suite,
        timings: (report) => suite.timings(report as Report),
        print: (report) => suite.print(report as Report),
        check: (before, after, files) => suite.check(before as Report, after as Report, files)
    };
}

function compareWith(script: string) {
    return (_before: unknown, _after: unknown, {baselineFile, candidateFile}: Comparison) => {
        execFileSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), baselineFile, candidateFile],
            {stdio: ['ignore', 'pipe', 'inherit']});
    };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
type LineReport<Result> = {results: Result[]};
type LineResult = {
    kind: string;
    tileCount: number;
    tilesPerSample: number;
    medianUsPerTile: number;
    samplesUsPerTile: number[];
};
type PlacementReport = LineReport<LineResult & {roadCount: number; anchors: unknown[]; labelsPerTile: number}> & {workload: string};
type ClippingReport = LineReport<LineResult & {points: number; geometry: unknown}>;
type TriangulationReport = LineReport<LineResult & {
    roadCount: number;
    pointCount: number;
    geometry: {tile: string; vertices: number; positions: string; normals: string}[];
}> & {workload: number};
type BrowserReport = {
    schema: number;
    browser: string;
    backend: unknown;
    platform: string;
    arch: string;
    softwareRendering: boolean;
    profiling: boolean;
    samples: number;
    warmupBatches: number;
};

export type BufferAttribute = {
    name: string;
    descriptor?: number;
    instanced?: boolean;
};

export type BufferSignature = {
    bytes: number;
    batches?: {keys: [string, number][]}[];
    shapes: {type: string; attributes?: BufferAttribute[]; groups: {attributes?: BufferAttribute[]}[]}[];
};

export type BufferReport = BrowserReport & {workload: number; buildsPerBatch: number} & LineReport<{
    kind: string;
    count: number;
    samples: {total: number; build: number; finalize: number; release: number}[];
    signature: BufferSignature;
    grouping: {
        batches: number;
        buffers: number;
        drawGroups: number;
        buffersByType: Record<string, number>;
        batchesByType: Record<string, number>;
        drawGroupsByType: Record<string, number>;
        byZIndex: Record<string, {batches: number; buffers: number; drawGroups: number}>;
    };
}>;
export type RuntimeReport = BrowserReport & {
    workload: string;
    width: number;
    height: number;
    framesPerBatch: number;
    startup: {
        count: number;
        samples: number[];
        textures: unknown;
        heap: Record<'held' | 'empty', {usedSize: number; backingStorageSize: number}>;
    };
} & LineReport<{
    kind: string;
    count: number;
    buffers: number;
    drawGroups: number;
    fingerprint: unknown;
    calls: {drawCalls: number; uploads: number; bytes: number};
    samples: {submit: number; completed: number}[];
}>;

const lineTimings = ({results}: LineReport<LineResult>): Timing[] =>
    results.map(({kind, medianUsPerTile}) => [kind, medianUsPerTile, 'us/tile']);

export const suites: ReadonlyMap<string, Suite<unknown>> = new Map([
    ['line-label-placement', defineSuite<PlacementReport>({
        description: 'Straight line label placement with tile-space collisions',
        timings: lineTimings,
        print({results}) {
            for (const {kind, tileCount, anchors, labelsPerTile, medianUsPerTile} of results) {
                console.info(`${kind}: ${medianUsPerTile.toFixed(2)} us/tile, ${labelsPerTile.toFixed(2)} labels/tile (${anchors.length} labels across ${tileCount} tile(s))`);
            }
        },
        check(before, after) {
            const workload = ({results}: PlacementReport) => results.map(({kind, roadCount, tileCount, tilesPerSample, samplesUsPerTile}) =>
                [kind, roadCount, tileCount, tilesPerSample, samplesUsPerTile.length]);
            if (before.workload !== after.workload || !isDeepStrictEqual(workload(before), workload(after))) {
                throw new Error('Line label placement workload changed');
            }
            const changed = [];
            for (const [i, {kind, anchors, tileCount, labelsPerTile}] of after.results.entries()) {
                const {anchors: previous} = before.results[i];
                console.log(`${kind}: ${(previous.length / tileCount).toFixed(2)} -> ${labelsPerTile.toFixed(2)} labels/tile`);
                if (!isDeepStrictEqual(previous, anchors)) changed.push(kind);
            }
            if (changed.length) throw new Error(`Line label anchors changed: ${changed.join(', ')}`);
        }
    })],
    ['line-clipping', defineSuite<ClippingReport>({
        description: 'Outline and inline construction on unclipped roads',
        timings: lineTimings,
        print({results}) {
            for (const {kind, points, tileCount, medianUsPerTile} of results) {
                console.info(`${kind} (${points} points, ${tileCount} tiles): ${medianUsPerTile.toFixed(2)} us/tile (outline + inline)`);
            }
        },
        check(before, after) {
            const workload = ({results}: ClippingReport) => results.map(({kind, points, tileCount, tilesPerSample, samplesUsPerTile}) =>
                [kind, points, tileCount, tilesPerSample, samplesUsPerTile.length]);
            if (!isDeepStrictEqual(workload(before), workload(after))) throw new Error('Line clipping workload changed');
            if (!isDeepStrictEqual(before.results.map(({geometry}) => geometry), after.results.map(({geometry}) => geometry))) {
                throw new Error('Line clipping geometry changed');
            }
        }
    })],
    ['line-triangulation', defineSuite<TriangulationReport>({
        description: 'CPU triangulation of planar and elevated roads with projected tile inputs',
        supportsProfiling: false,
        timings: lineTimings,
        print({results}) {
            for (const {kind, roadCount, pointCount, tileCount, geometry, medianUsPerTile} of results) {
                const trianglesPerTile = geometry.reduce((sum, {vertices}) => sum + vertices, 0) / (3 * tileCount);
                console.info(`${kind} (${roadCount} roads, ${pointCount} points, ${tileCount} tile(s)): ${
                    medianUsPerTile.toFixed(2)} us/tile, ${trianglesPerTile} triangles/tile`);
            }
        },
        check(before, after) {
            const workload = ({results}: TriangulationReport) => results.map(({kind, roadCount, pointCount, tileCount, tilesPerSample, samplesUsPerTile}) =>
                [kind, roadCount, pointCount, tileCount, tilesPerSample, samplesUsPerTile.length]);
            if (before.workload !== after.workload || !isDeepStrictEqual(workload(before), workload(after))) {
                throw new Error('Line triangulation workload changed');
            }
            const changed = after.results.filter(({geometry}, i) => !isDeepStrictEqual(geometry, before.results[i].geometry));
            if (changed.length) throw new Error(`Line triangulation geometry changed: ${changed.map(({kind}) => kind).join(', ')}`);
        }
    })],
    ['buffers', defineSuite<BufferReport>({
        description: 'Feature geometry buffer construction and finalization',
        timings: ({results}) => results.map(({kind, count, samples}) =>
            [`${kind}/${count}`, median(samples.map(({total}) => total)), 'ms/build']),
        print({results}) {
            console.info('Scenario | features | batches | buffers | draw groups | buffers by type | batches by type | draw groups by type | zIndex (batches/buffers/draws)');
            for (const {kind, count, grouping} of results) {
                console.info(`${kind} | ${count} | ${grouping.batches} | ${grouping.buffers} | ${
                    grouping.drawGroups} | ${JSON.stringify(grouping.buffersByType)} | ${
                    JSON.stringify(grouping.batchesByType)} | ${JSON.stringify(grouping.drawGroupsByType)} | ${
                    Object.entries(grouping.byZIndex).map(([zIndex, partition]) =>
                        `${zIndex}:${partition.batches}/${partition.buffers}/${partition.drawGroups}`).join(',')}`);
            }
        },
        check: compareWith('./compare.mts')
    })],
    ['runtime', defineSuite<RuntimeReport>({
        description: 'Builder startup, retained heap and actual rendering',
        outputFile: 'buffers.json',
        requiresChromium: true,
        supportsProfiling: false,
        timings: ({startup, results}) => [
            ['builder startup', median(startup.samples), 'ms'],
            ...results.flatMap(({kind, samples}) => (['submit', 'completed'] as const).map((phase): Timing =>
                [`${kind}/${phase}`, median(samples.map((sample) => sample[phase])), 'ms/frame']))
        ],
        print() {
            console.info('Runtime measurements include actual GL calls and GPU-completed wall time; see JSON for samples and retained heap.');
        },
        check: compareWith('./compare-runtime.mts')
    })]
]);
