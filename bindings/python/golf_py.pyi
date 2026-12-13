# Copyright (C) 2026 Admix Pty. Ltd.
# SPDX-License-Identifier: MIT OR Apache-2.0

# Written by `buck2 run oss//bindings/golf_bind:stub`, from the descriptions in
# oss/bindings/golf_bind/src: edit those, not this file.

from collections.abc import Callable, Iterator, Sequence
from typing import ClassVar, overload

def import_transfer(data: bytes) -> TransferImport: ...

class TransferImport:
    @property
    def assembly(self) -> Assembly: ...
    def file_ids(self, path: Sequence[int]) -> list[str]: ...
    def entity_ids(self, path: Sequence[int]) -> list[str]: ...
    def warnings(self) -> list[str]: ...
    def display(self) -> str | None: ...

def import_step(data: bytes, max_length: float | None = None, search_limit: int | None = None) -> StepImport: ...
def import_step_file(path: str, max_length: float | None = None, search_limit: int | None = None) -> StepImport: ...
def export_step(value: Part | Assembly | Sequence[Part]) -> bytes: ...
def export_step_file(value: Part | Assembly | Sequence[Part], path: str) -> None: ...
def export_transfer(assembly: Assembly, chord: float = ..., angle: float = ..., preserve_ids: bool = ...) -> bytes: ...

def import_cad_file(path: str) -> StepImport: ...

class StepImport:
    @property
    def assembly(self) -> Assembly: ...
    def is_complete(self) -> bool:
        """Whether the CAD conversion and STEP reader kept the source geometry."""
    def warnings(self) -> list[str]:
        """STEP warnings name their instance.
        If Parasolid conversion is incomplete, warnings give counts by reason.
        """
    def num_faces(self) -> int: ...
    def faces_skipped(self) -> int: ...
    def num_edges(self) -> int: ...
    def recognised(self) -> int: ...
    def surfaces_recognised(self) -> int: ...
    def tolerances_raised(self) -> int: ...
    def largest_gap(self) -> float: ...
    def tolerances_raised_to_faces(self) -> int: ...
    def largest_face_gap(self) -> float: ...
    def largest_recognised(self) -> float: ...
    def tolerances_capped(self) -> int: ...
    def largest_stated_tolerance(self) -> float: ...
    def edges_lowered(self) -> int: ...
    def slivers_collapsed(self) -> int: ...
    def widest_sliver(self) -> float: ...
    def slivers_kept(self) -> int: ...

class Assembly:
    name: str
    def __init__(self, name: str = "") -> None: ...
    @property
    def placements(self) -> tuple[Placement, ...]: ...
    def place(self, target: Part | Assembly, name: str | None = None, location: Location | None = None, colour: Sequence[float | None] | None = None) -> Placement: ...
    def remove(self, index: int) -> Placement: ...
    def reorder(self, index: int, new_index: int) -> None: ...
    def fork(self) -> Assembly: ...
    def iter_unique_parts(self) -> Iterator[Part]: ...
    def iter_placed_parts(self) -> Iterator[PlacedPart]: ...

class Placement:
    target: Part | Assembly
    location: Location
    name: str | None
    @property
    def colour(self) -> tuple[float, float, float, float | None] | None: ...
    @colour.setter
    def colour(self, value: Sequence[float | None] | None) -> None: ...

class PlacedPart:
    @property
    def part(self) -> Part: ...
    @property
    def path(self) -> tuple[int, ...]: ...
    @property
    def location(self) -> Location: ...

class GolfError(Exception):
    kind: str
    operation: str
    entities: list[str]

class InvalidArgumentError(GolfError, ValueError): ...
class UnsupportedError(GolfError, NotImplementedError): ...
class FailedError(GolfError, RuntimeError): ...
class WrongPartError(GolfError, ValueError): ...
class NotFoundError(GolfError, LookupError): ...
class IoError(GolfError, OSError): ...
class OpenedError(FailedError):
    part: Part
    sheets: list[Sheet]

class Robot:
    @staticmethod
    def from_urdf(xml: str, mesh_names: Sequence[str], mesh_bytes: Sequence[bytes]) -> Robot:
        """Imports URDF synchronously; mesh names match the filename attributes exactly."""
    def links(self) -> list[RobotLink]:
        """Link order is shared by parent indices, assembly part indices and pose matrices."""
    def joints(self) -> list[RobotJoint]:
        """Independent joints in position order; fixed and mimic joints consume no positions."""
    def visual_assembly(self, chord: float, angle: float) -> bytes:
        """Assembly transfer bytes at zero positions, with chord in mm and angle in degrees."""
    def collision_assembly(self, chord: float, angle: float) -> bytes:
        """Collision geometry as assembly transfer bytes; tolerances use mm and degrees."""
    def pose(self) -> RobotPose:
        """Creates independent pose storage at zero positions, retaining the robot until freed."""

class RobotLink:
    def name(self) -> str: ...
    def parent(self) -> int | None:
        """Parent index in links(), or no parent for the root."""

class RobotJoint:
    def name(self) -> str: ...
    def kind(self) -> str:
        """Revolute positions use degrees; prismatic positions use mm."""
    def limits(self) -> list[float]:
        """Inclusive position limits in degrees or mm, according to kind()."""

class RobotPose:
    def update(self, positions: Sequence[float], base: Sequence[float]) -> None: ...
    def placements(self) -> list[float]:
        """Packed column-major world matrices in link order, with translations in mm."""

class SimulationSettings:
    def __init__(self, timestep_seconds: float = ..., gravity_mm_s2: Sequence[float] = (0.0, 0.0, 0.0)) -> None: ...
    def with_meshing(self, chord_mm: float, angle_degrees: float) -> SimulationSettings: ...
    def with_contact_error(self, contact_error_mm: float) -> SimulationSettings: ...

class SimulationBody:
    @staticmethod
    def fixed() -> SimulationBody: ...
    @staticmethod
    def dynamic(mass_kg: float) -> SimulationBody: ...

class SimulationJoint:
    @staticmethod
    def revolute(axis: Axis, minimum_degrees: float, maximum_degrees: float) -> SimulationJoint: ...
    @staticmethod
    def prismatic(axis: Axis, minimum_mm: float, maximum_mm: float) -> SimulationJoint: ...

class SimulationMotor:
    def __init__(self, max_effort: float, response_hz: float = 5., damping_ratio: float = 1.) -> None: ...

class SimulationInsertion:
    def __init__(self, part: str, displacement_mm: Sequence[float], clearance_mm: float = 0.) -> None: ...

class Simulation:
    def __init__(self, settings: SimulationSettings | None = None) -> None: ...
    def add_part(self, name: str, part: Part, body: SimulationBody, location: Location | None = None, collision_shape: str = ...) -> None: ...
    def part(self, name: str) -> Part: ...
    def add_joint(self, name: str, parent: str, child: str, joint: SimulationJoint) -> None: ...
    def drive_joint(self, name: str, target: float, motor: SimulationMotor) -> None: ...
    def allow_contact(self, first: str, second: str) -> None: ...
    def frame(self) -> MotionFrame: ...
    def run_for(self, seconds: float) -> MotionReport: ...
    def check_assembly(self, steps: SimulationInsertion | Sequence[SimulationInsertion]) -> AssemblyReport: ...
    def motion_recording(self, report: MotionReport) -> str:
        """JSON for CinemaJS loadSimulation, including the CAD geometry and recorded motion."""
    def assembly_recording(self, report: AssemblyReport, seconds_per_step: float = 1.) -> str: ...

class MotionReport:
    def append(self, next: MotionReport) -> None:
        """Appends a consecutive segment without duplicate boundary samples."""
    def frames(self) -> list[MotionFrame]: ...
    def collisions(self) -> list[SimulationCollision]: ...
    def check_no_collisions(self) -> None: ...
    def check_joint_position(self, name: str, target: float, tolerance: float) -> None: ...

class AssemblyReport:
    def completed_steps(self) -> int: ...
    def obstruction(self) -> AssemblyObstruction | None: ...
    def frames(self) -> list[AssemblyFrame]: ...
    def check_clear(self) -> None: ...

class MotionFrame:
    def time_seconds(self) -> float: ...
    def parts(self) -> list[PartPose]: ...
    def joints(self) -> list[JointPosition]: ...

class AssemblyFrame:
    def step(self) -> int: ...
    def path_fraction(self) -> float: ...
    def parts(self) -> list[PartPose]: ...

class PartPose:
    def name(self) -> str: ...
    def location(self) -> Location: ...

class JointPosition:
    def name(self) -> str: ...
    def position(self) -> float: ...
    def target(self) -> float | None: ...
    def max_effort(self) -> float | None: ...
    def response_hz(self) -> float | None: ...
    def damping_ratio(self) -> float | None: ...
    def motor_effort(self) -> float | None: ...
    def anchor_mm(self) -> tuple[float, float, float]: ...
    def axis(self) -> tuple[float, float, float]: ...
    def kind(self) -> str: ...

class SimulationCollision:
    def time_seconds(self) -> float: ...
    def first(self) -> str: ...
    def second(self) -> str: ...

class AssemblyObstruction:
    def step(self) -> int: ...
    def part(self) -> str: ...
    def obstacle(self) -> str: ...
    def path_fraction(self) -> float: ...

class SystemModel:
    @staticmethod
    def compile(spec_json: str) -> SystemModel:
        """Checks a `golf_simulation::system` model spec, given as JSON, and compiles it."""
    def metadata_json(self) -> str:
        """The hierarchy, variables, units, parameters, connections, owners and digests, as JSON."""
    def model_digest(self) -> str:
        """The digest of the spec without its parameter values."""
    def parameter_digest(self) -> str:
        """The digest of the spec's parameter values."""

class SystemRun:
    """A run of a compiled system model. A call runs to its end without releasing the interpreter,
    so a host that must stay responsive advances in bounded chunks.
    """
    def __init__(self, model: SystemModel) -> None: ...
    def advance(self, seconds: float) -> str:
        """Advances by `seconds` of simulated time; returns the progress as JSON."""
    def advance_steps(self, steps: int) -> str:
        """Takes `steps` steps of the timestep grid; returns the progress as JSON."""
    def step(self) -> str:
        """Takes one step."""
    def time(self) -> float:
        """Seconds."""
    def steps(self) -> int: ...
    def value(self, id: str) -> float:
        """The variable's value in its declared unit."""
    def values(self, ids: Sequence[str]) -> list[float]:
        """The variables' values in their declared units."""
    def set_input(self, id: str, value: float) -> None:
        """Sets an input, in its declared unit; it holds until set again."""
    def set_parameter(self, id: str, value: float) -> str:
        """Sets a parameter, in its declared unit. Returns `"live"`, or `"reinitialized"` when its
        change class reset the run.
        """
    def reset(self) -> None:
        """Returns to time 0, keeping the current parameter and input values."""
    def checkpoint(self) -> str:
        """The run's state as JSON; `restore` continues from it bit for bit."""
    def restore(self, checkpoint: str) -> None:
        """Continues from a checkpoint of a run of the same model."""
    def parameter_digest(self) -> str: ...
    def monitors_json(self) -> str: ...
    def recording_json(self) -> str: ...
    def export_json(self, spec_json: str) -> str:
        """The system recording file of the run so far, as JSON. `spec_json` gives its `parts`,
        `bodies`, `views`, `precision` and `compact`; each variable they read must be recorded.
        """
    def events_json(self) -> str: ...
    def energy_json(self) -> str: ...
    def diagnostics_json(self) -> str: ...
    def status_json(self) -> str:
        """`{"state": "running"}`, or `"stopped"` or `"failed"` with the time and reason."""
    def operating_point(self, spec_json: str) -> str:
        """Solves for an operating point without changing the run; returns it as JSON."""
    def apply_operating_point(self, point_json: str, initial: bool = False) -> None:
        """Puts an operating point returned by `operating_point` into the run; with `initial`,
        `reset` puts it in again.
        """

class Location:
    """A rotation then a translation, which moves locations, parts, sketches, planes and axes."""
    IDENTITY: ClassVar[Location]
    @staticmethod
    def translation(x: float, y: float, z: float) -> Location: ...
    @staticmethod
    def rotation(x: float, y: float, z: float) -> Location:
        """Turns by `x` degrees about the x axis, then `y` about the turned y axis, then `z` about the
        turned z axis.
        """
    @staticmethod
    def about(axis: Axis, angle: float) -> Location:
        """Turns about the axis by the angle in degrees."""
    @staticmethod
    def grid(x_spacing: float, y_spacing: float, x_count: int, y_count: int) -> list[Location]:
        """Locations on a grid in the xy plane, centred on the origin, running along y for each x in
        turn.
        """
    @staticmethod
    def polar(radius: float, count: int, start_angle: float = 0., angular_range: float = 360., rotate: bool = True) -> list[Location]:
        """Locations on a circle about z, from `start_angle` over `angular_range` degrees, each
        turned to face out from the centre where `rotate`.
        """
    def position(self) -> tuple[float, float, float]: ...
    def matrix(self) -> list[list[float]]:
        """The rotation's matrix, by rows; in JavaScript one flat array of nine."""
    def inverse(self) -> Location: ...
    def point(self, p: Sequence[float]) -> tuple[float, float, float]: ...
    def vector(self, v: Sequence[float]) -> tuple[float, float, float]: ...
    def mul(self, other: Location) -> Location:
        """Moves by `other`, then by this."""
    def __mul__(self, other: Location) -> Location: ...
    def __repr__(self) -> str: ...

class Axis:
    """A line through a point along a direction."""
    X: ClassVar[Axis]
    Y: ClassVar[Axis]
    Z: ClassVar[Axis]
    def __init__(self, origin: Sequence[float], direction: Sequence[float]) -> None: ...
    def origin(self) -> tuple[float, float, float]: ...
    def direction(self) -> tuple[float, float, float]: ...
    def moved(self, location: Location) -> Axis: ...
    def position_of(self, p: Sequence[float]) -> float:
        """How far the point is along the axis from its origin."""
    def closest_point(self, p: Sequence[float]) -> tuple[float, float, float]:
        """The point of the axis nearest the point: the same for any origin along the axis."""
    def angle_to(self, other: Axis) -> float:
        """The angle between the two axes' lines in degrees, from 0 (parallel either way) to 90."""
    def __repr__(self) -> str: ...

class Plane:
    """A plane: an origin, and x and z directions, z its normal."""
    XY: ClassVar[Plane]
    YZ: ClassVar[Plane]
    ZX: ClassVar[Plane]
    XZ: ClassVar[Plane]
    YX: ClassVar[Plane]
    ZY: ClassVar[Plane]
    FRONT: ClassVar[Plane]
    BACK: ClassVar[Plane]
    LEFT: ClassVar[Plane]
    RIGHT: ClassVar[Plane]
    TOP: ClassVar[Plane]
    BOTTOM: ClassVar[Plane]
    def __init__(self, origin: Sequence[float] = (0.0, 0.0, 0.0), x_dir: Sequence[float] = (1.0, 0.0, 0.0), z_dir: Sequence[float] = (0.0, 0.0, 1.0)) -> None: ...
    @staticmethod
    def from_location(location: Location) -> Plane: ...
    def origin(self) -> tuple[float, float, float]: ...
    def x_dir(self) -> tuple[float, float, float]: ...
    def y_dir(self) -> tuple[float, float, float]: ...
    def z_dir(self) -> tuple[float, float, float]: ...
    def location(self) -> Location: ...
    def moved(self, location: Location) -> Plane: ...
    def moved_local(self, location: Location) -> Plane:
        """Moved by the location given in the plane's own coordinates."""
    def offset(self, distance: float) -> Plane:
        """Moved along its normal by the distance."""
    def to_world(self, p: Sequence[float]) -> tuple[float, float, float]: ...
    def to_local(self, p: Sequence[float]) -> tuple[float, float, float]: ...
    def __repr__(self) -> str: ...

class Align:
    """Where a box is placed against a point along one axis."""
    Min: ClassVar[Align]
    Centre: ClassVar[Align]
    Max: ClassVar[Align]

class SketchCurve:
    """A line, arc, circle or spline in a sketch's plane."""
    @staticmethod
    def line(start: Sequence[float], end: Sequence[float]) -> SketchCurve: ...
    @staticmethod
    def arc(centre: Sequence[float], start: Sequence[float], angle: float) -> SketchCurve:
        """The arc about `centre` from `start`, turning anticlockwise by `angle` degrees, clockwise
        where negative.
        """
    @staticmethod
    def arc_through(a: Sequence[float], b: Sequence[float], c: Sequence[float]) -> SketchCurve:
        """The arc from `a` through `b` to `c`."""
    @staticmethod
    def circle(centre: Sequence[float], radius: float) -> SketchCurve: ...
    @staticmethod
    def spline(points: Sequence[Sequence[float]], tangents: Sequence[Sequence[float]] | None = None) -> SketchCurve:
        """The spline through the points in order, leaving the first and reaching the last along the
        two tangents where given.
        """
    def __repr__(self) -> str: ...

class Sketch:
    """Closed regions in a plane, bounded by curves."""
    @staticmethod
    def from_curves(curves: SketchCurve | Sequence[SketchCurve]) -> Sketch:
        """The regions the curves bound."""
    @staticmethod
    def polygon(corners: Sequence[Sequence[float]]) -> Sketch: ...
    @staticmethod
    def rectangle(width: float, height: float) -> Sketch:
        """A rectangle centred on the origin."""
    @staticmethod
    def rounded_rectangle(width: float, height: float, radius: float) -> Sketch: ...
    @staticmethod
    def circle(radius: float) -> Sketch: ...
    @staticmethod
    def regular_polygon(radius: float, sides: int) -> Sketch:
        """The polygon of `sides` sides with its corners `radius` from the origin."""
    @staticmethod
    def slot(centre_distance: float, width: float) -> Sketch:
        """A slot whose end centres are `centre_distance` apart."""
    @staticmethod
    def slot_overall(length: float, width: float) -> Sketch:
        """A slot `length` long overall."""
    @staticmethod
    def trapezoid(width: float, height: float, left_angle: float, right_angle: float) -> Sketch: ...
    def plane(self) -> Plane: ...
    def curves(self) -> list[SketchCurve]: ...
    def bounds(self) -> tuple[tuple[float, float], tuple[float, float]]:
        """The box round the curves in the plane's coordinates: its lowest and highest corners."""
    def area(self) -> float: ...
    def aligned(self, x: Align | None = None, y: Align | None = None) -> Sketch:
        """Moved so that its bounds are placed against the plane's origin as asked, along x and y."""
    def translated(self, x: float, y: float) -> Sketch: ...
    def rotated(self, angle: float) -> Sketch:
        """Turned about the plane's origin by `angle` degrees."""
    def moved(self, location: Location) -> Sketch: ...
    def placed_on(self, plane: Plane) -> Sketch:
        """The same regions, on another plane."""
    def placed_at(self, locations: Location | Sequence[Location]) -> Sketch:
        """A copy at each location, in the plane's coordinates, fused."""
    def fillet_corners(self, radius: float) -> Sketch:
        """Each corner of its loops, where the curves either side meet at an angle, rounded by an arc
        of `radius` touching both.
        """
    def offset(self, distance: float) -> Sketch:
        """Grown by `distance`, with arcs at its corners, or shrunk where `distance` is negative."""
    def offset_with(self, distance: float, corners: Corners) -> Sketch:
        """Grown by `distance`, or shrunk where it is negative, with the corners it moves away from
        filled by `corners`: `Corners.Extend` runs a line on along each moved side to where the two
        meet.
        """
    def outline(self, width: float, side: OutlineSide, corners: Corners) -> Sketch:
        """The band `width` wide along its outlines and holes, on the side asked for, its edge moved
        as `offset_with` moves it. Where the sketch shrunk by `width` leaves nothing, the band
        inside is the whole sketch.
        """
    def split(self, through: Sequence[float], direction: Sequence[float], keep: Keep) -> Sketch:
        """The part on one side of the line through `through` along `direction`: its left for
        `Keep.Above`, its right for `Keep.Below`.
        """
    def fuse(self, other: Sketch) -> Sketch: ...
    def cut(self, other: Sketch) -> Sketch: ...
    def intersect(self, other: Sketch) -> Sketch: ...
    def __and__(self, other: Sketch) -> Sketch: ...
    def fuse_all(self, others: Sketch | Sequence[Sketch]) -> Sketch: ...
    def __add__(self, others: Sketch | Sequence[Sketch]) -> Sketch: ...
    def cut_all(self, others: Sketch | Sequence[Sketch]) -> Sketch: ...
    def __sub__(self, others: Sketch | Sequence[Sketch]) -> Sketch: ...
    def extrude(self, distance: float) -> Part:
        """The regions carried `distance` along the plane's normal."""
    def extrude_open(self, distance: float) -> Part:
        """The sides of `extrude` without its caps, as sheets: one for each loop of each region,
        gathered into one part, not fused.
        """
    def face(self) -> Part:
        """A sheet for each region: the face of the plane it bounds, with its holes. The sheets are
        gathered into one part, not fused.
        """
    def extrude_both_ways(self, distance: float) -> Part:
        """The regions carried `distance` each way along the plane's normal."""
    def extrude_along(self, direction: Sequence[float], distance: float) -> Part: ...
    def extrude_tapered(self, distance: float, angle: float) -> Part:
        """Extruded with its sides turned in by `angle` degrees about the sketch's plane, out where
        negative; holes widen where the outside narrows.
        """
    def extrude_tapered_rounded(self, distance: float, angle: float) -> Part:
        """As `extrude_tapered`, with each corner the sides move apart at filled by a cone about the
        sketch's normal with its apex at the corner, so each section is the sketch grown or shrunk
        with round corners.
        """
    def revolve(self, axis: Axis, angle: float = 360.) -> Part:
        """The regions turned about the axis by `angle` degrees."""
    def revolve_open(self, axis: Axis, angle: float = 360.) -> Part:
        """The faces of `revolve` other than the regions at the start and end of the turn, as sheets
        gathered into one part. All the way round, a region's sheets are closed.
        """
    def revolve_about(self, axis: Axis, start: Sequence[float], angle: float = 360.) -> Part:
        """The regions turned by `angle` degrees about an axis anywhere, as drawn on the XY plane
        with x out from the axis towards `start` and y along the axis.
        """
    def sweep(self, path: Path, frenet: bool = False) -> Part:
        """The regions carried along the path, by a Frenet frame where `frenet`, and otherwise by one
        that turns as little as it can.
        """
    def sweep_open(self, path: Path, frenet: bool = False) -> Part:
        """The faces of `sweep` other than its caps at the path's start and end, as sheets gathered
        into one part. Along a closed path a region's sheets are closed.
        """
    def sweep_translated(self, path: Path) -> Part:
        """The regions carried along the path without turning: each point of the sketch follows the
        path moved to start there. The path must keep rising along the sketch's normal, or keep
        falling; a helix is not supported.
        """
    def sweep_translated_open(self, path: Path) -> Part:
        """The faces of `sweep_translated` other than the sketch at the path's start and end, as
        sheets gathered into one part.
        """
    def __repr__(self) -> str: ...

class Chain:
    """Curves in a plane joined end to end into one open chain, which bounds no area: a profile the
    open builders sweep into a sheet.
    """
    @staticmethod
    def from_curves(curves: SketchCurve | Sequence[SketchCurve]) -> Chain:
        """The chain the curves make, joined end to end. Curves that close a loop or make more than
        one chain are refused.
        """
    @staticmethod
    def polyline(points: Sequence[Sequence[float]]) -> Chain:
        """The straight lines through the points in order."""
    def plane(self) -> Plane: ...
    def curves(self) -> list[SketchCurve]:
        """The curves from the chain's start to its end."""
    def translated(self, x: float, y: float) -> Chain: ...
    def rotated(self, angle: float) -> Chain:
        """Turned about the plane's origin by `angle` degrees."""
    def moved(self, location: Location) -> Chain: ...
    def placed_on(self, plane: Plane) -> Chain:
        """The same chain, on another plane."""
    def offset(self, distance: float, corners: Corners) -> ChainOffset:
        """Moved `distance` to its left, seen from the side the plane's normal points to, or to its
        right where `distance` is negative, with the gaps at the corners the moved curves part at
        filled by `corners` and nothing at its ends. The moved curves are cut where they cross,
        the parts nearer the chain than the distance are left out, and the rest join into chains
        that run its way, and into loops, each a sketch: none where nothing is left.
        """
    def offset_both(self, distance: float, corners: Corners) -> ChainOffset:
        """`offset` to both sides at once, the two sides cut against each other. A distance that is
        not positive is refused.
        """
    def extrude_open(self, distance: float) -> Part:
        """The sheet the chain sweeps carried `distance` along the plane's normal."""
    def revolve_open(self, axis: Axis, angle: float = 360.) -> Part:
        """The sheet the chain sweeps turned about the axis by `angle` degrees."""
    def sweep_open(self, path: Path, frenet: bool = False) -> Part:
        """The sheet the chain sweeps carried along the path, by a Frenet frame where `frenet`, and
        otherwise by one that turns as little as it can.
        """
    def sweep_translated_open(self, path: Path) -> Part:
        """The sheet the chain sweeps along the path without turning: each point of the chain follows
        the path moved to start there. The path must keep rising along the chain's normal, or keep
        falling; a helix is not supported.
        """
    def __repr__(self) -> str: ...

class ChainOffset:
    """What a chain's offset leaves: the parts that join into open chains, and those that join into
    loops.
    """
    def chains(self) -> list[Chain]:
        """The open chains, each running the way the chain offset does."""
    def loops(self) -> list[Sketch]:
        """A sketch for each loop, its curves running the way the chain offset does."""
    def __repr__(self) -> str: ...

class Corners:
    """How an offset fills the corners its outline moves away from: an arc about the corner, or two
    lines on along the moved sides to where they meet.
    """
    Round: ClassVar[Corners]
    Extend: ClassVar[Corners]

class OutlineSide:
    """Which side of its outlines and holes `Sketch.outline` puts the band on; `Both` puts the width
    on each side.
    """
    Inside: ClassVar[OutlineSide]
    Outside: ClassVar[OutlineSide]
    Both: ClassVar[OutlineSide]

class Path:
    """Lines, arcs, a helix or a spline, end to end: what a sketch is swept along."""
    @staticmethod
    def line(start: Sequence[float], end: Sequence[float]) -> Path: ...
    @staticmethod
    def polyline(points: Sequence[Sequence[float]]) -> Path: ...
    @staticmethod
    def arc(centre: Sequence[float], axis: Sequence[float], start: Sequence[float], angle: float) -> Path:
        """The arc about the axis through `centre` along `axis`, from `start`, turning by `angle`
        degrees.
        """
    @staticmethod
    def arc_through(a: Sequence[float], b: Sequence[float], c: Sequence[float]) -> Path: ...
    @staticmethod
    def helix(pitch: float, height: float, radius: float, centre: Sequence[float] = (0.0, 0.0, 0.0), direction: Sequence[float] = (0.0, 0.0, 1.0)) -> Path:
        """The helix about the axis through `centre` along `direction`, `radius` from it, rising
        `pitch` each turn to `height`.
        """
    @staticmethod
    def helix_tapered(pitch: float, height: float, start_radius: float, end_radius: float, centre: Sequence[float] = (0.0, 0.0, 0.0), direction: Sequence[float] = (0.0, 0.0, 1.0)) -> Path:
        """The helix of `helix` whose distance from the axis changes linearly with the angle, from
        `start_radius` at its start to `end_radius` at its end.
        """
    @staticmethod
    def helix_placed(radius: float, pitch: float, height: float, placement: Location) -> Path:
        """The helix of `radius` rising `pitch` each turn to `height`, about the z axis from
        `(radius, 0, 0)` turning anticlockwise, then moved by `placement`.
        """
    @staticmethod
    def helix_tapered_placed(start_radius: float, end_radius: float, pitch: float, height: float, placement: Location) -> Path:
        """The helix of `helix_placed` whose distance from its axis changes linearly with the angle,
        from `start_radius` at its start to `end_radius` at `height`.
        """
    @staticmethod
    def helix_about(axis: Axis, start: Sequence[float], radius: float, pitch: float, height: float) -> Path:
        """The helix about `axis` of `radius`, rising `pitch` each turn to `height`, starting from
        the axis's origin towards `start`.
        """
    @staticmethod
    def helix_tapered_about(axis: Axis, start: Sequence[float], start_radius: float, end_radius: float, pitch: float, height: float) -> Path:
        """The helix of `helix_about` whose distance from the axis changes linearly with the angle,
        from `start_radius` at its start to `end_radius` at `height`.
        """
    @staticmethod
    def spline(points: Sequence[Sequence[float]], tangents: Sequence[Sequence[float]] | None = None) -> Path:
        """The spline through the points in order, leaving the first and reaching the last along the
        two tangents where given.
        """
    @staticmethod
    def spline_from(builder: PathSplineBuilder) -> Path:
        """The spline the builder describes."""
    @staticmethod
    def nurbs(degree: int, points: Sequence[Sequence[float]], weights: Sequence[float] | None, knots: Sequence[float]) -> Path:
        """The NURBS curve of `degree` through the control `points`, with `weights` where it is
        rational, over the whole clamped knot vector `knots`: as many knots as points and `degree`
        and one more.
        """
    def then(self, next: Path) -> Path:
        """This path, then `next` from where this one ends."""
    def __add__(self, next: Path) -> Path: ...
    def start(self) -> tuple[float, float, float] | None: ...
    def end(self) -> tuple[float, float, float] | None: ...
    def start_direction(self) -> tuple[float, float, float] | None: ...

class PathLoop:
    """Paths end to end round a closed loop, each run either way along: a section of `Part.skin`."""
    def __init__(self, paths: Path | Sequence[Path]) -> None: ...

class PathSplineBuilder:
    """The points and settings of a spline through points. It starts cubic, with chord-length
    parameters, knots at the parameters and free ends; each setting gives a new builder.
    """
    def __init__(self) -> None: ...
    def point(self, point: Sequence[float]) -> PathSplineBuilder: ...
    def points(self, points: Sequence[Sequence[float]]) -> PathSplineBuilder: ...
    def point_at(self, point: Sequence[float], parameter: float) -> PathSplineBuilder:
        """Adds `point` at `parameter`. Either every point has a parameter or none has."""
    def degree(self, degree: int) -> PathSplineBuilder: ...
    def spacing(self, spacing: Spacing) -> PathSplineBuilder: ...
    def knots(self, knots: Knots) -> PathSplineBuilder: ...
    def start(self, condition: EndCondition) -> PathSplineBuilder: ...
    def end(self, condition: EndCondition) -> PathSplineBuilder: ...
    def parameters(self) -> list[float]:
        """The parameter of each point: those given, or else spaced from the first at zero."""

class EndCondition:
    """What a spline does at one of its ends."""
    FREE: ClassVar[EndCondition]
    ESTIMATED: ClassVar[EndCondition]
    @staticmethod
    def derivative(derivative: Sequence[float]) -> EndCondition:
        """This derivative, with respect to the parameters."""

class Tolerance:
    """How far apart, in millimetres, an operation may take two points to be one. A method that takes
    a tolerance also takes a number of millimetres, which must be finite and above zero.
    """
    DEFAULT: ClassVar[Tolerance]
    @staticmethod
    def given(tolerance: float) -> Tolerance:
        """`tolerance` millimetres, finite and above zero."""

class Spacing:
    """How a spline's parameters are spaced where its points are given without them."""
    Uniform: ClassVar[Spacing]
    ChordLength: ClassVar[Spacing]
    Centripetal: ClassVar[Spacing]

class Knots:
    """Where a spline's knots go."""
    AtParameters: ClassVar[Knots]
    Averaged: ClassVar[Knots]

class Part:
    """A solid with its name and the record of the operation that produced it."""
    @staticmethod
    def cuboid(length: float, width: float, height: float, at: Location | None = None) -> Part:
        """A box of the given sizes along x, y and z, centred on the origin."""
    @staticmethod
    def cylinder(radius: float, height: float, at: Location | None = None) -> Part:
        """A cylinder along z, centred on the origin."""
    @staticmethod
    def cone(bottom_radius: float, top_radius: float, height: float, at: Location | None = None) -> Part:
        """A cone along z, centred on the origin."""
    @staticmethod
    def sphere(radius: float, at: Location | None = None) -> Part: ...
    @staticmethod
    def torus(major_radius: float, minor_radius: float, at: Location | None = None) -> Part:
        """A torus about z."""
    @staticmethod
    def loft(sections: Sketch | Sequence[Sketch], match_curves: bool = False, ruled: bool = False) -> Part:
        """The solid joining the sketches, one region each, in order. Their outlines are matched at
        equal shares of their lengths, or, where `match_curves`, curve to curve, so that lines are
        ruled to lines and arcs to arcs: then every sketch needs as many curves. Through more than
        two sketches the sides follow a smooth spline, or where `ruled` are ruled from each sketch
        to the next, with edges at the sketches between.
        """
    @staticmethod
    def skin(sections: PathLoop | Sequence[PathLoop], match_curves: bool = False, ruled: bool = False, capped: bool = True) -> Part:
        """The solid through closed loops of paths in space, in order, matched and joined as `loft`
        matches and joins sketches. A section's paths may close several loops, the largest the
        outer one and the rest holes; sections of one open run each give an uncapped sheet. Where
        `capped`, each end is closed by a plane where its paths lie in one, and otherwise by an
        exact NURBS surface: the ruled surface between two paths,
        or a Coons patch of one path's quarters, of three paths, or of more with the paths between
        the four sharpest corners as its sides; a cap whose surface may fold is refused. Without
        caps the sides are one sheet.
        """
    @staticmethod
    def loft_open(sections: Sketch | Sequence[Sketch], match_curves: bool = False) -> Part:
        """The side faces of `loft` without its caps, as one sheet."""
    @staticmethod
    def loft_open_chains(sections: Chain | Sequence[Chain], match_curves: bool = False) -> Part:
        """The sheet through the chains in order, matched end to end; each chain after the first runs
        the way that puts its ends nearer the one before's.
        """
    def part_key(self) -> str:
        """The part's complete stream slot and version, used to qualify record sources."""
    def name(self) -> str | None: ...
    def set_name(self, name: str) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def volume(self) -> float: ...
    def area(self) -> float: ...
    def centre(self) -> tuple[float, float, float]:
        """The centre of mass."""
    def converged(self) -> bool:
        """Whether every face's integrals agreed before halving ran out or stopped lowering their
        errors.
        """
    def bounding_box(self) -> BoundingBox: ...
    def distance_to(self, other: Part) -> Distance:
        """The nearest points of the two parts, the faces they are on and the distance between them,
        measured on the faces.
        """
    def match_faces(self, other: Part, tolerance: float | Tolerance = ...) -> list[FaceMatch]:
        """Each face of this part and of `other`, in the same place, sorted by how it is in the other:
        faces on one surface, within `tolerance` mm or their own tolerances, are the same. Groups of
        faces come first, then this part's faces alone, then `other`'s. The tolerance is a number of
        millimetres above zero or a `Tolerance`; by default it is golf's base tolerance, or more for
        a very large model.
        """
    def validate(self) -> list[Issue]:
        """What is wrong with the part: none for a valid part."""
    def is_valid(self) -> bool: ...
    def num_solids(self) -> int:
        """How many solids the part is: its shells that face out, each with any voids inside it."""
    def solids(self) -> list[Part]:
        """Each solid as a part of its own, with the voids inside it, keeping the part's ids and name."""
    def bodies(self) -> list[Body]:
        """The bodies of this part in ascending body-key order."""
    def body(self, id: str) -> Body: ...
    def num_sheets(self) -> int:
        """How many sheets the part holds: connected face shells, open or closed, with no inside."""
    def sheets(self) -> list[Sheet]:
        """The sheets of this part in ascending key order."""
    def sheet(self, id: str) -> Sheet: ...
    def num_wireframes(self) -> int:
        """How many wireframes the part holds: wires and lone points."""
    def wireframes(self) -> list[Wireframe]:
        """The wireframes of this part in ascending key order."""
    def wireframe(self, id: str) -> Wireframe: ...
    def num_faces(self) -> int: ...
    def faces(self) -> FaceList: ...
    def features(self, chord: float = 0.1, angle: float = 15.0) -> Features:
        """Analyze this part's holes, thin walls and other recognized features.
        Positive finite `chord` (mm) and `angle` (degrees) control mesh preparation.
        """
    def num_edges(self) -> int: ...
    def edges(self) -> EdgeList: ...
    def num_vertices(self) -> int: ...
    def vertices(self) -> VertexList: ...
    def face(self, id: str) -> Face:
        """The face with this id, such as `"Face(3v1)"`."""
    def edge(self, id: str) -> Edge: ...
    def vertex(self, id: str) -> Vertex: ...
    def record(self) -> Record | None:
        """The accepted operation's made, changed and removed entities and qualified sources.
        None where no operation report is attached.
        """
    def colour(self) -> tuple[float, float, float, float | None] | None: ...
    def set_colour(self, colour: Sequence[float | None] | None = None) -> None:
        """Sets or clears the part's colour.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def set_face_colour(self, face: Face, colour: Sequence[float | None] | None = None) -> None:
        """Sets or clears the face's own colour. The record lists the face under its unchanged id.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def marks(self) -> list[Mark]:
        """Every mark of the part, grouped by face. A mark is a curve on a face that bounds
        nothing; operations carry marks along with their faces.
        """
    def add_mark(self, face: Face, chain: Chain) -> list[Mark]:
        """Adds the parts of the curves of `chain` that lie inside `face` to it as marks, and returns
        them. The curves must lie on the face's surface. A curve is split where it crosses the
        face's loops or its other marks, which are split there too; parts outside the face or along
        its edges or other marks are left out. A chain with no part inside the face raises
        `InvalidArgumentError`.

        Changes this part. To keep the original, call `fork()` first and select from the fork.
        """
    def add_mark_sketch(self, face: Face, sketch: Sketch) -> list[Mark]:
        """The same as `add_mark`, with the closed curves of `sketch`, such as a circle drawn on a
        face.

        Changes this part. To keep the original, call `fork()` first and select from the fork.
        """
    def fork(self) -> Part:
        """Returns an independently editable part from the current version."""
    def move_by(self, location: Location) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def align(self, x: Align | None = None, y: Align | None = None, z: Align | None = None) -> None:
        """Moved so that its box is placed against the origin as asked, along x, y and z.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def placed_at(self, locations: Location | Sequence[Location]) -> list[Part]:
        """A copy at each location."""
    def fuse(self, other: Part) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def cut(self, other: Part) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def intersect(self, other: Part) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def exclusive_or(self, other: Part) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def pieces(self, other: Part) -> Pieces:
        """A new part of this part less `other`, what they share, and `other` less this part, each a
        solid of its own, with the pairs of their faces that lie on each other. Neither input
        changes. Where `other` holds only sheets, the pieces are this part's solids cut by them, as
        `split_by` cuts them, and `sheets()` the parts of the sheets outside this part; what
        `split_by` refuses raises `UnsupportedError`. Sheets in this part raise `UnsupportedError`.
        """
    def extrude_entities(self, faces: Face | Sequence[Face], edges: Edge | Sequence[Edge], vertices: Vertex | Sequence[Vertex], direction: Sequence[float], distance: float) -> Pieces:
        """A new part of this part with the faces, edges and vertices swept `distance` along
        `direction` beside it: each face a solid, each edge a sheet and each vertex a wireframe
        line. Each face's solid is a piece of its own, split where it overlaps another's or this
        part's, as `pieces` splits two parts; a face of a sheet becomes what it sweeps. A face moved
        along its plane sweeps a sheet in it, and an edge moved along its line a longer line. An
        edge of a face swept, and a vertex of a face or edge swept, add nothing. Faces must be
        planar, and edges lines or arcs. This part does not change.
        """
    def revolve_entities(self, faces: Face | Sequence[Face], edges: Edge | Sequence[Edge], vertices: Vertex | Sequence[Vertex], axis: Axis, angle: float) -> Pieces:
        """The same as `extrude_entities`, with each turned `angle` degrees about `axis`, anticlockwise
        looking against it: all the way round for 360 or more. A vertex sweeps an arc, or stays a
        point on the axis. A face turned about its normal sweeps a sheet in its plane, and an edge
        skew to the axis part of a hyperboloid. An arc across an axis through its centre, turned
        more than 180 degrees, is refused as unsupported.
        """
    def cookie_cut(self, tool: Part, op: Combine) -> list[Sheet]:
        """The part's faces that `op` with `tool` keeps, cut where `tool`'s faces cross them, as
        sheets in place of its solids, without `tool`'s faces. Returns the sheets; none where `op`
        keeps no face of the part, which leaves it empty. No part of a face of `tool` is kept, where
        `op` joins it with one of the part's faces too.

        Changes this part. To keep the original, call `fork()` first and select from the fork.
        """
    def fuse_sheets(self, other: Part) -> None:
        """The area inside either part's sheets, as sheets in their plane. Every face of both parts'
        sheets must lie in one plane. The part's solids are kept as they are.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def cut_sheets(self, other: Part) -> None:
        """The area inside this part's sheets and outside `other`'s, in one plane.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def intersect_sheets(self, other: Part) -> None:
        """The area inside both parts' sheets, in one plane.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    @staticmethod
    def union(parts: Part | Sequence[Part]) -> Part:
        """Joins the parts in an independent stream. One part gives a fork."""
    @staticmethod
    def sew(parts: Part | Sequence[Part], tolerance: float | Tolerance = ...) -> Part:
        """A new part of the sheets that every face of the parts sews into, edges and vertices within
        `tolerance` of each other made one. An edge on one face is first split at each vertex
        within `tolerance` of a point inside it. Each set of joined faces is one sheet, facing one
        way, and a closed sheet faces out. The tolerance is a number of millimetres above zero or a
        `Tolerance`; by default golf picks it.
        """
    @staticmethod
    def sew_limited(parts: Part | Sequence[Part], tolerance: float | Tolerance, vertices: Vertex | Sequence[Vertex], edges: Edge | Sequence[Edge]) -> Part:
        """The same as `sew`, where two vertices join only if one of them is in `vertices`, and two
        edges only if one of them is in `edges`; a vertex or edge that joins a listed one is listed
        from then on. Only an edge in `edges` is split at a vertex on it. Listing every vertex and
        edge of the parts is `sew`. Each vertex and edge must
        be of one of the parts.
        """
    @staticmethod
    def sew_solid(parts: Part | Sequence[Part], tolerance: float | Tolerance = ...) -> Part:
        """The same as `sew`, splitting edges at vertices as it does, with each sheet made a solid.
        Where a sheet is open, the error is `Opened`, holding the result with its open sheets.
        """
    @staticmethod
    def difference(first: Part, tools: Part | Sequence[Part]) -> Part:
        """Cuts the tools from a fork of the first part."""
    @staticmethod
    def intersection(first: Part, second: Part) -> Part:
        """Intersects two parts in an independent stream."""
    def difference_at(self, location: Location, other: Part, other_location: Location) -> Part:
        """An independent difference at the supplied placements, without editing either input."""
    def intersection_at(self, location: Location, other: Part, other_location: Location) -> Part:
        """An independent intersection at the supplied placements, without editing either input."""
    def fuse_all(self, others: Part | Sequence[Part]) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def cut_all(self, others: Part | Sequence[Part]) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def fillet(self, edges: Edge | Sequence[Edge], radius: float) -> None:
        """The edges rounded to `radius`, convex or concave. Supported: lines between planes, at
        vertices of three edges whose faces are planes; whole circles between a plane and a cylinder
        or cone about the circle's axis; and chains of lines and arcs that meet tangentially on a
        plane, as round an extruded rounded rectangle; and other edges between faces of any kind
        (ellipses, splines, where two cylinders meet), alone or in chains through vertices where the
        faces beside them meet smoothly, corners of two or three of them, ends at vertices of more
        faces or where a face runs on smoothly, convex and concave edges meeting at a vertex (the
        concave ones first), and edges of sheets; seams are left as they are. Not supported: a
        radius larger than a chain's arc's, which would reach past its axis; one equal to it closes
        the corner with a sphere. A whole circle's fillet must not reach its axis. Raises
        `UnsupportedError` for those; try `fillet_cut` then.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def fillet_varying(self, edges: Edge | Sequence[Edge], start_radius: float, end_radius: float) -> None:
        """Each edge rounded by a radius that changes linearly from `start_radius` at the edge's
        start, the first of `Edge.ends`, to `end_radius` at its end. Equal radii round the edges as
        `fillet` does; with different radii each edge must be a line between two planes, ending at
        vertices of three planes no other edge shares.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def fillet_law(self, edges: Edge | Sequence[Edge], knots: Sequence[float], radii: Sequence[float]) -> None:
        """Each edge rounded by a radius that follows a B-spline law along it: `radii` are the law's
        control values over the clamped `knots`, of degree 1 to 3, whose first knot is at the
        edge's start, the first of `Edge.ends`, and last at its end, in proportion to length
        between. Equal radii round the edges as `fillet` does; otherwise each edge must be a line
        between two planes, ending at vertices of three planes no other edge shares.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def chamfer_law(self, edges: Edge | Sequence[Edge], knots: Sequence[float], distances: Sequence[float]) -> None:
        """Each edge bevelled back along each face by a distance that follows a B-spline law along it,
        with `knots` and control `distances` taken as `fillet_law` takes its radii. Equal distances
        bevel the edges as `chamfer` does; otherwise each edge must be a line between two planes
        whose end faces are square to it, ending at vertices of three planes no other edge shares.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    @staticmethod
    def fillet_between(first: Part, a: Face, second: Part, b: Face, radius: float, side_a: FilletSide = FilletSide.Front, side_b: FilletSide = FilletSide.Front, section: FilletSection = FilletSection.Circle, arc: FilletArc = FilletArc.Short) -> Part:
        """A new part holding, as sheets, the fillet of `radius` between face `a` of `first` and face
        `b` of `second`: the face a ball makes while it is on the given sides of the faces and
        touches both inside their bounds. `Flat` gives the straight section between the ball's
        contacts. `arc` picks the arc of a circular section: `Mirror` reflects the ball's arc about
        the line between the contacts, giving a groove, and `Complement` takes the longer arc. The
        faces are not changed.
        """
    def fillet_cut(self, edges: Edge | Sequence[Edge], radius: float) -> None:
        """The edges rounded to `radius` by cutting or adding Boolean tools; `fillet` blends faces and
        never retries this strategy. Supported: lines and arcs, convex ones alone or in chains that
        meet at sharp corners, and concave ones that meet no other chosen edge. Not supported: more
        than two blends at a vertex, concave blends meeting at a vertex, and convex and concave
        edges in one call.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def chamfer(self, edges: Edge | Sequence[Edge], distance: float) -> None:
        """The edges bevelled `distance` back along each face: lines between planes and chains of
        lines and arcs on a plane. Use `chamfer_offsets` for other pairs of faces and sheets.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def chamfer_two_distances(self, edges: Edge | Sequence[Edge], first: float, second: float, reference: Face) -> None:
        """The edges bevelled back `first` along `reference` and `second` along each edge's other
        face, which must bound `reference`.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def chamfer_offsets(self, edges: Edge | Sequence[Edge], first: float, second: float, reference: Face | None = None) -> None:
        """The edges bevelled by a face `first` from `reference` and `second` from each edge's other
        face, measured along each face's normal, on edges between faces of any kind that `fillet`
        rounds. Two different distances need a reference face each edge bounds.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def offset(self, distance: float) -> None:
        """Every face moved out by `distance`, in where it is negative, the edges it opens rounded.
        Supported: faces that are planes, cylinders, cones, spheres, tori or turned arcs, with edges
        that are lines and circles, at vertices of three faces, or of more where the moved faces
        still meet in one point and the move rounds no edge there. Not supported: other edges, loft
        and sweep faces, and other vertices of more than three faces. Each sheet moves `distance`
        along its normals and stays a sheet, as `thicken` moves it.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def offset_sharp(self, distance: float) -> None:
        """Every face moved out by `distance`, in where it is negative, with each edge and corner where
        the moved faces, extended, meet, so that a box stays a box. Supported faces and edges are as
        for `offset`; a corner of more than three faces is supported where its moved faces still
        meet in one point. Refused: a face moved to nothing or past a neighbour, and a sheet crease
        whose faces move apart.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def thicken(self, distance: float) -> None:
        """Each sheet replaced by a solid between it and its faces moved `distance` along their
        normals, against them where negative. Solids stay as they are. At a crease the moved faces
        are rounded where they move apart and trimmed where they move into each other. Supported:
        boundary edges that are lines or circles on planes, cylinders or cones, or any edges on
        planes, and creases that are lines or circles. Not supported: a corner where a crease that
        opens meets one that closes. A part with no sheets is refused.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def shell(self, thickness: float, openings: Face | Sequence[Face]) -> None:
        """Hollowed to walls `thickness` thick, open at the faces given. It moves faces as `offset`
        does, with the same limits, and an opening may not be tangent to a wall.
        With openings, only their solid owners are shelled. Without openings, every solid is
        shelled. Sheets stay unchanged. Any failure rolls back the entire edit.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def shell_outward(self, thickness: float, openings: Face | Sequence[Face]) -> None:
        """Walled outside its faces by walls `thickness` thick, open at the faces given, so that the
        solid becomes the cavity. The wall is the part's outward offset, with the edges it opens
        rounded. As for `offset`, the faces must be planes, cylinders, cones, spheres, tori or
        turned arcs, with edges that are lines and circles, at vertices of three faces, or of more
        where the moved faces still meet in one point and the wall rounds no edge there.
        Selection, sheets and rollback are as for `shell`.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def shell_outward_sharp(self, thickness: float, openings: Face | Sequence[Face]) -> None:
        """Walled outside its faces by walls `thickness` thick, open at the faces given, so that the
        solid becomes the cavity. The wall's outside is the part's `offset_sharp`, with its limits:
        its edges and corners stay sharp. Selection, sheets and rollback are as for `shell`.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def heal(self) -> None:
        """The same shape with faces on one surface, and edges along one curve, joined, and seams
        taken out, as an imported part often needs before other operations accept it.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def remove_faces(self, faces: Face | Sequence[Face]) -> None:
        """The part without the feature `faces` make, such as a hole, boss or pocket: each face beside
        it closes over where it was. The faces must meet the rest of the part only along whole inner
        loops of the faces beside them, as a hole's or a boss's do.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def split_face(self, face: Face, sketch: Sketch) -> list[Mark]:
        """The part with `face` split along the curves of `sketch` where they are inside it, keeping
        every piece; a sheet stays one sheet and a solid stays closed. The curves must lie on the
        face's surface; their parts outside the face or along its edges are left out. A curve, or
        the part of one, that does not reach the face's edges at both ends becomes a mark: a curve
        on the face that bounds nothing. Returns the marks made, so a split that cut nothing off is
        seen.

        Changes this part. To keep the original, call `fork()` first and select from the fork.
        """
    def imprint(self, other: Part) -> Imprinted:
        """The part with its faces cut where `other`'s faces cross them, and along `other`'s edges
        that lie on them, keeping every piece; its volume does not change, nor does `other`. Returns
        the new edges and the pieces of the faces cut, to select from. `heal` joins the pieces again.
        Either part may hold sheets. A wire in either part raises `UnsupportedError`. A cut that
        ends inside a face, such as along a sheet's edge, becomes a mark there.

        Changes this part. To keep the original, call `fork()` first and select from the fork.
        """
    def project(self, sketch: Sketch) -> None:
        """The part with each face split where the placed sketch's curves, projected along the normal
        of the sketch's plane either way, land on it first, keeping every piece; a sheet stays one
        sheet and a solid stays closed. A projection that lands on no face raises
        `InvalidArgumentError`; one that ends inside a face becomes a mark there.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def draft(self, faces: Face | Sequence[Face], neutral: Plane, angle: float) -> None:
        """The faces turned by `angle` degrees about where they meet the neutral plane. Planes turn,
        and cylinders along the plane's normal become cones; the faces next to them must meet them
        in lines and circles.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def mirror_by(self, plane: Plane) -> None:
        """Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def scaled(self, factor: float) -> Part:
        """A new part, this one scaled by `factor` about the origin. Planes, cylinders, cones,
        spheres, tori and NURBS surfaces scale; a part with other surfaces, such as lofts, sweeps
        and extruded or turned splines, raises `UnsupportedError`.
        """
    def split(self, plane: Plane, keep: Keep) -> None:
        """The part's solids cut by the plane, keeping the side asked for; `Keep.Both` keeps each side
        as a solid of its own in the one part. Sheets and wires stay as they are.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def split_by(self, tool: Part, keep: Keep) -> None:
        """The part's solids cut by `tool`'s sheets, keeping the side asked for, `Keep.Above` being
        the side the sheets' faces point to; `Keep.Both` keeps each side as solids of their own.
        Sheets that stop inside a solid, only touch it or lie along one of its faces, and solids or
        wires in `tool`, and a tool that cuts no solid, raise `UnsupportedError`. With `Keep.Above`
        or `Keep.Below`, so does a solid between two sheets that face the same way, which is on both
        sides of the tool; `Keep.Both` takes it. A solid the sheets do not cut takes the side of the
        tool face whose surface, extended past the face's edges, is nearest it. Sheets and wires in
        the part stay as they are.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def hole(self, locations: Location | Sequence[Location], radius: float, depth: float | None = None) -> None:
        """A hole of `radius` at each location, along its -z, `depth` deep or through the part.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def counter_bore_hole(self, locations: Location | Sequence[Location], radius: float, bore_radius: float, bore_depth: float, depth: float | None = None) -> None:
        """A hole with a counterbore of `bore_radius`, `bore_depth` deep, at each location.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def counter_sink_hole(self, locations: Location | Sequence[Location], radius: float, sink_radius: float, depth: float | None = None, angle: float = 90.0) -> None:
        """A hole with a countersink of `sink_radius`, its sides `angle` degrees apart, at each
        location.

        Changes this part and returns nothing. To keep the original, call `fork()` first and select
        from the fork.
        """
    def mesh(self, chord: float, angle: float) -> Mesh:
        """Triangles within `chord` of the faces, each side turning by at most `angle` degrees. A face
        that cannot be meshed has no triangles, and `issues` lists it.
        """
    def closed_mesh(self, chord: float, angle: float) -> Mesh:
        """`mesh` where the mesh is a closed surface, with points that are one in single precision
        joined so that it is closed in an STL or GLB file too; otherwise an error naming its issues'
        faces and edges.
        """
    def diff(self, other: Part, chord: float | None = None, angle: float = 15.0, method: str | None = None) -> Diff:
        """Where `other` differs from this part: what is removed (in this part, not `other`), added
        (in `other`, not this part) and common to both. `method="auto"` takes the exact Booleans
        where their results pass the kernel's checks and their volumes add up, and otherwise the
        Booleans of the parts' meshes; `"exact"` or `"mesh"` takes just one. `chord` defaults to a
        thousandth of the larger part's box diagonal, from 0.001 to 0.25.
        """
    def overlap(self, other: Part, chord: float | None = None) -> Clash:
        """The intersection where kernel checks pass, otherwise the meshes' intersection, as a `Clash`.
        Default chord is 3e-5 of the larger box diagonal, clamped to 0.001–0.05 mm.
        """
    def __repr__(self) -> str: ...

class Keep:
    """Which side of a plane `Part.split` keeps."""
    Above: ClassVar[Keep]
    Below: ClassVar[Keep]
    Both: ClassVar[Keep]

class Combine:
    """Which Boolean `Part.cookie_cut` keeps the part's faces of."""
    Fuse: ClassVar[Combine]
    Cut: ClassVar[Combine]
    Intersect: ClassVar[Combine]

class FilletSide:
    """Which side of a face the ball of `Part.fillet_between` is on: `Front` is the side the face's
    outward normal points to.
    """
    Front: ClassVar[FilletSide]
    Back: ClassVar[FilletSide]

class FilletSection:
    """The cross section of `Part.fillet_between`: an arc of the ball, or the straight line between
    its two contacts.
    """
    Circle: ClassVar[FilletSection]
    Flat: ClassVar[FilletSection]

class FilletArc:
    """The arc of a circular section of `Part.fillet_between`, between the ball's two contacts: the
    ball's shorter arc; that arc mirrored about the line between the contacts, a groove of the same
    radius; the ball's longer arc; or the mirrored circle's longer arc.
    """
    Short: ClassVar[FilletArc]
    Mirror: ClassVar[FilletArc]
    Complement: ClassVar[FilletArc]
    MirrorComplement: ClassVar[FilletArc]

class Features:
    """Holes and thin walls found in one part."""
    def holes(self) -> list[Hole]: ...
    def thin_walls(self) -> list[ThinWall]: ...
    def belongs_to(self, part: Part) -> bool: ...
    def skipped(self) -> list[str]: ...
    def threads(self) -> list[Thread]: ...
    def pockets(self) -> list[Pocket]: ...
    def sharp_corners(self) -> list[SharpCorner]: ...
    def occluded(self) -> list[FeatureFaces]: ...
    def preparation_skipped(self) -> list[FeatureDiagnostic]: ...

class Hole:
    """A hole found in a part."""
    def belongs_to(self, part: Part) -> bool: ...
    def faces(self) -> list[Face]: ...
    def axis(self) -> Axis: ...
    def entry(self) -> tuple[float, float, float]: ...
    def depth(self) -> float: ...
    def diameter(self) -> float: ...
    def kind(self) -> str: ...
    def entry_occluded(self) -> bool: ...
    def exit_occluded(self) -> bool: ...
    def steps(self) -> list[HoleStep]: ...

class HoleStep:
    """One section of a hole, in order from its entry."""
    def belongs_to(self, part: Part) -> bool: ...
    def faces(self) -> list[Face]: ...
    def kind(self) -> str: ...
    def min_radius(self) -> float | None: ...
    def max_radius(self) -> float | None: ...
    def depth(self) -> float | None: ...
    def start(self) -> float: ...
    def length(self) -> float: ...
    def half_angle(self) -> float | None: ...
    def tip_angle(self) -> float | None: ...

class ThinWall:
    """Two faces separated by a thin region of material."""
    def belongs_to(self, part: Part) -> bool: ...
    def faces(self) -> list[Face]: ...
    def thickness(self) -> float: ...
    def nearest_points(self) -> list[tuple[float, float, float]]: ...

class SurfaceKind:
    Plane: ClassVar[SurfaceKind]
    Cylinder: ClassVar[SurfaceKind]
    Cone: ClassVar[SurfaceKind]
    Sphere: ClassVar[SurfaceKind]
    Torus: ClassVar[SurfaceKind]
    Revolution: ClassVar[SurfaceKind]
    Extrusion: ClassVar[SurfaceKind]
    Loft: ClassVar[SurfaceKind]
    Sweep: ClassVar[SurfaceKind]
    Offset: ClassVar[SurfaceKind]
    Nurbs: ClassVar[SurfaceKind]
    Mesh: ClassVar[SurfaceKind]

class CurveKind:
    Line: ClassVar[CurveKind]
    Circle: ClassVar[CurveKind]
    Ellipse: ClassVar[CurveKind]
    Nurbs: ClassVar[CurveKind]
    Helix: ClassVar[CurveKind]
    Polyline: ClassVar[CurveKind]
    Other: ClassVar[CurveKind]

class Curvature:
    """Which way a face bends against its outward normal."""
    Flat: ClassVar[Curvature]
    Convex: ClassVar[Curvature]
    Concave: ClassVar[Curvature]
    Saddle: ClassVar[Curvature]
    Varies: ClassVar[Curvature]

class Body:
    def id(self) -> str: ...
    def colour(self, part: Part) -> tuple[float, float, float, float | None] | None: ...
    def move_by(self, part: Part, location: Location) -> Body:
        """Moves this body in its part and returns its revised handle."""
    def into_sheet(self, part: Part) -> list[Sheet]:
        """Turns this body into sheets in its part, one for each shell, or for each set of a shell's
        faces that join, and returns them.
        """
    def __eq__(self, other: object) -> bool: ...
    def __hash__(self) -> int: ...

class Sheet:
    """A sheet of a part: one connected face shell, open or closed, with no inside. Two sheets are
    equal when they are the same entity of the same part.
    """
    def id(self) -> str: ...
    def faces(self, part: Part) -> FaceList:
        """Its faces, in the order of its shell."""
    def edges(self, part: Part) -> EdgeList:
        """Its edges, each once."""
    def vertices(self, part: Part) -> VertexList:
        """Its vertices, each once."""
    def area(self, part: Part) -> float:
        """The sum of its faces' areas."""
    def bounding_box(self, part: Part) -> BoundingBox: ...
    def is_closed(self, part: Part) -> bool:
        """Whether every edge of its faces is used twice, so that it has no free edges."""
    def placement(self, part: Part) -> Location:
        """Where it is placed in its part."""
    def colour(self, part: Part) -> tuple[float, float, float, float | None] | None: ...
    def move_by(self, part: Part, location: Location) -> Sheet:
        """Moves this sheet in its part and returns its revised handle."""
    def into_solid(self, part: Part, tolerance: float | Tolerance = ...) -> Body:
        """Replaces this sheet in its part with a solid, its free edges first sewn within
        `tolerance` as `Part.sew` sews them, and returns the solid. Where the sheet does not close,
        the error is `Opened`, holding the part as it was and this sheet; the part is unchanged.
        The tolerance is a number of millimetres above zero or a `Tolerance`; by default golf picks
        it.
        """
    def trim(self, part: Part, sketch: Sketch, keep: Sequence[float]) -> list[Sheet]:
        """Trims this sheet along the placed sketch's curves, projected along the normal of the
        sketch's plane either way, keeping the side joined to the face nearest `keep`. Returns the
        one sheet kept, the piece containing that face: this one, revised.
        """
    @staticmethod
    def from_faces(part: Part, faces: Face | Sequence[Face]) -> Part:
        """A new part holding copies of the faces, all of one part, as sheets: one for each set of
        faces that join. The copies keep the faces' ids; the part is unchanged.
        """
    def __eq__(self, other: object) -> bool: ...
    def __hash__(self) -> int: ...

class Wireframe:
    """A wireframe of a part: one wire of edges, or one lone point. Two wireframes are equal when they
    are the same entity of the same part.
    """
    def id(self) -> str: ...
    def edges(self, part: Part) -> EdgeList:
        """Its edges, each once."""
    def vertices(self, part: Part) -> VertexList:
        """Its vertices, each once."""
    def bounding_box(self, part: Part) -> BoundingBox:
        """The box round its edges, or its point."""
    def placement(self, part: Part) -> Location:
        """Where it is placed in its part."""
    def colour(self, part: Part) -> tuple[float, float, float, float | None] | None: ...
    def move_by(self, part: Part, location: Location) -> Wireframe:
        """Moves this wireframe in its part and returns its revised handle."""
    def __eq__(self, other: object) -> bool: ...
    def __hash__(self) -> int: ...

class Face:
    """A face of a part. Two faces are equal when they are the same entity of the same part."""
    def id(self) -> str: ...
    def kind(self, part: Part) -> SurfaceKind: ...
    def area(self, part: Part) -> float: ...
    def centre(self, part: Part) -> tuple[float, float, float]: ...
    def normal(self, part: Part) -> tuple[float, float, float]:
        """The normal at the face's centre, pointing out of the part."""
    def normal_at(self, part: Part, p: Sequence[float]) -> tuple[float, float, float]:
        """The normal at the point of the face nearest `p`."""
    def closest_point(self, part: Part, p: Sequence[float]) -> tuple[float, float, float]:
        """The point of the face nearest `p`: on its edges where the nearest point of its surface is
        outside it.
        """
    def distance_to(self, part: Part, other: Face, other_part: Part | None = None) -> Distance:
        """The nearest points of this face and another, of this part or another, measured on the
        faces.
        """
    def plane(self, part: Part) -> Plane:
        """The face's plane, for a flat face."""
    def radius(self, part: Part) -> float | None:
        """The radius of a cylinder or sphere; none otherwise."""
    def axis(self, part: Part) -> Axis | None:
        """The axis of a cylinder, cone, torus or surface of revolution, its origin where the centre of
        the face's bounding box is nearest; none otherwise.
        """
    def extent_along(self, part: Part, axis: Axis) -> list[float]:
        """The lowest and highest positions of the face's points along the axis, from its origin."""
    def angular_range(self, part: Part) -> float | None:
        """How far round its axis, in degrees, a face of a cylinder, cone, sphere, torus or surface
        of revolution turns; none otherwise.
        """
    def curvature(self, part: Part) -> Curvature | None:
        """Which way the face bends against its outward normal; none for a mesh face or a surface
        with no second derivatives.
        """
    def is_coaxial(self, part: Part, other: Face, other_part: Part | None = None) -> bool:
        """Whether the two faces turn about one axis, within their tolerances over the box round
        both; a sphere turns about every axis through its centre.
        """
    def edges(self, part: Part) -> EdgeList: ...
    def vertices(self, part: Part) -> VertexList: ...
    def bounding_box(self, part: Part) -> BoundingBox: ...
    def colour(self, part: Part) -> tuple[float, float, float, float | None] | None: ...
    def marks(self, part: Part) -> list[Mark]:
        """The face's marks, in order: curves on it that bound nothing."""
    def __repr__(self) -> str: ...
    def __eq__(self, other: object) -> bool: ...
    def __hash__(self) -> int: ...

class Edge:
    """An edge of a part. Two edges are equal when they are the same entity of the same part."""
    def id(self) -> str: ...
    def kind(self, part: Part) -> CurveKind: ...
    def length(self, part: Part) -> float: ...
    def moments(self, part: Part) -> CurveMoments:
        """The edge's length and the integrals along it of its points and of the products of their
        coordinates: the mass properties of a wire of unit mass per unit length.
        """
    def point_at(self, part: Part, t: float) -> tuple[float, float, float]:
        """The point `t` of the way along the edge, from 0 at its start to 1 at its end."""
    def tangent_at(self, part: Part, t: float) -> tuple[float, float, float]: ...
    def ends(self, part: Part) -> tuple[tuple[float, float, float], tuple[float, float, float]]:
        """The start and end; in JavaScript, one flat array of six."""
    def centre(self, part: Part) -> tuple[float, float, float]:
        """The point half way along the edge, on the curve: for a circle or arc, not its centre,
        which is `axis().origin()`.
        """
    def radius(self, part: Part) -> float | None:
        """The radius of a circle or arc; none otherwise."""
    def axis(self, part: Part) -> Axis | None:
        """The axis of a circle or arc, through its centre, about which the edge runs anticlockwise;
        none otherwise.
        """
    def is_coaxial(self, part: Part, other: Edge, other_part: Part | None = None) -> bool:
        """Whether the two edges are circles or arcs about one axis, within their tolerances."""
    def faces(self, part: Part) -> FaceList: ...
    def is_boundary(self, part: Part) -> bool:
        """Whether one face uses the edge once, as along the edge of a sheet; a seam is not."""
    def is_free(self, part: Part) -> bool:
        """Whether no face uses the edge, as for an edge of a wire."""
    def vertices(self, part: Part) -> VertexList: ...
    def __repr__(self) -> str: ...
    def __eq__(self, other: object) -> bool: ...
    def __hash__(self) -> int: ...

class Vertex:
    """A vertex of a part. Two vertices are equal when they are the same entity of the same part."""
    def id(self) -> str: ...
    def point(self, part: Part) -> tuple[float, float, float]: ...
    def edges(self, part: Part) -> EdgeList: ...
    def __repr__(self) -> str: ...
    def __eq__(self, other: object) -> bool: ...
    def __hash__(self) -> int: ...

class Mark:
    """A curve on a face that bounds nothing: it is in none of the face's loops, so the face's area,
    mass, mesh and edges do not include it. A mark is named by its face and its place in the
    face's marks, which an operation on the part may change. Two marks are equal when they have
    the same face and place.
    """
    def id(self) -> str:
        """Its id, such as `Mark(Face(3v1), 0)`: its face's id and its place in the face's marks."""
    def face(self) -> Face:
        """The face the mark is on."""
    def index(self) -> int:
        """Its place in the face's marks."""
    def point_at(self, part: Part, t: float) -> tuple[float, float, float]:
        """The point `t` of the way along the mark's parameter, from 0 at its start to 1 at its end."""
    def ends(self, part: Part) -> tuple[tuple[float, float, float], tuple[float, float, float]]:
        """The start and end; in JavaScript, one flat array of six."""
    def is_closed(self, part: Part) -> bool:
        """Whether it ends where it starts, within its tolerance, as a circle drawn on a face does."""
    def __repr__(self) -> str: ...
    def __eq__(self, other: object) -> bool: ...
    def __hash__(self) -> int: ...

class Filter:
    """What a selection keeps."""
    @staticmethod
    def parallel(axis: Axis) -> Filter:
        """Flat faces whose normal, and straight edges whose direction, is along the axis either way."""
    @staticmethod
    def parallel_to_plane(plane: Plane) -> Filter:
        """Flat faces parallel to the plane, and edges that lie in a plane parallel to it."""
    @staticmethod
    def surface(kind: SurfaceKind) -> Filter: ...
    @staticmethod
    def curve(kind: CurveKind) -> Filter: ...

class SortBy:
    """What a selection is sorted or grouped by."""
    LENGTH: ClassVar[SortBy]
    AREA: ClassVar[SortBy]
    RADIUS: ClassVar[SortBy]
    DISTANCE: ClassVar[SortBy]
    @staticmethod
    def axis(axis: Axis) -> SortBy:
        """How far each one's centre is along the axis."""

class FaceList(Sequence[Face]):
    """A selection of faces, with selectors that each give a new selection."""
    def ids(self) -> list[str]: ...
    def filter_by(self, part: Part, filter: Filter | Callable[[Face], object]) -> FaceList:
        """The shapes the filter matches, in order. In Python the filter may be a function
        given each shape, which matches where it returns a true value.
        """
    def filter_out(self, part: Part, filter: Filter | Callable[[Face], object]) -> FaceList:
        """The shapes the filter does not match, in order. In Python the filter may be a
        function given each shape, which matches where it returns a true value.
        """
    def filter_by_position(self, part: Part, axis: Axis, min: float, max: float) -> FaceList:
        """The shapes placed from `min` to `max` along the axis, both included, sorted along it."""
    def sort_by(self, part: Part, by: SortBy) -> FaceList: ...
    def union(self, other: FaceList) -> FaceList:
        """These shapes, then those of `other` that are not among them, in order."""
    def __add__(self, other: FaceList) -> FaceList: ...
    def difference(self, other: FaceList) -> FaceList:
        """These shapes that are not among those of `other`, in order."""
    def __sub__(self, other: FaceList) -> FaceList: ...
    def sort_along(self, part: Part, axis: Axis) -> FaceList:
        """Sorted by how far each one's centre is along the axis."""
    def group_by(self, part: Part, by: SortBy) -> list[FaceList]:
        """Groups of equal measure, in order."""
    def group_along(self, part: Part, axis: Axis) -> list[FaceList]:
        """Groups at the same place along the axis, in order along it."""
    def reversed(self) -> FaceList: ...
    def highest(self, part: Part, axis: Axis) -> FaceList:
        """The ones furthest along the axis."""
    def lowest(self, part: Part, axis: Axis) -> FaceList:
        """The ones least far along the axis."""
    def __repr__(self) -> str: ...
    def parallel_to(self, part: Part, axis: Axis) -> FaceList:
        """The flat faces whose normal is along the axis either way."""
    def parallel_to_plane(self, part: Part, plane: Plane) -> FaceList:
        """The flat faces parallel to the plane."""
    def of_kind(self, part: Part, kind: SurfaceKind) -> FaceList: ...
    def __eq__(self, other: object) -> bool: ...
    def __len__(self) -> int: ...
    def __iter__(self) -> Iterator[Face]: ...
    @overload
    def __getitem__(self, index: int) -> Face: ...
    @overload
    def __getitem__(self, index: slice) -> FaceList: ...

class EdgeList(Sequence[Edge]):
    """A selection of edges, with selectors that each give a new selection."""
    def ids(self) -> list[str]: ...
    def filter_by(self, part: Part, filter: Filter | Callable[[Edge], object]) -> EdgeList:
        """The shapes the filter matches, in order. In Python the filter may be a function
        given each shape, which matches where it returns a true value.
        """
    def filter_out(self, part: Part, filter: Filter | Callable[[Edge], object]) -> EdgeList:
        """The shapes the filter does not match, in order. In Python the filter may be a
        function given each shape, which matches where it returns a true value.
        """
    def filter_by_position(self, part: Part, axis: Axis, min: float, max: float) -> EdgeList:
        """The shapes placed from `min` to `max` along the axis, both included, sorted along it."""
    def sort_by(self, part: Part, by: SortBy) -> EdgeList: ...
    def union(self, other: EdgeList) -> EdgeList:
        """These shapes, then those of `other` that are not among them, in order."""
    def __add__(self, other: EdgeList) -> EdgeList: ...
    def difference(self, other: EdgeList) -> EdgeList:
        """These shapes that are not among those of `other`, in order."""
    def __sub__(self, other: EdgeList) -> EdgeList: ...
    def sort_along(self, part: Part, axis: Axis) -> EdgeList:
        """Sorted by how far each one's centre is along the axis."""
    def group_by(self, part: Part, by: SortBy) -> list[EdgeList]:
        """Groups of equal measure, in order."""
    def group_along(self, part: Part, axis: Axis) -> list[EdgeList]:
        """Groups at the same place along the axis, in order along it."""
    def reversed(self) -> EdgeList: ...
    def highest(self, part: Part, axis: Axis) -> EdgeList:
        """The ones furthest along the axis."""
    def lowest(self, part: Part, axis: Axis) -> EdgeList:
        """The ones least far along the axis."""
    def __repr__(self) -> str: ...
    def parallel_to(self, part: Part, axis: Axis) -> EdgeList:
        """The straight edges along the axis either way."""
    def parallel_to_plane(self, part: Part, plane: Plane) -> EdgeList:
        """The edges that lie in a plane parallel to the plane."""
    def of_kind(self, part: Part, kind: CurveKind) -> EdgeList: ...
    def __eq__(self, other: object) -> bool: ...
    def __len__(self) -> int: ...
    def __iter__(self) -> Iterator[Edge]: ...
    @overload
    def __getitem__(self, index: int) -> Edge: ...
    @overload
    def __getitem__(self, index: slice) -> EdgeList: ...

class VertexList(Sequence[Vertex]):
    """A selection of vertices, with selectors that each give a new selection."""
    def ids(self) -> list[str]: ...
    def filter_by(self, part: Part, filter: Filter | Callable[[Vertex], object]) -> VertexList:
        """The shapes the filter matches, in order. In Python the filter may be a function
        given each shape, which matches where it returns a true value.
        """
    def filter_out(self, part: Part, filter: Filter | Callable[[Vertex], object]) -> VertexList:
        """The shapes the filter does not match, in order. In Python the filter may be a
        function given each shape, which matches where it returns a true value.
        """
    def filter_by_position(self, part: Part, axis: Axis, min: float, max: float) -> VertexList:
        """The shapes placed from `min` to `max` along the axis, both included, sorted along it."""
    def sort_by(self, part: Part, by: SortBy) -> VertexList: ...
    def union(self, other: VertexList) -> VertexList:
        """These shapes, then those of `other` that are not among them, in order."""
    def __add__(self, other: VertexList) -> VertexList: ...
    def difference(self, other: VertexList) -> VertexList:
        """These shapes that are not among those of `other`, in order."""
    def __sub__(self, other: VertexList) -> VertexList: ...
    def sort_along(self, part: Part, axis: Axis) -> VertexList:
        """Sorted by how far each one's centre is along the axis."""
    def group_by(self, part: Part, by: SortBy) -> list[VertexList]:
        """Groups of equal measure, in order."""
    def group_along(self, part: Part, axis: Axis) -> list[VertexList]:
        """Groups at the same place along the axis, in order along it."""
    def reversed(self) -> VertexList: ...
    def highest(self, part: Part, axis: Axis) -> VertexList:
        """The ones furthest along the axis."""
    def lowest(self, part: Part, axis: Axis) -> VertexList:
        """The ones least far along the axis."""
    def __repr__(self) -> str: ...
    def __eq__(self, other: object) -> bool: ...
    def __len__(self) -> int: ...
    def __iter__(self) -> Iterator[Vertex]: ...
    @overload
    def __getitem__(self, index: int) -> Vertex: ...
    @overload
    def __getitem__(self, index: slice) -> VertexList: ...

class Inspection:
    def __init__(self) -> None: ...
    def add_part(self, part: Part, placement: Location) -> int: ...
    def trust_solid(self, occurrence: int) -> None: ...
    def part(self, occurrence: int) -> int: ...
    def entity(self, occurrence: int, entity: str) -> int: ...
    def edge_point(self, occurrence: int, entity: str, u: float) -> int: ...
    def face_point(self, occurrence: int, entity: str, uv: Sequence[float]) -> int: ...
    def point(self, point: Sequence[float], occurrence: int | None = None) -> int: ...
    def axis(self, axis: Axis, occurrence: int | None = None) -> int: ...
    def plane(self, plane: Plane, occurrence: int | None = None) -> int: ...
    def path(self, path: Path, occurrence: int | None = None) -> int: ...
    def precision(self, significant_figures: int, length_increment: float | None = None, area_increment: float | None = None, volume_increment: float | None = None) -> None:
        """Increments left out keep their current values."""
    def limits(self, search: int, integration: int) -> None: ...
    def properties(self, enabled: bool, integrals: bool = True) -> None: ...
    def relations(self, distance_tolerance: float, angular_tolerance: float) -> None: ...
    def maximum(self, enabled: bool) -> None: ...
    def pair(self, first: int, second: int) -> None: ...
    def clear_pairs(self) -> None: ...
    def run(self) -> InspectionReport: ...

class InspectionReport:
    def items(self) -> list[InspectionItem]: ...
    def totals(self) -> list[InspectionMeasurement]: ...
    def pairs(self) -> list[InspectionPair]: ...
    def diagnostics(self) -> list[InspectionDiagnostic]: ...
    def search_used(self) -> int: ...
    def integrations(self) -> int: ...

class InspectionItem:
    def selection(self) -> int: ...
    def kind(self) -> InspectionShapeKind | None: ...
    def measurements(self) -> list[InspectionMeasurement]: ...
    def position(self) -> tuple[float, float, float] | None: ...
    def endpoints(self) -> list[tuple[float, float, float]]: ...
    def direction(self) -> tuple[float, float, float] | None: ...
    def curvature(self) -> Curvature | None: ...
    def tolerance(self) -> float | None: ...

class InspectionPair:
    def selections(self) -> list[int]: ...
    def measurements(self) -> list[InspectionMeasurement]: ...

class InspectionMeasurement:
    def field(self) -> InspectionField: ...
    def unit(self) -> str: ...
    def value(self) -> float | None: ...
    def estimated_error(self) -> float | None: ...
    def status(self) -> InspectionStatus: ...
    def sources(self) -> list[int]: ...
    def witnesses(self) -> list[InspectionWitness]: ...

class InspectionWitness:
    def selection(self) -> int: ...
    def occurrence(self) -> int | None: ...
    def entity(self) -> str | None: ...
    def point(self) -> tuple[float, float, float]: ...
    def local(self) -> tuple[float, float, float]: ...
    def tolerance(self) -> float | None: ...
    def boundary_by_construction(self) -> bool: ...
    def loop_index(self) -> int | None: ...
    def coedge(self) -> int | None: ...
    def derived(self) -> bool: ...
    def u(self) -> float | None: ...
    def uv(self) -> tuple[float, float] | None: ...
    def triangle(self) -> int | None: ...

class InspectionDiagnostic:
    def selection(self) -> int | None: ...
    def kind(self) -> InspectionDiagnosticKind: ...
    def message(self) -> str: ...

class InspectionStatus:
    ClosedForm: ClassVar[InspectionStatus]
    Estimated: ClassVar[InspectionStatus]
    EstimatedTargetMet: ClassVar[InspectionStatus]
    WorkLimit: ClassVar[InspectionStatus]
    Unavailable: ClassVar[InspectionStatus]
    Unbounded: ClassVar[InspectionStatus]
    Unchecked: ClassVar[InspectionStatus]
    Incomplete: ClassVar[InspectionStatus]

class InspectionField:
    Length: ClassVar[InspectionField]
    Area: ClassVar[InspectionField]
    Volume: ClassVar[InspectionField]
    SignedVolume: ClassVar[InspectionField]
    CentreX: ClassVar[InspectionField]
    CentreY: ClassVar[InspectionField]
    CentreZ: ClassVar[InspectionField]
    Radius: ClassVar[InspectionField]
    Diameter: ClassVar[InspectionField]
    MajorRadius: ClassVar[InspectionField]
    MinorRadius: ClassVar[InspectionField]
    IncludedAngle: ClassVar[InspectionField]
    MinimumRadius: ClassVar[InspectionField]
    MaximumRadius: ClassVar[InspectionField]
    ExtentX: ClassVar[InspectionField]
    ExtentY: ClassVar[InspectionField]
    ExtentZ: ClassVar[InspectionField]
    AxialSpan: ClassVar[InspectionField]
    AngularCoverage: ClassVar[InspectionField]
    Inward: ClassVar[InspectionField]
    MinimumDistance: ClassVar[InspectionField]
    MaximumDistance: ClassVar[InspectionField]
    PlaneSeparation: ClassVar[InspectionField]
    AxisSeparation: ClassVar[InspectionField]
    CentreDistance: ClassVar[InspectionField]
    AxialOffset: ClassVar[InspectionField]
    RadiusDifference: ClassVar[InspectionField]
    Angle: ClassVar[InspectionField]
    DeltaX: ClassVar[InspectionField]
    DeltaY: ClassVar[InspectionField]
    DeltaZ: ClassVar[InspectionField]
    VertexCount: ClassVar[InspectionField]
    EdgeCount: ClassVar[InspectionField]
    FaceCount: ClassVar[InspectionField]
    ShellCount: ClassVar[InspectionField]

class InspectionShapeKind:
    Point: ClassVar[InspectionShapeKind]
    Axis: ClassVar[InspectionShapeKind]
    Plane: ClassVar[InspectionShapeKind]
    Part: ClassVar[InspectionShapeKind]
    Line: ClassVar[InspectionShapeKind]
    Circle: ClassVar[InspectionShapeKind]
    Ellipse: ClassVar[InspectionShapeKind]
    Helix: ClassVar[InspectionShapeKind]
    Polyline: ClassVar[InspectionShapeKind]
    Nurbs: ClassVar[InspectionShapeKind]
    Cylinder: ClassVar[InspectionShapeKind]
    Cone: ClassVar[InspectionShapeKind]
    Sphere: ClassVar[InspectionShapeKind]
    Torus: ClassVar[InspectionShapeKind]
    Extrusion: ClassVar[InspectionShapeKind]
    Revolution: ClassVar[InspectionShapeKind]
    Loft: ClassVar[InspectionShapeKind]
    Sweep: ClassVar[InspectionShapeKind]
    Offset: ClassVar[InspectionShapeKind]
    Mesh: ClassVar[InspectionShapeKind]
    Other: ClassVar[InspectionShapeKind]

class InspectionDiagnosticKind:
    MissingOccurrence: ClassVar[InspectionDiagnosticKind]
    MissingEntity: ClassVar[InspectionDiagnosticKind]
    InvalidParameter: ClassVar[InspectionDiagnosticKind]
    Domain: ClassVar[InspectionDiagnosticKind]
    IntegrationLimit: ClassVar[InspectionDiagnosticKind]
    SearchLimit: ClassVar[InspectionDiagnosticKind]
    Empty: ClassVar[InspectionDiagnosticKind]
    UncheckedSolid: ClassVar[InspectionDiagnosticKind]

class Thread:
    """A modelled thread, not a cosmetic thread designation."""
    def axis(self) -> Axis: ...
    def major_diameter(self) -> float: ...
    def minor_diameter(self) -> float: ...
    def major_faces(self) -> list[str]: ...
    def minor_faces(self) -> list[str]: ...
    def flanks(self) -> list[str]: ...
    def faces(self) -> list[str]: ...

class Pocket:
    def region(self) -> int: ...
    def floors(self) -> list[str]: ...
    def up(self) -> tuple[float, float, float]: ...
    def faces(self) -> list[str]: ...

class SharpCorner:
    def vertices(self) -> list[str]: ...
    def faces(self) -> list[str]: ...
    def edges(self) -> list[str]: ...

class FeatureFaces:
    def faces(self) -> list[str]: ...

class FeatureDiagnostic:
    def stage(self) -> FeatureStage: ...
    def entity(self) -> str: ...
    def message(self) -> str: ...

class FeatureStage:
    Hints: ClassVar[FeatureStage]
    Groups: ClassVar[FeatureStage]
    Approaches: ClassVar[FeatureStage]

class BoundingBox:
    """The box round a part or face, along the axes."""
    def min(self) -> tuple[float, float, float]: ...
    def max(self) -> tuple[float, float, float]: ...
    def size(self) -> tuple[float, float, float]: ...
    def centre(self) -> tuple[float, float, float]: ...
    def __repr__(self) -> str: ...

class CurveMoments:
    """An edge's length and the integrals along it, by arc length, of its points and of the products
    of their coordinates, in the part's frame.
    """
    def length(self) -> float: ...
    def first(self) -> tuple[float, float, float]:
        """The integral of the point."""
    def squares(self) -> tuple[float, float, float]:
        """The integrals of x², y² and z²."""
    def products(self) -> tuple[float, float, float]:
        """The integrals of yz, zx and xy."""
    def converged(self) -> bool:
        """Whether every integral is exact or agreed to golf's measuring agreement."""
    def __repr__(self) -> str: ...

class Distance:
    """The nearest points of two parts or faces, the faces they are on, and the distance between
    them, measured on the faces.
    """
    def distance(self) -> float: ...
    def points(self) -> list[tuple[float, float, float]]:
        """The point on the first part or face, then the one on the second."""
    def faces(self) -> list[str]:
        """The ids of the faces the points are on, in the same order."""
    def __repr__(self) -> str: ...

class FaceMatch:
    """Faces of two parts that are the same, or a face of one alone, and how it changed."""
    def change(self) -> FaceChange: ...
    def faces(self, part: int) -> list[str]:
        """The ids of the faces of the first part, the one `match_faces` was called on, for 0, or of
        the second for 1, each in key order.
        """
    def __repr__(self) -> str: ...

class FaceChange:
    """How a face of one part is in another, as `match_faces` finds it."""
    Identical: ClassVar[FaceChange]
    Reshaped: ClassVar[FaceChange]
    Flipped: ClassVar[FaceChange]
    Split: ClassVar[FaceChange]
    Merged: ClassVar[FaceChange]
    Regrouped: ClassVar[FaceChange]
    Added: ClassVar[FaceChange]
    Removed: ClassVar[FaceChange]

class Issue:
    """Something wrong with a part, and the entities it is about."""
    def kind(self) -> IssueKind: ...
    def message(self) -> str: ...
    def entities(self) -> list[str]: ...
    def __repr__(self) -> str: ...

class Record:
    """What an operation made, changed and removed, by entity id."""
    def made(self) -> list[str]: ...
    def changed(self) -> list[str]: ...
    def removed(self) -> list[str]: ...
    def target_bodies(self) -> list[RecordSource]:
        """The target bodies that contributed to each Boolean result body."""
    def tool_bodies(self) -> list[RecordSource]:
        """The tool bodies that contributed to each Boolean result body."""
    def sources(self) -> list[RecordSource]:
        """Where each made or changed entity came from."""
    def dropped_marks(self) -> list[RecordSource]:
        """The faces of the parts operated on whose marks the operation left out: those of a face
        removed or rebuilt on another surface, and those now part of a boundary. How many each
        lost is in `dropped_mark_counts`, in the same order.
        """
    def dropped_mark_counts(self) -> list[int]:
        """How many marks each face of `dropped_marks` lost."""

class RecordSource:
    """A made or changed entity, its source part version, and the source entity."""
    def entity(self) -> str: ...
    def part(self) -> str:
        """The source part's complete stream slot and version."""
    def from_entity(self) -> str:
        """The entity it came from, in its source part version."""

class Mesh:
    """Triangles of a part's faces. Each call of `points`, `triangles`, `faces` or `open_edges`
    gives a new list, so keep the list to use it many times.
    """
    def points(self) -> list[tuple[float, float, float]]:
        """In JavaScript, one flat array of x, y and z."""
    def triangles(self) -> list[list[int]]:
        """Three point indices each; in JavaScript, one flat array."""
    def faces(self) -> list[str]:
        """The id of each triangle's face."""
    def deviation(self) -> float | None:
        """How far the triangles may be from the faces, where a bound was found."""
    def open_edges(self) -> list[list[int]]:
        """The sides of triangles, as two point indices each, that leave the mesh open; in
        JavaScript, one flat array.
        """
    def issues(self) -> list[MeshIssue]:
        """What keeps the mesh from being a closed surface: none where it is one."""

class Clash:
    """What two parts enclose together, as `Part.overlap` finds it."""
    def regions(self) -> list[DiffRegion]:
        """Each solid the parts enclose together, largest first. For the mesh method, each region's
        `sources()` gives the face of either part each of its faces lies on.
        """
    def method(self) -> str:
        """`"exact"` where the kernel's intersection made the regions, `"mesh"` where the meshes' did."""
    def fallback(self) -> str | None:
        """Why the exact intersection was not used, for the mesh method."""
    def volume(self) -> float: ...
    def uncertainty(self) -> float:
        """Zero for exact intersections; otherwise each triangle's area times its source face's mesh
        deviation, which is zero for flat faces.
        """
    def __repr__(self) -> str: ...

class Diff:
    """Where two parts differ and what they share, each as its solids, largest first."""
    def removed(self) -> list[DiffRegion]:
        """Inside the first part and outside the second."""
    def added(self) -> list[DiffRegion]:
        """Inside the second part and outside the first."""
    def common(self) -> list[DiffRegion]:
        """Inside both. With `removed` it makes up the first part, so the removed and added regions
        can be drawn on it.
        """
    def method(self) -> str:
        """`"exact"` where the kernel's Booleans made the regions, `"mesh"` where Booleans of the
        parts' meshes did.
        """
    def fallback(self) -> str | None:
        """Why the exact Booleans were not used, where `method="auto"` fell back to the meshes."""
    def face_matching_fallback(self) -> str | None: ...
    def chord(self) -> float:
        """The chord the regions were meshed at."""
    def deviation(self) -> float | None:
        """For the mesh Booleans, how far either part's mesh may be from its faces."""
    def ignored(self) -> int:
        """How many removed or added regions of the mesh Booleans were left out: those no deeper than
        `deviation()`, those of no volume, and pairs of a removed and an added region that fill the
        same space, with each mesh vertex within twice `deviation()` of the other's triangles.
        """
    def totals(self) -> DiffTotals:
        """The volumes of the added, removed and common regions in mm³, and added minus removed."""
    def is_same(self) -> bool:
        """Whether no region is in one part only, and none was left out as too shallow."""
    def summary(self) -> str:
        """How the difference was computed, each kind of region's count and total volume, then each
        region's summary, at most twenty of each kind.
        """
    def __repr__(self) -> str: ...

class DiffRegion:
    """One solid of a difference: a closed mesh in the parts' coordinates, with its measurements.
    Each call of `points` or `triangles` gives a new list.
    """
    def points(self) -> list[tuple[float, float, float]]:
        """In JavaScript, one flat array of x, y and z."""
    def triangles(self) -> list[list[int]]:
        """Three point indices each, anticlockwise from outside; in JavaScript, one flat array."""
    def volume(self) -> float: ...
    def centre(self) -> tuple[float, float, float]: ...
    def bounding_box(self) -> BoundingBox: ...
    def depth(self) -> float | None:
        """For a removed or added region of the mesh Booleans, the furthest the corners, side
        midpoints and centres of its triangles are from the other part's mesh.
        """
    def part(self) -> Part:
        """The region as a part: the exact solid where the exact Booleans made it, otherwise a part
        of mesh faces.
        """
    def sources(self) -> list[RegionFace]:
        """Each mesh-region face with its source faces, grouping faces of both parts on one surface.
        Empty for an exact region.
        """
    def summary(self) -> str:
        """The region's volume, depth, centre and box, in one line."""
    def __repr__(self) -> str: ...

class DiffTotals:
    """The volumes of a difference's regions in mm³."""
    def added(self) -> float: ...
    def removed(self) -> float: ...
    def common(self) -> float: ...
    def net(self) -> float:
        """Added minus removed."""

class Pieces:
    """Two parts as the solids of one part: the first less the second, what they share, and the
    second less the first, with the pairs of their faces that lie on each other.
    """
    def part(self) -> Part:
        """The part holding every piece as a solid of its own: a new fork on each call, to edit, whose
        entities the pieces' bodies and shared faces name until it is edited.
        """
    def pieces(self) -> list[Piece]:
        """Each piece in that order, the empty ones left out."""
    def shared(self) -> list[SharedFaces]:
        """The pairs of faces of different pieces on one surface, facing opposite ways, over the same
        area.
        """
    def sheets(self) -> list[Sheet]:
        """Where the other part holds only sheets, the parts of its sheets outside the part `pieces`
        was called on, as sheets of `part()`; otherwise none.
        """
    def __repr__(self) -> str: ...

class Imprinted:
    """What `imprint` made, as entities of the imprinted part."""
    def edges(self) -> EdgeList:
        """The edges along the other part's faces and edges."""
    def faces(self) -> FaceList:
        """The pieces of each face cut."""
    def marks(self) -> list[Mark]:
        """The marks made where a cut ends inside a face."""
    def __repr__(self) -> str: ...

class Piece:
    """One solid of `Pieces` and the parts it lies inside."""
    def body(self) -> Body: ...
    def in_target(self) -> bool:
        """Whether the piece lies inside the part `pieces` was called on."""
    def in_tool(self) -> bool:
        """Whether the piece lies inside the other part."""
    def __repr__(self) -> str: ...

class SharedFaces:
    """Two faces of two pieces that lie on each other, facing opposite ways."""
    def a(self) -> Face:
        """The face of the piece listed first."""
    def b(self) -> Face: ...
    def __repr__(self) -> str: ...

class RegionFace:
    """A face of a mesh region's part and the faces of the two parts it lies on."""
    def face(self) -> str: ...
    def sources(self, part: int) -> list[str]:
        """Source face ids in key order: the first operand's for 0, the second's for 1."""
    def __repr__(self) -> str: ...

class MeshIssue:
    """Something that keeps a mesh from being a closed surface, where it is, the faces whose
    triangles it is in, and the edge it is on where it is on one.
    """
    def kind(self) -> MeshIssueKind: ...
    def message(self) -> str: ...
    def position(self) -> tuple[float, float, float] | None: ...
    def faces(self) -> list[str]: ...
    def edges(self) -> list[str]: ...
    def __repr__(self) -> str: ...

class MeshIssueKind:
    """What kind of defect a `MeshIssue` is."""
    BadTriangle: ClassVar[MeshIssueKind]
    NotFinite: ClassVar[MeshIssueKind]
    Collapsed: ClassVar[MeshIssueKind]
    Side: ClassVar[MeshIssueKind]
    Fans: ClassVar[MeshIssueKind]
    FaceNotMeshed: ClassVar[MeshIssueKind]
    PointNotJoined: ClassVar[MeshIssueKind]
    SamePointInF32: ClassVar[MeshIssueKind]

class IssueKind:
    """What kind of disagreement an `Issue` is."""
    ShellContainment: ClassVar[IssueKind]
    MissingVertex: ClassVar[IssueKind]
    MissingEdge: ClassVar[IssueKind]
    MissingFace: ClassVar[IssueKind]
    EdgeRange: ClassVar[IssueKind]
    VertexOff: ClassVar[IssueKind]
    OpenLoop: ClassVar[IssueKind]
    EdgeIndex: ClassVar[IssueKind]
    EdgeUses: ClassVar[IssueKind]
    Flipped: ClassVar[IssueKind]
    MissingGeometry: ClassVar[IssueKind]
    CurveSupport: ClassVar[IssueKind]
    StaleHandle: ClassVar[IssueKind]
    CacheIndex: ClassVar[IssueKind]
    SheetShell: ClassVar[IssueKind]
    DisconnectedSheet: ClassVar[IssueKind]
    WireframeShell: ClassVar[IssueKind]
    Mark: ClassVar[IssueKind]

class Session:
    """The parts of the committed run of a script, and what is asked about them, in requests and
    replies of JSON.
    """
    def __init__(self) -> None: ...
    def start_run(self) -> Run:
        """A run that collects shown parts. Nothing it does changes the session."""
    def check_run(self, run: Run, renderer: Renderer, preview: bool = True, events: Callable[[str], object] | None = None) -> Reply:
        """Checks the run's parts: metrics, validation, STEP and, with `preview`, the preview. The
        session is unchanged. `events` is called with each phase's name as it starts.
        """
    def commit(self, run: Run) -> None:
        """Makes the run's parts the session's, leaving the run empty."""
    def restore(self, run: Run, events: Callable[[str], object] | None = None) -> Reply:
        """Makes the run's parts the session's if the run has parts."""
    def handle(self, request: str, renderer: Renderer, events: Callable[[str], object] | None = None) -> Reply:
        """Answers a request, as JSON with `method` and `params`: `inspect`, `features`, `validate`,
        `contacts`, `render`, `export` or `describe`.
        """
    def names(self) -> list[str]: ...
    def fork_part(self, name: str) -> Part:
        """A fork of the part shown as `name`: edits to it never change the session's part."""
    def extras(self, run: Run) -> Reply:
        """The names of the run's parts, and their transfer file, without checking them."""

class Run:
    """The parts one run of a script showed."""
    def __init__(self) -> None: ...
    def show(self, part: Part, name: str | None = None, colour: Sequence[float | None] | None = None, group: str | None = None, solids: int | None = None, faint: bool = False, hidden: bool = False, highlight: Sequence[str] | None = None, opaque: bool = False, sheets: int | None = None) -> None:
        """Marks a part as an output, with a name, a colour, a group to put it in when written
        together, and the numbers of solids and sheets it should have. Without a name it takes the
        part's own name, else `part`, `part_2` and so on. A part shown twice, or two parts with one
        name, is an error.
        """
    def set_display(self, display_json: str) -> None:
        """Sets the display options for this run from JSON. A later call replaces the earlier one."""
    def show_diff(self, diff: Diff, name: str | None = None) -> None:
        """Marks each region of a diff as an output, in red where removed, green where added and the
        usual colour where common, named `<name>/removed[0]` and so on. Without a name it is `diff`,
        `diff_2` and so on.
        """
    def show_clash(self, clash: Clash, name: str | None = None, colour: Sequence[float | None] | None = None) -> None:
        """Shows clash regions as `<name>[0]` and so on, grouped under `name`, defaulting to `clash`,
        `clash_2`, and so on. An empty clash shows no part.
        """
    def names(self) -> list[str]:
        """The names of the parts shown, in order."""
    def render(self, request: str, renderer: Renderer) -> Rendered:
        """Draws the shown parts from JSON. Without views, uses the display view, the section's two views,
        the sheet's four views, or iso.
        """
    def render_with_features(self, request: str, renderer: Renderer, holes: Hole | Sequence[Hole], walls: ThinWall | Sequence[ThinWall], order: str) -> Rendered:
        """Draws parts with local features. `order` is a JSON array of indices into holes followed by walls."""

class Rendered:
    """The images and information from a render request."""
    def views(self) -> list[RenderedView]: ...
    def sheet(self) -> bytes | None: ...
    def sheet_png(self) -> bytes:
        """Tiles the views as a PNG, or returns the sheet made during rendering."""
    def json(self) -> str:
        """The renderer, warnings, view labels and resolved render request as JSON."""

class RenderedView:
    """A named PNG image of one view."""
    def label(self) -> str: ...
    def png(self) -> bytes: ...

class Renderer:
    """What draws images of the session's parts."""
    @staticmethod
    def cpu() -> Renderer:
        """Draws on the CPU: shaded triangles and the parts' edges, without perspective."""
    @staticmethod
    def unavailable() -> Renderer:
        """Draws nothing: every image is reported unavailable."""
    def describe(self) -> str:
        """Which renderer this is, as JSON: `{"name": "golf_render"}`, or `{"name": "none"}` for
        `unavailable`.
        """

class Reply:
    """A reply: its JSON, `{"ok": ...}` or `{"error": ...}`, and the files it made, each named in the
    JSON.
    """
    def json(self) -> str: ...
    def outputs(self) -> list[Output]: ...
    def is_ok(self) -> bool: ...

class Output:
    """A file a reply made, and the name the reply's JSON gives it, such as `parts/plate.step`."""
    def name(self) -> str: ...
    def kind(self) -> str:
        """`step`, `stl`, `glb` or `png`."""
    def bytes(self) -> bytes: ...

def step_text(parts: Part | Sequence[Part]) -> str:
    """The parts as one STEP file's text, each at its own place, named by its name or else `part<i>`."""

def transfer_change(before: Part, after: Part, chord: float = 0.1, angle: float = 15.) -> bytes:
    """The delta between ordered part versions, or from a Boolean's exact left operand to its result."""

def apply_transfer_change(model: bytes, change: bytes) -> bytes:
    """A transfer file's bytes of a whole model with a change file applied."""

def import_stl(data: bytes, angle: float = 10.) -> Part:
    """A part of mesh faces from an STL file's bytes: triangles that meet at edges turning by less
    than `angle` degrees are one face.
    """

def diff(a: Part, b: Part, chord: float | None = None, angle: float = 15.0, method: str | None = None) -> Diff:
    """Where `b` differs from `a`, as `a.diff(b)` gives it."""

def trim_offsets(curves: SketchCurve | Sequence[SketchCurve], chains: Chain | Sequence[Chain], distance: float) -> list[SketchCurve]:
    """The parts of the curves at least `distance` from every curve of the chains: each curve is cut
    where it crosses itself or another and where it passes that distance from a chain, and the
    parts nearer a chain are left out. The curves are in the chains' plane's coordinates.
    """

def compare_assemblies_json(old: bytes, new: bytes, corrections: str | None = None, options: str | None = None) -> str:
    """The complete assembly comparison report as JSON, from the original STEP bytes."""

def import_stl_file(path: str, angle: float = 10.) -> Part:
    """`import_stl` of the file at the path."""

def record_operations() -> None:
    """Records calls on this thread that make a part or sketch or edit a part. Clears previous records."""

def take_operations() -> str:
    """The calls recorded since `record_operations`, as a JSON list of objects with `owner` (the class,
    or "" for a function), `name`, `args` (pairs of name and value), `file` and `line` of the
    Python code that called it, `millis`, `made` or `error`, and the parts it took (`inputs`) and
    made (`output`) as indexes into `recorded_parts`. Stops recording.
    """

def recorded_parts() -> list[Part]:
    """The parts that the operations `take_operations` gave last took and made, which their `inputs`
    and `output` index.
    """

# Copyright (C) 2026 Admix Pty. Ltd.
# SPDX-License-Identifier: MIT OR Apache-2.0

from pathlib import Path
from typing import Any

class Image:
    png: bytes
    views: list[str]
    renderer: dict[str, Any]
    warnings: list[str]
    resolved_render: dict[str, Any]
    def save(self, path: str | Path) -> Path: ...
    def _repr_png_(self) -> bytes: ...

def render(
    parts: Part | list[Part] | dict[str, Part] | Run,
    *,
    views: list[str | list[float]] | None = None,
    size: tuple[int, int] = (800, 600),
    sheet: bool | None = None,
    highlight: Sequence[str] = (),
    faint: Sequence[str] = (),
    hidden: Sequence[str] = (),
    opaque: Sequence[str] = (),
    frame: Sequence[str] | None = None,
    frame_box: Sequence[float] | None = None,
    show_hidden_edges: bool = False,
    section: Any = None,
    section_ghost: bool = False,
    show_features: Sequence[Hole | ThinWall] = (),
    renderer: Renderer | None = None,
    path: str | Path | None = None,
) -> Image:
    """Draw parts as a PNG.

    Leave sheet unset to tile multiple views; sheet=False accepts only one view.
    """
    ...

def default_renderer() -> Renderer: ...
def set_default_renderer(renderer: Renderer | None) -> None: ...
