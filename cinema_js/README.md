<!-- Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 -->

# Cinema JS

A JavaScript library that draws golf CAD models in web pages. [DESIGN.md](DESIGN.md) has the design,
and [THREE-COMPARISON.md](THREE-COMPARISON.md) compares its API with Three.js.

## What it does

`createViewer(element, options)` gives a viewer of golf models in a web page. It can:

- load transfer files (`.golf-transfer`, version 15 only; an older file asks for its script to run
  again) and draw their meshes without waiting for golf WASM, each body, sheet and wireframe as an
  instance of its own; by default the kernel reads them in the background, and requests wait for
  that read. Set `preloadKernel: false` to defer it until the first kernel request.
  `model.applyChange` updates both the drawing and the saved file state. File-backed models survive
  worker loss; native tree edits supersede the file snapshot. A face painted in a transfer file uses
  its own colour; other faces use the occurrence colour, then the body's, the part's and the nearest
  coloured ancestor's. `style()` overrides them and `style(null)` restores them. Set
  `modelColours: false` in `createViewer(element, options)` to draw model files in grey instead. On
  the dark theme, edges remain light enough to see against dark parts. Colour alpha is not used.
- show golf parts (`viewer.show`), load STEP and STL files and `.b64.txt` base64 text
  (`viewer.load`), and run golf scripts in its kernel (`viewer.run`), whose exports the page calls;
- show a part again under its name as a live edit: only the faces that golf says changed are sent
  again, and styles on the other faces stay;
- style models, nodes, instances, faces and CAD edges (`style()` or properties): colour, opacity,
  visibility, surface (`shaded`, `edges`, `wireframe`), edge width, face bounds, curve shape and a
  move from where the model places it;
- turn, pan and zoom with the mouse, touch and the keyboard, with Cinema's controls written out in
  TypeScript (`src/core/navigation.ts`) and 27 named views, and experiment-JS's view cube, dark
  mode, hidden-edge and measure tools;
- pick faces, edges, marks and vertices with golf ids, measure with golf's inspection
  (`viewer.inspect`), capture PNGs, show one model in two viewers and link their cameras;
- cut models with section planes (`viewer.addSection`), with caps on closed bodies, outlines round
  the cut, a drawn plane and a drag handle;
- draw with a blend mode, depth mode (x-ray, overlay) and side, outline instances, and colour by
  normals, depth or wall thickness (`computedMaterial`); ease colour and opacity changes
  (`duration`) and run keyframes (`viewer.animate`);
- select faces into orange, green and blue groups, and place reference points, lines, axes and
  planes (described below); draw datum points, lines, arcs, planes and meshes (`viewer.addPoint` and
  the rest), and walk through a tour of views (`viewer.addTour`);
- show golf's exact difference and intersection of two instances (`viewer.difference`,
  `viewer.intersection`), load OBJ files, capture WebP, several views at once and a transparent
  background, select with left click, orbit with right drag, roll with Shift and right drag, pan
  with middle drag, and show a scale ruler (`ruler`) and a ground grid (`grid`).

Selection: by default, hover colours the visible part of the face under the cursor and draws its
boundary edges through the model in the current group colour. A click selects the face. Shift-click
adds or removes it. A left box selects fully enclosed visible faces by default. Ctrl (Cmd on macOS)
takes any face the box touches, and Alt includes hidden faces. Both modes work together. Sections,
hidden models and faces styled invisible stay excluded. A key held during a drag reverses its mode
until release. The box reads held modes from the current bindings, not from the reference tool. A
key change updates a stationary box before the next draw. Set the modes from code with
`viewer.inclusiveSelect` and `viewer.xraySelect`, in the constructor, or with
`viewer.set({ inclusiveSelect: true, xraySelect: true })`. During a box drag, the edges of the faces
that it will select show in the current group colour, also through the model. Selected face edges
use the group colour and a wider line. The dots set `viewer.selectionGroup`. `viewer.select(face)`
replaces selections in every group. Use `viewer.select(face, { group: 'green', add: true })` to
retain other selections without changing the active group. `viewer.select(null)` clears all groups.
`viewer.selectionGroups` lists orange, green and blue, including empty groups. Use
`viewer.selectionGroupOf(face)` to find a selected face's group. Pointer clicks replace only the
active group. `viewer.hovered` returns a copied public face hit, independent of the face highlight.
Subscribed `hover` events work while the reference tool is on. `pick` and `hover` events carry typed
hit arrays; `selectionchange` carries the selection, active group and all three groups.

Curve styles: use `instance.faces('Face(1v1)').style({ borderCurves: true })` to target one face's
CAD boundary edges and its contour. The contour is the surface's outline as seen from the camera,
drawn where no real CAD edge bounds it. It is separate from CAD edges. A model or node style passes
to its faces. A face's `borderCurves: false` cancels inherited targeting, but selection targets that
face regardless. A fill colour or an instance `outline` does not turn on contours. Real CAD edges
remain visible without `borderCurves`. Set `curveShape: 'tube'` with a positive `tubeRadius` in
model millimetres, either in the same patch or inherited from a parent. A generated contour remains
a screen-width line; a tube applies only to real CAD edges. `strokeWidth` is in CSS pixels for line
curves. An overlay `tube` is user-supplied geometry, not a model edge style. Contours are extracted
from each styled face's mesh and drawn as full-width lines by the CAD curve renderer, including its
hidden pass and front-depth hover and box previews. They follow the camera, sections and instance
transforms; clicking a visible contour picks its host face, while surfaces in front block ordinary
contour picks. Shaded and wireframe surfaces draw contours. Edges-only and computed looks do not.
Edges-only fills faces in the stage background colour and keeps CAD edges visible. Depth-map uses a
colour gradient across the shown depth range. Scene-normal colours normals in scene axes that match
the view cube, independent of camera motion. Thickness colours the length from the visible entry to
the first exit in that volume; later volumes do not show through. Sections clip the volume, and caps
can form its entry or exit. Open sheets without a back face in the same solid are grey. Its
automatic range is zero to the largest first-volume thickness visible in the picture. Styled face
bounds and directly styled CAD edges draw tubes even without selection or hover. Selection and hover
use the effective radius. Tubes use straight sampled segments with flat caps, follow instance
transforms and sections, and replace the thin edge while active. Removing the style restores the
thin edge.

References: `viewer.addReference({ kind: 'point', model, at: [1, 2, 3] })` returns a handle.
`viewer.references` lists the current handles. Each handle has detached `options`, `set(patch)` and
`remove()`. Listen to `referencechange` for add, update and remove events. A removed handle keeps
its options but rejects writes. A committed rebuild retains an attached reference only when transfer
history proves that its face and occurrence survive. Kernel rebuilds without provenance remove
attached references even when the face ID stays the same. Rebuilds also remove unattached
references. Removing a point removes its dependent lines. Replacing a model name does not restore
handles from the old model.

The reference tool on the view-cube wheel uses Shift for chains, Ctrl or Cmd to snap, Alt-click for
an axis, and Alt-Shift-click for a plane. The plane takes priority over the axis and chain modes;
the axis takes priority over a chain. The tool reads modes from bindings, so a configured axis
action can place an axis without Alt. Held modes require a modifier key (Shift, Ctrl, Alt or Meta)
and a binding that requires that modifier. A hold on an ordinary key is rejected because the viewer
resolves holds from modifier snapshots, not the state of ordinary keys. Use a toggle binding for an
ordinary key. Escape ends a chain. The tool previews the point or datum under the cursor.
`viewer.referenceTool.on` uses the same tool state as the wheel; turning it off clears temporary
holds but keeps placed references. References and their previews show at full strength in front of
the model and faded where the model covers them. They do not hide the model, and covered references
stay clickable. Gizmos edit axes and planes. Each has two rotation rings, 60 CSS pixels in radius
(2.5 times the orbit rings). A ring turns yellow on hover. The rings and the plane's normal arrow
are solid in front of the model and faint behind it. While a handle is hovered or dragged, the
placement preview and the selection hover are hidden. The datum follows a drag, but its stored value
changes only on release. Escape cancels the drag. Hold Ctrl (Cmd on macOS) during a ring drag to
show 15° ruler ticks and snap to them. Badges under the cube count points, axes and planes for each
colour. A badge's X removes that kind and colour; removing points also removes their lines. Badges
use a coloured edge and hide while the inspection panel is open. Hiding an attached occurrence (or
an ancestor) keeps its reference handles but removes their drawings and gizmos. Restoring visibility
redraws them. `modelvisibilitychange` reports `{ model, paths, revision }` when a model or node's
stored `hidden` or `shown` value changes, or an attached reference changes effective visibility
through styles. The revision increases with each event; `paths` contains the changed node paths
(`''` for the whole model).

Tools: the measure and reference tools turn each other off. During measurement, the viewer keeps the
selection for sharing but hides its model colours, and clicks and box drags do not select. A measure
click takes priority over reference placement and selection, even if it misses a face. The click
must match an enabled measurement binding; removing the left-click binding disables inspection.
Escape closes the measure tool before other canvas commands run, including when a measurement result
has focus. Escape cancels a box or dismisses a reference gizmo before clearing selection. The viewer
stops a browser default only for input it claims: canvas keys, wheel input, pointer presses and the
native context menu. An unclaimed press keeps the page's text selection and native context menu.
When controls and selection are off and no tool or handle owns touch input, the canvas also allows
native touch scrolling. Re-enabling an owner blocks native touch gestures on the canvas.

A left drag draws a selection box when no canvas camera drag claims it. On touch, one finger orbits,
two fingers pan, pinch zooms, and twist rolls. Touch navigation is fixed: remapping or removing a
mouse button does not change one-finger orbit, and touch bindings are not configurable. The camera
records its pivot at press. Orbit and roll ease with motion smoothing, while pan follows the pointer
directly. Named-view keys use a 200 ms transition when animation is enabled. The view cube uses 0,
300 or 550 ms for none, light or full smoothing. Reduced motion makes both immediate. The cube keeps
its world-Z directions with a Y-up viewer.

Configure input with `viewer.bindings.mouseButtons = { MIDDLE: 'orbit' }`. Commands are strings, not
numeric `THREE.MOUSE` values. Each slot write replaces that slot. Whole-map writes merge supplied
slots. Set `mouseButtons.LEFT` to `null` to disable its tap. An unbound click does not pick or
select a face.
`viewer.bindings.set({ keys: { f: [{ phase: 'key', command: { action: 'fit' } }] } })` checks all
changes before installing them. Omitted modifiers mean false; use `'ignore'` to accept both states.
`viewer.bindings.effectiveBindings` is a read-only list of resolved commands with IDs.
`viewer.bindings.reset()` restores the default bindings. Use
`viewer.set({ bindings: { mouseButtons: { MIDDLE: 'pan' } } })` to set bindings with other options.
Invalid values leave the options and gestures unchanged. Direct map writes, `reset()` and
`viewer.set` cancel active gestures and holds and stop queued camera motion. Unsupported command and
phase combinations fail validation. A bound command consumes input only when it runs. An unbound
`viewer.bindings.keys` entry returns `null`, including names such as `toString`. `viewer.dispose()`
removes public event listeners and reference visibility data. Later public writes, including
selection and binding writes, fail with `NotFound`.

Hints include combined modifier chords from the effective bindings, including Cmd on macOS. The hint
list in the bottom-left corner updates when the bindings, selection mode, reference tool or measure
tool changes. During a box drag it lists the box keys. Add a page hint with
`const hint = viewer.addHint({ keys: 'Ctrl + C', text: 'Copy selection', highlight: true })`. Call
`hint.set({ text: 'Copy faces' })` to change it, or `hint.remove()` to remove it.

Sharing: a page shares
`{ "golf_selection": { "format": 4, "generation": "…", "version": 1, "groups": [ … ], "tree": { "selected": null, "hidden": [] }, "revisions": null, "omitted": 0, "unsupported": 0 } }`.
Each group has a `colour`, `faces` and `references`. Each `faces` entry identifies a model,
occurrence and part once, with `ids: [{ id, instance? }]` for the selected faces. Project entries
include `artifact`, `fingerprint` and `occurrence`. References keep their model-space coordinates.
When there is a selection or reference, Ctrl+C (Cmd+C on macOS) copies readable group lines and the
complete JSON record. In an artifact open next to a conversation, Ctrl+C instead adds the selection
to the chat box as one attachment, with the JSON record if it fits in 4 KiB. If even the lines do
not fit, it copies to the clipboard. The highlighted hint shows the shortcut. Older formats,
including format 3, are refused; reload the page for format 4. The sharing component converts
reference handles to plain data and checks the current model owner and attached face. Hidden or
invalid references count as unsupported. `modelvisibilitychange` refreshes the record when model or
node visibility changes; reusing a model name does not restore an old owner. A page claims copy with
`viewer.onAction('copySelection', () => boolean)`: only a handler with content returns `true`. A
focused canvas routes the key through its bindings; outside the canvas one page listener routes copy
to the active share. Editable fields and selected text keep native copy. Removing the share
unregisters its claim and hint.

The assembly tree is shown at the top left by default (`assemblyTree: false` turns off its panel).
It lists models and their hierarchy of nodes and occurrences, including report overlays under
Reports. Click a name to target it without changing face selection; the eye sets the model or node's
`hidden` state. The tree's `state.hidden` reads explicit hides from those handles; a row's
`effectiveHidden` also reflects its parent and authored visibility. `viewer.tree.select`, `hide` and
`setModelInfo` change this viewer's tree. `viewer.on('treechange', callback)` reports `tree.select`
and `tree.hide` changes; direct `node.hidden` writes instead report `modelvisibilitychange`. When a
model is removed its tree targets are cleared. Tree-only changes can be shared in the format-4
record. Captures do not include the panel or its target outline.

Temporary appearance: `viewer.setDisplayLayer(name, entries)` replaces a named layer, where each
entry is
`{ target: modelOrNode, style: { color?, outline?, faceOpacity?, edgeOpacity?, hidden? } }`. The
optional third argument `{ capture: false }` excludes that layer from `viewer.capture()`; otherwise
layers appear in captures. The tree highlight uses a non-capture layer, while slider frames appear
in captures. `viewer.setDisplayLayer(name, null)` clears it. Opacities multiply the existing face
and edge opacities separately; hiding affects drawing and picking. The layer belongs to the viewer
and does not change `node.hidden`, styles or `modelvisibilitychange`. Layers stack in insertion
order: later defined colours and opacities override earlier ones, while hides from any layer remain
hidden. Clearing a layer restores the user's own appearance exactly. Targets must be current
handles; writes after `viewer.dispose()` throw.

Revisions: `viewer.revisions({ stops, pairs, position? })` shows a built-in slider over adjacent
revision pairs. Each stop has `{ key, label, objects: [modelOrNode], base: { model, path } }`:
`objects` are the **original source models or occurrences**, not difference regions. Each pair
provides `common`, `removed`, `added` object arrays (empty means empty), `method: 'exact' | 'mesh'`,
`fallback`, `deviation`, `ignored` and `totals: { common, removed, added, net }` in mm³. `Model` and
`Node`/`Instance` targets also work in packed offline bundles. At each stop the source retains its
own colours and edges. Between stops, `u` of the way from the earlier source to the later one, the
regions are surfaces only and never draw edges. The common region turns from the earlier source's
`viewer.effectiveBaseColor({ model, path })` to the later source's, at opacity 1. Removed material
stays solid until `u = 0.2`, is at opacity 0.65 at the middle and is gone by `0.8`; it turns from
the earlier base colour to red by `0.4`. Added material appears after `0.15`, is at 0.65 at the
middle and is solid by `0.75`; it turns from green to the later base colour between `0.5` and `0.9`.
Each curve eases between those points with smoothstep, so it has no corners (`REMOVED_OPACITY`,
`REMOVED_TINT`, `ADDED_OPACITY` and `ADDED_TINT` in `src/api/revisions.ts`). The sources draw the
edges: the earlier source's follow the removed opacity and the later source's the added opacity.
Leaving a stop, its source's surfaces fade out over the regions for `u` in `[0, 0.05]`; the later
source's surfaces fade in over `[0.95, 1]`, where the added material and the later edges are already
whole, so a stop and its regions meet without a visible change. Moving back gives the same frames
for the same `u`. Only drawn surfaces pick. The control has a node on the track for each stop, the
current one filled, and the stop's label above it: the first label at the left end, the last at the
right end and the others centred, shortened with an ellipsis (full name as a tooltip) where they
would overlap. A click on a node or label goes to that stop, and a release within 8% of a pair from
a stop snaps onto it. The range is the one keyboard control: arrows step 5% and land on each stop,
PageUp and PageDown go to the next stop, and Home and End to the ends. The Added, Removed and Shared
badges under the track turn the surfaces of that kind of region on and off (`aria-pressed`); the
sources' edges and surface fades stay. The viewer keeps their state, in memory, across moves and new
`viewer.revisions` calls. The range's `aria-valuetext` gives the position.
`controller.setPosition(position)` previews; `{ commit: true }` commits and emits `revisionschange`
with `{ state: { position, from, to, fraction }, committed }`. Release, node and label clicks and
keyboard moves commit automatically. `controller.setSuspended('playback' | 'presentation', on)`
releases just revision masks until both independent reasons clear. The frames use the named
`revisions` display layer rather than authored visibility. `viewer.revisionRegionState` returns a
copy of the badge settings; `viewer.setRevisionRegion(region, on)` changes one. Call
`controller.dispose()` or `viewer.revisions(null)` to remove the slider and revision styles without
modifying authored styles. Only one slider may be active per viewer; a new call replaces the old
one.

Difference and intersection leave both input parts and their editing streams unchanged.

DESIGN.md section 5 lists each call and option. The viewer fits the camera as shown bounds arrive or
change. If the aspect is unknown, it fits after the first layout. The first camera move by the page
or controls, including `camera.fit()`, `setView()`, `setState()`, `home()` or a link, ends automatic
fitting for that viewer. Later model edits do not move it.

Link two views with `const unlink = viewer.link(other)`. For a group, use
`const unlink = link([viewer, other, third])`. Call `unlink()` to stop sharing changes. All three
channels are on by default. A full link copies world orientation, target, visible height and the
fitted zoom baseline. Projection, fov, film gauge, lens shift and crop stay local.

For two views that start at front and top, use
`viewer.link(other, { rotate: true, pan: false, zoom: false })`. A partial `rotate` link passes the
source rotation change to the other view. It keeps their initial relative orientation, targets and
heights. `pan` shares the target in model coordinates. `zoom` shares the visible height in mm.
Disposing a viewer removes its links. A group needs two distinct live viewers and an enabled
channel.

To use the default orbit rule explicitly, set `viewer.orbitPivot = 'auto'`. It uses the box centre
when the full bounding sphere fits. Otherwise it uses the centre hit. The choice stays through
orbits until pan, zoom, a camera change or a bounds change. For a fixed box-centre rule, set
`viewer.orbitPivot = 'modelCenter'` and leave `modelClickPivot` off.

## Animated assemblies

Transfers retain their group and occurrence tree. `model.children`, `node.children`, `parent`,
`traverse`, `find`, tree selection and ancestor visibility use the transfer's child-index paths.
The transfer root is represented by the model. Flat transfers retain `/0`, `/1`, etc. Repeated
occurrence names retain their existing `_2`, `_3` suffixes; groups keep their authored names.

```ts
model.setPlacements(paths: readonly string[], matrices: Float32Array | Float64Array): this
```

Load the transfer once, resolve link paths once, and reuse a packed array each frame:

```js
const model = await viewer.load('robots.golf-transfer');
const paths = linkNames.map((name) => model.find(name).path);
const matrices = new Float64Array(paths.length * 16);
function animate() {
  solver.writeWorldPlacements(matrices);
  model.setPlacements(paths, matrices);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
```

Each consecutive 16 values is a **column-major, world-space occurrence placement** for the
corresponding path. Translation occupies indices 12–14 and is in **millimetres**. Rotation is a
unit, right-handed 3×3 matrix; the last row is `[0, 0, 0, 1]`. Scale, shear, reflections,
non-finite values, duplicate paths, group paths and incorrect buffer lengths are rejected before
any changes are applied. Float32 rotation rounding is accepted. The input is copied synchronously,
so a WASM memory view can be reused immediately.

World placements match a solver's output without recomputing its kinematic tree in JavaScript.
Every instance has its own world placement: moving one does not move its descendants. Update all
moving links, including the visual and collision occurrences, in the same call. A body retains
its local placement within the occurrence. Existing `position` and `rotation` styles remain local
offsets: drawing uses `worldPlacement × styleOffset × bodyPlacement`. Start animation with zero
style offsets when matrices describe the complete link motion.

The batch updates transforms synchronously and requests one frame. It retains geometry buffers,
BVHs, materials, visibility and selection; it does not re-tessellate or process appearance.
Previously queued style changes are flushed first. Picking, outlines, bounds and new measurement
requests use the latest placements. Moving measured geometry clears the open measurement result
and its pending request; select surfaces again to measure the new pose. Placements belong to one
viewer and reset when its model tree is replaced, including by a transfer change. Styles and
visibility continue to follow the ordinary model lifecycle.

Run `buck2 run -m release oss//cinema_js:measure_placements` for the 5 × 14 link example, with a
visual and collision occurrence per link. It compares `style()` and matrices in system Chrome
with SwiftShader; see [the benchmark method](bench/placements.md).

## Camera projection

`viewer.camera.projection` is `'orthographic'` by default; `'perspective'` keeps the direction,
target, up and visible height at the target plane when switching. `camera.fov` is the vertical field
of view in degrees (default 50); `camera.filmGauge` is the larger film dimension in mm (default 35).
`camera.setFocalLength(mm, aspect?)` and `camera.getFocalLength(aspect?)` use that gauge and the
full image aspect. Pass the photo aspect for a detached camera. `camera.filmOffset` is a horizontal
lens shift in film-gauge mm. Positive values shift the image left. Use
`camera.setViewOffset(fullWidth, fullHeight, x, y, width, height)` for a pixel crop of a full image.
Call `camera.clearViewOffset()` to remove the crop. These two controls have different units and
purposes. Both follow Three.js. In perspective `camera.position` is the eye and setting
`camera.height` moves the eye, not the lens. `camera.zoom` remains fitted target-plane height
divided by current target-plane height; Three.js perspective zoom instead changes the field of view.
`fit()` keeps the field of view fixed. There are no public near/far settings. Orthographic JSON is
unchanged; perspective JSON includes lens and distance. The viewer renders and picks perspective
views. The ruler is hidden in perspective: no single mm-per-pixel scale applies at every depth. The
view cube remains orthographic but follows the view orientation. Programmatic camera changes,
including projection switches, update the image. In perspective, wheel and pinch dolly the eye at
fixed fov (step factor `1 + 0.05 × deltaY / 100` for the wheel). With `zoomToCursor`, they follow
the cursor ray towards the picked surface, stopping at least 0.01 mm or 0.1% of the model diagonal
before it. Without a hit they dolly towards the target. At the minimum eye–target distance (the
larger of `minHeight` converted to distance, 0.0001 mm and 0.001% of the model diagonal), the target
advances with the eye instead of stopping (infinity dolly). Pan uses the depth of the pivot; two
fingers can pan and roll while pinching. Height and zoom limits use the target-plane height.
Orthographic controls use the same drag bindings.

`viewer.capture({ camera, width: 1600, height: 1200 })` renders a PNG at exactly that pixel size
(default `dpr: 1`) using the supplied camera's eye, lens and view offset without moving the live
view. `views: [camera, 'front']` creates a contact sheet; named views inherit the live projection
and lens, and fit to the model at the requested aspect. Clipping planes are derived from the placed
model bounds for both the live view and captures; the perspective near plane is positive and stays
at most one percent of the eye-to-target distance (or half the distance to the nearest bounds
corner), while far extends ten percent past the most distant corner.

To match a 1600 × 1200 photo, set the eye, target, lens and crop on a detached camera:

```js
const photo = new Camera({ projection: 'perspective', target: [0, 0, 0], position: eye });
photo.setFocalLength(50, 1600 / 1200); // mm, full photo aspect
photo.filmOffset = 1; // optional lens shift in mm, moves the image left
photo.setViewOffset(1600, 1200, 0, 0, 1600, 1200); // optional pixel crop
const png = await viewer.capture({ camera: photo, width: 1600, height: 1200 });
```

For a fitted named view instead, use `new Camera({ view: 'front', fit: model })` in `capture`.
Cinema applies the view and fit at the capture aspect without changing the detached camera.

## Overlay shapes

`viewer.setOverlay(name, shapes)` replaces one named group of boxes, lines, tubes, filled polygons,
points, labels or dimensions in model millimetres. Use `null` to remove the group. Each shape has a
`style` with a CSS colour, optional opacity, width in CSS pixels, dash, depth, halo and lighting.
Labels follow the camera. The report walkthrough uses this API rather than access to a Three.js
group.

## Navigation

Each option is also a property, as in Three.js's controls: `viewer.motionSmoothing = 'full'`.

| Option or call           | What                                                                                                                                                                                                                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orbitPivot`             | `'auto'` (default): box centre if its bounding sphere fits on screen, otherwise the centre hit; keeps that choice across orbits until a pan, zoom, code-set view or bounds change. `'viewCenter'`: centre ray hit, kept until a pan; `'modelCenter'`: box centre |
| `modelClickPivot`        | `true`: a press on the model uses that point instead of `orbitPivot`, including `modelCenter`                                                                                                                                                                    |
| `motionGizmo`            | Cinema's orbit rings at the pivot (default on)                                                                                                                                                                                                                   |
| `motionSmoothing`        | `'none'`, `'light'` (default) or `'full'` (as experiment-JS)                                                                                                                                                                                                     |
| `zoomOutLimit`           | the least share of the view the model covers zoomed out (default 0.01)                                                                                                                                                                                           |
| `panLimit`               | the viewport sizes the model can be panned within (default 4)                                                                                                                                                                                                    |
| `minHeight`, `maxHeight` | the view's height range in mm, inside the precision limit                                                                                                                                                                                                        |
| `viewer.home()`          | the home button's next step: orientation, then position, then zoom                                                                                                                                                                                               |
| `viewer.heightLimits`    | the heights the controls zoom within                                                                                                                                                                                                                             |

DESIGN.md section 8.1 has the details.

golf runs in a worker by default (`kernel: 'worker'`), or on the page (`kernel: 'page'`), where the
page can also use golf's own API through `golf`.

## Kernel files

The bundled route keeps `worker.js` and golf's files beside `cinema.js`. When `cinema.js` comes from
an exact semver `@design-once/cinema-js@<version>/` URL (such as jsDelivr or unpkg), the viewer
loads golf's files from the matching `@design-once/golf-js@<version>/` URL instead. A range or tag
URL (such as `@latest` or `@1`) is rejected: use an exact version or set `assets.kernelBaseUrl`. For
another layout, pass
`createViewer(element, { assets: { kernelBaseUrl: 'https://example.org/kernel/' } })`. The URL is a
directory containing `golf_js.js`, `golf_js_bg.wasm` and `golf_js_wasm.js`; `worker.js` remains
beside `cinema.js`. Relative directory URLs resolve against `cinema.js`, not the page. The option is
set only at creation. The viewer tries binary WASM first, then the base64 JavaScript module if fetch
or compilation fails. This lets an artifact with blocked CDN fetches load the kernel as a script,
while a Site that allows CDN fetches uses binary WASM. Parts passed to `viewer.add` or returned by
`viewer.toPage` must use the same kernel directory as the viewer; a worker-mode viewer does not
change the page-wide `golf` proxy.

## Examples

`buck2 run oss//cinema_js:serve` serves the examples with the library beside them. Open
`http://127.0.0.1:8080/basic.html` (a STEP file: click a face) or `/scripts.html` (a golf script
with a slider).

An instance's `groups` are its ancestor labels; `groupRefs` identify their separate occurrences
within that model. `body` is the shared body index in its transfer file. Node `hidden` and `shown`
override ordinary visibility styles; hidden takes precedence. `rulerUnit` selects mm, cm, m or in.

`model.hidden` hides a whole model and keeps it loaded, so a page that switches between models, such
as versions of a part, loads each once. A hidden model has no box, so fitting and the spin leave it
out. `model.remove()` frees a model. It drops the model from golf's kernel too, which needs golf's
WASM, unless the kernel never read the model. `createPresenter` keeps the last 3 versions it showed
(`keep` sets the number) and hides the others.

`grid: true` draws a grid on the ground plane through world zero: XY when `upAxis` is `z`, XZ when
it is `y`. It is off by default. The lines are 1, 2 or 5 times a power of ten apart, at least 40 CSS
px on the target plane, with a darker line every ten and the axes in red (X), green (Y) and blue
(Z). It fades out between one and two view heights from the target, and as the view turns edge on to
the plane. Models in front hide it; see-through parts show it. Captures, picks and fitting leave it
out.

## Simulation playback

`loadSimulation(viewer, recording)` loads a version 1 recording from `golf_simulation` or Python's
`golf_py.Simulation`. It returns play, pause, seek, speed, and disposal controls, plus named models,
current poses, joint readings, and collision markers. Geometry loads once; playback updates its
poses.

Open `/simulation.html` with the example server for a robot-arm demo and recording file picker. See
[the simulation guide](../golf_simulation/README.md#cinemajs-playback) for Rust and Python exports.

## System recordings

`golf_simulation`'s system models (`SystemRun.export`, Python's `Run.export`) write a system
recording: a JSON file with format `golf-system-recording`, version 1 or 2. It holds the model's
metadata (components, variables, nodes, elements, events, monitors, groups), the recorded variables,
the run's events and monitor results, and optionally parts with bodies that say which variables move
them, plus suggested scopes, measures, point traces and exaggeration. The page only shows the run;
it does not run the model.

Version 2 supports lossless constant and decimal-delta blocks, with raw arrays where they need less
space. `readSystemRecording` decodes these blocks into the same numeric columns as version 1.
Compression preserves plot samples, interval extrema and event times. See the
[recording format](../golf_simulation/README.md#system-recordings).

Playback derives simulation time from elapsed wall time. At speed 1, ten simulated seconds take ten
seconds of playback. Delayed refreshes skip intermediate states; sample density does not set
playback duration. The complete recording loads before playback. Plot detail remains independent of
animation refresh rate.

A decimated series has one entry per recording interval (`recording.interval` s) in which it has
samples, in `segments`: `{start, min, max, last, min_step, max_step}`. Entry `k` of a segment is
interval `start + k`; a new segment starts only after intervals without samples. The minimum's time
is `(start + k) * interval + min_step[k] * recording.timestep`, and the maximum's likewise. `last`
is the value at the interval's last sample; the reader shows it at the interval's end, or at
`recording.end_time` (the run's time at export, required) for the run's final interval. Full-rate
series are a value per entry of `full_rate_times`.

- `readSystemRecording(input)` checks and copies a recording; segment columns become
  `Float64Array`s. Older series layouts, without `segments`, are refused. An error names the first
  wrong field, for example `bodies[0].motions[1].variable is not a recorded variable`.

- `fetchSystemRecording(url)` fetches JSON or gzipped JSON (`.json.gz` served as is) and reads it.

- `sampleSystem(recording, variable, t)` gives a variable's value at `t` in its unit. Full-rate
  samples count inside `recording.full_rate_windows` (none listed: the whole run); outside them a
  variable with a decimated series uses each interval's `last` value at the interval's end, after
  the earliest extreme of each segment's first interval, and one without holds its last value.
  `traceSystem` gives min, max and middle values over equal spans of time, which scopes draw; spans
  inside full-rate sample spans use those samples, without the coarse interval extremes. Spans
  between full-rate windows with no series are left empty.

- `sampleSystemBodies(recording, t, scales?)` gives each body's placement. A body's motions apply in
  order, each in its parent's frame, after the parent's placement; each moves by
  `(value - offset) * scale` mm or rad. With `scales`, the value is exaggerated first:
  `systemMotionScales(recording, factors)` gives, for the `views.exaggeration` entries, each
  motion's `{ factor, shift }`, and the motion uses `value * factor + shift`. One entry at factor k
  gives `about + (value - about) * k`, where `about` (0 by default) is in the motion's variable
  unit, such as a spring's rest position; entries that share a motion apply in order.

- `systemTracePath(recording, trace)` gives where a point fixed in a body is over the run, and
  `systemTraceShapes(path, t)` the overlay shapes up to `t`.

- `loadSystemRecording(viewer, input, options)` loads the parts and returns a `SystemPlayback`.
  `input` is a recording or its URL. A part is base64 transfer text (`transfer`) or a URL
  (`transfer_url`) resolved against the recording's URL (`options.url`, else the URL fetched, else
  the page); `partSource(part, url)` loads parts some other way. The playback has play, pause, seek,
  `onChange`, `value(variable)`, `poses`, the models, the traces (drawn as a viewer overlay,
  `traces` to hide them; `traceColour` takes any CSS colour) and `setExaggeration(entry, factor)`.

- Who owns the part models: without options, the playback owns the models it loads, and `dispose()`
  removes them with its overlay. A transfer model the kernel never read is removed without starting
  the kernel, so pages without the kernel can dispose. Models the caller passes belong to the
  caller, and no playback removes them:

  - `models`: a map from part name to models the caller loaded. They are used and moved as they are.
  - `sharedModels`: a map the caller keeps to share parts between recordings. A part found in it is
    used; a missing one is loaded once, also when several recordings load at the same time, and
    added to it. Parts with the same name must have the same geometry. When no playback uses the
    models, call `model.remove()` on each and clear the map.

  ```js
  const parts = new Map(); // the page owns these models
  let playback = await loadSystemRecording(viewer, 'jobs/rapids.json.gz', { sharedModels: parts });
  // Changing jobs: the new recording reuses the parts; disposing leaves them in the viewer.
  await playback.dispose();
  playback = await loadSystemRecording(viewer, 'jobs/profile.json.gz', { sharedModels: parts });
  // Leaving the page section: remove them.
  await playback.dispose();
  await Promise.all([...parts.values()].map((model) => model.remove()));
  parts.clear();
  ```

Components take a container and a `SystemPlayback`, or a recording to show without a clock. Each
returns `{ element, dispose }` and more, and follows the playback time:

| Function                | What it shows                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `createSystemScopes`    | variables against time on canvases: min/max band, value line, cursor, labels, dashed series and limit lines; wheel or pinch zooms in time, drag pans, click seeks; probe |
| `createSystemDiagram`   | an SVG block diagram, one component level at a time, with a breadcrumb; signal wires from `readers`, physical nodes from element `terms`, constraint groups; values      |
| `createSystemEvents`    | the event log with actions; click seeks; past and current events marked                                                                                                  |
| `createSystemMeasures`  | monitor results with limits, margins and pass or fail, from `views.measures`                                                                                             |
| `createSystemInspector` | playback controls, a Traces button and exaggeration sliders over all four; with a viewer, picking a part plots the variables that move it                                |

Scopes convert values between units of one kind (m, mm, µm; rad, deg, rev; rad/s, rpm; `1` and `%`;
and compound SI units) and draw a scope's `limits` in its unit. A scope rejects incompatible axis
units. Separate unit kinds include angular rates and cyclic frequencies, angles and ratios, and
torque and energy. The probe scope has one row per kind of unit. Point at a chart or tap it to
inspect the time and values. The readout overlays the plot; playback does not change the legend or
the inspected values.

In the diagram, click a block to plot its outputs, double-click it (or Open, or Enter) to see
inside, and click a wire to add it to the probe scope. The layout is layered by signal flow: each
column ordered to cross fewer wires and level with what it connects to; node lanes that do not
overlap share a row; a transformer or lock group is a dotted outline around its node lanes. Fit
shows a level across the width but never with text below `minTextSize` (10 px by default): a wider
level scrolls, and Ctrl or ⌘ with the wheel, a pinch, or − and + zoom. `height` is the most height
it takes before it scrolls. `systemDiagramModel(recording, path)` gives the blocks, wires, node
junctions and groups of a level without drawing them.

The components have a light and a dark theme (`theme: 'light' | 'dark' | 'auto'`, changed later with
`setTheme`). `auto`, the default, follows the page: its `color-scheme` if it is `light` or `dark`,
else whether the nearest background is dark, else the system's colour scheme. It checks again when
the system's scheme changes, and when the `class`, `style`, `data-theme` or `data-color-scheme`
attribute of an element above the component changes. The theme sets the component's `color-scheme`,
and every theme colour is `light-dark(light, dark)`.

Every colour is a `--system-<name>` custom property a page can set on the container (`--system-bg`,
`--system-fg`, `--system-accent`, `--system-limit`, `--system-series-1` to `-6`, ...;
`SYSTEM_THEMES` lists them). One value can cover both themes:
`--system-bg: light-dark(white, #111)`. Colours in a recording (`views.scopes[].series[].colour`)
and in options take any CSS colour, `light-dark(a, b)` and `var(--x)` included; `var(--series-2)`
names a theme colour. The scopes resolve them inside the component for the canvas, so `light-dark()`
follows the component's theme, and resolve them again when the theme changes. After a page changes a
`--system-*` value without a theme change, `setTheme` with the same theme resolves the colours
again. Below 820 px the inspector stacks into one column.

Open `/system.html` with the example server for the turntable arm of
`golf_simulation/examples/system/arm_slider.py` and a recording file picker.

## Targets

| Target                                     | What                                                     |
| ------------------------------------------ | -------------------------------------------------------- |
| `oss//cinema_js:dist`                      | `cinema.js`, `worker.js` and golf's WASM files, to serve |
| `oss//cinema_js:shipping_dist`             | the same, minified                                       |
| `oss//cinema_js:serve`                     | the examples on `http://127.0.0.1:8080/`                 |
| `oss//cinema_js:unit_test`                 | the Node unit tests, run in CI                           |
| `oss//cinema_js:typecheck`                 | `tsc` over `src/`                                        |
| `oss//cinema_js:browser_simulation`        | recorded physics playback and capture in Chromium        |
| `oss//cinema_js:browser_system`            | system recordings: parts, diagram, scopes, example page  |
| `oss//cinema_js:browser_scene`             | the scene and its buffers in Chromium                    |
| `oss//cinema_js:browser_report`            | report walkthrough                                       |
| `oss//cinema_js:browser_edges_styles`      | CAD edges and styles in Chromium                         |
| `oss//cinema_js:browser_contours`          | styled surface contours in Chromium                      |
| `oss//cinema_js:browser_cube_capture`      | the view cube and capture in Chromium                    |
| `oss//cinema_js:browser_grid`              | the ground grid in both projections and up axes          |
| `oss//cinema_js:browser_perspective`       | off-centre photo-size capture and face picking           |
| `oss//cinema_js:browser_end_to_end_worker` | the public API end to end, kernel in a worker            |
| `oss//cinema_js:browser_end_to_end_page`   | the public API end to end, kernel on the page            |
| `oss//cinema_js:measure_wasm_load`         | the WASM load times below                                |
| `oss//cinema_js:measure_replace`           | the whole-body replace times below                       |

The `browser_*` and `measure_*` targets are `cinema_local`: they need a browser and a GPU driver on
this machine, and CI does not run them. Run the `browser_*` targets after a change to `render/`,
`api/`, the kernel's worker or the test pages.

`buck2 run fmt` formats and lints this folder with Biome (`biome.json`).

## Publishing

Cinema JS is published on npm as `@design-once/cinema-js`, and golf's kernel as
`@design-once/golf-js`. Both are staged from `oss//cinema_js:shipping_dist`, the build golf-live's
wheel also carries. A full release has the wheel's version and the `latest` dist-tag; each merge to
main publishes an `x.y.z-dev.<UTC time>` version with the `beta` dist-tag. "npm packages" in
`golf_live/README.md` tells how they are staged, checked and published. The `designonce/cinema-web`
Pages site and the `@design-once/cinema-web` package hold the releases of the earlier Bevy viewer,
the last of which is 0.2.6; they are not this library.

## Measurements

Chromium 147, headless, on the development machine (2026-11-05), the median of five runs.
`buck2 test oss//cinema_js:measure_wasm_load oss//cinema_js:measure_replace` runs them again and
prints `MEASURE` lines.

| What                                                                     | Time               |
| ------------------------------------------------------------------------ | ------------------ |
| golf's WASM (53 MB): fetch `golf_js_bg.wasm` and compile                 | 67 ms              |
| golf's WASM: import `golf_js_wasm.js` (71 MB of base64), decode, compile | 731 ms             |
| Whole-body replace, `multifeature2.step` (1 part, 12,454 triangles)      | 239 ms, 2026-12-07 |
| Whole-body replace, `12-24 UNC - 2B.step` (1 part, 6,276 triangles)      | 113 ms, 2026-12-07 |

A whole-body replace is `meshByFace` at chord 0.12 mm and 15°, `BodyBuffers.apply` and one draw, on
the page's thread.

The reusable `createSimulationInspector(container, playback)` UI provides playback controls, frame
stepping, joint and part inspection, load history plots, and event navigation. Joint selection
highlights connected parts. Part controls hide or isolate geometry. Call `inspector.dispose()`
before disposing the playback. The inspector displays recorded data; it does not rerun physics.

Place the inspector container over the viewer with the same size and pass `{ viewer }` as its third
argument. The viewport remains interactive. A collapsible side panel holds details and plots; the
bottom bar controls playback. Click a model or joint marker to inspect it. Joint axes and motor load
gizmos follow the simulation in 3D. Orange arrows with one cone show motor force. Blue arrows with
two cones show motor torque. Nonzero torque also has a curved direction arrow around its axis. Exact
values stay in the inspector. Use the Joints and Motor loads buttons to toggle the overlays.
`gizmoSizeMm` sets the joint gizmo size.

`forceFullScaleN` and `torqueFullScaleNm` set the loads at maximum arrow length; both default to 10.
`maxLoadLengthMm` defaults to 60. The settings panel also controls these values. Below 0.1% of full
scale, arrows stay below 1% of maximum length. They grow rapidly to 25% length at 1% of full scale,
then grow linearly to maximum length. Loads beyond full scale use maximum length. Arrow direction
preserves the load sign.

`simulationGizmoShapes(frame, options)` also returns world-space shapes for `viewer.setOverlay`. The
shapes show signed motor effort on the child, sampled from the final solver substep. They do not
show constraint reaction loads or unrecorded contact forces.
