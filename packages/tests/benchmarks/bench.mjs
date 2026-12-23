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
import {copyFileSync, constants, existsSync, mkdirSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {isDeepStrictEqual, parseArgs, styleText} from 'node:util';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
const suites = new Map([
    ['line-label-placement', {
        description: 'Straight line label placement with tile-space collisions',
        timings: ({results}) => results.map(({kind, medianUsPerTile}) => [kind, medianUsPerTile, 'us/tile']),
        check(before, after) {
            const workload = ({results}) => results.map(({kind, roadCount, tileCount, tilesPerSample, samplesUsPerTile}) =>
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
    }],
    ['line-clipping', {
        description: 'Outline and inline construction on unclipped roads',
        timings: ({results}) => results.map(({kind, medianUsPerTile}) => [kind, medianUsPerTile, 'us/tile']),
        check(before, after) {
            const workload = ({results}) => results.map(({kind, points, tileCount, tilesPerSample, samplesUsPerTile}) =>
                [kind, points, tileCount, tilesPerSample, samplesUsPerTile.length]);
            if (!isDeepStrictEqual(workload(before), workload(after))) throw new Error('Line clipping workload changed');
            if (!isDeepStrictEqual(before.results.map(({geometry}) => geometry), after.results.map(({geometry}) => geometry))) {
                throw new Error('Line clipping geometry changed');
            }
        }
    }],
    ['buffers', {
        description: 'Feature geometry buffer construction and finalization',
        comparator: 'compare.mjs',
        timings: ({results}) => results.map(({kind, count, samples}) =>
            [`${kind}/${count}`, median(samples.map(({total}) => total)), 'ms/build'])
    }],
    ['runtime', {
        description: 'Builder startup, retained heap and actual rendering',
        comparator: 'compare-runtime.mjs',
        timings: ({startup, results}) => [
            ['builder startup', median(startup.samples), 'ms'],
            ...results.flatMap(({kind, samples}) => ['submit', 'completed'].map((phase) =>
                [`${kind}/${phase}`, median(samples.map((sample) => sample[phase])), 'ms/frame']))
        ]
    }]
]);

const usage = `Usage: pnpm bench list
       pnpm bench baseline [suite] [--profile <name>] [--replace]
       pnpm bench compare [suite] [--profile <name>] [--fail-over <percent>]`;
const {positionals: [action, selected, extra], values} = parseArgs({
    allowPositionals: true,
    options: {
        'profile': {type: 'string', default: 'local'},
        'replace': {type: 'boolean'},
        'fail-over': {type: 'string'},
        'help': {type: 'boolean'}
    }
});
if (values.help || !action) {
    console.log(usage);
} else if (action === 'list' && !selected) {
    for (const [name, {description}] of suites) console.log(`${name}: ${description}`);
} else {
    const failOver = values['fail-over'] === undefined ? undefined : Number(values['fail-over']);
    if (extra || !['baseline', 'compare'].includes(action) ||
        (selected && !suites.has(selected)) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(values.profile) ||
        (values.replace && action !== 'baseline') ||
        (failOver !== undefined && (action !== 'compare' || !values['fail-over'].trim() || !Number.isFinite(failOver) || failOver < 0))) {
        console.error(usage);
        process.exitCode = 1;
    } else {
        run(failOver);
    }
}

function run(failOver) {
    const baselineDir = resolve(root, '.bench/baselines', values.profile);
    const candidateDir = resolve(root, 'dist/performance/runs', values.profile);
    const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
    const summary = [];
    for (const name of selected ? [selected] : suites.keys()) {
        const suite = suites.get(name);
        const baseline = resolve(baselineDir, `${name}.json`);
        const candidate = resolve(candidateDir, `${name}.json`);
        console.log(`\n--- ${name} (${values.profile}) ---`);
        try {
            if (action === 'baseline' && existsSync(baseline) && !values.replace) {
                if (!selected) {
                    console.log('Baseline already exists; skipping');
                    summary.push(`${name}: baseline kept`);
                    continue;
                }
                throw new Error('Baseline already exists; use --replace to replace it');
            }
            mkdirSync(candidateDir, {recursive: true});
            execFileSync('pnpm', ['test:performance'], {
                cwd: root,
                env: {...process.env, XYZ_BENCH_SUITE: name, XYZ_BENCH_OUTPUT: candidate},
                stdio: 'inherit'
            });
            const after = read(candidate);
            if (action === 'baseline') {
                mkdirSync(baselineDir, {recursive: true});
                copyFileSync(candidate, baseline, values.replace ? 0 : constants.COPYFILE_EXCL);
                summary.push(`${name}: baseline saved`);
                continue;
            }
            const before = existsSync(baseline) ? read(baseline) : undefined;
            const timings = suite.timings(after);
            if (!before) {
                for (const [label, value, unit] of timings) console.log(`${label}: ${value.toFixed(3)} ${unit}`);
                summary.push(`${name}: no baseline`);
                continue;
            }
            for (const key of ['schema', 'suite', 'browser', 'platform', 'arch', 'softwareRendering', 'profiling', 'warmupBatches']) {
                if (!isDeepStrictEqual(before[key], after[key])) throw new Error(`Incompatible benchmark setup: ${key}`);
            }
            const previous = new Map(suite.timings(before).map(([label, value]) => [label, value]));
            const regressions = [];
            for (const [label, value, unit] of timings) {
                const old = previous.get(label);
                const delta = old > 0 ? 100 * (value - old) / old : undefined;
                let change = 'no comparable timing';
                if (delta !== undefined) {
                    const trend = delta <= -2 ? 'faster' : delta >= 2 ? 'slower' : 'within 2%';
                    change = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}% ${trend}`;
                    if (process.stdout.isTTY && trend !== 'within 2%') change = styleText(delta < 0 ? 'green' : 'red', change);
                    if (failOver !== undefined && delta > failOver) regressions.push(label);
                }
                console.log(`${label}: ${old?.toFixed(3) ?? '-'} -> ${value.toFixed(3)} ${unit} (${change})`);
            }
            if (suite.comparator) {
                execFileSync(process.execPath, [resolve(root, 'benchmarks', suite.comparator), baseline, candidate], {stdio: ['ignore', 'pipe', 'inherit']});
            } else {
                suite.check(before, after);
            }
            if (regressions.length) throw new Error(`More than ${failOver}% slower: ${regressions.join(', ')}`);
            summary.push(`${name}: compared, output unchanged`);
        } catch (error) {
            console.error(`${name}: ${error.message}`);
            summary.push(`${name}: failed`);
            process.exitCode = 1;
        }
    }
    console.log(`\n${summary.join('\n')}`);
}
