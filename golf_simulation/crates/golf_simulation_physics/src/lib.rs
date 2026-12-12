/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! Assembly access checks and simulations of jointed mechanisms for golf parts, with the Rapier
//! physics engine.
//!
//! A [`Simulation`] holds named golf [`Part`](golf::modelling_api::Part)s, each [`Body::Fixed`]
//! or [`Body::Dynamic`] at a [`Location`](golf::modelling_api::Location), and [`Joint`]s between
//! them.
//!
//! - [`Simulation::check_assembly`] sweeps parts along ordered straight [`Insertion`] moves and
//!   gives an [`AssemblyReport`] with the first [`Obstruction`], if any.
//! - [`Simulation::drive_joint`] sets a joint's target with a [`Motor`], and
//!   [`Simulation::run_for`] simulates the mechanism and gives a [`MotionReport`] of part poses,
//!   joint positions and [`Collision`]s.
//! - Reports have `check_*` methods that return an [`Error`] naming the part or joint and what was
//!   measured.
//! - [`Simulation::motion_recording`] and [`Simulation::assembly_recording`] give JSON that
//!   Cinema JS plays back.
//! - [`robot::Robot`] places jointed parts without dynamics and bounds their speed, clearance,
//!   and displacement between states.
//!
//! No Rapier type is in the public API.
//!
//! # Units
//!
//! Lengths are in millimetres, angles in degrees, masses in kilograms and times in seconds.
//! Motor efforts are in N·m for hinges and N for sliders. Gravity is zero unless
//! [`Settings::gravity_mm_s2`] sets it.
//!
//! # Collision shapes
//!
//! Fixed parts collide with their CAD surface meshes, dynamic parts with a convex decomposition
//! that can lose small holes and gaps ([`CollisionShape`]). Assembly checks always use the CAD
//! surface meshes.
//!
//! # Examples
//!
//! A peg that a wall blocks part way along its move:
//!
//! ```
//! use golf::modelling_api::Location;
//! use golf::modelling_api::Part;
//! use golf_simulation_physics::Body;
//! use golf_simulation_physics::Insertion;
//! use golf_simulation_physics::Simulation;
//!
//! let peg = Part::cuboid(2., 2., 10., None)?;
//! let wall = Part::cuboid(1., 20., 20., None)?;
//! let mut simulation = Simulation::default();
//! simulation.add_part("peg", &peg, Body::Fixed, Location::translation(-20., 0., 0.)?)?;
//! simulation.add_part("wall", &wall, Body::Fixed, Location::IDENTITY)?;
//! let report = simulation.check_assembly(&[Insertion {
//!     part: "peg".into(),
//!     displacement_mm: [40., 0., 0.],
//!     clearance_mm: 0.1,
//! }])?;
//! assert_eq!(report.completed_steps, 0);
//! assert_eq!(report.obstruction.as_ref().map(|hit| hit.obstacle.as_str()), Some("wall"));
//! assert!(report.check_clear().is_err());
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```

#![forbid(unsafe_code)]
#![deny(missing_docs)]

mod assembly;
mod geometry;
mod motion;
mod recording;
pub mod robot;
mod simulation;

pub use assembly::AssemblyFrame;
pub use assembly::AssemblyReport;
pub use assembly::Insertion;
pub use assembly::Obstruction;
pub use geometry::CollisionShape;
pub use motion::Collision;
pub use motion::Frame;
pub use motion::JointPosition;
pub use motion::MotionReport;
pub use motion::PartPose;
pub use simulation::Body;
pub use simulation::Joint;
pub use simulation::JointKind;
pub use simulation::Motor;
pub use simulation::Settings;
pub use simulation::Simulation;

/// Why a [`Simulation`] operation or a report check fails.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// A recording cannot be written as JSON.
    #[error(transparent)]
    Recording(#[from] serde_json::Error),
    /// An argument or setting is out of range; the text names it, such as "mass_kg".
    #[error("invalid {0}")]
    Invalid(&'static str),
    /// A part or joint name is already used.
    #[error("duplicate name: {0}")]
    DuplicateName(String),
    /// No part has this name.
    #[error("unknown part: {0}")]
    UnknownPart(String),
    /// No joint has this name.
    #[error("unknown joint: {0}")]
    UnknownJoint(String),
    /// golf cannot mesh a part, export it for a recording, or turn a pose into a
    /// [`Location`](golf::modelling_api::Location).
    #[error(transparent)]
    Meshing(#[from] golf::modelling_api::ModelError),
    /// A part's mesh does not give a solid collision shape: it is empty, not finite, or has no
    /// volume.
    #[error("could not construct a solid collision shape")]
    CollisionShape,
    /// The collision library cannot compare these two shapes.
    #[error("collision query is unsupported for these shapes")]
    UnsupportedQuery,
    /// A sweep of an assembly move did not converge, so the check has no answer.
    #[error("collision query did not converge")]
    InconclusiveQuery,
    /// The simulation gave a pose, velocity or joint value that is not finite.
    #[error("simulation produced a non-finite state")]
    NonFiniteState,
    /// An internal object of the simulation is missing. This is a bug in this crate.
    #[error("internal simulation handle is missing")]
    MissingHandle,
    /// [`MotionReport::check_no_collisions`] found a collision; this is the first one.
    #[error("{first} collided with {second} at {time_seconds} seconds")]
    Collision {
        /// One part's name.
        first: String,
        /// The other part's name.
        second: String,
        /// When the parts collided, in seconds.
        time_seconds: f64,
    },
    /// [`MotionReport::check_joint_position`] found the joint's final position outside the
    /// tolerance.
    #[error("joint {name} reached {actual}, expected {target} within {tolerance}")]
    TargetNotReached {
        /// The joint's name.
        name: String,
        /// The final position, in degrees or millimetres.
        actual: f64,
        /// The position asked for.
        target: f64,
        /// The tolerance asked for.
        tolerance: f64,
    },
    /// [`AssemblyReport::check_clear`] found an obstruction.
    #[error("assembly step {step}: {part} is blocked by {obstacle} at path fraction {fraction}")]
    AssemblyBlocked {
        /// The index of the blocked move, from 0.
        step: usize,
        /// The moving part.
        part: String,
        /// The part that blocks it.
        obstacle: String,
        /// How far along the move the part got, from 0 to 1.
        fraction: f64,
    },
}

/// [`std::result::Result`] with this crate's [`Error`].
pub type Result<T> = std::result::Result<T, Error>;

const METRES_PER_MM: f64 = 0.001;
