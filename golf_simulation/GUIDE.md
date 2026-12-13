# Using golf_simulation

This guide is for developers working on golf in its repository. It covers the parts of
`golf_simulation` the [README](README.md) leaves out, and the Cinema JS and Buck tools around it.

## Assembly procedures

Add the parts at their starting locations. Supply the ordered insertion moves and required
clearances:

```rust
use golf::modelling_api::{Location, Part};
use golf_simulation::physics::{Body, Insertion, Simulation};

let mut assembly = Simulation::default();
assembly.add_part("fixture", &fixture, Body::Fixed, Location::IDENTITY)?;
assembly.add_part("pin", &pin, Body::Fixed, Location::translation(0., 0., 50.)?)?;
let report = assembly.check_assembly(&[
    Insertion {
        part: "pin".into(),
        displacement_mm: [0., 0., -40.],
        clearance_mm: 0.2,
    },
])?;
report.check_clear()?;
```

A blocked procedure reports the step, moving part, obstacle, and fraction of the move before
contact. Completed moves affect subsequent steps. The check leaves the simulation unchanged.

## Joints and motion

Create a fixed base and a dynamic arm. Define a hinge with a golf axis and angular limits. Command
its target angle with a torque limit, then check the motion:

```rust
robot.add_joint("shoulder", "base", "arm", Joint::Revolute {
    axis: Axis::Z,
    limits_degrees: [-90., 90.],
})?;
robot.drive_joint("shoulder", 60., Motor::new(10.))?;
let motion = robot.run_for(2.)?;
motion.check_joint_position("shoulder", 60., 0.1)?;
motion.check_no_collisions()?;
```

Prismatic joints use the same workflow with linear limits and targets in millimetres. Motor effort
limits use N m for hinges and N for sliders. `Motor` also exposes response frequency and damping
ratio. Joint axes use world coordinates at creation. The initial relative placement defines the zero
position. Hinge limits stay inside -180 to 180 degrees.

Run the complete robot-arm example:

```sh
buck2 run oss//golf_simulation:example-robot_arm
```

The example builds a 330 mm SCARA robot with a vertical carriage, two rounded links, a rotary wrist,
and two gripper fingers. The arm takes a box from a stand, lifts it, moves it, and releases it onto
the floor. Contact with the fingers holds the box during transfer. Gravity and contact with the
floor determine its motion after release.

Each phase reports collisions and missed joint targets on stderr. These diagnostics do not stop the
simulation or prevent JSON export. The viewer lists collision events and can seek to their recorded
times. The wrist motor stops at its travel limit when the requested orientation exceeds that limit.

Moving parts use conservative convex hulls. Masses and motor limits are illustrative. The Python
example builds the same mechanism and follows the same sequence.

## CinemaJS playback

Export a motion recording with `simulation.motion_recording(&report)?`. For assembly playback, use
`simulation.assembly_recording(&report, seconds_per_step)?`. Both return JSON with source CAD
geometry, poses, and collision or obstruction markers.

Run the browser demo:

```sh
buck2 run oss//cinema_js:serve
```

Open `http://127.0.0.1:8080/simulation.html`. The page loads a real robot-arm simulation. Use Play,
Pause, the time slider, or the speed selector. Open another recording with the file picker.

The inspector shows joint positions, targets, limits, connections, motor settings, motor forces, and
motor torques. Select a joint to highlight its connected parts and plot its history. Select a part
to inspect its mass and pose, hide it, or isolate it. Step through frames or select an event to seek
to its time.

Motor loads are signed along the positive joint axis and sampled from the final solver substep. They
do not represent peak loads across the frame. Constraint reaction loads are not exported. Initial
loads are absent before the first step. Motor targets and load samples remain at the preceding
recorded frame during interpolated playback.

To use a recording in your own page:

```js
import { createViewer, loadSimulation, createSimulationInspector } from './cinema.js';

const viewer = createViewer(document.querySelector('#viewer'), { preloadKernel: false });
const recording = await (await fetch('./motion.json')).json();
const playback = await loadSimulation(viewer, recording);
const inspector = createSimulationInspector(document.querySelector('#inspector'), playback, { viewer });
viewer.camera.fit();
playback.play();
// playback.pause(); playback.seek(0.5);
// inspector.dispose(); await playback.dispose(); viewer.dispose();
```

`playback.models` maps part names to CinemaJS models for styling. `playback.frame` contains the
current poses and preceding recorded joint readings. `playback.events` lists collision or
obstruction times and part names. `playback.onChange(callback)` returns a function that removes the
listener. `dispose()` stops playback and removes its models. Dispose playback before disposing its
viewer.

Playback interpolates translations and quaternion rotations between recorded frames. Interpolated
poses do not add collision checks. Assembly durations describe presentation timing, not physical
motion. Motion recordings retain simulation time, including a nonzero start time after an earlier
run.

The version 1 format stores each part as a base64 golf transfer file in its original CAD
coordinates. Frames contain `time_seconds`, named `position_mm` and `rotation_xyzw` values, and
joint readings. Events contain `time_seconds`, affected `parts`, and a message. Geometry is stored
once per part. Optional metadata includes body masses, joint connections and limits, and simulation
settings. Joint samples include motor commands, anchor locations, axes, and measured loads. The
inspector accepts older recordings and marks missing values as “Not recorded”.

## Python

The existing `golf_py` extension includes the simulation classes and generated type stubs. No
separate package or Rapier knowledge is required.

```python
from golf_py import Axis, Location, Part, Simulation, SimulationBody, SimulationJoint, SimulationMotor

robot = Simulation()
robot.add_part("base", Part.cuboid(5, 5, 5), SimulationBody.fixed())
robot.add_part("arm", Part.cuboid(80, 5, 5), SimulationBody.dynamic(0.2), Location.translation(50, 0, 0))
robot.add_joint("shoulder", "base", "arm", SimulationJoint.revolute(Axis.Z, -90, 90))
robot.drive_joint("shoulder", 60, SimulationMotor(10))
motion = robot.run_for(2)
motion.check_joint_position("shoulder", 60, 0.1)
motion.check_no_collisions()

from pathlib import Path
Path("motion.json").write_text(robot.motion_recording(motion))
```

Run the bundled Python example:

```sh
buck2 run oss//golf_simulation:example-robot_arm_python > motion.json
```

Open `motion.json` in the browser demo. The Rust example exports the same format. For assembly
tests, pass a list of `SimulationInsertion(name, displacement_mm, clearance_mm)` to
`check_assembly`. `AssemblyReport.check_clear()` raises an error if an insertion is blocked.

Use `SimulationSettings` for gravity, timestep, mesh tolerance, and contact tolerance.
`SimulationJoint.prismatic` uses millimetres. `SimulationMotor` accepts effort, response frequency,
and damping ratio. `add_part` accepts `collision_shape="automatic"`, `"convex_decomposition"`, or
`"convex_hull"`. Report methods expose frames, poses, joint readings, collisions, and assembly
obstructions. Errors use the existing `InvalidArgumentError`, `NotFoundError`, `UnsupportedError`,
and `FailedError` classes.

## System recordings

A run of a system model (`golf_simulation::system`, `golf_py.system`) exports as one JSON file that
a page reads to play the run back: `Run::export(ExportSpec)` in Rust,
`Run.export(path=None, parts=(), bodies=(), views=None, precision=None, compact=True)` in Python.
The file has `format` (`"golf-system-recording"`), `version` (2), the model's `metadata` (with
`groups`), the `recording`, the `monitors` and the `energy` at export, the `parts`, the `bodies` and
the `views`.

The recording has the record `interval` (the timestep if no record spec is set), the run's
`timestep`, and `end_time`, the run's time at export, all in s. The final interval's span ends at
`end_time`. Each series is a list of `segments` of consecutive intervals:
`{start, min, max, last, min_step, max_step}`, with value k of each list for interval `start + k`. A
new segment starts only after an interval with no sample. The minimum's time is
`(start + k)·interval + min_step[k]·timestep`, to the nearest step; likewise for the maximum. `last`
is the value at the interval's last sample. Series are for display: record a variable at full rate
for its exact values and times. `precision` rounds the recorded values to that many significant
figures, and the full-rate times and `end_time` to the run's time resolution.
`System.record(..., full_rate=..., windows=[(t0, t1), ...])` records the full-rate variables only
inside the windows; `full_rate_times` lists the times of those samples and `full_rate_windows` the
windows (empty when full rate covers the run). A variable named twice in `record` is recorded once.

Version 2 compresses numeric columns without discarding samples or changing values. Each column
contains a plain array or an object with a `blocks` array. Each block contains at most 1024 values:

- A numeric array stores values directly.
- `{count, value}` repeats one value.
- `{exponent, first, deltas}` stores decimal coefficients. Add each delta to the previous
  coefficient, then parse the coefficient followed by `e` and the exponent as a decimal number.

The exponent is between −324 and 308. Each coefficient has absolute value at most `2^52 - 1`. The
encoder checks exact floating-point reconstruction before using decimal blocks. It keeps raw arrays
when the block representation needs more JSON bytes. Gzip can further compress either format.
Compression follows any requested `precision` rounding and adds no further loss. Events, extrema,
monitor results and sample times retain their recorded meaning. `run.recording()` still returns
plain arrays.

For an older viewer, pass `compact=False` to write version 1. Current Cinema JS reads both versions.
To convert an existing JSON recording, run:

```sh
buck2 run oss//golf_simulation/crates/golf_simulation_system:example-compact_recording < old.json > compact.json
```

Playback uses elapsed wall time. At speed 1, a ten-second recording takes ten seconds, independent
of its sample count. A delayed refresh displays the current state and skips intermediate states.
Plots retain all recorded samples and interval extrema, regardless of playback refresh rate. The
loader currently fetches and decodes the complete file; block encoding does not provide network
streaming.

A part carries its transfer file as base64 text in `transfer`, or a URL relative to the file in
`transfer_url`; exactly one of the two. A body moves a part by recorded variables. Each motion
translates along or rotates about an axis in the parent body's frame by (value − `offset`) ·
`scale`, in mm or rad. In Python, `Motion.translate` takes a variable in m (scale 1000) and
`Motion.rotate` one in rad (scale 1); other units are an error.

`views` holds hints for the page. `scopes` (`Scope`) plot `variables`, or `series` (`ScopeSeries`
with a label, a `"solid"` or `"dashed"` style and a CSS colour such as `light-dark(#000, #fff)` or
`var(--x)`), with `limits` (`Limit`) as horizontal lines in the scope's unit. `measures` show
monitors with limits. `traces` (`Trace`) draw the path of a point fixed in a body's part.
`exaggeration` (`Exaggeration`) names body motions that the page can scale, up to a factor, to make
small movements visible. At factor k a motion shows `about` + (value − `about`) · k, then applies
its own offset and scale. `about` (0 by default) is in each motion's variable unit, for example a
spring's rest position; the offset only places the part.

Export checks that each part has one source, that each body names a part, that each parent is an
earlier body, that each motion and scope reads a recorded variable, that each colour is text without
`;`, `{` or `}`, that each measure reads a monitor, and that each trace and exaggeration names a
body and its motions.

A monitor without a unit reports in the unit of the variable it reads when its expression is that
variable, its negation or its absolute value; otherwise in SI units.

```sh
python3 examples/system/arm_slider.py arm_slider.json
```

writes the file of a turntable arm with a slider on it;
`cinema_js/tests/fixtures/system_recording_v1.json` preserves its version 1 output.

## Kinematic robots

Use `golf_simulation::physics::robot` when joint positions are already known and no forces or
integration are needed. This module lives in the physics crate because that crate already owns
mechanical parts and placements; it does not create a Rapier dynamics world.

```rust
use golf::modelling_api::Location;
use golf::modelling_api::Part;
use golf_simulation::physics::robot::BaseSpeed;
use golf_simulation::physics::robot::Robot;
use golf_simulation::physics::robot::RobotJoint;
use golf_simulation::physics::robot::RobotJointKind;

let mut robot = Robot::new("base", vec![Part::cuboid(20., 20., 10., None)?])?;
robot.add_link(
    0,
    "arm",
    vec![Part::cuboid(100., 10., 10., None)?],
    RobotJoint {
        name: "shoulder".into(),
        origin: Location::translation(0., 0., 10.)?,
        kind: RobotJointKind::Revolute,
        axis: [0., 0., 1.],
        limits: [-180., 180.],
        speed_limit: 60.,
    },
)?;
let speeds = robot.speed_bounds(BaseSpeed::default())?;
let mut now = robot.state(&[0.], Location::IDENTITY)?;
let earlier = robot.state(&[0.], Location::IDENTITY)?;
now.update(&[1.], Location::IDENTITY)?;
let mut displacement = vec![0.; robot.links().len()];
now.displacement_bounds(&earlier, &mut displacement)?;
let age_seconds = 0.02;
// Application-selected extra growth, in mm, also covers numerical uncertainty.
let geometric_margin_mm = 0.001;
let contained = displacement
    .iter()
    .zip(&speeds)
    .all(|(moved, speed)| *moved <= speed * age_seconds + geometric_margin_mm);
assert!(contained);
let neighbour = robot.state(&[45.], Location::translation(1000., 0., 0.)?)?;
let own_growth = vec![0.; robot.links().len()];
let neighbour_growth = speeds
    .iter()
    .map(|s| s * age_seconds + geometric_margin_mm)
    .collect::<Vec<_>>();
let clearance = now.clearance(&own_growth, &neighbour, &neighbour_growth)?;
assert!(clearance.is_some_and(|bound| bound.distance_mm > 0.));
# Ok::<(), Box<dyn std::error::Error>>(())
```

The example supplies 0.001 mm of extra geometric growth to cover numerical uncertainty, including
for the stationary base. Without enough growth, a containment certificate can be inconclusive even
for unchanged geometry. The caller chooses this margin; it is not a universal rounding bound.

Links are added after their parents. `links()` gives the order of output placements, growth, speeds,
and displacement bounds. `RobotLink::position_index()` gives each independent joint's input index;
fixed and mimic joints consume none. A link can contain multiple CAD parts fixed in its frame; its
growth and motion bounds apply to their union. An empty link is a frame without geometry. Joint axes
are in the joint frame. Placement composes parent, origin, then joint motion. Lengths use mm, angles
degrees, and rates mm/s or degrees/s. Base angular speed bounds rotation about any axis through its
origin. A failed update invalidates that state until a successful update.

`Robot::load_urdf(path)` resolves relative mesh filenames against the URDF directory.
`Robot::from_urdf(xml, read_mesh)` accepts a resolver returning STL bytes, including for package
URIs. Every collision and visual element is imported. Queries use collisions, falling back to
visuals only when collisions are absent. `RobotLink::visual_parts()` supplies display geometry,
falling back to collisions when visuals are absent. Visuals retain inline or named material RGBA colours.
Duplicate geometry or origin elements within either container, and duplicate
mimic, parent, child, origin, axis or limit elements within a joint, return named errors.
Boxes, cylinders and spheres become golf solids at their specified origins; unsupported or malformed
geometry returns an error naming the link. STL files use URDF metres, converted to mm with their positive three-axis scale and origin. Golf's STL reader and
triangle-surface constructor preserve the mesh geometry as golf sheets, without requiring watertight
or manifold solids. They do not replace it with a convex hull part. The supplied meshes remain
available through `RobotLink::parts()`.

URDF revolute, continuous, prismatic, and fixed joints are supported. Continuous joints accept any
finite angle; rotation reduces degrees modulo 360 before conversion to radians. Unwrapped positions
remain available for limits and mimic evaluation. Mimic joints follow
`multiplier * target_position + offset`, as defined by
[URDF](https://mirrors.nju.edu.cn/ros-wiki/urdf%282f%29XML%282f%29joint.html), and consume no input.
The multiplier defaults to one and the offset to zero. Targets may appear later or themselves mimic
another joint. Import rejects missing targets, cycles, fixed-joint relationships and non-finite
parameters, naming the dependent joint. Converted multipliers account for the units of both joints;
offsets use the dependent joint's units. Raw and converted multiplier magnitudes must not exceed
1,000,000, a design limit restricting amplification of input rounding. Larger multipliers return a
named import error. Conversion and evaluation uncertainty propagates through every mimic, including
chains with individually permitted multipliers. Spatial certificates include that uncertainty; limit
validation rejects a pose whose uncertainty interval crosses a limit.

Updates reject positions outside either joint's limits. They do not clamp the dependent joint,
because that would break the affine relationship. This API validates a supplied pose; it does not
implement a joint-limit controller. The mimic's speed bound is the absolute multiplier times the
target's bound, recursively through a chain. Its own smaller velocity limit does not reduce that
bound: the relationship permits the target to drive it faster. Callers that need to enforce both
velocity limits must restrict the independent target's actual motion. Speed products round upward;
a positive product that underflows becomes the smallest positive float. This preserves conservative
bounds through angular conversion and mimic chains, although the bounds can become loose.

Floating and planar joints and non-STL meshes are rejected. Import errors name the relevant link or
joint. Query errors are `RobotQueryError` values with a robot index (receiver zero, other one), an
optional link index and a static reason. The link index also identifies its connecting joint.
Resolve names through `robot.links()[index]` outside the real-time loop. Updates, placement access,
clearance and displacement queries allocate nothing on success or failure; state construction
allocates reusable storage. No dependency on ROS or QNX is introduced.

The speed proof sums velocity magnitudes. A revolute joint contributes its rate times an upper bound
on distance to its axis. A prismatic joint contributes its speed directly, and its largest allowed
absolute travel enlarges the reach used for ancestors. Distances along the ancestor chain use the
triangle inequality. Base translation and rotation add their contributions. The nearest joint uses
the part geometry's radial extent, so a long shaft does not acquire the speed of its length when
rotating about itself.

Clearance is a lower bound on separation after both robots' geometry grows by the supplied mm
distances. A positive result certifies at least that separation. Zero or negative is inconclusive;
it does not prove penetration. The result names the link pair determining the conservative bound,
which may differ from the nearest actual CAD surfaces. It returns `None` for a robot without
geometry. There is no exact-distance refinement in this API.

Containment bounds the displacement of the same material points between two poses. The norm of an
affine map is convex, so the maximum on a convex hull occurs at a vertex. For triangle meshes, this
gives the exact maximum up to outward rounding. Curved parts use certified enclosing vertices, so
their result can be looser. If every link's bound is at most its allowed growth, its present
geometry is inside its earlier geometry grown by that amount. Exceeding the bound does not prove
escape: this is a sufficient condition. Neither query certifies motion between the two poses.

Setup retains hull vertices for motion bounds and private fitted capsules for clearance. Curved
faces require golf's certified face enclosures; unsupported surfaces return a named error rather
than using tessellation as proof. Floating-point allowances scale with operand coordinates and chain
length. Queries reject non-finite inputs or overflowing results.

### Tests and measurements

Repository tests use golf primitives and a small inline STL. They cover a branching mechanism,
slider limits, mimic chains, a rotating shaft, base motion, growth changing the reported nearest
pair, solid containment, and displacement certificates. A seeded test covers 2,000 configurations
and joint/base rates. Regressions cover amplified mimic cancellation, limit certification, adjacent
large angles, unused mesh vertices, and the executable guide example. A counting allocator checks
1,000 successful query cycles and 1,000 cycles of failures, including overflow, invalid limits,
invalid states and invalid array sizes. Random posed boxes compare clearance against
`golf::clearance` through `Part::distance_to`, including coordinates at 1e6 and 2^30 mm. The
observed maximum slack over 96 poses was 4.825 mm. This is a measurement for those fixtures, not a
universal error bound. Another 54 comparisons cover sheets, spheres and cylinders, including nearly
parallel placements, scales from 0.001 to 1000, and the same large translations. Their maximum slack
divided by scale was 12.100 mm. Parallel reference queries also match closed-form gaps within
coordinate rounding.

External model tests and the timing driver read `GOLF_ROBOT_MODELS`; when unset they print a skip
message. Set it to fore's `models` directory containing `rebot_arm` and `rpo`. Models are not copied
into this repository.

```sh
GOLF_ROBOT_MODELS=/path/to/fore/models cargo test -p golf_simulation --test robots -- --nocapture
cargo build --release -p golf_simulation_physics --example robot_queries
cp target/release/examples/robot_queries target/robot_queries
for model in arm humanoid; do
  GOLF_ROBOT_MODELS=/path/to/fore/models hyperfine -N -w 1 -r 5 \
    "target/robot_queries $model setup 0" \
    "target/robot_queries $model kinematics 200000" \
    "target/robot_queries $model clearance 20000" \
    "target/robot_queries $model containment 20000"
done
```

The driver's modes are `setup`, `kinematics`, `clearance`, and `containment`; its first argument is
`arm` or `humanoid`. Clearance includes an own-state update, then comparisons with eight neighbours
1.5 m away. It cycles through 64 joint postures and applies 10 mm growth to both sides. Containment
compares two distinct poses. Subtract the setup mean from the timed mean and divide by the iteration
count. Setup includes file import and geometry preparation and is excluded from the reported query
cost. This measures host computation, with no IPC, network, scheduler, or QNX claim.

On 2026-12-13, an AMD Ryzen 9 7950X running Linux x86_64 measured these costs with a Cargo release
build. Each measurement used one warmup and five runs. Values subtract setup and show mean ± propagated run
standard deviation, not a confidence interval.

| Operation                                     | ReBot arm (10 links) | RPO humanoid (24 links) |
| --------------------------------------------- | -------------------: | ----------------------: |
| Kinematic update                              |     1.014 ± 0.059 µs |        2.766 ± 0.120 µs |
| Update and clearance against eight neighbours |      46.42 ± 0.65 µs |        264.70 ± 1.40 µs |
| Containment displacement bounds               |      52.23 ± 0.50 µs |        120.64 ± 0.37 µs |

The runs used 200,000 updates, 20,000 clearance iterations, and 20,000 containment queries for each
robot. Setup took 154.69 ± 9.55 ms for the arm and 145.37 ± 4.40 ms for the humanoid. All five
runs are retained. RPO measurements use its collision primitives and meshes. ReBot's mimic finger
follows its target; its ten links consume seven independent position inputs. These host results
cannot establish performance against fore's QNX measurements of 30 µs and 175 µs. The implementation
has no QNX runtime dependency, but was not built or timed on QNX.

`RobotState::enclosures()` returns the world-frame capsules used by clearance, in millimetres,
with their link indices. Empty links are omitted. This allocation-free view is for display;
use `clearance` for certification, which also accounts for growth and arithmetic rounding.

`Robot::speed_bounds_with(base, rates)` accepts enforced independent joint rate limits in
state-position order, in degrees/s or mm/s. Rates must be finite and nonnegative, with one entry
per independent joint; invalid inputs return named errors. Mimic joints follow their targets.
`speed_bounds` uses the imported joint limits. Both methods round bounds outward, including
positive subnormal rates. Callers must enforce the rates used to construct their bounds.

### Exporting a robot for display

`RobotLink::display_part(RobotGeometry::Visual)` makes one named golf part in the link frame.
`RobotGeometry::Collision` selects the geometry used by queries. Multiple bodies and sheets,
including overlaps, remain separate within that part; no Boolean union is performed.

`Robot::assembly(geometry)` returns an `AssemblyModel` at zero independent joint positions,
including mimic offsets. It returns a query error if that pose violates joint limits. Part
indices follow `Robot::links()`. Each link has an assembly definition containing one named part
occurrence and its child link assemblies; frame-only links retain an empty named part.

Call `robot.export_transfer(RobotGeometry::Visual, chord_mm, angle_degrees)` once for the CAD
view. Load the transfer as an assembly, then move link occurrences with world placements in link
order. Child assemblies use local transforms in the file; world placements must be applied as
world transforms, or converted to parent-local transforms by the viewer. Export collision geometry
separately for an overlay; `RobotState::enclosures()` supplies the query capsules.

### Owned pose storage

`robot.owned_state(positions, base)` returns `OwnedRobotState` without borrowing `Robot`, so a
wasm wrapper can own both. Call `pose.update(&robot, positions, base)` each frame. The robot must
have the same link count as the storage; a mismatch returns an error without allocating.
`pose.placements()` matches `RobotState::placements()` exactly. `pose.packed_placements()` returns
contiguous `[f64; 16]` matrices in link order, column-major, with translations in millimetres
at indices 12–14. The matrix storage stays allocated across updates. Copy or view this storage
from JavaScript after each successful update, observing the wrapper's memory-lifetime rules.

Successful and failed updates allocate nothing. After any failed update, both accessors return
an error until a successful update. The borrowed `RobotState` retains its query API and uses the
same pose calculation.

### Checking the browser build

The in-memory URDF importer and owned placements build for `wasm32-unknown-unknown`:

```sh
cargo build -p golf_simulation_physics --target wasm32-unknown-unknown --release
python3 golf_simulation/wasm/check.py /tmp/golf-robot-wasm
```

The second command requires Node and builds a minimal C-ABI module exposing `from_urdf` and
`placements`. It imports primitive and mesh geometry from memory, checks column-major millimetre
placements, and checks a failed update. It reports the module size and, when `wasm-opt` is on PATH,
optimizes with `-Oz --all-features` and runs both modules. Use `--wasm-opt /path/to/wasm-opt` to
select an installed optimizer. The probe is a build check, not a JavaScript wrapper API.

`from_urdf` performs no filesystem access: the resolver supplies mesh bytes. `load_urdf` is the
filesystem convenience method and should not be used in a browser.
