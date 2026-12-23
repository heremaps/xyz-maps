# Benchmarks

After building the packages, run from the repository root:

```sh
pnpm -C packages/tests bench list
pnpm -C packages/tests bench baseline                       # create all missing baselines
pnpm -C packages/tests bench baseline <suite> --replace     # replace one baseline
pnpm -C packages/tests bench compare                        # run all suites
pnpm -C packages/tests bench compare <suite>                # run one suite
```

Replace `<suite>` with a name from `bench list`. Omit the suite from `baseline --replace`
to replace all baselines. `compare` never overwrites a baseline and still runs suites
without one. Add `--fail-over 10` to fail on slowdowns above 10%; benchmark and output
comparison errors fail regardless.

Use `--profile <name>` to select a local profile (default: `local`). Baseline JSON files
live under `packages/tests/.bench/baselines/<profile>/`; the latest run reports go under
`packages/tests/dist/performance/runs/<profile>/`.

To add a suite, put `<name>.spec.ts` in `specs/` and register it once in
`suites.mts`. The CLI and Vitest use the same registry. Node runs the `.mts`
tooling directly; `pnpm typecheck` checks its types.

## Comparable runs

Compare reports on the same machine, browser, rendering backend, and workload settings.
Repeat runs on an idle machine to establish ordinary timing variation. Use the same
`XYZ_BENCH_WARMUP` value on both sides. `XYZ_SOFTWARE_RENDERING=1` forces SwiftShader;
do not compare those runs with hardware-backed runs.

## Profiling

With Chromium, `XYZ_BENCH_PROFILE=1` additionally writes CPU `.cpuprofile` files
(100 microsecond sampling), sampled allocation `.heapprofile` files (including collected objects)
and GC/V8 `.trace.json` files beside the JSON report. Open them in Chrome DevTools Memory / Performance.
Scope CPU samples to Factory construction stacks to distinguish key costs from correctness checks,
release and profiler setup; inlined work may be attributed to its caller. Sampling and tracing
perturb execution: use separate **unprofiled** runs for timing comparisons. The comparator
rejects mixed profiled/unprofiled reports. Trace measurement marks separate timed work from setup and teardown.
Heap measurements after forced GC separately record empty, 64 simultaneously held tiles,
and released state. These are process-wide V8 heap/backing-store diagnostics, not exact
per-buffer sizes, GPU memory or a proof of leak freedom.

## Comparing an archived source

An archived pre-refactor display source can be selected with
`XYZ_BENCH_DISPLAY_SOURCE=/absolute/path/to/packages/display/src` and identified using
`XYZ_BENCH_SOURCE_COMMIT=<sha>`. This redirects display-source imports only; Common/Core
artifacts and gl-matrix still come from the current workspace. Do not install dependencies
inside the archive. Use the same workspace dependencies for both sides. The archive must match
the benchmark's internal import paths; for an older folder layout, apply only mechanical
moves/import updates to the archive, keeping its original runtime implementation.
Preserve the archive's
`tsconfig.json` and `packages/display/tsconfig.json` alongside `packages/display/src`, with
their original relative paths: otherwise Vite can emit type-only class declarations as fields
and change inherited buffer initialization.
