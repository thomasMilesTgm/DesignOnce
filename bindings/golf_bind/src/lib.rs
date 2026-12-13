/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! The classes and functions golf's Python and JavaScript bindings offer, each described once
//! against golf's own API. `golf_bind_macro` writes from them `py` (feature `python`) and `js`
//! (feature `js`), which `golf_py` and `golf_js` export. See README.md.

// Built with neither feature, only for the stubs, the descriptions' imports and helpers go unused.
#![cfg_attr(
    not(any(feature = "python", feature = "js")),
    allow(unused_imports, dead_code)
)]

#[doc(hidden)]
pub mod __convert;
#[cfg(feature = "js")]
#[doc(hidden)]
pub mod __js;
#[cfg(any(feature = "python", feature = "js"))]
#[doc(hidden)]
pub mod __operations;
#[cfg(feature = "python")]
#[doc(hidden)]
pub mod __py;

mod api;
mod assembly_compare;
mod features;
mod features_extra;
mod files;
mod inspection;
mod part;
mod path;
mod placement;
mod recording;
mod results;
mod robot;
mod session;
mod simulation;
mod sketch;
mod system;
mod topology;

pub use topology::Selector;

golf_bind_macro::module! {
    classes: [
        robot::Robot,
        robot::RobotLink,
        robot::RobotJoint,
        robot::RobotPose,
        #[python_only]
        simulation::SimulationSettings,
        #[python_only]
        simulation::SimulationBody,
        #[python_only]
        simulation::SimulationJoint,
        #[python_only]
        simulation::SimulationMotor,
        #[python_only]
        simulation::SimulationInsertion,
        #[python_only]
        simulation::Simulation,
        #[python_only]
        simulation::MotionReport,
        #[python_only]
        simulation::AssemblyReport,
        #[python_only]
        simulation::MotionFrame,
        #[python_only]
        simulation::AssemblyFrame,
        #[python_only]
        simulation::PartPose,
        #[python_only]
        simulation::JointPosition,
        #[python_only]
        simulation::SimulationCollision,
        #[python_only]
        simulation::AssemblyObstruction,
        #[python_only]
        system::SystemModel,
        #[python_only]
        system::SystemRun,

        placement::Location,
        placement::Axis,
        placement::Plane,
        placement::Align,
        sketch::SketchCurve,
        sketch::Sketch,
        sketch::Chain,
        sketch::ChainOffset,
        sketch::Corners,
        sketch::OutlineSide,
        path::Path,
        path::PathLoop,
        path::PathSplineBuilder,
        path::EndCondition,
        part::Tolerance,
        path::Spacing,
        path::Knots,
        part::Part,
        part::Keep,
        part::Combine,
        part::FilletSide,
        part::FilletSection,
        part::FilletArc,
        features::Features,
        features::Hole,
        features::HoleStep,
        features::ThinWall,
        topology::SurfaceKind,
        topology::CurveKind,
        topology::Curvature,
        topology::Body,
        topology::Sheet,
        topology::Wireframe,
        topology::Face,
        topology::Edge,
        topology::Vertex,
        topology::Mark,
        topology::Filter,
        topology::SortBy,
        topology::FaceList,
        topology::EdgeList,
        topology::VertexList,
        inspection::Inspection,
        inspection::InspectionReport,
        inspection::InspectionItem,
        inspection::InspectionPair,
        inspection::InspectionMeasurement,
        inspection::InspectionWitness,
        inspection::InspectionDiagnostic,
        inspection::InspectionStatus,
        inspection::InspectionField,
        inspection::InspectionShapeKind,
        inspection::InspectionDiagnosticKind,
        features_extra::Thread,
        features_extra::Pocket,
        features_extra::SharpCorner,
        features_extra::FeatureFaces,
        features_extra::FeatureDiagnostic,
        features_extra::FeatureStage,
        results::BoundingBox,
        results::CurveMoments,
        results::Distance,
        results::FaceMatch,
        results::FaceChange,
        results::Issue,
        results::Record,
        results::RecordSource,
        results::Mesh,
        results::Clash,
        results::Diff,
        results::DiffRegion,
        results::DiffTotals,
        results::Pieces,
        results::Imprinted,
        results::Piece,
        results::SharedFaces,
        results::RegionFace,
        results::MeshIssue,
        results::MeshIssueKind,
        results::IssueKind,
        #[js_only]
        results::StepImport,
        #[js_only]
        results::TransferImport,
        #[js_only]
        files::Group,
        session::Session,
        session::Run,
        #[python_only]
        session::Rendered,
        #[python_only]
        session::RenderedView,
        #[python_only]
        session::Renderer,
        session::Reply,
        session::Output,
    ],
    functions: [
        files::step_text,
        files::transfer_change,
        files::apply_transfer_change,
        files::import_stl,
        results::diff,
        sketch::trim_offsets,
    ],
    js_only: [files::import_transfer, files::import_step, files::export_step, files::export_group, files::export_transfer],
    python_only: [
        assembly_compare::compare_assemblies_json,
        files::import_stl_file,
        recording::record_operations,
        recording::take_operations,
        recording::recorded_parts,
    ],
}

/// The start of `golf_py.pyi`, before the classes.
pub const PY_STUB_HEADER: &str = r#"# Copyright (C) 2026 Admix Pty. Ltd.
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

"#;
