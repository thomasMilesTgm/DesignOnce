/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! Parts: the boundary representation of solids, sheets and wires, and the operations that
//! build and edit them.
//!
//! A [`Part`] holds records, and an [`Operation`] makes a new version of a part from them. The
//! records' types, and the queries that read them, are in the [`geometry`](crate::geometry)
//! module. [`editing`] shows how to write an operation, and [`Assembly`] places parts in a tree.
//!
//! # Terms
//!
//! - A **record** is one entry of a part: a vertex, curve, surface, edge, face, shell, body,
//!   sheet or wireframe. A record never changes; an edit replaces it with a new one.
//! - A **key**, such as a [`FaceKey`], names one record in a part. It holds a slot index and a
//!   version, so a key to a removed record does not find the record that later takes its slot.
//! - A [`Vertex`] is a point. An [`Edge`] is a range of a curve between two vertices.
//! - A [`Face`] is the area of a surface inside its loops. Each loop is a list of [`Coedge`]s: a
//!   coedge is one use of an edge by a loop, with the direction the loop runs along it.
//! - A [`Shell`] is a set of faces joined at their edges, or a wire of edges, or one vertex.
//! - A [`Body`] is a solid: the space inside one closed shell and outside its void shells. A
//!   [`Sheet`] is one shell of faces with no inside, and a [`Wireframe`] one wire or point shell.
//!   An [`Owner`] is any of the three, and every shell has exactly one.
//! - A record's **tolerance**, in millimetres, is how far its geometry may be from where it should
//!   be. A record built exactly has [`BASE_TOLERANCE`].
//! - A **version** is one state of a part, named by its [`PartKey`]. An edit makes a new version
//!   and keeps the old one readable through a [`Part::snapshot`]. A part's **history** is the
//!   versions its edits make, one after another. A **fork** is a copy from [`Part::fork`] that
//!   can be edited separately, with a new history.

#[doc = include_str!("editing.md")]
pub mod editing {}

mod assembly;
mod cache;
pub use cache::Kept;
pub(crate) use cache::KeptSlot;
pub use cache::MeshEntry;
pub use cache::PartCacheSnapshot;
mod checked;
mod context;
mod facets;
mod input;
mod levels;
mod measure;
mod placed_body;
pub use placed_body::AssemblyError;
pub use placed_body::AssemblyNode;
pub use placed_body::BodyInstance;
pub use placed_body::Child;
pub use placed_body::LeafKey;
pub use placed_body::LeafStep;
pub use placed_body::NodeKey;
pub use placed_body::PlacedBody;
pub use placed_body::Placement;
mod reason;
mod validate;
pub use assembly::Assembly;
pub use checked::Batch;
pub use checked::BatchEntity;
pub use checked::BatchOwner;
pub use checked::BatchRef;
pub use checked::BatchResult;
pub use checked::BodyFrame;
pub use checked::BodySources;
pub use checked::ChangeMap;
pub use checked::CommittedPart;
pub use checked::DroppedMarks;
pub use checked::EdgeJoin;
pub use checked::EdgeSplit;
pub use checked::EntityIdentity;
pub use checked::EntityIdentity as Source;
pub use checked::FaceMerge;
pub use checked::FaceSplit;
pub use checked::MarkContact;
pub use checked::MarkMeet;
pub use checked::Members;
pub use checked::Operation;
pub use checked::OperationError;
pub use checked::OperationReport;
pub use checked::OperationReport as OperationRecord;
pub use checked::Part;
pub use checked::PartKey;
pub use checked::PartView;
pub use checked::PlacedPart;
pub use checked::ShellInput;
pub use checked::SourceEntity;
pub use checked::Successors;
pub use checked::Supports;
pub use checked::ToleranceEvent;
pub use checked::ToleranceEvent as ToleranceChange;
pub use checked::ValidationWarning;
pub use facets::from_facet_surface;
pub use facets::from_facets;
pub use input::check_input_frame;
pub use input::check_loop;
pub use input::check_tolerance;
pub use input::check_vertex;
pub use levels::Level;
pub use measure::MassProperties;
pub use reason::Reason;
pub use validate::Issue;

pub use crate::geometry::BASE_TOLERANCE;
pub use crate::geometry::Body;
pub use crate::geometry::BodyKey;
pub use crate::geometry::Coedge;
pub use crate::geometry::Colour;
pub use crate::geometry::Edge;
pub use crate::geometry::EdgeKey;
pub use crate::geometry::Entity;
pub use crate::geometry::Face;
pub use crate::geometry::FaceDomain;
pub use crate::geometry::FaceKey;
pub use crate::geometry::FacetDomain;
pub use crate::geometry::Mark;
pub use crate::geometry::Owner;
pub use crate::geometry::ParametricDomain;
pub use crate::geometry::Sheet;
pub use crate::geometry::SheetKey;
pub use crate::geometry::Shell;
pub use crate::geometry::ShellContents;
pub use crate::geometry::ShellKey;
pub use crate::geometry::ShellKind;
pub use crate::geometry::ShellRecords;
pub use crate::geometry::Vertex;
pub use crate::geometry::VertexKey;
pub use crate::geometry::Wireframe;
pub use crate::geometry::WireframeKey;
pub use crate::geometry::edge_id;
pub use crate::geometry::edge_key;
pub use crate::geometry::vertex_id;
pub use crate::geometry::vertex_key;

/// Why a record given to a part, or a change to one, is not valid.
#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum PartError {
    /// The record's geometry could not be built or evaluated.
    #[error(transparent)]
    Geometry(#[from] crate::geometry::GeometryError),
    /// A face loop's coedges do not join end to end.
    #[error("loop {loop} does not continue after coedge {after}")]
    Unjoined {
        /// The index of the loop among the face's loops.
        r#loop: usize,
        /// The index of the coedge in the loop that the next one does not start from.
        after: usize,
    },
    /// A face loop has no coedges.
    #[error("loop {loop} has no coedges")]
    EmptyLoop {
        /// The index of the loop among the face's loops.
        r#loop: usize,
    },
    /// The face has no loop at the given index.
    #[error("the face has no loop {0}")]
    NoLoop(usize),
    /// A point at which to split an edge is not strictly inside the edge's range.
    #[error("{at} is not strictly inside the edge's range {from}..{to}")]
    SplitPoint {
        /// The curve parameter of the split point.
        at: f64,
        /// The curve parameter at the start of the edge.
        from: f64,
        /// The curve parameter at the end of the edge.
        to: f64,
    },
    /// The mesh given to [`from_facets`] is not a valid mesh.
    #[error(transparent)]
    Facet(#[from] golf_facets::FacetError),
    /// The mesh given to [`from_facets`] cannot be grouped into faces, shells and bodies, for the
    /// reason given.
    #[error("mesh faces: {0}")]
    Facets(&'static str),
    /// Two faces to merge are the same face, or are not on one placed surface with the same
    /// sense.
    #[error("faces {0:?} and {1:?} are not on one surface with one sense")]
    Unmergeable(FaceKey, FaceKey),
    /// Two edges to join do not meet at a vertex only they use, or do not bound the same faces.
    #[error("edges {0:?} and {1:?} do not meet at a vertex only they use, bounding the same faces")]
    Unjoinable(EdgeKey, EdgeKey),
    /// A tolerance is negative, infinite or NaN.
    #[error("{0} is not a tolerance")]
    Tolerance(f64),
    /// Two faces to merge share no edge.
    #[error("faces {0:?} and {1:?} share no edge")]
    Apart(FaceKey, FaceKey),
    /// Points of an edge could not be projected onto its face's surface, so the gap between them
    /// could not be measured.
    #[error("{points} points of edge {edge:?} could not be projected onto the face's surface")]
    Unprojected {
        /// The edge.
        edge: EdgeKey,
        /// How many of its points failed to project.
        points: usize,
    },
}
