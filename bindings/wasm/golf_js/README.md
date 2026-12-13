# golf_js

The modelling API (`golf::modelling_api`) in JavaScript, through wasm-bindgen: the classes and
functions `bindings/golf_bind` writes from its descriptions. Its README has the rules for how values
are passed; the API's [CONTRACT.md](../../../golf/crates/golf_modelling_api/CONTRACT.md) holds here
too.

| Target           | What                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `:golf_js-node`  | the package for Node: `golf_js.js`, its WebAssembly module and its `.d.ts`                                                |
| `:golf_js-web`   | the package for browsers, as an ES module                                                                                 |
| `:test-fixtures` | the comparison fixtures in Node (`test/fixtures.mjs`), against the reference results in `golf/comparisons/reference.json` |

## Contract

- Points and vectors are arrays of numbers; several points are one flat array. Lengths are in
  millimetres and angles in degrees. Entity ids are text such as `"Face(3v1)"`, and files are bytes.
- Part imports read STEP (`import_step`) and STL (`import_stl`) bytes. Robot URDF import is below;
  golf_py's `import_cad_file` reads Parasolid, SolidWorks, Solid Edge and NX files from a path.
- A named part edit changes the receiver and returns `undefined`. Call `part.fork()` before the edit
  to keep two independently editable parts. A failed edit leaves the part usable.
- Use `fuse`, `cut` or `intersect` for one tool, and `fuse_all` or `cut_all` for several.
  `Part.union`, `Part.difference` and `Part.intersection` return independent results. `a.mul(b)`
  moves location `b` by `a`.
- Pass several parts in a `PartList`. Its `push` stores the current state. Its `get(i)` and
  `to_array()` return independent forks. `fork_parts()`, `solids()` and `placed_at()` return
  JavaScript arrays. Sketch, curve, location and selection lists also support `push`.
- Pass the part to read a handle or filter a selection, as in `edge.length(part)`. Face distance and
  coaxiality take an optional last argument for the other part. For a JavaScript map use the
  handle's `id()` within one part. A fork can have the same printed ids.
- Named axes, planes and other values are static properties: `Axis.Z`, `Plane.XY`, `SortBy.AREA`.
- An error of the API is thrown as an `Error` named `GolfError`, with `kind`, `operation` and
  `entities` (ids as text). One of kind `Opened`, a result that would leave a body open, also has
  `part`, that result with each open body turned into sheets, and `sheets`, an array of those
  `Sheet`s; the part operated on is unchanged.
- `part.sheets()` and `part.wireframes()` give arrays of `Sheet` and `Wireframe` handles beside
  `part.bodies()`. `body.into_sheet(part)` turns a body into sheets in its part, and
  `Sheet.from_faces(part, faces)` gives a new part with copies of faces as sheets.
  `Part.sew(parts, tolerance)` sews every face of the parts into sheets and `Part.sew_solid` into
  solids; `sheet.into_solid(part, tolerance)` makes a sheet a solid. Where a result does not close,
  the error is of kind `Opened`. `part.thicken(distance)` makes each sheet a solid between it and
  its faces moved along their normals, and `part.offset(distance)` moves each sheet and keeps it a
  sheet; at a crease both round the moved faces where they move apart and trim them where they move
  into each other. `Part.fillet_between(first, a, second, b, radius, side_a, side_b, section, arc)`
  gives a new part holding the fillet between face `a` of `first` and face `b` of `second` as
  sheets. The sides default to `FilletSide.Front`, the section to `FilletSection.Circle` and the arc
  to `FilletArc.Short`; `FilletArc.Mirror` reflects the arc about the line between the contacts,
  `FilletArc.Complement` takes the longer arc, and `FilletArc.MirrorComplement` both.
- Colours are arrays of red, green, blue and, where one was given, opacity, each from 0 to 1;
  `undefined` is no colour.
- Every value is a method, `part.name()` and `box.min()` as much as `part.volume()`. Only named
  values and a list's `length` are properties.
- `Record.sources()` gives `RecordSource`s, each with `entity()`, the full source version as
  `part()`, and `from_entity()`. `Part.part_key()` gives the corresponding identity for an input
  part.
- `part.features()` gives holes and thin walls from the part, with their faces and measurements.
- golf_js draws no images: drawing on the CPU in WebAssembly blocks the page. It has no `Renderer`,
  `Rendered` or `Run.render`; Python has them. A page shows parts with Cinema JS.
  `session.check_run(run, events)` checks a run without a preview, and
  `session.handle(request, events)` answers every request but `render`, which gets a `bad_request`
  reply.

## Robots

`Robot` imports through golf_simulation's URDF reader, synchronously, after the page fetches the
URDF and STL files. No filesystem or network access occurs inside the binding.

```ts
Robot.from_urdf(xml: string, mesh_names: string[], mesh_bytes: Uint8Array[]): Robot
robot.links(): RobotLink[]
link.name(): string
link.parent(): number | undefined
robot.joints(): RobotJoint[]
joint.name(): string
joint.kind(): string // "revolute" or "prismatic"
joint.limits(): Float64Array // inclusive [minimum, maximum]
robot.visual_assembly(chord: number, angle: number): Uint8Array
robot.collision_assembly(chord: number, angle: number): Uint8Array
robot.pose(): RobotPose
pose.update(positions: Float64Array, base: Float64Array): void
pose.placements(): Float64Array
```

Mesh names match URDF `filename` attributes exactly, including relative paths and package URIs.
The parallel arrays must have equal lengths and unique names. Missing meshes and invalid URDF
geometry throw `GolfError`, naming the affected link, joint or element; malformed XML reports its
source position. Mesh bytes must be `Uint8Array` instances (the generated declaration currently
spells the container `Array<any>`). Both visual and collision geometry are imported. Unsupported
geometry fails instead of silently disappearing.

Links are in parent-before-child order; parent indices and packed matrices use that order.
Joints contain only independent inputs, in position order: fixed and mimic joints consume no input.
Revolute limits and positions use degrees, prismatic ones use millimetres. URDF metres and radians
are converted during import. `base` is four values `[x, y, z, yawDegrees]`, with translation in mm
and yaw about world Z. Each update validates the position count, finite values and joint limits.
An unsuccessful update invalidates placement access until the next successful update.

Assemblies have one named part occurrence per link, including empty links, with part indices in
link order. They retain the kinematic hierarchy, visual colours and overlapping geometry. Chord
is in mm and angle in degrees. Assembly export and `pose()` initialize at zero independent
positions, including mimic offsets; they fail if zero violates limits. Load either transfer with
`await viewer.load(bytes)`. The file contains local assembly transforms; pose matrices are **world**
transforms and must be applied as world placements, or converted to parent-local placements.

```js
const robot = golf.Robot.from_urdf(xml, meshNames, meshBytes);
await viewer.load(robot.visual_assembly(0.5, 15));
const pose = robot.pose();
const positions = new Float64Array(robot.joints().length);
const base = new Float64Array([0, 0, 0, 0]);
const matrices = pose.placements(); // allocate the JS output once during setup
// Each frame:
pose.update(positions, base);
pose.placements(); // refreshes matrices in place
// Pass matrices to the viewer's world-placement update API.
```

The package build removes optional WASM target-feature hints before wasm-bindgen, selecting its
stack return ABI. This avoids a temporary JS array for each multi-value result. Preserve this
step in custom builds, and leave `WASM_BINDGEN_MULTI_VALUE` unset.

After the first `placements()` call, successful `update()` and `placements()` calls allocate no
Rust buffers or JS arrays. They copy scalar values into reusable storage; no WASM memory view is
returned. `placements()` always returns the same JS-owned `Float64Array`, containing 16 values per
link: column-major 4×4 matrices, translation in elements 12–14 in mm. Treat it as read-only and do
not detach or resize it. It stays valid across WASM memory growth and after freeing the pose.
Errors allocate their `GolfError`. `links()`, `joints()`, imports and exports are setup operations
and allocate. Poses retain their robot, so freeing the Robot wrapper does not invalidate them.
Free wrappers with `.free()` when finished. Enclosures are not exposed by this binding.

Python has the same classes and method names, accepting sequences for inputs and returning a list
from `placements()`; Python calls do not promise allocation-free conversion.

`:test-robots` runs Node checks against native Rust `RobotState::placements` and decodes both
assembly transfers to check named occurrences. It checks primitive/mesh import, mimic joints,
units, invalidation, repeated output reuse and ownership after `.free()`. External models use
`GOLF_ROBOT_MODELS`, defaulting to `/home/user/code/qnx-hackathon/fore/models`; each absent model is
reported as skipped. With Cargo instead of Buck (wasm-bindgen 0.2.129 and Binaryen 130):

```sh
cargo build -p golf_js --release --target wasm32-unknown-unknown
wasm-opt --strip-target-features target/wasm32-unknown-unknown/release/golf_js.wasm \
  -o /tmp/golf-js-input.wasm
wasm-bindgen --target nodejs --out-dir /tmp/golf-js-node --out-name golf_js \
  /tmp/golf-js-input.wasm
cargo build -p golf_js --example robot_reference
node bindings/wasm/golf_js/test/robots.mjs /tmp/golf-js-node \
  target/debug/examples/robot_reference
# For the browser package, use --target web with wasm-bindgen 0.2.129.
# Pass "web" as the last test argument to check it, including WASM memory growth.
```
