# Cinema JS in a page

- [Parts and faces](#parts-and-faces)
- [Controls and bindings](#controls-and-bindings)
- [Curve styles](#curve-styles)
- [Section views, notes and measurements](#section-views-notes-and-measurements)
- [Switching between models](#switching-between-models)
- [Camera](#camera)
- [Showing faces inside a part](#showing-faces-inside-a-part)
- [Own shapes](#own-shapes)
- [Rules](#rules)

These are the viewer calls for parts, faces, sections, notes, measurements, picking, cameras and
overlays. For a session page, first use [the feed-backed viewer](feed-and-components.md):
`loadViewer({stage, message, feed})` creates a presenter backed by `feed.model(version)` and
`feed.extras(result)`. Subscribe to feed changes to show new versions; reset the viewer when the
feed's generation changes. The `bundle.json` path below is for a **static folder** made with
`golf bundle` (or a review/spin starter). `.golf/pages/shared/page.js` uses:

```js
import { createViewer } from './cinema.js';
const viewer = createViewer(document.querySelector('#stage'), { theme: 'auto' });
const { model: saved } = await (await fetch('./bundle.json')).json();
const model = await viewer.load(saved.path);
const plate = model.find('bodyB');
```

Model files supply part, body and face colours. Page styles override them; `style(null)` restores
file colours. Use `createViewer(element, { modelColours: false })` to draw files in grey instead.

## Parts and faces

| Call                                                          | Gives                                                                      |
| ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `model.find('Mounting Plate')`                                | The instance or node of that name; `findAll(name)` gives every match       |
| `instance.group`                                              | The group that contains the part                                           |
| `instance.faceIds`                                            | The ids of the part's faces, such as `Face(12v4)`, as `inspect` gave them  |
| `instance.centre()`, `instance.centre('Face(12v4)')`          | The middle of the part, or of one face, placed in the model, CAD mm        |
| `instance.bounds()`                                           | `{min, max}` of the part, placed                                           |
| `instance.faces(['Face(12v4)'])`                              | A selection, for `inspect` and `style`                                     |
| `selection.style({ color: '#d64541' })`                       | Colours those faces; `style(null)` clears it                               |
| `selection.style({ side: 'double' })`                         | Draws those faces seen from either side; the others keep the part's side   |
| `instance.groups`                                             | Every group the part is in, the outermost first, such as a STEP file's     |
| `instance.body`                                               | Its body in the file: instances with one body are copies of one part       |
| `viewer.tree.state`                                           | The selected model/occurrence and explicitly hidden targets                |
| `viewer.tree.select({ model: model.name, path: plate.path })` | Highlights an occurrence without changing face selection                   |
| `viewer.tree.hide({ model: model.name }, true)`               | Hides the model and its descendants in the tree, without editing its style |
| `node.hidden = true`                                          | Hides this node and its descendants                                        |
| `node.shown = true`                                           | Draws it and all under it over any style, unless it is also `hidden`       |

`viewer.setDisplayLayer(name, [{ target: modelOrNode, style: { color?, outline?, faceOpacity?, edgeOpacity?, hidden? } }], { capture?: boolean })`
sets a temporary appearance. Layers appear in captures by default; `{ capture: false }` excludes
one, as the tree highlight does. Clear it with `viewer.setDisplayLayer(name, null)`; it never
changes node visibility or styles, and restoring the layer returns to the user's own appearance.
Targets must be current handles. `viewer.revisionRegionState` is a copy of the slider's badge
settings; `viewer.setRevisionRegion('added' | 'removed' | 'common', on)` changes one.

The assembly tree appears by default, including report overlays under Reports. Its eyes hide a
model, transfer group or occurrence; children of a hidden parent are dimmed, but only explicit hides
appear in `viewer.tree.state.hidden`. Click a row to highlight it; Escape clears the tree target,
not face selection. `viewer.on('treechange', ({state}) => ...)` reports selection and explicit
hides. A target uses the viewer's runtime model name and an optional occurrence `path`. A replaced
model invalidates stale targets.

`viewer.select(face)` replaces selections in all groups. Use
`viewer.select(face, { group: 'green', add: true })` to keep other selections. This does not change
`viewer.selectionGroup`. `viewer.select(null)` clears all groups. `viewer.selectionGroups` lists
orange, green and blue, including empty groups. `viewer.selectionGroupOf(face)` finds a selected
face's group. Pointer clicks replace only the active group.
`viewer.on('selectionchange', event => ...)` reports `selection`, `group` and `groups`.
`viewer.on('pick', event => ...)` and `viewer.on('hover', event => ...)` report typed hit arrays.
`viewer.hovered` returns a hit with a copied point. Subscribed hover works while the reference tool
is active. Faces highlight by default.

Add a reference with `viewer.addReference({ kind: 'point', model, at: [1, 2, 3] })`. The `model` is
a shown `Model` or its name. The returned handle has `name`, `kind`, `model`, `removed`, detached
`options`, `set(patch)` and `remove()`. A patch can change the point's coordinates or group, but
cannot change its name, kind or owner. Use `viewer.references` for a read-only snapshot of handles.
Subscribe with `viewer.on('referencechange', event => ...)` for `add`, `update` and `remove`
changes. Do not call collection methods on `viewer.references`. Use `viewer.referenceTool.on` to
turn placement on or off. It uses the same state as the wheel button. Turning it off clears held
modes and pending placement, but keeps placed references. There is no `referenceTool.toggles`
property. The bindings resolve axis, plane, chain and snap for placement and preview. Plane takes
priority over axis and chain; axis takes priority over chain. A configured axis action can place an
axis without Alt.

An `on: { path, id }` attachment must name a face in the current model. After a committed rebuild,
only transfer history that proves the same face, occurrence and body keeps an attached reference. A
kernel rebuild without this proof removes it. A rebuild also removes references without a face
attachment and lines whose endpoints were removed. Removing the model removes all its references
from every viewer that shows it. Removed handles keep their options but cannot change them.
`modelvisibilitychange` carries `{ model, paths, revision }` when a stored model or node `hidden` or
`shown` value changes, or an attached occurrence changes effective visibility through styles. The
revision increases for each event; `paths` contains changed node paths (`''` for the model). Sharing
rechecks that occurrence and the handle's owner. The format 4 record contains only plain option data
and current artifact identity, not wrappers or owner tokens. Hidden, stale or mismatched attachments
are counted as unsupported.

`instance.part` gives an editable fork. `model.instancesOf(part)` and `model.replace(part, edited)`
look for definitions shown from that stream. If none match, a getter fork selects its source. It
keeps this association when a transfer change updates the definition. If several match, an exact
`part_key()` and the part name, when set, must identify one definition. For an ambiguous part, pass
one of the definition names listed in the error as a string.

## Animated assemblies

Transfer groups and occurrences remain nested in `model.children`, `node.children` and the
assembly panel. Resolve link occurrences with `model.find(name)` or `model.instance(path)`.
Load once, then call `model.setPlacements(paths, matrices)` for animation. `paths` is an array of
unique instance paths; `matrices` is a `Float64Array` or `Float32Array` with 16 values per path in
that order. Matrices are column-major rigid **world** placements, with translation in millimetres
at indices 12–14. The call copies its input synchronously and returns the model.

Moving an occurrence does not move descendants: supply every link's world placement, including
collision overlays. Geometry retains its local body placement. Style position/rotation remain
local offsets after the supplied matrix; use zero offsets for solver-computed complete poses.
Transforms update picking, bounds and selection outlines without re-tessellation or appearance
processing. An open measurement clears when its model moves; measure again at the new pose.
Placements are local to the viewer and reset on model-tree replacement.

## Controls and bindings

Use `viewer.bindings.mouseButtons = { MIDDLE: 'pan' }` to replace one mouse slot.
`viewer.bindings.reset()` restores the default bindings. For an atomic change, call
`viewer.set({ bindings: { mouseButtons: { MIDDLE: 'pan' } } })` with any other options. Invalid
entries leave the options, camera and pending gesture unchanged.

`mouseButtons` and `keys` are checked maps. Whole-map assignments merge the supplied slots; a slot
write replaces only that slot. String actions such as `'pan'` are not Three.js numeric mouse enums.
A binding's omitted modifiers mean false; use `'ignore'` for either key state. Read
`viewer.bindings.effectiveBindings` for the frozen resolved entries and their IDs. A successful
write cancels active gestures and holds and refreshes applicable control hints. `viewer.dispose()`
releases the binding facade; later writes fail. Use `viewer.addHint` for page-owned lines, and
remove a hint when its action is unavailable. The page claims copy with
`viewer.onAction('copySelection', () => boolean)`, not a canvas clipboard handler.

The reference tool uses the same resolved bindings for axis, plane, chain and snap preview and
placement. Plane takes priority over axis and chain. Hiding an attached occurrence keeps its handle,
but removes its drawing and gizmo. See [selection sharing](feed-and-components.md#selection-sharing)
for current-owner checks before copying a reference.

## Curve styles

Use `instance.faces('Face(12v4)').style({ borderCurves: true })` to target a face's real CAD
boundary edges and its contour. The contour is the surface's outline as seen from the camera. It is
drawn where no real CAD edge bounds the surface and is separate from CAD edges. A model, node or
instance can pass this style to every face. `borderCurves: false` on a face cancels the inherited
style. Selection still targets that face's contour. A face fill colour, an instance `outline` and a
style on one CAD edge do not enable contours. Default CAD edges remain visible when `borderCurves`
is false.

Use
`instance.faces('Face(12v4)').style({ borderCurves: true, curveShape: 'tube', tubeRadius: 0.5 })` to
request a tube for real CAD boundary curves. `tubeRadius` is a positive radius in model millimetres.
A child can inherit a radius. If you set the shape in a separate call, set the radius first. Invalid
radius and shape writes do not change the target. `strokeWidth` remains a CSS-pixel width for line
curves. Generated contours remain screen-width lines, not model-space tubes.
`viewer.setOverlay(name, [{ type: 'tube', ... }])` instead draws independent user-supplied geometry.
The contour follows the camera as full-width line geometry in shaded and wireframe surfaces. It uses
the CAD curve renderer's clipping, hidden pass and front-depth previews. A visible contour picks its
host face; surfaces in front block ordinary picks. Edges-only and computed looks omit contours.
Edges-only fills the face with the stage background colour. Depth-map uses a colour gradient across
the shown depth range. Scene-normal uses scene axes matching the view cube and stays fixed as the
camera moves. Thickness colours only the first volume along the view ray, from its visible front
face or section cap to its first exit in the same solid, including a cap. Later volumes do not show
through. Open sheets without their own back face are grey. The automatic range runs from zero to the
largest first-volume thickness visible. The existing `{ min, max }` range and
`computedMaterialColors` still apply. CAD edges remain visible over the look. Styled face bounds and
directly styled CAD edges draw tubes without selection or hover. These tubes follow instance
transforms and section cuts. Their flat caps and straight joins preserve the sampled CAD segments.
Removing the style restores thin lines.

## Section views, notes and measurements

A section view clips the picture and caps closed bodies; the model does not change.

```js
const section = viewer.addSection({ plane: [0, 1, 0, 16.5] }); // keep where n·p >= d, CAD mm; capped
section.remove();                                              // show the whole model again
const note = viewer.annotate({
  point: plate.centre('Face(12v4)'),  // a model point; the note's line follows it as the camera moves
  title: 'Datum',
  content: 'Locates the Z extrusion',  // text, or an element
  closable: true,
});
note.setPoint(plate.centre());
note.dispose();

const { values } = await viewer.inspect(plate.faces(['Face(12v4)']), plate.faces(['Face(3v1)']));
```

- `report.items` and `report.pairs` in the inspect result carry measurements with `field`, `value`,
  `unit`, `status` and `error`. Use their units when labelling values.
- `inspect` gives golf's measurements of one selection or instance, or between two, by name in
  `values`. Golf prepares the viewer and matching kernel; publish exactly the files
  `golf page prepare` returned. Measurements work on artifacts and Sites. The worker reads each
  transfer as it is drawn (`preloadKernel`, on by default), so the first measurement does not wait
  for it. Keep the run's measurement visible if browser inspection fails.
- The reader can measure too: the viewer's measure tool is on by default
  (`viewer.set({ measure: false })` turns it off). When active, it owns canvas clicks before
  reference placement or selection, even if the click misses a face. Escape closes it first,
  including when a measurement result has focus. Escape cancels a box or dismisses a reference gizmo
  before clearing selection. Unclaimed canvas presses keep page text selection and the native
  context menu.

`createPresenter(viewer, { model: version => url })` is the **offline bundle** presenter. It applies
a saved `presentation` with `await presenter.present(presentation, version)`; `presenter.model` and
`presenter.version` identify the accepted model, and `presenter.reset()` clears styles. A failed
replacement keeps the previous model. On a feed page, use the presenter returned by `loadViewer`
instead. For an offline custom page, use the exported `hasPresentationView` and `applyModelDisplay`
helpers after a successful presentation:

```js
import { createPresenter, hasPresentationView, applyModelDisplay } from './cinema.js';
const presenter = createPresenter(viewer, { model: () => saved.path });
const explicit = hasPresentationView(presentation);
await presenter.present(presentation, saved.fingerprint, { skipCamera: !explicit });
if (!explicit && presenter.model) {
  if (!applyModelDisplay(viewer, presenter.model)) viewer.camera.fit(presenter.model);
}
```

## Switching between models

- Load each model once and keep it. To switch, set `model.hidden = true` on the others and
  `model.hidden = false` on the one to show: it draws at once, with no new load. A hidden model has
  no box, so `viewer.camera.fit()` and the spin leave it out.
- Both the feed-backed and offline `createPresenter` do this for versions. A presenter keeps the
  last 3 versions shown loaded and hidden; `createPresenter(viewer, { model, keep: 5 })` keeps more.
- `model.remove()` frees a model that will not be shown again.
- The kernel reads a model for `viewer.inspect`, an instance's `info()`, the measure tool, a script,
  and `preloadKernel` (on by default). It also loads STEP and STL files. Drawing a transfer file,
  styles, `hidden`, notes and the camera do not use it.
- If the kernel panics, the call throws an `Error` whose message starts with "golf panicked at", and
  the kernel starts again on its next call. Kernel objects made before the panic then throw an error
  that names a `stale object`: make them again.

## A separate page kernel

Only initialize a page kernel when the page calls the modelling API directly; Cinema's worker does
not expose a page-wide binding. The prepared module keeps its init and base64 source together:

```js
import init, * as golf from './golf_js.js';
await init();
```

This is a separate kernel instance; viewer measurements do not need it. `golf page prepare` supplies
`golf_js.js` at the viewer's version. Do not replace it or add kernel files.

## Camera

```js
viewer.camera.setView('iso');               // front, back, left, right, top, bottom, iso
viewer.camera.set({ position: [300, -400, 250], target: [0, 0, 30] });
viewer.camera.fit(plate);                   // anything with bounds()
viewer.link(other);                         // move two viewers' cameras together
```

Right drag orbits, Shift and right drag rolls, and middle drag pans. On touch, one finger orbits,
two fingers pan, pinch zooms, and twist rolls. Touch gestures are fixed, not configurable through
mouse bindings. Orbit and roll ease with motion smoothing. Pan follows the pointer directly. A left
drag draws a selection box when no camera drag claims it. During a box drag, Alt inverts
`xraySelect`, and Ctrl (or macOS Meta) inverts `inclusiveSelect`. Both holds combine. A key change
updates a stationary box before the next draw, without changing the saved options. A camera press
fixes the pivot before drag recognition. Named-view keys use a 200 ms transition when animation is
enabled; view-cube moves use the configured motion smoothing duration (none: 0 ms, light: 300 ms,
full: 550 ms). Reduced motion makes both immediate. The cube's world-Z directions remain unchanged
when the viewer uses Y-up. Arrow keys turn the camera by 5°. Shift+arrow pans by 0.1 of the viewport
height. `+` or `=` zooms in and `-` zooms out. `0` or Shift+H fits the view. Keys `1`–`6` and
`i`/`I` choose named views. Space toggles spin. Only continuous turn, pan and zoom keys repeat; fit,
views and spin do not. These keys act on the focused canvas. Native Enter and Space activate focused
buttons once.

The cube's Home and Roll buttons dispatch camera actions with widget timing. Its theme button
changes the viewer theme. The measure and reference buttons change tools, not keyboard focus.
`viewer.pickAt(event)` gives the same hits under a pointer event, for a page's own clicks.

`viewer.on('camerachange', fn)` runs `fn` after each camera move. `viewer.on('pick', fn)` runs `fn`
on each click with `hits`, nearest first: each has `instance` (an instance's `path`), `kind`
(`face`, `edge` or `vertex`), `id` and `point`.

## Showing faces inside a part

To show faces that the part itself hides, such as a bore, draw the part see-through and the faces
solid, seen from either side, as golf's `render` does for highlighted faces:

```js
part.style({ opacity: 0.3 });
part.faces(['Face(12v4)']).style({ color: '#d64541', opacity: 1, side: 'double' });
```

A tour step's `faces` are drawn this way.

## Own shapes

`viewer.setOverlay(name, shapes)` draws one named group of shapes with the models, in CAD mm with Z
up, and replaces the group of that name; `null` removes it. A shape is a `box` (`min`, `max`), a
`line` (`points`, optional `arrows`), a `tube` (`points`, `radius`), a `polygon` (`points`) or a
`point` (`position`, `diameter`), each with a `style` of `color` and optional `opacity`, `width`,
`dash`, `depth` (`front` draws it over the models) and `lit`.

Labels are also drawn in model millimetres. Arrowheads keep their size on screen as the camera
zooms.

## Rules

- Face ids belong to the run the transfer file is from. Take them from `inspect` on that run, or
  from `instance.faceIds`.
- Wait for `viewer.load` before calling any of these.
