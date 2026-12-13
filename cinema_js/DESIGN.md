<!-- Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 -->

# Cinema JS design

Cinema JS is a JavaScript library that shows golf CAD models in a web page. Agents use it in the
pages they write, often claude.ai artifacts, to show an engineer a model they made or changed.

The library draws golf models directly. A page can load a model that golf-live wrote, or make and
edit a model with golf's own JavaScript API (`golf_js`), in a worker or on the page, and the viewer
shows each change. The page has no Three.js or WebGL code of its own.

The library gives pages the renderer features of the Cinema design. Cinema, a native renderer built
on Bevy, is not part of this repository, nor are the Cinema crates and files named below.
[THREE-COMPARISON.md](THREE-COMPARISON.md) checks the API against Three.js, use case by use case.

## 1. Goal

A page must be able to:

1. Show a golf model, from a STEP file or from golf code, with golf's ids for its faces, edges and
   vertices.
2. Change the model with golf's API, and see the change in the viewer, without stopping the page.
3. Show several golf models in one view, such as two revisions, each its own model.
4. Let the engineer turn, pan and zoom the model the way they would in a CAD program.
5. Let the engineer pick faces, edges and vertices of one instance, and read exact values: radius,
   area, distance, angle.
6. Let the agent point at parts and faces: colour them, label them, section the model, compare two
   parts, and walk the engineer through a list of notes.
7. Do all of this with as little code as the same page would need in Three.js, or less.

## 2. Scope of the first version

- **JavaScript functions, not markup.** Pages call functions. There is no HTML element with child
  markup (Cinema's fog markup), and no fog CSS.
- **golf models, not meshes.** The viewer holds golf values (`Part`) and meshes them itself. Models
  reach it as STEP files, which the kernel reads with golf's `import_step`, or from golf code that
  runs in the kernel. There is no golf file format, no mesh file and no second model file.
- **No change to golf.** Everything in this design works with golf's current JavaScript API. Section
  9 lists the golf changes that would improve it.
- **Built for instances.** The viewer's model has a table of parts and a tree of instances, as
  Cinema's topology does. golf's modelling API does not give instances yet, so each placement shows
  as its own part until it does.
- **Cinema's planned renderer features.** Section 8 lists them.
- **Cinema's names where they exist.** Function names follow Cinema's command names, and style
  option names follow its style property names. If pages move to the Cinema renderer later, each
  call has one equivalent.
- **Three.js habits work.** Where an agent would write Three.js code from habit (setting properties,
  `addEventListener`, `position.set(x, y, z)`, `camera.lookAt`), the library accepts it and does the
  same thing. The documentation shows the shorter form first.

Not in the first version: an HTML element, fog markup and CSS, review and question workflows, and
live editing through MCP.

## 3. Lessons from the prototype

A prototype of this library was built in an experiment outside this repository and used with agents.
These are the methods that worked, and the mistakes that this design avoids.

### 3.1 Methods to keep

| Feature         | Method                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Meshing         | `Part.mesh(chord, angle)` with chord 0.12 mm and angle 15°. The mesh gives each triangle's face id, so styles and picks map to CAD faces.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Surfaces        | One `MeshStandardMaterial` per body that reads each face's colour, opacity and sides from a style texture (`render/style-texture.ts`), so faces have their own styles without more meshes. A body with see-through faces is drawn twice: its other faces first, writing depth, then the see-through faces, not writing depth.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| CAD edges       | CAD edges, not mesh edges. Each segment is an instanced screen-space quad with a custom shader, so width is in CSS pixels. Hidden edges use the same buffers with a second draw that passes behind surfaces.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Picking         | Each body has a bounding volume hierarchy over its triangles and one over its edge segments: `core/bvh.ts`, golf_bvh's design and contract in TypeScript, so the page picks without the kernel. They are made at the body's first pick. A pick moves its ray into each instance's frame, moved by its `position` and `rotation` styles, and tests only the triangles and segments whose boxes it meets. On 200,000 triangles a pick takes 0.08 ms, against 26 ms for testing every triangle; the trees take 170 ms to make.                                                                                                                                                                                                                           |
| Section caps    | The stencil method: back faces increment and front faces decrement the stencil, then a plane quad draws where the stencil is not zero. Only for meshes that are checked to be closed; others get no cap. The renderer is made with `{ stencil: true }`, which Three.js r163 and later do not set by default.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Thickness       | Two depth-tested float passes find the visible entry and nearest exit in the same solid; sections clip both passes and their caps can supply the entry or exit. The exit must belong to the same body and instance as the entry; their difference measures only the first volume, not later volumes. Orthographic rays use view-axis distances; perspective rays use distances along the ray. Open sheets without a back face are grey. A GPU reduction sets the automatic range from zero to the largest first-volume thickness visible, without a CPU readback; explicit `{ min, max }` and `computedMaterialColors` remain available. The passes run only while a thickness look is shown. The look is opaque, and CAD edges remain drawn over it. |
| View cube       | Drawn in the viewer's own WebGL context, in a corner viewport, with SVG buttons over it for keyboard and screen reader use.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Measurement     | `golf_inspect` reports for one or two selections. The values are drawn with the circles, axes, arcs and points they come from, as an SVG overlay clipped to the section and the view.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Face references | Text such as `bracket v3 Face(12v4)` that the engineer copies into the chat, with feature names from the agent's `features.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Theme           | Light, dark, or the host page's colours, with tokens generated from the golf-examples skill's `style.css`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Artifact files  | claude.ai artifacts cannot serve binary files, so models are published as base64 text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

### 3.2 Mistakes to avoid

1. **Pages had to do the library's work.** The prototype's starter page was 156 lines. Before it
   showed anything, it decoded base64, loaded the model, fitted the view, read and checked sidecar
   files, and set up face references. Here, `load` does all of this, and each feature is one call.
2. **Several code paths for one task.** The prototype had a worker path and a page path for loading,
   and three paths for inspection, each with its own code. Here the viewer has two kernel modes,
   page and worker, behind one message interface, so the same code serves both (section 7.1).
3. **Three.js in the public API.** The prototype exported `THREE`, and its public types were
   Three.js classes. Here the public types are the library's own. They accept Three.js values as
   input, but do not depend on them.
4. **Camera math in many places.** Fit, fit to faces, the view cube and linked views each set the
   camera their own way. Cinema's old design had the same lesson. Here there is one framing
   function, and one camera type.
5. **A modelling operation hidden in the viewer.** The prototype ran a kernel boolean to show a
   difference, and guessed from the meshes when the boolean failed. Here, `difference` and
   `intersection` run golf's exact Boolean and show its result as a part, or give its error; they
   never guess from meshes. They need golf parts, so they do not work on OBJ models.
6. **Instances lost.** STEP assemblies became one separate part for each placement, all with the
   same name and the same face ids. golf's modelling API still gives them that way, but here the
   viewer's model is built for instances, and keeps them when golf gives them.
7. **Faces only.** `golf_inspect` also measures edges, vertices and bodies. Here they can all be
   picked and measured.
8. **Tests that CI did not run.** Most logic was tested only in browser tests with the
   `cinema_local` label. Here, logic that does not need a GPU is in layers that Node tests cover
   (section 7.3).

## 4. Models and instances

### 4.1 What golf has today

- A golf `Part` is a value. An operation returns a new part and never changes its input. A part
  shares its body with its copies. Faces an operation does not change keep their ids (`Face(12v4)`).
- `golf_core::part::Assembly` holds each part definition once, in a table, and places it with a tree
  of nodes. A node has a name, a placement, an optional colour and children. `instances()` lists
  every placed part with its combined placement and its path of child indices from the root.
  Replacing a part changes every instance; `make_unique` gives one node its own part.
- The modelling API does not expose this. `Part.moved` and `placed_at` make a new body for each
  placement. `import_step` reads each instance of a STEP assembly as its own moved part, with the
  part's name. `Group` collects parts and groups by name, but its JavaScript binding cannot be read
  back (it has `name`, `with_part` and `with_group` only), and `export_group` writes each member as
  its own STEP part.
- `Inspection` already places parts at `Location`s as separate occurrences, so measuring between two
  instances of one part works once the viewer gives it the instances.

### 4.2 What the viewer does with it

- The viewer's model has Cinema's shape: a table of parts, each with one body, and a tree of
  instances, each with a parent and a local transform. Meshes are kept for each body, so instances
  of one body would share one mesh.
- `show(part, name, { at: [location, ...] })` places one part at several locations: one body, meshed
  once, with an instance at each location. The part is not moved in golf, so golf keeps its face and
  edge meshes.
- A part moved with `part.move_by(...)` is its own body with one instance, and is meshed on its own.
  Each part `import_step` gives is such a part, because golf's `import_step` moves each STEP
  instance (`golf_modelling_api/src/io.rs`).
- The tree's groups come from the `group` option of `show`, as in golf-live.
- When golf's modelling API gives instances (a `Group` whose members and placements can be read, and
  an `import_step` that keeps STEP instances), placements of one part become instances of one body,
  with no change to the viewer's API. golf is not asked for this in the first version.

### 4.3 How the viewer shows them

The viewer's tree has the names of Three.js's scene graph where they fit.

| Object     | What it is                                                                                                                                | Three.js counterpart          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `Model`    | One golf model: a loaded STEP file, the parts the page shows, or everything one `run` script shows. It has its own tree, paths and names. | `gltf.scene`                  |
| `Node`     | A group in the tree. Has `name`, `path`, `parent`, `children`, `position`, `rotation`.                                                    | `Group`                       |
| `Instance` | A node that places a part. Its `part` getter forks the shown definition. Its `placed` getter moves a fork to the combined `location`.     | `Mesh` (with shared geometry) |

- An instance's id is its path of child indices, written `/0/2`, as golf's `Instance.path` is.
- The tree changes as golf's `Assembly` does. A part shown again under its name keeps its place, as
  `Assembly::replace_entry` keeps the node. A new name is added after its group's last child. A
  removed part takes its node out, so the later children of that group get lower indices, as in
  golf.
- Styles, notes and sections belong to the instance, not to its path number, so they stay with the
  instance when its path changes. A path is read at the time it is used.
- `model.find(name)` returns the first node with that name, as Three.js's `getObjectByName` does.
  `model.findAll(name)` returns all of them. `model.instance(path)` returns one by path.
  `model.instancesOf(part)` returns every instance of one definition. `node.traverse(fn)` visits a
  node and everything below it.
- Both `instancesOf` and `replace` accept a definition name or a part. A part selects definitions
  shown from its own stream. If none match, an `Instance.part` fork selects its source definition.
  If several match, a unique exact body key wins. A named part must also match the saved part name.
  If the lookup is ambiguous, the error lists the candidates. Pass the definition name as a string.
- A list of instances (`findAll`, `instancesOf`) has `style()` and `forEach`, so a page can style
  every instance of a definition in one call.
- Styles follow golf's colour rule: a style on a node applies to every instance under it, and is
  used before the part's own style. A face style is used before both.
- `instance.part = edited` changes this instance only, as `make_unique` does.
  `model.replace(part, edited)` changes every instance of `part`, as `Assembly::replace_entry` does.
- Picks, selections, notes and face references name the instance: `bolt /0/2 Face(3v1)`.
- Instances of one definition share one GPU mesh, and many of them are drawn with Three.js's
  `InstancedMesh`. The instances of `show(part, name, { at })` share one definition; STEP parts get
  their own until golf gives instances.
- A viewer shows any number of models, for example two revisions of one design. Each model is its
  own golf model, held in the same `golf_js` runtime as the others. Paths and entity ids are only
  unique within a model (`Face(3v1)` can be in both revisions), so picks, selections, notes and face
  references always name the model too: `revA bracket /0 Face(3v1)`.
- Two models that hold the same part body share its GPU mesh, but stay separate: replacing a part in
  one model does not change the other.
- `inspect`, `difference`, `intersection` and `link` work across models, because every model is in
  the same runtime.

## 5. API

### 5.1 Example: a STEP file

```js
import { createViewer } from './cinema.js';

const viewer = createViewer(document.querySelector('#viewer'));
const model = await viewer.load('./assembly.step.b64.txt');
const bracket = model.find('bracket');
const bore = bracket.faces(['Face(12v4)', 'Face(13v4)']);

bore.style({ color: '#d33' });
model.findAll('bolt').style({ opacity: 0.3 });
viewer.setSection([0, 0, 1, 5]);   // the plane z = 5: [nx, ny, nz, d], the points where n·p = d
viewer.annotate({ point: [40, 30, 5], content: 'This bore is 0.2 mm too small for the pin.' });
viewer.camera.setView('front');
```

### 5.2 Examples: a model made and changed in code

The viewer runs golf in a worker by default, so loading, meshing and golf operations do not stop the
page. golf code for the worker is a script, written as a golf-live script is:

```js
// model.js
import { Part, Location, show } from 'golf';

let thickness = 10;

function build() {
  show(Part.cuboid(80, 60, thickness), 'plate');
  show(Part.cylinder(3, 20), 'bolt', {
    at: [Location.translation(10, 10, 0), Location.translation(70, 10, 0)],
  });
}

export function setThickness(value) {
  thickness = value;
  build();
}

build();
```

```js
// the page
import { createViewer } from './cinema.js';

const viewer = createViewer(document.querySelector('#viewer'));
const bracket = await viewer.run('./model.js', { name: 'bracket' });
slider.oninput = () => bracket.setThickness(Number(slider.value));
```

- `run` returns a script object. For each function the script exports, the object has a method of
  the same name. The method runs the function in the kernel and returns a promise of its result. A
  part it shows under a name the model already has replaces that part, as a live edit (section 6).
  `remove(name)` takes a part out. Other parts stay.
- The methods are real methods, so they show in the console and in completion. Arguments and results
  are copied between page and worker, so they must be values that `postMessage` can copy: numbers,
  strings, arrays and plain objects.
- `bracket.model` is the one model with everything the script shows. `bracket.remove()` removes the
  script and its model. An export named `model` or `remove` is an error when the script loads.
- Each `run` gives its own object, so two scripts can export functions of the same name.
- `run` also takes a function, whose text is sent to the kernel, so it can use its arguments but not
  variables from the page. `run` works the same way in page mode, and the methods return promises
  there too, so a page does not depend on the mode. Section 7.6 gives the details.

With `kernel: 'page'`, golf runs on the page's thread, and the page can also use golf's API
directly. A long golf operation then stops the page while it runs.

```js
import { createViewer, golf } from './cinema.js';

const viewer = createViewer(document.querySelector('#viewer'), { kernel: 'page' });
await golf.ready;

await viewer.show(golf.Part.cuboid(80, 60, 10), 'plate');

slider.oninput = () => {
  // the same name replaces the part; styles on kept faces stay
  viewer.show(golf.Part.cuboid(80, 60, Number(slider.value)), 'plate');
};

await viewer.show(golf.Part.cylinder(3, 20), 'bolt', {
  at: [golf.Location.translation(10, 10, 0), golf.Location.translation(70, 10, 0)],
});
```

`golf` is the `golf_js` module that the viewer uses: the same classes and functions that golf
scripts use in Python. `show(part, name, options)` has the arguments of golf-live's `show`: a part,
a name, and `color` and `group` as options, with `at` added. golf-live spells the colour option
`colour`; the viewer takes `color`, as its style options do, and does not take golf-live's `solids`.
The page's own parts go into one model of the viewer (`viewer.shown`); `options.model` names
another. Showing a name again replaces that part and keeps the viewer's styles, notes and sections
on the faces that still exist. `viewer.remove(name, options)` takes a part out.

`viewer.show` returns a promise of the `Model`, in both modes. It resolves when the part is meshed
and drawn. In worker mode the part also goes to the worker first. A page that does not wait for it
can call `show` again: each call replaces the last one with that name, in the order of the calls.

### 5.3 Objects

| Object       | What it is                                               | Made by                                                                                                                                 |
| ------------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Viewer`     | One canvas, its camera, controls and tools.              | `createViewer(element, options)`                                                                                                        |
| `Model`      | One golf model.                                          | `viewer.show(part, name, options)`, `viewer.load(source)`, `viewer.run(script, options)`, `viewer.add(model)`                           |
| `Script`     | A golf script running in the viewer's kernel.            | `viewer.run(script, { name, args })`; then one method for each function the script exports, and `script.model`                          |
| `Node`       | A group in a model's tree.                               | `model.find(name)`, `model.children`                                                                                                    |
| `Instance`   | One placed part.                                         | `model.find(name)`, `model.findAll(name)`, `model.instance(path)`, `model.instancesOf(part)`                                            |
| `Selection`  | Faces, edges, marks or vertices of one instance.         | `instance.faces(idOrIds)`, `instance.edges(idOrIds)`, `instance.marks(idOrIds)`, `instance.vertices(idOrIds)`, `instance.feature(name)` |
| `Annotation` | A note over the view, joined by a line to a model point. | `viewer.annotate({ point, content, title?, color?, position?, closable? })`                                                             |
| `Camera`     | A view: position, target, up and height.                 | `viewer.camera`, `new Camera(options)`, `camera.clone()`                                                                                |

- Sections: `viewer.addSection({ plane, models?, color?, edges?, show?, outline? })` cuts at `plane`
  (`[nx, ny, nz, d]`, keeping `n·p >= d`), only the `models` named (all by default). It fills the
  cut of each closed body with `color` (`SECTION_CAP_COLOR` by default; `null` for no cap), cuts the
  edges too unless `edges: 'keep'`, and draws its plane with `show: true`. `outline` draws a line
  round each cut, of open bodies too: a colour, or `{ color, width }` in CSS pixels, or `null`
  (`SECTION_OUTLINE`, the look's edge colour at 1.5 px, by default). The outline is found on the
  CPU, where the plane cuts each body's triangles, and drawn by the CAD edge shader; it is found
  again when the plane, a body or what is shown changes. It gives a `Section`, with `plane`,
  `options`, `set(options)` and `remove()`; `viewer.sections` lists them. Every plane cuts: a point
  is kept when each section that cuts its model keeps it. Picks skip what a section cut away.
- `handle: true` draws an arrow along the plane's normal, in the middle of what the section cuts
  (Three.js's `TransformControls`, as Cinema's `tool.section_move`). Dragging it moves the plane,
  and the viewer gives a `sectionchange` event for each move. While the pointer is on the arrow, the
  navigation does not get the press. Captures do not draw it. A touch or pen press tests the handle
  directly, without requiring a prior hover. Only the chosen handle receives that pointer.
  `capMetalness` and `capRoughness` (0 to 1; 0.16 and 0.7 by default) set how the cap reflects
  light.
- `sliceOnly: true` hides the surfaces and edges of the models the section cuts, so that only its
  caps and outline show: the slice alone. The stencil passes still count the hidden bodies, so the
  caps are drawn as before. Picks skip the hidden models, and instance outlines are not drawn round
  them.
- `viewer.setSection([nx, ny, nz, d])` sets one more plane for every model, with no cap; `null`
  removes it. While every section is of that kind, the planes cut overlays too, as they did before
  `addSection`: Three.js then clips everything once a frame, which is faster on many bodies.
- `union: true` joins the other union sections that cut a model: together they remove only what is
  below all of them, not what is below any (Three.js's `clipIntersection` on the model's materials).
  The cap of each is clipped by the other union planes turned round, so it is drawn only where it
  bounds what is kept. A model that both kinds cut keeps only what every section keeps.
  `ghost: true` draws what the sections cut away from the model faintly, as golf_render does: a copy
  of each body in each instance's own colour at `look.faintOpacity`, and of its edges at
  `look.faintEdges`, cut by the planes turned round, with no cap and no highlights (no face's
  colour, opacity or sides).
- A render request's `section` (up to three planes) and `section_ghost`, in `applyRender` and in a
  transfer file's display record (`applyDisplay`, `applyModelDisplay`), are section views, as
  golf_render draws them: purely visual, one union section per plane on the request's model, capped
  in `look.sectionFill` and outlined in `look.sectionEdge` at `look.sectionEdgeWidth` px. `clear()`
  removes them. A part a section view cuts (its box reaches what is cut away) is not made faint by
  the highlight rule; `RenderScene.clipped` lists those parts. The live page draws a presentation's
  `section` (one plane or up to three) and `section_ghost` the same way. A request's cameras keep
  the viewer's projection and lens. A request's `frame` or `frame_box` fits the box's projected
  width and height to the request's size, as golf_render does; under perspective it fits the box's
  bounding sphere, as `camera.fit` does, so the near side of the box stays in the picture.
- `captureRender` gives PNGs of a request's `views` (`iso` by default), or with `sheet` one image of
  them tiled (`top`, `front`, `right` and `iso` by default). `drawRender` loads a model, captures it
  so, and removes the model and the request's styles again. The live page, the stage, and the
  headless browsers golf-live runs (the one `golf live open` keeps and the one-off one `golf render`
  starts) draw golf-live's renders with it.
- Models and scripts have `remove()`, and an annotation has `dispose()`. `viewer.dispose()` removes
  everything.
- Errors are `ViewerError` with a `code` from Cinema's list where one fits (`InvalidValue`,
  `NotFound`, `CapabilityMissing`), or golf's own `GolfError` from a golf call.
- `instance.feature(name)` selects the entities that `features.json` gives that name. A feature can
  hold faces, edges and vertices; each id says its kind (`Face(...)`, `Edge(...)`, `Vertex(...)`).
- A model can be shown in several viewers: `other.add(model)`. The golf values and the GPU meshes
  are shared. Styles, sections and notes belong to each viewer.
- In worker mode, `instance.part` is a handle to the part in the worker.
  `await instance.part.toPage()` copies it to the page's own `golf` as a golf `Part`, and
  `viewer.show(pagePart, name)` copies a page part to the worker. Both copies go through STEP bytes
  (`export_step`, `import_step`), so a copy's face ids are golf's import keys.
- `load` reads STEP and STL files with golf's importers, and OBJ files with Three.js's, without golf
  (section 7.2). Other formats can be drawn through `viewer.three` (section 5.8). `load` also reads
  golf transfer files (`.golf-transfer`), drawn from their meshes without the kernel until a kernel
  request such as `inspect`.

### 5.4 Styles: one call, or properties

Two ways set the same state. The documentation shows `style` first.

```js
instance.style({ color: '#d33', opacity: 0.5, position: [0, 0, 40], duration: 300 });

instance.color = '#d33';          // the same, one option at a time, without animation
instance.opacity = 0.5;
instance.position.set(0, 0, 40);
instance.visible = !instance.visible;
```

`style` is on models, nodes, instances and selections. Each option is also a property of the object.
A model's styles apply to every node and instance in it that does not set its own. The option names
are Cinema's style property names in camelCase, where Cinema has one.

| Option / property            | Values                                                                                                                                                                                                        | Cinema property                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `color`                      | CSS colour, or a number such as `0xdd3333`; on a section, the cap colour                                                                                                                                      | `color`, `section-fill`        |
| `opacity`                    | 0 to 1                                                                                                                                                                                                        | `opacity`                      |
| `visible`                    | `true`, `false`                                                                                                                                                                                               | `display`                      |
| `pickable`                   | `true`, `false`                                                                                                                                                                                               | `pointer-events`               |
| `surface`                    | `shaded`, `edges`, `wireframe`                                                                                                                                                                                | —                              |
| `strokeWidth`, `strokeStyle` | CSS px; `solid`, `dashed`, `dotted`                                                                                                                                                                           | `stroke-width`, `stroke-style` |
| `borderCurves`               | `true` targets each face's CAD boundary and camera-view contour; `false` by default. A selected face is also a target.                                                                                        | —                              |
| `curveShape`, `tubeRadius`   | `line` (default) or `tube`; tubes require an explicit positive radius in model millimetres on the target or an ancestor.                                                                                      | —                              |
| `outline`                    | CSS colour or `none`: a line round what shows of the instance: where sections cut it and where other surfaces cover it (a mask of the scene, `render/outlines.ts`)                                            | `outline`                      |
| `outlineDepth`               | `normal` (the default): the outline only where the instance shows; `front`: its whole outline, cut by sections, drawn over everything                                                                         | —                              |
| `showThrough`                | `true` draws it in front of other parts                                                                                                                                                                       | `depth-mode`                   |
| `position`, `rotation`       | `[x, y, z]` in mm; degrees about X, then the turned Y, then the turned Z, as golf's `Location.rotation`                                                                                                       | `transform`                    |
| `duration`                   | ms; eases the change of position, rotation, colour and opacity (reduced motion: 0); whether a face is shown changes at once. Only in `style`                                                                  | `transition`                   |
| `blendMode`                  | `normal`, `add`, `multiply`, `premultiplied` or `screen`: how the surface mixes with what is behind it                                                                                                        | `blend-mode`                   |
| `depthMode`                  | `normal`, `overlay` (over the rest, with its own depth) or `xray` (through everything), edges too                                                                                                             | `depth-mode`                   |
| `side`                       | `front`, `back` or `double`: the sides of the surface drawn; on a face, that face's sides alone, while the others keep the instance's                                                                         | `side`                         |
| `computedMaterial`           | `none`, `depth-map` (colour gradient across the shown depth range), `scene-normal` (scene-axis normal RGB matching the view cube), or `thickness` (length from the visible front face to the first back face) | `computed-material`            |
| `computedMaterialColors`     | 2 to 4 colours of the `thickness` look, thinnest first; red, yellow and blue by default                                                                                                                       | `computed-material-colors`     |
| `thickness`                  | `{ min, max }` in mm: the `thickness` look's range, `min` below `max`; `null` (the default) for 0 to the largest first-volume thickness visible                                                               | `computed-material-range`      |

- `position` and `rotation` move a node or instance from where the model places it, for exploded
  views. They do not change the golf model.
- `surface: 'edges'` fills faces with the stage background colour to hide CAD edges behind them.
  `'wireframe'` draws every CAD edge and styled surface contours, but does not fill faces. The
  surface can be picked in both.
- Rotation is in degrees, as in golf.

**Reading.** `style()` with no argument returns every option with the value in effect on that
object. Each property returns the same value as its option. For a selection whose items have
different values, the value is `undefined`.

**Rules.** `style` merges with what is set. A face, edge or vertex style is used before its
instance's style, and an instance's before its nodes'. A later call is used before an earlier one.
`style(null)` removes the styles set on that object. Curve shape and radius are checked against the
final effective style before any target changes. Set a positive `tubeRadius` before `curveShape`, or
set both in one patch. A shape-first tube write without a radius fails. A face's explicit
`borderCurves: false` suppresses inherited targeting, but a selected face still has a contour.
Neither a shaded surface, fill colour, body outline nor a style on one edge implies a contour. CAD
edges remain visible when `borderCurves` is false. A selected face's group colour and highlight
width win for its contour and boundary edges. A directly selected or styled edge keeps precedence
for that edge. Contours belong to their host face for picking. The CAD curve renderer draws them as
full-width lines with the same colour, clipping and hidden pass as boundary curves; hover and box
previews draw them in front. Shaded and wireframe surfaces draw contours; edges-only and computed
looks omit them. Styled CAD boundaries and directly styled edges draw tubes without selection or
hover. The tube radius is in model millimetres, while line width and generated contour width remain
CSS pixels.

### 5.5 Vectors and colours

- A position, direction or point that the library returns is a `Vec3`. It is an array of three
  numbers (`p[0]`, `[...p]`, `p.length === 3`) and also has `x`, `y`, `z`, `set(x, y, z)`, `copy(v)`
  and `toArray()`, as Three.js's `Vector3` does. Changing a `Vec3` that belongs to an object changes
  the object.
- Every function that takes a point or direction accepts `[x, y, z]`, `{ x, y, z }`, a `Vec3`, or a
  Three.js `Vector3`.
- Every colour option accepts a CSS colour, a number (`0xdd3333`) or a Three.js `Color`. Colours
  read back as CSS hex strings.

### 5.6 Camera

The camera is an object, so the same definition can be used for the live view and for a capture.

```js
viewer.camera.setView('iso');
viewer.camera.position.set(200, -200, 150);   // as in Three.js
viewer.camera.lookAt([0, 0, 10]);
viewer.camera.height = 120;                  // show 120 mm from top to bottom

const front = new Camera({ view: 'front', fit: model.find('bracket') });
const png = await viewer.capture({ camera: front, width: 1600, height: 1200 });
```

| Member                                                                                      | What it does                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `position`, `target`, `up`                                                                  | `Vec3`. The view direction is from `position` to `target`.                                                                                                                                                                                                                                                                                           |
| `height`                                                                                    | The visible height in mm at the target plane. In perspective, changing it moves the eye, not the lens.                                                                                                                                                                                                                                               |
| `zoom`                                                                                      | Fitted target-plane height divided by `height`. `1` after a fit; unlike Three.js perspective zoom, this does not change `fov`.                                                                                                                                                                                                                       |
| `lookAt(point)`                                                                             | Sets `target`, as Three.js's `lookAt` does.                                                                                                                                                                                                                                                                                                          |
| `setView(name, { fit })`                                                                    | One of Cinema's 27 view names: the 26 view cube directions, named front or back, then top or bottom, then left or right (`front`, `front-top`, `front-top-right`), and `iso`. `fit` is `false` to keep the height, a model, node, instance or selection to fit to it, or left out to fit everything shown. `new Camera` takes `fit` in the same way. |
| `fit(target?)`                                                                              | Fits the view to a model, node, instance, selection, or everything shown, with the one framing function (section 8), where the `position` and `rotation` styles have moved them. A selection fits its whole instance.                                                                                                                                |
| `set({ position, target, up, height, projection, fov, filmGauge, filmOffset, viewOffset })` | Sets the given camera values.                                                                                                                                                                                                                                                                                                                        |
| `clone()`, `copy(camera)`                                                                   | A detached copy, and copying another camera's view, as in Three.js.                                                                                                                                                                                                                                                                                  |
| `toJSON()`, `Camera.fromJSON(json)`                                                         | Save and restore a view.                                                                                                                                                                                                                                                                                                                             |

- Until the first camera write by the page or controls (including an explicit `fit`, `setView`,
  `setState`, `home` or link), the viewer automatically refits when shown bounds change. If the
  element has no aspect yet, it waits for layout and fits then. Its own automatic fits, including
  those received through links, do not end this behaviour. After a camera write, model edits and
  resizes never refit it automatically.
- `projection` defaults to `'orthographic'` and can be `'perspective'`. Switching keeps the
  target-plane height, direction and up. `fov` is the vertical field of view in degrees (default
  50); `filmGauge` is the larger film dimension in mm (default 35). `setFocalLength(mm, aspect?)`
  and `getFocalLength(aspect?)` use the full image aspect and Three.js film math. Pass the photo
  aspect for a detached camera. `filmOffset` shifts the lens horizontally in film-gauge mm; positive
  values move the image left. `setViewOffset(fullWidth, fullHeight, x, y, width, height)` uses
  pixels to crop a known full image. Both controls stay because Three.js uses both, with different
  units and purposes. `clearViewOffset()` removes the crop. In perspective, `position` is the eye.
  Setting `height` moves the eye without changing `fov`. `zoom` is fitted height divided by
  target-plane height, unlike Three.js perspective zoom. `fit()` adjusts distance at fixed `fov`;
  there are no public near/far settings. JSON for orthographic stays unchanged; perspective JSON
  adds lens, projection, distance and crop. The viewer renders perspective with an eye and lens; the
  view cube stays orthographic. Perspective controls dolly at fixed fov, pan at pivot depth and
  orbit about the pivot; orthographic input is unchanged.
- In perspective, near/far are derived from the placed bounds (positive near at most 1% of eye
  distance and half the nearest corner's depth; far with 10% margin), and CAD edge depth lift
  follows each vertex's local projected pixel size. The ruler is hidden: scale differs with depth.
  In an orthographic view, the distance from `position` to `target` does not change the image.
  Setting `position` sets the direction. Reading `position` gives a point on the view direction at
  the distance where nothing shown is behind the camera, so it is always a sensible place to stand.
- `viewer.camera` is the live camera. A detached camera can specify `view` and `fit` in its
  constructor. `capture` applies them at the capture aspect on a copy. The original stays unchanged.
- Cinema builds `CameraState` from these values. Orthographic state has direction, up, target and
  height. Perspective state also has projection, fov, film gauge, film offset, view offset and
  eye-to-target distance. A perspective `setState` needs fov, filmGauge and distance.

### 5.7 Events

```js
const off = viewer.on('pick', event => console.log(event.hits));
viewer.addEventListener('pick', event => console.log(event.hits));  // the same, as in Three.js
```

- `on(name, listener)` returns a function that removes the listener. `addEventListener` and
  `removeEventListener` work as on any `EventTarget`. The documentation shows `on`. Disposal removes
  all public listeners. Later public writes fail with `NotFound`.
- The listener gets an event with `type`, `target` and the data: `hits` for `pick` and `hover`,
  `camera` for `camerachange`, `model` for `change` (after a `show` replaces a model), `section` for
  `sectionchange` (after its drag handle moves it), `selection` for `selectionchange`, `message` for
  `warning`.
- A hit is `{ model, instance, kind, id, point }`, nearest first, one for every surface and curve
  along the ray. `viewer.hovered` returns a face hit with a copied point. Subscribed `hover` events
  work when the reference tool is active. Hover draws the default face highlight. `pick` and `hover`
  carry typed hit arrays. `selectionchange` carries `selection`, `group` and `groups`, with the
  three colours in order, including empty groups.
- `load`, `show`, `remove`, `run`, script methods and `capture` return promises; there are no events
  for them. `error` gives `message` when the kernel worker fails.

Public selection replaces all groups: `viewer.select(face)`. To keep the other selections, use
`viewer.select(face, { group: 'green', add: true })`. This does not change `viewer.selectionGroup`.
`viewer.select(null)` and `viewer.select([])` clear all groups, even with `{ add: true }`. Pointer
clicks and boxes replace only the active group. `viewer.selectionGroups` lists all three colours,
even when empty. `viewer.selectionGroupOf(face)` prefers the active group when the face is selected
more than once.

### 5.8 Viewer functions

| Area         | Functions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Cinema command                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Options      | `createViewer(element, options)`, `viewer.set(options)`, and each option as a property of `viewer`: `kernel` (`worker` or `page`, set at creation only), `assets` (`{ kernelBaseUrl }`, set at creation only), `controls`, `orbitSensitivity`, `orbitPivot`, `modelClickPivot`, `motionSmoothing`, `zoomToCursor`, `spin`, `minHeight`, `maxHeight`, `zoomOutLimit`, `panLimit`, `navigationAnimation`, `upAxis`, `viewCube`, `motionGizmo`, `measure`, `assemblyTree`, `selectOnClick`, `inclusiveSelect`, `xraySelect`, `grid`, `ruler`, `rulerUnit`, `theme`, `background`, `modelColours` (on by default; false ignores file colours)                                                                                                                                | `viewer.set_input`, `viewer.set_attributes`            |
| Models       | `show(part, name, options)`, `load(source)`, `run(script, options)`, `add(model)`, `models`, `model.remove()`, `model.info()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `model.load`, `model.list`, `model.drop`, `model.info` |
| Camera       | `viewer.camera` (section 5.6); `viewer.home()` and `viewer.homeStep` (section 8.1.3); `viewer.heightLimits` (section 8.1.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `view.get_camera`, `view.set_camera`                   |
| Picking      | `pickAt(event)`, `pickRay(origin, direction)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `pick.at`, `pick.ray`                                  |
| Selection    | `select(targets, { group?, add? })` replaces all groups unless `add` is true; the pointer selects faces only. `null` clears. `selection` lists selected objects, `selectionGroups` lists orange, green and blue, and `selectionGroupOf(target)` finds the target's colour. `selectionchange` gives `selection`, `groups` and `group`. A hover shows the face under the pointer in a light current-group colour. Selected faces and their bounding edges use their group colour. The edge uses `look.highlightWidth`. A click selects a face. Shift adds or removes it in the current group. By default a box keeps fully enclosed visible faces. `inclusiveSelect` (or Ctrl, Cmd on macOS) keeps faces the box touches, and `xraySelect` (or Alt) includes hidden faces. | `selection.get`, `selection.set`                       |
| Screen       | `screenPosition(point)` returns `{ x, y, visible }` in CSS px, for a page's own HTML; `annotate(options)` places a note (section 5.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `view.screen_positions`                                |
| Exact        | `inspect(a, b?)` returns `{ values, report }`; `selection.info()` and `instance.info()`, whose values include `volume`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | —                                                      |
| Capture      | `capture({ camera?, width?, height?, dpr?, background?, alpha?, format?, quality?, views?, columns?, style? })` returns one PNG or WebP `Blob`, without controls, ruler, grid or notes. At `dpr: 1`, width and height are exact output pixels and the supplied perspective camera keeps its eye, fov and crop. `alpha` makes the background transparent; `views` (cameras or view names) are laid out in `columns`; named views inherit the live projection and lens and fit to the capture aspect; `style` gives styles for this picture only                                                                                                                                                                                                                           | `capture.snapshot`                                     |
| Linking      | `viewer.link(other, { rotate?, pan?, zoom? })`; `link([a, b, c], options?)` for a group. Both return an unlink function. All channels default on. A full link copies world orientation, target, height and fitted zoom baseline. A partial `rotate` link passes the source rotation change and keeps the initial relative orientation. Pan shares the target; zoom shares target-plane height (distance in perspective). Projection, fov, film gauge, film offset and view offset remain local. Disposing a viewer removes its links.                                                                                                                                                                                                                                    | —                                                      |
| Events       | `on`, `addEventListener`, `removeEventListener` (section 5.7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `pick.hover`, `viewer.camera_changed`                  |
| Overlays     | `viewer.setOverlay(name, shapes \| null)` replaces named boxes, lines, tubes, filled polygons, points, labels and dimensions as data. `null` removes the group.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Bevy datums and shared DOM labels                      |
| Datums       | `addPoint({ position, diameter? })`, `addLine({ points, width?, arrows? })`, `addArc({ centre, normal, start, radius, angle? })`, `addPlane({ origin, normal, size? })` and `addMesh({ positions, triangles? })`, each with `color`, `opacity`, `front` and `label`, give a `Datum` with `options`, `set(options)` and `remove()`. They are drawn as overlay shapes                                                                                                                                                                                                                                                                                                                                                                                                      | Bevy datums                                            |
| Keyframes    | `animate(target, keyframes, { duration, repeat? })` animates an instance's, node's, model's or selection's styles through keyframes, each with `at` from 0 to 1: numbers, `[x, y, z]` and `#rrggbb` colours ease between the keyframes either side, other values change as a keyframe is passed. `repeat` runs it again (`Infinity` loops); reduced motion shows the last keyframe at once. It gives `stop()`                                                                                                                                                                                                                                                                                                                                                            | `animation`                                            |
| Comparisons  | `difference(a, b, { name?, model? })` and `intersection(a, b, …)` take two instances where they are drawn (placements and `position` and `rotation` styles) and show golf's `cut` or `intersect` of them as a part of another model (`comparison` by default), named `a-minus-b` or `a-and-b`. `a` and `b` stay; a page hides them with a style. They need golf parts: models from golf code, STEP or STL, not OBJ                                                                                                                                                                                                                                                                                                                                                       | —                                                      |
| Tours        | `addTour(steps, { panel?, onStep? })` gives a `Tour`. Each step can have a `title`, `text`, a `view` (fitted to `fit`) or `camera`, a `select` list, `style` for that step only, and `overlays`. `go(i)`, `next()`, `previous()`, `stop()` and `remove()`; `step` is the step shown, `-1` when stopped. Moving on or stopping puts back the styles of the targets the step styled, as they were before it, and leaves other styles alone; stopping clears the selection. `viewer.dispose()` removes the viewer's tours. A panel over the viewer shows the title, text and Previous, Next and Close buttons; `panel: false` leaves it out                                                                                                                                 | `addTour`                                              |
| Summary      | A region over the viewer, hidden from sight and labelled "Model summary" for screen readers, says which models are shown with their parts (a repeated name once, with its count; `name-2`, `name-3` count as copies of `name` when it is there too; at most eight names, then how many others), how many sections cut them and what is selected. It is written again when the task that changed one of these ends. `viewer.summary` gives the same sentences. Notes are text in the page already                                                                                                                                                                                                                                                                         | —                                                      |
| Context loss | When the browser takes the WebGL context away, the viewer gives a `warning`; Three.js keeps every geometry, texture and material and sends them to the GPU again when the context is back, and the viewer then draws again and gives a second `warning`. Models, styles, sections and the camera stay as they were                                                                                                                                                                                                                                                                                                                                                                                                                                                       | —                                                      |
| Three.js     | `viewer.three` gives `{ THREE, scene, camera, renderer }`. It is unsupported and tied to the Three.js version, and gives a `warning` the first time it is read. Call `viewer.redraw()` after a change through it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | —                                                      |

### Assembly tree and revisions

`viewer.tree.rows` lists models and their hierarchy of nodes and occurrences, keyed by model name
and node path. `tree.setModelInfo(model, { label, report, listed: false })` can label a report
overlay or leave a helper out of the tree. `tree.state` contains the selected target and explicit
hides; `tree.select(target)` affects this viewer without changing face selection.
`tree.hide(target, hidden)` resolves a current model or node handle and sets its `hidden` state. The
default panel shows these rows and a tree target outline; neither appears in captures. `treechange`
reports `{ state }`. Removing a model clears its targets.

`viewer.setDisplayLayer(name, entries, { capture?: boolean })` replaces temporary per-model or
per-node colour, outline, face opacity, edge opacity and hidden state; `null` clears it. Layers
appear in captures by default; `{ capture: false }` omits a layer from captures, as the tree
highlight does. Slider frames keep the default. The render port composes the layer with the authored
styles for drawing and picking. It stores no handles and does not write authored styles or emit
`modelvisibilitychange`. A cleared layer restores the user's visibility and appearance. Targets must
be current handles, and disposed viewers reject writes. `viewer.revisionRegionState` returns a copy
and `viewer.setRevisionRegion(region, on)` changes one badge.

`viewer.revisions({ stops, pairs, position? })` shows the revision slider. Stops use source models
or nodes; each pair gives `common`, `removed` and `added` region objects and its comparison method
and totals. Region surfaces have no edges. The source edges fade across a pair; Added, Removed and
Shared badges toggle their region surfaces. `controller.setPosition(position)` previews;
`{ commit: true }` commits and emits `revisionschange` with `{ state, committed }`.
`controller.setSuspended('playback' | 'presentation', on)` temporarily removes the slider masks.
`controller.dispose()` or `viewer.revisions(null)` removes the slider without changing saved styles.

### Reference tool

`viewer.addReference({ kind: 'point', model, at: [1, 2, 3] })` returns a reference handle.
`viewer.references` is a read-only snapshot of the handles. A handle has `options`, `set(patch)` and
`remove()`. The options contain detached vectors. `viewer.on('referencechange', listener)` reports
additions, updates and removals. Removing a model removes its references in each viewer that shows
it. All viewers finish removing the owner before removal events reach page listeners. A listener
that throws cannot stop another viewer from removing it. Worker loss and rebuilds finish all model
changes and notifications before they report the first listener error. Removed handles keep their
options but cannot change them. A reference cannot use a model from another session or a model that
this viewer does not show. The badge and drawing controls use a private reference store, not methods
on `viewer.references`.

An attached point, axis or plane records its face, occurrence and part when the viewer adds it. A
transfer change keeps the reference only when its history proves that the face stays in the same
occurrence and body. The face ID or path alone does not prove this. A kernel rebuild without this
proof removes attached references, even when it uses the same face ID. A committed rebuild also
removes references without a face attachment. A line goes away if either of its points goes away. A
rejected Shift-click adds neither the point nor its line. Hiding an attached occurrence or an
ancestor keeps its handle but removes its drawing and gizmo. Restoring visibility redraws them
without resuming a cancelled drag. `modelvisibilitychange` reports `{ model, paths, revision }` when
a stored model or node `hidden` or `shown` value changes, or an attached reference's effective
visibility changes after a style write. The revision increases for each event; `paths` contains node
paths, with `''` for the model.

The view-cube wheel has a reference tool. It places points, lines, axes and planes in the current
orange, green or blue group. Click places a point. Shift-click adds a chain point. Ctrl snaps to an
edge or vertex. Cmd also snaps on macOS. Alt-click places a surface-normal axis. Alt-Shift-click
places a plane normal to the surface. The binding resolver supplies the tool's modes for both
placement and preview. Plane takes priority over axis and chain; axis takes priority over chain. A
remapped axis action does not need Alt. The cursor previews the point, axis or plane. Placed and
previewed references draw in two depth passes: points, lines, axes with their arrowheads, and plane
fills and outlines. The covered pass has 30% of the shape's own opacity. Neither pass writes depth.
This keeps the model visible and the reference clickable where the model covers it. Points, lines
and arrowheads move towards the camera by 1% of the view's height before the depth test, so those
lying on a face are not half hidden by it. Escape ends a chain. Axis and plane gizmos edit their
direction or position. Each has two full rotation rings; rotation around the datum's own direction
does nothing, so that ring is absent. The rings have a 60 CSS pixel radius, 2.5 times the orbit
rings' radius, and use their solid/front and faint/covered depth passes. The hovered ring turns
yellow in both passes. The normal arrow uses the same depth passes. Hovering a ring or arrow, or
dragging one, hides the placement preview and selection hover; they return after the pointer leaves
the handle. A released or cancelled handle stops blocking hover, even when no click follows.
Changing the active datum during a drag cancels the old drag without changing its stored position.
The datum drawing follows the drag; the store and shared record change once on release, and Escape
restores the original drawing. During a rotation drag, Ctrl (Cmd on macOS) shows ruler ticks on the
active ring and snaps to 15° steps from the drag start. Release that key to rotate freely. Badges
under the cube count points, axes and planes for each colour. The badge X removes that kind and
colour; removing points also removes their lines. The controls hint lists the active bindings and
reference keys. `viewer.referenceTool.on` is the checked tool switch used by the wheel. Turning it
off clears pending placement and held modes without deleting references. Box input reads the same
mode state: Alt inverts `xraySelect`, and Ctrl (or macOS Meta) inverts `inclusiveSelect` while the
box is active. The two held modes combine, and a key change refreshes a stationary preview. Saved
options remain unchanged after a hold ends.
`viewer.addHint({ keys: 'Ctrl + C', text: 'copy selection', highlight: true })` returns a handle
with `set({ text })` and `remove()`.

Pages share
`{ "golf_selection": { "format": 4, "generation": "…", "groups": [ … ], "tree": { "selected": null, "hidden": [] }, "revisions": null, "omitted": 0, "unsupported": 0 } }`.
Each group has a `colour`, a `faces` list and a `references` list. Each `faces` entry has `part` and
`ids: [{ id, instance? }]`; project entries also have `artifact`, `fingerprint` and `occurrence`
once per model, occurrence and part. Points have `at`; axes have `anchor` and `direction`; planes
have `origin` and `normal`. References retain coordinates in mm. A reference has artifact identity
only when its owning model is loaded. The `on` field identifies its face or edge and instance when
known. A page uses `viewer.onAction('copySelection', handler)` to claim copy only when a record
exists. A focused canvas routes its key through the viewer's bindings; page input outside the canvas
chooses an active share. Editable fields and selected page text retain native copy. Ctrl+C (Cmd+C on
macOS) copies readable lines and the full JSON record when there is a selection or reference. In an
artifact open next to a conversation, it instead adds the selection to the chat box as one
attachment, with the record if it fits in 4 KiB; if the lines do not fit either, it copies to the
clipboard. Older formats, including format 3, are refused with an error requesting format 4.

- `inspect` takes one or two current selections or instances shown in this viewer. Boolean
  comparisons also require two current instances shown in this viewer. Neither operation uses a
  removed or foreign instance, even if a new model takes its name and path. `values` maps field
  names (`minimumDistance`, `angle`, `radius`) to numbers. `report` is the full `golf_inspect`
  report, which the measurement drawings use. golf's own `Inspection` class is reached through a
  script or in page mode, outside the documented API.
- `model.remove()` is Cinema's `model.drop`. The library uses `remove()` on every object.

### 5.9 Built-in tools

The measurement tool and the view cube are part of the library and on by default (options `measure`
and `viewCube`). The measure and reference tools turn each other off, including when a page sets
`viewer.measureTool.on` or `viewer.referenceTool.on`. Measurement keeps the selection for sharing,
but hides its model colors and hover. Clicks and box drags do not change the selection during
measurement. The controls hint lists the measurement actions. Reference badges show a colored edge
and hide while the inspection panel is open. Agents must not write their own measurement tool: a
page's own tool measures the mesh, not the CAD faces. The built-in widgets dispatch actions through
the internal input router. Pages use the public API for selection, references and camera changes.

The ground grid (option `grid`, off by default) is drawn as Cinema's Bevy grid was at the tag
`bevy-web-last` (`viewer_controls/src/grid_c.rs`, `camera_motion/src/layout.rs`):

- The plane goes through world zero: XY when `upAxis` is `z`, XZ when it is `y`. It does not move to
  the bottom of the model.
- The lines are the smallest 1, 2 or 5 times a power of ten that is at least 40 CSS px on the target
  plane (`core/grid.ts`), 1 CSS px wide, with a 1.5 CSS px major line every ten. Minor lines are
  #808080 at 25% opacity, major lines #606060 at 50%; the axes are X #d94848, Y #398b49 and Z
  #427bc4.
- It fades out between one and two view heights from the camera target's foot on the plane; in
  perspective that height grows with depth. It also fades out as the view ray's angle to the plane
  falls from about 3° to 0°.
- `render/grid.ts` draws one triangle over the view. Its shader finds where each pixel's ray meets
  the plane, draws the lines from screen-space derivatives and writes the hit's depth. A hit nearer
  than the near plane or beyond the far plane, which fit the models alone, is clamped to that plane,
  so it stays in front of or behind every model. It is the first object of Three.js's transparent
  pass: after the opaque surfaces, before see-through parts. It tests depth and writes none.
- Captures, outline masks, picks and fitting leave it out. The colours are blended in the canvas's
  sRGB values, as every other see-through Three.js surface is; Bevy blended in linear values.

### 5.10 Rules for the API

Check each new function against these rules in review:

1. One call for one task. No object to make before the call, and nothing to call after it (no
   update, render or dispose).
2. The library's own types out: `Vec3`, `Camera`, the objects in section 5.3. Plain data and
   Three.js values accepted in.
3. One documented way for each task. A second way exists only where an agent would reach for it from
   Three.js habit (properties, `addEventListener`, `position.set`, numeric colours,
   `camera.lookAt`). It does exactly the same thing, and the documentation shows the first way.
4. The same option names everywhere: `createViewer`, `set`, `style` and properties.
5. A promise for work that finishes once (load, show, remove, run, script methods, inspect,
   capture). Events only for things that happen many times.
6. The default does what a CAD reviewer expects: Z up, millimetres, degrees, orthographic, fitted,
   edges on.
7. golf's own API is used as it is. The library does not wrap or rename golf classes.
8. If a use case is possible in Three.js and not in the library, `viewer.three` must make it
   possible, and the use case is a candidate for the API.

### 5.11 Not built yet

Planned, and not in the library. Do not use them in pages; `viewer.three` and `setOverlay()` can
draw the same things meanwhile.

- Sections for single instances (sections apply to models).
- Notes with styles or a minimised state (`addNote`). The library has `annotate`.

## 6. Live editing

- golf values do not change, so the viewer cannot watch them. A page shows an edited model by
  calling `viewer.show(edited, name)` with the same name, by setting `instance.part`, with
  `model.replace(part, edited)`, or, in a script, by calling `show` again with the same name (a
  script method runs the function that does it).
- The kernel compares the new tree with the old one by path. A moved instance only changes its
  transform.
- The kernel finds what changed from golf's own markers, never by comparing floating-point output.
  An exact marker can only say "unchanged" when golf says so.
  1. **Parts not shown again.** A part that a call does not show again is untouched. A part shown
     again as the same JavaScript object (`===`) as before is untouched.
  2. **A part made from the part shown before in the same stream.** The kernel compares the
     versioned face keys across the two parts. Replacing face geometry gives it a new id (for
     example, `Face(1v1)` becomes `Face(1v3)`). The kernel also sends the adjacent faces because
     joining their meshes can add points along each shared edge. For a face that keeps its key, the
     kernel sends it again if its effective colour changed.
  3. **Anything else.** A rebuilt part or explicit fork has a different stream slot and replaces its
     whole GPU body. A rigid move versions all its faces, also producing a whole-body replace. A
     change of body colour replaces the whole body so every face gets the new colour.
- `Part.part_key()` gives the complete stream slot and version. Versioned entity keys prove reuse
  only within one stream slot; matching raw keys across rebuilt bodies or forks prove nothing.
- Face and edge ids keep styles, notes and sections on the records they name. A changed record's new
  version retires its old id.
- For a changed body, the kernel calls `Part.mesh`, which reuses golf's kept face and edge meshes
  (levels 3a and 3b) for records an edit did not change, and cuts the result into faces, each with
  its own vertices and normals. It sends only the changed faces, or every face for a whole-body
  replace. It samples the edges of the changed faces again (section 7.4).
- PR 1 measures a whole-body replace on the largest STEP files in use, because rules 1 and 3 send
  whole bodies.
- The kernel sends the page one message for each changed body: the new and changed faces (id,
  positions, normals, triangles), the removed face ids, the new and changed edges (id, points), the
  removed edge ids, the body's bounds, whether its mesh is closed, and the instances added, removed
  or moved. Buffers go as transferable `ArrayBuffer`s.
- The page keeps one set of buffers for each body, grouped by face, with spare room for each face
  and edge. A changed face that fits is written into its own range with
  `attribute.addUpdateRange(start, count)`, so only that range goes to the GPU. One that no longer
  fits moves to free room at the end, and its old index range is filled with empty triangles. A
  body's buffers are made again when they are full or have too many empty triangles. Styles are in a
  texture by face index, and styles of a single instance are in a second texture, read by (instance,
  face). So instances that share one mesh can still have their own face styles. Styles need no
  vertex writes.
- The page's picking data for a changed body is made again, its hierarchies at the next pick; other
  bodies keep theirs.
- Styles, selections, notes and sections refer to instance paths and entity ids. After a change,
  those whose instance and entity still exist stay. The others are removed, and the viewer gives a
  `warning` that names them.
- The camera does not move on a replace.

## 7. Architecture

### 7.1 The kernel

- A `golf_js` value can only be used in the thread that made it. So golf values live where the
  kernel runs, and the other side refers to them by id.
- **Worker mode** (`kernel: 'worker'`, the default). One worker per kernel directory on the page
  holds one `golf_js` runtime, and viewers using that directory share it. Loading, meshing,
  inspection and `run` scripts run there, so the page does not stop. The page keeps a copy of what
  it needs to draw and pick: the trees, names, paths, entity ids and meshes. Reading these is
  synchronous; golf work is a message and a promise.
- **Page mode** (`kernel: 'page'`). The `golf_js` runtime is on the page's thread. The page's own
  golf code and every viewer use it, so a part made in the page can be shown without a copy. golf
  calls are synchronous, and a long one stops the page while it runs.
- Both modes use the same messages between the viewer and the kernel. In page mode they are function
  calls on the same thread; in worker mode they cross to the worker. So the viewer has one code
  path, and the tests run it in both modes.
- A page in worker mode that also imports `golf` has two runtimes: one in the worker and one on the
  page. Parts move between them as STEP bytes (section 5.3).
- The page gets the `golf_js` WASM as section 7.7 says, compiles it once, and sends the compiled
  module to the worker. The download starts when `createViewer` runs. `golf.ready` resolves when the
  page's runtime has started; `load`, `show` and `run` wait for the kernel.
- A worker that fails stops every model in it. The viewer gives an `error` event, and the next
  `load`, `show` or `run` starts a new worker.

### 7.2 Loading

- `load` reads STEP and STL files with golf's `import_step` and `import_stl`, and `name.b64.txt` as
  base64. Each part of a STEP file becomes one body with one instance, named as the file names it.
- `load` reads OBJ files (`.obj`, or text that starts with OBJ lines) with Three.js's `OBJLoader`,
  in `cinema.js` only. Each object of the file is a part with one face, `Face(1v1)`. Its edges are
  where the surface turns more than 30° (`EdgesGeometry`). An OBJ model has no golf part, so kernel
  requests on it fail, and sections do not cap it.
- Face ids are the keys golf gives the faces on import. They are the same for the same file on every
  run, but are not the ids the script that wrote the file printed, unless golf's STEP writer and
  reader keep face names (section 9).
- It reads two optional files beside the model, `model.json` and `features.json`. Their names are
  the model file's name with these endings: `bracket.step` has `bracket.model.json` and
  `bracket.features.json`.
- `model.json` says which run made the model: `{ "version": 3, "source": "bracket.py" }`.
  golf-live's `golf report --artifact` writes it, from the run's version number; an agent can write
  it too.
- `features.json` names groups of entities:
  `{ "version": 3, "features": [{ "part": "bracket", "name": "bore", "ids": ["Face(12v4)", "Face(13v4)"] }] }`.
  The agent writes it, or its script does. `instance.feature(name)` and face references use it.
- When both files have a `version` and they differ, `features.json` is for another run. The viewer
  does not use it and gives a `warning` that names both versions.
- The ids in `features.json` are the ids the page sees. A STEP file's face ids are golf's import
  keys, so they are not the ids a golf-live script printed until golf's STEP writer and reader keep
  face names (section 9.1). Until then, an agent gets the import keys from a script in the viewer,
  or from `import_step` of the same file in a golf-live script.

### 7.3 Layers

The public API is a thin layer over these. Each layer depends only on the layers above it in the
table.

| Layer     | Contents                                                                                                                                                                                                                                                                                                       | Needs a browser?     | Tests                                                                                                                          |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `core/`   | `Vec3`, `Camera`, framing, named views, default bindings, camera action resolution and the navigation reducer (actions in, camera out, clock supplied), ruler layout, option checks, style resolution, inspection values, number formats, face references.                                                     | No                   | Node unit tests, run in CI.                                                                                                    |
| `kernel/` | The kernel host for page and worker mode and the messages to it; the model tree; scripts; the comparison of trees and the change rules of section 6; meshes cut into faces; edge sampling; loading; inspection.                                                                                                | No (worker optional) | Node tests in page mode with `oss//bindings/wasm/golf_js:golf_js-node`, run in CI. Worker mode is tested in the browser tests. |
| `render/` | Three.js: instances, edges, styles, section caps, comparisons, thickness, outlines, datums, view cube, motion gizmo, capture, picking. `transform-input.ts` probes real controls at press and forwards only the claimed pointer. Controls stay disconnected from DOM input. Three.js types stay in this layer. | WebGL                | Browser tests, `cinema_local`.                                                                                                 |
| `ui/`     | Measurement panel, notes, tour, assembly tree, theme. The canvas router calls the measurement panel through the render port; cube widgets dispatch camera actions with explicit widget transitions.                                                                                                            | DOM                  | Node UI and `cinema_local` browser tests.                                                                                      |
| `api/`    | `createViewer` and the objects in section 5.3. Checks every option before it changes anything.                                                                                                                                                                                                                 | DOM                  | Node tests with a fake renderer, and browser tests.                                                                            |

The canvas router releases handle ownership at pointer release or capture loss. It consumes a late
click separately, so hover resumes without waiting for that click. The render port cancels a claimed
reference drag before it installs a different active gizmo.

### 7.4 CAD edges

golf's JavaScript `Edge` gives `id()`, `kind()`, `length()`, `radius()` and `point_at(t)`, where `t`
is a share of the edge's parameter range from 0 to 1. For each edge of a changed body, the kernel
picks a number of samples from the edge's kind, length and radius and the chord tolerance (one
segment for a line), calls `point_at` for each, and sends the polyline with the edge's id. Edges are
never compared by their points. The edges of a whole-body replace are all sampled again; otherwise
the edges of the changed faces are (section 6). The page draws the polylines as instanced quads,
grouped by edge, and picks them by distance on screen. For an instance with coloured edges, its
normal and hidden-edge meshes omit those edge ids. Each coloured edge draws once in its own colour;
other instances still draw their original edges. Curve appearance resolves separately from face fill
and instance `outline`. Each face sends a contour style under its real face id. Its real CAD
boundary ids carry the curve style to the edge pass. A selected face has a contour even with
`borderCurves: false`; an unselected face has none by default. A contour is the surface's outline as
seen from the camera, drawn where no real CAD edge bounds it. It is separate from CAD edges. A
generated contour stays a full-width line and belongs to its host face. A real CAD edge can use a
tube with a radius in model millimetres. For each enabled face and instance, the CPU finds sign
changes of the vertex-normal dot view direction on triangle edges and joins the interpolated
crossings into line segments. Perspective uses the direction from each vertex to the eye;
orthographic uses the fixed camera axis, so zoom does not move the contour in model space. Flat
faces and zero normals produce no segments. Camera, placement and enabled-face changes update the
lines; colour, width and preview changes reuse their buffers. The CAD curve shader draws them with
the same CSS-pixel width, colour, clipping and hidden pass as real boundaries. The ordinary visible
pass tests scene depth per fragment: it allows the large lift against the same face and instance,
but only the CAD edge's small bias against other surfaces. When the view exceeds the texture limit,
fixed-function depth uses only the small CAD edge bias, so contours may appear thinner. The ID pass
keeps only drawn face sides and releases its buffers and cap materials when contours are turned off.
Hover and box previews draw contours over occluders, like CAD curves. Picking a visible half of a
contour returns its host face, never an edge; an unpickable surface in front blocks an ordinary
pick. Only shaded and wireframe surfaces draw contours; edges-only and computed looks omit them.
Styled CAD edges use straight cylinders between the original sampled points with flat caps. The tube
has a physical model-space radius, follows instance transforms and section clipping, and replaces
the matching IDs in both ordinary edge passes. A style change or an edge edit disposes its old
geometry. Hover and box previews use temporary real-edge groups and do not change saved selection.
Directly styled edges keep precedence over face-bound styles. Overlay tubes are independent user
geometry, not styled CAD edges.

A mark is a curve on a face that bounds nothing. A transfer file gives each mark's line, from the
same chord tolerance as the edges. The viewer draws each mark as an edge with the same colour and
width, dashed with the look's `dash` and `gap` (in line widths), so it is not taken for an edge. A
pick within six pixels of a mark gives a hit of kind `mark`, with the id `Mark(<face id>, <index>)`
that golf gives it; marks have no vertices to pick. `instance.marks(ids)` selects marks, and a
selected mark is drawn in the highlight colour, as a selected edge is. A change replaces the marks
of each face it names, and a removed face's marks go with it. A model the viewer's kernel meshes
from a golf part draws no marks: only a transfer file has their lines.

- Each sample is one call into golf. They run in the kernel, and only for changed edges.
- The samples are not the mesh's points, so a line can lie up to the chord tolerance off the
  surface. A small depth offset in the edge shader hides it.
- golf's mesher already knows each mesh point's edge
  (`golf_core::mesh::mesh_local_with_provenance`), and Cinema builds edges from it in its golf
  route. Edge segments in golf's `Mesh` (section 9) would give the same edges on the mesh's own
  points, with no sampling.

### 7.5 Messages between the viewer and the kernel

Every request from the viewer to the kernel, and every reply, is one message. In page mode the
messages are function calls on the same thread, with the same objects.

| Field     | Request                        | Reply                                              |
| --------- | ------------------------------ | -------------------------------------------------- |
| `v`       | Protocol version, `1`          | Same                                               |
| `id`      | A number, new for each request | The request's `id`                                 |
| `kind`    | What to do (table below)       | `result`, `error` or `progress`                    |
| `payload` | The request's data             | The result, the error record, or the stage reached |

Large arrays (STEP bytes, mesh buffers) go as transferable `ArrayBuffer`s, so they are moved and not
copied.

| `kind`    | Payload                                                                                  | Result                                                               |
| --------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `init`    | The compiled `golf_js` module                                                            | Nothing                                                              |
| `load`    | File bytes, file name, model name                                                        | The model's tree, then one `changes` message for each body           |
| `show`    | Model name, part name, part (STEP bytes in worker mode, from the page's `golf`), options | The model's tree, then `changes` messages                            |
| `remove`  | Model name, part name                                                                    | The model's tree                                                     |
| `run`     | Script text, script name, arguments                                                      | Export names; then the tree and `changes` for what the script showed |
| `call`    | Script name, export name, arguments                                                      | The function's result; then the tree and `changes`                   |
| `inspect` | One or two selections (model, instance path, entity ids)                                 | The `golf_inspect` report as plain data                              |
| `info`    | A selection                                                                              | Face, edge, vertex or part values as plain data                      |
| `toStep`  | Model, instance path                                                                     | STEP bytes                                                           |
| `drop`    | Model name or script name                                                                | Nothing                                                              |

`changes` is the per-body message of section 6. The kernel sends it without a request id, after the
`result` of the request that caused it.

**Errors.** An error reply carries a plain record: `name`, `message`, `kind`, `operation`,
`entities` (golf's `GolfError` fields), and `stack`. The page makes it again as the same class: a
`GolfError` for golf's errors, and a `ViewerError` with a `code` for the viewer's own. The request's
promise is rejected with it.

**A worker that fails.** When the worker stops (a trap, out of memory, or `terminate`), every
request still waiting is rejected with `ViewerError` code `KernelLost`. Every model in that worker
is lost: the viewer gives an `error` event that names them and removes them from the scene. The next
request starts a new worker.

### 7.6 Scripts

A script is golf code that runs in the kernel. Its exported functions become methods of the object
that `viewer.run` returns.

1. The page gives `run` the script as a URL, a string, or a function. The page fetches a URL's text,
   relative to the page.
2. The page sends the text to the kernel (section 7.5, `run`).
3. The kernel makes a `blob:` URL from the text and loads it with `import()`. `new Function` cannot
   run `export` statements, and `data:` URLs fail on artifact pages (section 7.7), so neither is
   used.
4. The kernel reads the module's exports, keeps the functions, and sends their names to the page.
   The page makes one method for each. An export named `model` or `remove` is an error.
5. When a call of `run` or of a method ends, the kernel compares the new models with the old ones
   and sends the changes. The page does not see a model that is half built.
6. A thrown error rejects the promise of `run` or of the method (section 7.5).

**golf's names.** A script imports them:
`import { Part, Location, show, remove, model } from 'golf'`. Before it loads the script, the kernel
changes `'golf'` to the `blob:` URL of a module that it makes for this script. This is the
documented way. In worker mode the same names are also globals, as in a golf-live script. In page
mode they are not, because globals would replace the page's own names, such as `window.Location`.

**What a script gets beyond golf's API.**

| Name                                            | Does                                                                                                                                                                                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `show(part, name, { color, group, at, model })` | Adds or replaces a part in the script's model, or in the model `model` names                                                                                                                                                                                          |
| `remove(name, { model })`                       | Takes a part out                                                                                                                                                                                                                                                      |
| `model(name)`                                   | A model already in the kernel, such as a loaded STEP file: `parts()` gives each part's name, and `part(name)` gives the part as a golf `Part`. A script edits it and shows the result under the same name and `model`, as a live edit that keeps its styles and notes |

**Other rules.**

- A `blob:` URL has no folder, so a script cannot import a file by a relative path. The kernel
  refuses such an import, and the error says to use a full URL.
- Script functions can be `async`, for example to fetch a data file. golf calls inside them stay
  synchronous. A method's promise resolves when the function ends.
- `run(function)`: the function gets `(golf, args)` and returns an object of functions, which become
  methods. The kernel gets only the function's text, so it cannot use the page's variables, and
  `this` has no value.
- All viewers on a page share one worker, so a long script makes their requests wait. The `timeout`
  option of `run` stops the worker when the time ends and starts a new one; the waiting requests
  fail with `KernelLost`.

### 7.7 Getting golf to the page

A probe artifact tested an artifact page in Chromium on 2026-11-05. Safari, Firefox and the desktop
apps are not tested yet.

| Test                                                                | Page                          | Worker |
| ------------------------------------------------------------------- | ----------------------------- | ------ |
| `WebAssembly.compile`                                               | Passed                        | Passed |
| A compiled module sent from the page and used in the worker         | —                             | Passed |
| A module worker from a `blob:` URL, and from a file of the artifact | Passed                        | —      |
| `import()` of a `blob:` module                                      | Passed                        | Passed |
| `import()` of a `data:` module                                      | Failed                        | Failed |
| `fetch()` of a WASM file of the artifact                            | Passed                        | Passed |
| `import()` of a module file of the artifact                         | —                             | Passed |
| `import()` of a module from jsDelivr                                | Passed                        | Passed |
| `fetch()` of a file from jsDelivr                                   | Failed, as the page rules say | —      |
| WebGL2                                                              | Passed                        | —      |
| Cross-origin isolation                                              | Off                           | —      |

So:

- In a bundled page, `worker.js`, `golf_js.js`, `golf_js_bg.wasm` and `golf_js_wasm.js` sit beside
  `cinema.js`. When `cinema.js` is loaded from a path containing
  `@design-once/cinema-js@<exact semver>/`, the kernel files come instead from the same URL with
  `@design-once/golf-js@<version>/`. The two packages must have the same version. For another
  layout, pass
  `createViewer(element, { assets: { kernelBaseUrl: 'https://example.org/kernel/' } })`; the URL is
  a directory containing the three golf_js files. `worker.js` always loads beside `cinema.js`. A
  range or tag URL is rejected unless an explicit directory is supplied. Relative explicit
  directories resolve against `cinema.js`, not the page. The explicit option wins over the versioned
  URL and the bundled default.
- The loader fetches `golf_js_bg.wasm` first, using streaming compilation for `application/wasm`
  responses and array-buffer compilation otherwise. If fetch or compilation fails, it dynamically
  imports the base64 module `golf_js_wasm.js` and compiles those bytes. It reports which asset was
  used; if both fail, the error names both URLs and their failures. Claude artifacts block CDN
  fetches, so they use the base64 module. ChatGPT Sites allow CDN binary fetches.
- The page compiles the WASM and sends the module to the worker. A `blob:` module worker dynamically
  imports `worker.js` by its full URL; the bundled worker dynamically imports `golf_js.js` using the
  URL sent by the page. It has no static cross-origin imports.
- Pages using the packages must load Cinema JS at an exact version. A worker viewer never switches
  the page-wide `golf` proxy; parts sent to `viewer.add` or returned by `viewer.toPage` must use the
  same kernel directory as the viewer.
- The first PR measures the time to import and parse `golf_js_wasm.js` (about 7.3 MiB of base64).

## 8. Cinema features in the first version

"Take" means use the behaviour and numbers in Cinema's design as written. The second column gives
sections of Cinema's design as it was before November 2026, when it also described the Bevy web
viewer. Git history has that version.

| Feature                                                                                                                              | Old Cinema design | First version                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orthographic `CameraState`, one `frame()` function, 26 named views, `up-axis`                                                        | §7.2              | Take, as the `Camera` object. `fog_view/src/framing.rs` and `camera.rs` are the reference.                                                                                                                             |
| Mouse and keyboard controls                                                                                                          | §7.6              | Use one set of checked bindings (section 8.1.2).                                                                                                                                                                       |
| Keyboard table, pivot rules, zoom law, limits, 200 ms easing, reduced motion, spin                                                   | §7.6              | Take, in TypeScript (`core/navigation.ts`, section 8.1), checked against `camera_motion`'s replies.                                                                                                                    |
| View cube (26 regions, accessible buttons) and motion gizmo (orbit rings)                                                            | §7.6              | Take, with Cinema's sizes.                                                                                                                                                                                             |
| Grid and ruler with a unit selector                                                                                                  | §1 (PF-23)        | Take. `camera_motion/src/layout.rs` has the layout rules. The ruler: laid out by `core/ruler.ts`, an SVG bar with an HTML label. The grid: `render/grid.ts`, from Cinema's Bevy grid at `bevy-web-last` (section 5.8). |
| Styles per instance, node, face set and edge set: colour, opacity, display, pointer events, stroke, outline, depth mode, transitions | §6, `fog_style`   | Take as style options and properties (section 5.4). No selectors or cascade.                                                                                                                                           |
| Sections: several planes, models opt in, caps on closed meshes, cap colour, section edges, plane shown, user drag handle             | §6.2.1, §7.1      | Take, as `addSection`, with `handle: true` for the drag handle.                                                                                                                                                        |
| Intersection and difference of two instances, drawn on the GPU without a new mesh                                                    | §6.2.1            | Take, as `difference()` and `intersection()`, through golf's Booleans: the result is a real part, which can be measured, and a page can see why a fit fails.                                                           |
| Thickness colouring                                                                                                                  | §7.1              | Take, as `computedMaterial: 'thickness'`, with the method in section 3.1.                                                                                                                                              |
| Outlines                                                                                                                             | §7.1              | Take.                                                                                                                                                                                                                  |
| Datums: point, line, arc, plane                                                                                                      | §6.2.1            | Take, as `addPoint`, `addLine`, `addArc`, `addPlane` and `addMesh`, drawn as `setOverlay` shapes.                                                                                                                      |
| Anchors (screen positions for page HTML)                                                                                             | §6.2.1            | Take, as `screenPosition` and `annotate`.                                                                                                                                                                              |
| Instances, each with its own path, and occurrence-level styles                                                                       | §6.2.1            | Take in the viewer's model, with paths of child indices. Each placement is its own part until golf gives instances.                                                                                                    |
| Picking: every hit along the ray, surfaces and curves, hover                                                                         | §7.7              | Take, with golf ids and instance paths. Add vertices.                                                                                                                                                                  |
| Capture without controls, with a camera, size and DPR                                                                                | §7.5, §8.1        | Take.                                                                                                                                                                                                                  |
| Accessibility minimum                                                                                                                | §7.8              | Take.                                                                                                                                                                                                                  |
| Fixed internal lighting; no public lights, environment or tone mapping                                                               | §7.1              | Take.                                                                                                                                                                                                                  |
| Section caps only on meshes checked to be closed                                                                                     | §7.1              | Take.                                                                                                                                                                                                                  |

Not in the first version: fog markup and the `<cinema-viewer>` element, fog CSS selectors, cascade
and Fog's `animation` markup (keyframes are `viewer.animate`), render packages and their cache,
WebGPU, `fold`, textures, and the headless and native products.

In this library and not in Cinema's design: live editing with golf's API, exact measurement through
`golf_inspect`, linked views, the theme that follows the host page, and face references.

### 8.1 Sharing code with Cinema

`fog_view/src/{camera,framing,camera_controls,settings,sizing,projection}.rs`,
`viewer_controls/src/{motion,layout}.rs` and `live_input` do not use Bevy. `fog_view` and
`live_input` already have targets without Bevy (`fog_view/BUCK`, `live_input/BUCK`, the
`no_features` aliases). Only `viewer_controls` depends on Bevy in every target. It is not yet
checked whether `fog_view`'s dependencies (`render_ids`, `model_types`, `api_schema`) build for
wasm32. There are two ways to use this code:

- **A. Write the camera and controls in TypeScript, from Cinema's tables.** Test them against cases
  that a Rust test writes from `motion.rs` and `framing.rs`, so that the two cannot drift apart
  unnoticed. This needs no change to Cinema.
- **B. Move `motion.rs` and `layout.rs` to a crate without Bevy, and build it with `fog_view`'s
  target without Bevy to a small WASM module.** There is then one implementation. This changes
  `viewer_controls`, and adds a second WASM module to the page.

B was built first: `cinema/crates/camera_motion` holds `motion.rs`, `layout.rs` and `input.rs`, with
one target for each `fog_view` variant, and `viewer_controls` re-exports it. That split stays in
Cinema.

Cinema JS then moved to A, so that how input moves the camera is plain TypeScript, read and changed
with the rest of the viewer, with no Rust and no second WASM module. `src/core/navigation.ts` is the
orbit, pan, roll and wheel maths, the key table, named views and their 200 ms easing, two-finger
pairs and spin. `src/core/schemes.ts` holds the default bindings and camera gain.
`tests/unit/navigation-cases.json` holds `camera_motion`'s replies to scripted input, recorded
before the WASM module was removed, and `navigation.test.ts` checks `navigation.ts` against them to
1e-9, with the 27 named views of both up axes. Cinema JS differs from Cinema on purpose in three
places, which that test lists: `zoomToCursor: false` zooms about the middle (Cinema's option did not
reach its zoom anchor), `+` zooms in under the default zoom law (Cinema's key path zooms out there,
against its own key spec), and lifting one finger of two goes on as a one-finger mouse drag.
`orbitSensitivity` now scales the turn, which it did not through Cinema's reducer. The `inertia`
option is gone: Cinema glides only for touch, and motion smoothing gives the run-on.

### 8.1.2 Controls and bindings

`viewer.bindings` exposes checked `mouseButtons` and `keys` maps. A slot assignment replaces that
slot. A map assignment merges its supplied slots. Actions are strings, not Three.js numeric mouse
enums. Modifiers omitted from a binding mean false; `'ignore'` matches either state.
`effectiveBindings` returns frozen resolved entries. `reset()` restores the default bindings. A
successful change cancels gestures and held modes and stops queued camera motion. The bottom-left
hint uses the effective bindings. Page hints added with `addHint` stay page-owned.

Left click selects a face and left drag draws a selection box. Right drag orbits, Shift and right
drag rolls, and middle drag pans. On touch, one finger orbits, two fingers pan, pinch zooms, and
twist rolls. Touch navigation does not use the configurable mouse bindings. Orbit and roll ease with
motion smoothing. Pan follows the pointer directly.

### 8.1.1 The orbit pivot

An orbit turns about a point the page chooses when the orbit starts, through Cinema's
`orbit_pivot: picked-or-target`: the page's point, or the centre of the box of everything shown when
the page has none.

- `orbitPivot: 'auto'` (the default) uses the box centre when its bounding sphere fits entirely
  inside the viewport. The sphere has the box centre and half its diagonal as its radius, as in
  camera fitting. Otherwise it uses the point where the centre ray meets the model, falling back to
  the box centre on a miss. The choice stays the same through orbits, even if an orbit changes what
  fits on screen. A pan, zoom, camera change made by code (including fit, home, links and automatic
  refits), or bounds change makes the next orbit choose again. During a pan the rings show the next
  choice. `'modelCenter'` uses the box centre unless `modelClickPivot` finds a point pressed on the
  model. With no bounds the camera target is used.
- `viewCenter` keeps its point between orbits: an orbit can bring a nearer part of the model to the
  middle of the view, and the next orbit still turns about the point the user was turning about. A
  pan ends with the point moved to what is then at the middle of the view (where the rings showed
  during the pan); a click with `modelClickPivot` also moves it, and a change to the model's box
  drops it, so the next orbit takes the point at the middle again. Zooms, keys and the view cube
  keep it.
- `modelClickPivot: true` gives the point under the pointer when the press that starts the orbit is
  on the model. A press off the model falls back to `orbitPivot`.

`motionGizmo` (on by default, as in Cinema) draws Cinema's orbit rings at the pivot while the orbit
runs: red, green and blue rings about X, Y and Z, 24 CSS pixels in radius, solid where they are in
front of the model and at 30% opacity where it covers them, so their place on the model shows, and
never in a capture. During a pan with `viewCenter` or `auto` they show the point the next orbit
would turn about, as experiment-JS's marker does. They grow from nothing over 150 ms when they
appear, and shrink away about the last point when they go.

In perspective, wheel and pinch dolly along the cursor ray towards a picked surface at fixed fov.
Each wheel step scales the remaining ray distance by `1 + 0.05 × deltaY / 100`; an opaque hit stops
the eye at least 0.01 mm or 0.1% of the model diagonal short of the surface. Without a hit, it
approaches the target. At the minimum eye–target distance (the larger of `minHeight` converted to
distance, 0.0001 mm and 0.001% of the model diagonal), the target advances with the eye (infinity
dolly). Zoom-out limits and links use the height at the target plane. Pan measures pixels at the
pivot depth; the auto pivot tests the whole bounding sphere against all four perspective side
planes, including the view offset.

Cinema ends an orbit with the target moved along the view to the pivot's depth (`normalize_depth`),
which in orthographic leaves the picture as it was. Cinema JS goes further: once any input has ended
(an orbit, pan, zoom, key or eased view), the controls move the target along the view to the depth
of the centre of the model's box (`Controls.settleDepth`). In perspective it also adjusts the eye
distance to keep the eye and fov fixed, so the image does not change. In orthographic the camera
sits at the target; as a second guard the depth range comes from the depth of every shown box corner
along the view, with a margin of the view's height (at least 1 mm), as Cinema's `clip_depth.rs` and
`legacy_clip_planes` do (`render/depth-range.ts`); a range from the model's bounding sphere about
the target cut off the side of the model nearest the viewer.

### 8.1.2 View limits

The controls keep the model findable (`core/view-limits.ts`). `viewer.heightLimits` gives the
heights they zoom within.

- Out: the model's bounding sphere, seen as a disc, covers at least `zoomOutLimit` of the view's
  area (default 0.01; 0 for no limit).
- In: Cinema's precision rule (`fog_view/src/clip_depth.rs`): the larger of a float32 step at the
  largest coordinate drawn and the depth range's float32 resolution is at most a quarter of a device
  pixel. A 50 mm part in a 300 px view stops at about 8 µm high. `minHeight` and `maxHeight` narrow
  both limits further.
- Sideways: after every camera change the controls make, the model's box on the screen touches an
  area `panLimit` times the viewport's width and height about its centre (default 4; 0 for no
  limit). A pan stops with the model's near side on that area's edge. A zoom in that carries the
  model past it moves the camera back sideways, which does not show, as the model is then off the
  viewport.

Edges are drawn in front of their faces by two device pixels' worth of depth, and at least four
steps of a 24-bit depth buffer, as Cinema's depth margin is two pixels. A fixed share of the depth
range, as before, is a fixed distance in mm: zoomed in, edges behind a surface showed through it.

### 8.1.3 Home

`viewer.home()` and the view cube's home button take one step a call (`core/home.ts`): the home
orientation, keeping the pan and zoom; then the model centred, keeping the zoom; then the fitted
zoom. `home()` returns the step taken (`'orientation'`, `'position'`, `'zoom'`), or `null` when the
view is already home; `viewer.homeStep` names the next one, and the button's tooltip says it ("Reset
Orientation", "Reset Position", "Reset Zoom"). A step that would change nothing is passed over. Any
other change to the view starts the steps again; the controls' move of the target along the view
after an input is not a change.

### 8.1.4 Motion smoothing

`motionSmoothing` is `none`, `light` (the default) or `full`, which is experiment-JS's
(`core/smoothing.ts`). Under `prefers-reduced-motion` it is `none`.

- Orbit and roll ease after a drag. Pan follows the pointer directly. Pinch and twist also ease.
  Reduced motion makes these moves immediate. `tc` is 20 ms for `light` and 45 ms for `full`.
- The view cube's views and rolls and `home()`'s steps are animated (`core/camera-moves.ts`), eased
  in and out: the shortest turn between the views, the target in a straight line and the height by
  ratio, over 300 ms and 150 ms for `light` and 550 ms and 250 ms for `full`. Any other change to
  the view ends the move where it is; another home click finishes the running move first.
- Keyboard views keep the reducer's own easing (`navigationAnimation`).

### 8.1.5 Touch navigation

One finger orbits, two fingers pan, pinch zooms, and twist rolls. When a second finger lands, the
first drag ends and both contacts navigate together. The midpoint follows the fingers while pinch
and twist ease with motion smoothing. When one finger lifts, the other continues to orbit.

### 8.1.6 Presses and the page's selection

The canvas listener returns a consumed result from the viewer. It prevents the default wheel or key
action only when the viewer consumes it. The viewer routes measure clicks before reference placement
and selection. A measure miss still consumes its click. Escape closes measurement before it reaches
selection. When focus is inside the measurement panel, its Escape listener calls the same
cancellation method. It leaves native button keys and editable fields alone. Escape cancels an
active box or dismisses a reference gizmo before it clears selection on the next press.

A claimed canvas press clears the page's text selection and prevents the default mouse action. An
unclaimed press does neither and leaves the native context menu available. When camera and selection
input are disabled and no active tool or drawn drag handle claims touch, the canvas uses
`touch-action: auto` so the browser can scroll. Enabling an owner sets `touch-action: none` again.
Presses in the measurement panel keep their default, so its text can still be selected and copied
(`render/port.ts`).

### 8.2 Matching experiment-JS's look

The viewer draws a model as golf-live's experiment-JS viewer does (`tests/agent/compare.html` shows
both):

- The view cube and its tool arc (dark mode, hidden edges, measure) are the experiment's code, with
  its theme tokens; our scene, camera and picking data stand behind its viewer interface
  (`render/cube-host.ts`).
- The measure tool follows the experiment's. Its button and panel are in `ui/controls.ts`, and
  `ui/measurement-data.ts` turns the kernel's `inspectFaces` report into overlay shapes and a label.
  golf_js on main gives no frame of a face, so a face's bounding box is along the world's axes. The
  experiment's `showFaces`, which agents call to open the tool on named faces, is left out.
- Parts are `#a3b9c8`, edges `#142632`, the viewer `#f2efe9` or `#181a20`; `theme: 'auto'` follows
  the page's colour scheme, then the system's. The lights are the experiment's, fixed in the world.
- A fit shows the model's bounding sphere: the height is 2.3 times its radius over the shorter side,
  from any direction. The fit keys use it too, in place of Cinema's projected-box frame.
- A cylinder's normals come from its axis, fitted to its own points, so its long triangles show no
  bands. Edge lines turn at most 15° a segment, as golf's mesh does.

## 9. Changes outside this folder

None of these is a change to golf that the viewer needs.

| Where               | Change                                                                                                    | Required?                 |
| ------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------- |
| `nix/`              | esbuild and the TypeScript formatter and linter in the dev shell                                          | Yes                       |
| `build/ainc/tools/` | The formatter and linter in `buck2 run fmt` and `buck2 run check`                                         | Yes                       |
| `AGENTS.md`         | A row for `cinema_js/` in the codebase maps                                                               | Yes                       |
| `golf_live/`        | The `golf-examples` workflows: the built library, viewer documentation and installed review/spin starters | To ship through golf-live |

The `golf_js` build the kernel uses (`oss//bindings/wasm/golf_js:golf_js-web`) is already public.
Its optimised release build goes in `cinema_js/BUCK`, which the first PR writes.

### 9.1 golf changes that would improve the viewer

| Change                                                                                                                                                             | Where                                                | Gain                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Edge segments in `Mesh`: pairs of indices into `Mesh.points`, grouped by edge, with an edge id for each pair, built from the mesher's point origins                | `golf_core::mesh`, `golf_modelling_api`, `golf_bind` | CAD edges on the mesh's own points, with no sampling (section 7.4)                                                  |
| Face ids in STEP face names: the writer puts each face's id in `ADVANCED_FACE('Face(12v4)', ...)`, the reader returns it, and `Part.source_face_id(face)` gives it | `golf_step_io`, `golf_modelling_api`, `golf_bind`    | Face ids in the page match the ids the script that wrote the file printed                                           |
| Instances: a `Group` whose members and placements can be read, `import_step` keeping STEP instances, `export_group` writing each part once                         | `golf_modelling_api`, `golf_bind`                    | Placements of one part share one mesh and one definition                                                            |
| `Part.part_id()` (`golf_core::part`'s `PartKey`), and the revisions of a part's faces and edges in one call                                                        | `golf_modelling_api`, `golf_bind`                    | Live edits find the changed faces of any chain of edits from integer markers, not only of one operation (section 6) |
| Corner normals in `Mesh`                                                                                                                                           | `golf_modelling_api`, `golf_bind`                    | The surface's own normals in place of normals worked out from triangles                                             |

## 10. Standards

- MIT OR Apache-2.0 headers on every file.
- Three.js and its types from Buck `http_archive` with a SHA-256. esbuild and `tsc` from the Nix
  shell. No package manager and no network access in the build.
- A TypeScript formatter and linter in the Nix shell, `buck2 run fmt` and `buck2 run check` (for
  example Biome, which does both). Strict `tsconfig`.
- One statement on each line, a line length of 100 as for Rust, and doc comments on exported names.
- Buck targets: `typecheck`, `lint`, `unit_test` (Node, run in CI), `dist`, `shipping_dist`, and
  browser tests with the `cinema_local` label. A size check on `shipping_dist` that fails when the
  bundle grows past a set limit.
- `README.md` with the contract. `API.md` generated from the TypeScript declarations.
- The `golf-examples` skill gives one short example for each feature, with the first way of section
  5.10 rule 3.

## 11. Order of work

| PR  | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Depends on |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 1   | **The viewer.** The `cinema_js/` build: Three.js from Buck, formatter, linter, `typecheck`, `unit_test`. `core/`: `Vec3`, `Camera`, framing, named views, style resolution, option checks. `kernel/`: page and worker mode, the model tree, `show`, `run` scripts, loading STEP, meshes cut into faces, edge sampling, live-edit comparison, inspection. `render/` and `api/`: `createViewer`, `find`, instances, `faces`, styles and properties (colour, opacity, visible, surface, position, rotation), the default bindings and keyboard table, view cube, the camera, picking, capture, events. After this PR a page can show, edit, turn, pick, measure through `inspect` and capture a golf model. | —          |
| 2   | **The rest of the features.** `ui/`: the measurement panel and its drawings, face references, notes and tour, parts list. Sections with several planes and the drag handle, datums, screen positions, grid and ruler, motion gizmo, linked views. `difference()` and `intersection()` on the GPU, thickness, outlines, stroke styles, show-through, transitions.                                                                                                                                                                                                                                                                                                                                         | 1          |
| 3   | **Delivery.** The `golf-examples` workflows and the wheel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 2          |

- PR 2 is the largest. If review needs it smaller, it splits into its three groups of features,
  which do not depend on each other.
- The golf changes in section 9.1 are separate work for golf, at any time. The viewer uses each one
  when it lands, with no change to its API.

## 12. Decisions

| #   | Decision                      | Choice                                                                                                                                                                                                          |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Location                      | `cinema_js/`. The public golf-live wheel ships it, so it is open source. It is separate from `cinema/`, the Bevy renderer.                                                                                      |
| D2  | How the build gets Three.js   | Buck `http_archive` of the `three` and `@types/three` npm tarballs with SHA-256. No package manager in the build.                                                                                               |
| D3  | Projection                    | Orthographic is the default. The viewer supports perspective camera state, projection and rendering.                                                                                                            |
| D4  | Difference and intersection   | golf's exact `cut` and `intersect` of two instances where they are drawn, shown as a part; an error when golf's Boolean fails. Only for golf parts.                                                             |
| D5  | Camera and controls code      | Option B (section 8.1): `motion.rs` and `layout.rs` move to a crate without Bevy, built to WASM with `fog_view`'s target without Bevy. Done last in PR 1, on a branch rebased onto the latest `main`.           |
| D6  | Ids                           | golf entity ids (`Face(12v4)`), as golf gives them on import or in code, and instance paths of child indices (`/0/2`), as golf's `Instance.path`. Cinema's `/i0/i2` form was considered and not taken.          |
| D7  | Function and option names     | Cinema's command and style property names in camelCase. `remove()` on every object, for Cinema's `model.drop` too.                                                                                              |
| D8  | What the viewer draws         | golf values: parts from STEP files read by the kernel, and parts from golf code. No golf file format, no mesh file.                                                                                             |
| D9  | Where golf runs               | In one worker per page by default, shared by every viewer, with golf code sent as `run` scripts. `kernel: 'page'` puts golf on the page's thread for direct use. One message interface for both.                |
| D10 | Two patterns                  | `style()` and properties; `on` and `addEventListener`; `Vec3` with `set`; the documented way first (section 5.10, rule 3).                                                                                      |
| D11 | Units                         | Millimetres and degrees, as golf. Rotation order as golf's `Location.rotation`.                                                                                                                                 |
| D12 | Instances                     | The viewer's model is built for them; golf gives each placement as its own part until its modelling API gives instances.                                                                                        |
| D13 | Built-in tools                | On by default, built on the public API only.                                                                                                                                                                    |
| D14 | Three.js access               | `viewer.three`, unsupported, with a warning the first time it is used.                                                                                                                                          |
| D15 | HTML element                  | Not in the first version. It can be added later as a thin layer over the API.                                                                                                                                   |
| D16 | Review and live MCP workflows | Not in this design.                                                                                                                                                                                             |
| D17 | Several models                | Any number in one viewer, each its own golf model in the same runtime. Ids are unique within a model; references name the model.                                                                                |
| D18 | golf changes                  | None required. Section 9.1 lists the ones that would improve the viewer.                                                                                                                                        |
| D19 | CAD edges                     | Sampled in the kernel with golf's `Edge` calls (section 7.4), until golf's `Mesh` gives edge segments.                                                                                                          |
| D20 | Placing a part several times  | `show(part, name, { at })`: one body meshed once, an instance at each location.                                                                                                                                 |
| D21 | `show`                        | Returns a promise of the `Model` in both modes.                                                                                                                                                                 |
| D22 | Tree changes                  | As golf's `Assembly`: a replaced part keeps its place; a removed part's later siblings get lower indices; styles follow the instance.                                                                           |
| D23 | Kernel messages               | Section 7.5: versioned requests and replies, errors made again as `GolfError` or `ViewerError`, `KernelLost` when the worker stops.                                                                             |
| D24 | Scripts                       | Section 7.6: `blob:` modules, `import ... from 'golf'` (globals too in worker mode), changes sent at the end of each call, `async` allowed, `model(name)` for models already in the kernel, a `timeout` option. |
| D25 | Getting golf to the page      | Section 7.7: a WASM file beside `cinema.js`, else a module with the WASM bytes, from one npm package served by jsDelivr or shipped with the artifact.                                                           |

## 13. Proposals for Cinema's design

Things this library has that Cinema's design does not cover:

- Live editing of a model with the kernel's own API, shown as it changes.
- Exact measurement through the kernel (`golf_inspect`) from a picked face, edge or vertex.
- Linked views for side-by-side revisions.
- A theme that follows the host page's colours.

## Animated occurrence placements

Transfer public nodes retain their child-index paths and explicit groups. The model represents
its root; instances keep shared local geometry and world matrices. The kernel import remains a
private flat list. Inspection and Boolean requests map public paths to import order and transform
the imported world-space part by `currentBodyToWorld × inverse(importedBodyToWorld)`.
Face identity and transfer-change reconciliation use public paths, not flat list indices.

`Model.setPlacements(paths: readonly string[], matrices: Float32Array | Float64Array): this`
accepts one packed column-major rigid world matrix per occurrence, translation in mm. The entire
batch is validated before mutation. Viewer-local placements are associated with tree nodes and
reset on tree replacement. Existing style offsets compose after the occurrence placement and
before the body's own placement; ancestor styles still inherit by replacement. Groups govern
visibility and selection, not transform composition. World input avoids duplicating a solver's
kinematic computation and supports any update order.

The viewer groups changes by shared body. `RenderPort.setPlacements` updates the saved matrices
used when display layers are reapplied, the pick scene's matrices and version, and the renderer's
instance matrices. Geometry BVHs and appearance textures are retained. `Scene.placeInstances`
updates ordinary and variant meshes (including outlines), CAD edges and highlights, bounding
volumes and section invalidation. Viewer bounds are invalidated without triggering automatic fit
or rebuilding the assembly panel. Active measurements are cleared so stale asynchronous results
cannot paint over a new pose; subsequent inspections measure the latest pose.

The example and benchmark are `tests/browser/placements.mjs`; the browser contract is
`browser_placements`, with CPU and public-API coverage in `tests/unit/transfer.test.ts`.
