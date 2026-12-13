<!-- Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 -->

# Assembly placement benchmark

Build the release browser distribution and run the benchmark:

```sh
buck2 run -m release oss//cinema_js:measure_placements
```

The runner uses headless `/opt/google/chrome/chrome`, a 640 × 480 viewer, and
`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --no-sandbox`.
It reports the Chrome version and WebGL renderer to identify software rendering.

The nested input has five robot groups, fourteen link groups each, and two cuboid
occurrences per link (opaque visual and translucent collision). The flat input has
the same 140 occurrences and two shared geometry definitions without subgroups.
The assembly panel stays enabled. Both inputs run `style()` and `setPlacements()`
with identical translations and rotations. Each mode warms up for 40 frames and
measures 200 frames.

Update time includes input generation and the deferred style microtask. Frame time
is the interval between animation callbacks, including rendering and scheduling.
Loading, WASM compilation and camera fitting are excluded. Output reports mean and
population standard deviation; software frame times do not establish hardware GPU performance.

For before/after comparisons, copy each release `browser_dist` output outside
`buck-out`, then run the same benchmark script against both saved distributions:

```sh
node cinema_js/tests/run-placements.mjs /tmp/before-dist "$PLAYWRIGHT_MODULE"
node cinema_js/tests/run-placements.mjs /tmp/after-dist "$PLAYWRIGHT_MODULE"
```

`PLAYWRIGHT_MODULE` is the installed `playwright-core` package directory from
`.buckconfig.local`. Alternate runs without concurrent builds or tests.
