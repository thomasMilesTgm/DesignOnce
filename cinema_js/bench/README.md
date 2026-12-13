<!-- Copyright (C) 2026 Admix Pty. Ltd. -->

<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->

# Cinema JS benchmark

Measures what each feature of Cinema JS's Three.js viewer costs, and how a change moves those costs.
It runs on a developer machine with a GPU. It has no test targets, so `buck2 test` and CI do not run
it.

## Run it

```sh
buck2 run oss//cinema_js/bench:run -- --scene boiler --feature hiddenEdges,section
buck2 run oss//cinema_js/bench:run                      # every scene and feature: about 20 minutes
buck2 run oss//cinema_js/bench:compare -- <before> <after>
```

`run` measures the base viewer and each feature named, on each scene, in 1 warm-up run and 5
measured runs. It prints each feature's cost over the base as Markdown, and writes the results to
`~/.cache/golf-scratch/cinema-bench/results/<machine>/<time>-<commit>.json`, with the Markdown
beside it.

`compare` takes two results files, or two commit ids (the latest results of each), and prints the
change in each metric. It compares results from one machine only; `--any-machine` compares others.

To measure a change, run the same scenes and features on the base commit and on the change, then
compare them:

```sh
jj new main && buck2 run oss//cinema_js/bench:run -- --scene boiler,blocks-1000
jj edit <change> && buck2 run oss//cinema_js/bench:run -- --scene boiler,blocks-1000
buck2 run oss//cinema_js/bench:compare -- <main commit> <change commit>
```

| Option          | Default                 | What                                                   |
| --------------- | ----------------------- | ------------------------------------------------------ |
| `--scene a,b`   | all                     | scenes, from `scenes.json`                             |
| `--feature a,b` | all                     | features, from `features.mjs`; `base` is always run    |
| `--runs N`      | 5                       | measured runs of each scene and feature                |
| `--warmup N`    | 1                       | runs first that are not kept                           |
| `--frames N`    | 120                     | frames timed while the camera turns                    |
| `--gpu MODE`    | `hardware`              | `hardware`, `gl` or `swiftshader` (below)              |
| `--vk-icd F`    | Mesa's and the system's | the Vulkan drivers, `:`-separated                      |
| `--viewport`    | `1600x900`              | CSS pixels; `--dpr N` sets the pixel ratio (default 1) |
| `--label TEXT`  |                         | a note kept with the results                           |
| `--headed`      |                         | shows the browser window (needs a display)             |

## Scenes

Made once by `:scenes` from golf's test models (`golf/crates/golf_test_data`), as transfer files, so
Cinema JS draws them as it draws golf-live's models, with no kernel.

| Scene          | What                                       | Bodies |
| -------------- | ------------------------------------------ | -----: |
| `multifeature` | multifeature2: one part with many features |      1 |
| `thread`       | 12-24 UNC - 2B: one threaded part          |      1 |
| `boiler`       | Boiler 4.0: an assembly                    |     76 |
| `blocks-100`   | 7 × 7 blocks, each a block and a pin       |     98 |
| `blocks-1000`  | 22 × 22 blocks                             |    968 |

The blocks repeat one small part, so their costs grow with the number of bodies alone.

## Features

`features.mjs` lists them. The base uses `preloadKernel: false`; `preloadKernel` measures the
default background read separately. `hiddenOverrides` measures tree visibility overrides.
`faceContours` styles every face through the model's inherited `borderCurves` option, so it compares
the optional surface shader with the ordinary material. Each turns on one thing over the base viewer
(every optional feature off). Each has a `kind`, so that the costs of the three kinds can be told
apart:

- `three`: Three.js classes only;
- `ts-dom`: TypeScript or page HTML work;
- `glsl`: Cinema JS's own shader code.

**When a feature lands, add it here** with the calls that turn it on, and put `run` and `compare`
results for it in its PR.

## What it measures

The page (`page.mjs`) loads the scene through Cinema JS's public API and measures:

| Metric                  | How                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Load, in stages         | from the fetched file to the first frame drawn and the GPU idle: the model, the first frame on the CPU, the wait for the GPU                         |
| Feature cost to turn on | from the call until it is drawn and the GPU is idle                                                                                                  |
| Frame time              | Cinema JS's `spin` draws a frame each animation frame. Wait for the GPU, time 120 frames, wait again. Vsync is off.                                  |
| Frame CPU and GPU       | the CPU time in Three.js's `render`; GPU time from `EXT_disjoint_timer_query_webgl2`                                                                 |
| Counts for one frame    | draw calls, triangles, shader programs, textures (`renderer.info`)                                                                                   |
| Restyles                | four restyles (16 colours, a colour for each instance, every third face of the first 3,000, clear), from the call until drawn and the GPU is idle    |
| Memory                  | page memory (`measureUserAgentSpecificMemory`; the server sends COOP and COEP), the JS heap, and the GPU memory added (AMD's sysfs, or `nvidia-smi`) |
| Page                    | the number of DOM elements, and the size of `cinema.js`                                                                                              |

Each run starts a new Chromium with a new profile on disk, so each load is cold: no HTTP, compiled
code or shader cache.

**Noise.** A change shows ▲ or ▼ when it is more than 5% and more than three times the larger
interquartile range of the two sets of runs. A count shows any change. A time or a size is not
marked unless both sides have at least 3 runs.

## Machines and GPUs

Results name their machine by the CPU, the GPU that WebGL reports, the Chromium version, the GPU
mode and the viewport. Compare results from one machine only.

- `hardware`: ANGLE on Vulkan with no display (it works over SSH). Vulkan takes a discrete GPU
  first. The runner lists Mesa's hardware drivers and those the system installs (NVIDIA's, for
  example), never lavapipe, unless `VK_ICD_FILENAMES` or `--vk-icd` says otherwise.
- `gl`: ANGLE on EGL with no display. Mesa takes the first GPU it lists, which can be an integrated
  one.
- `swiftshader`: software. Only the counts mean anything.

The run warns when WebGL reports a software renderer in the other modes. The user who runs it must
be able to open the GPU (`/dev/dri/renderD*`, group `render` on most systems).

For nested and flat animation updates, see the [assembly placement benchmark](placements.md).
