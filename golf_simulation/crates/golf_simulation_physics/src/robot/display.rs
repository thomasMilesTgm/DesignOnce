/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use std::sync::Arc;

use golf::modelling_api::AssemblyModel;
use golf::modelling_api::ErrorKind;
use golf::modelling_api::Location;
use golf::modelling_api::ModelError;
use golf::modelling_api::Part;
use golf::spaces::Isometry3;
use golf::transfer::AssemblyDefinition;
use golf::transfer::AssemblyLayout;
use golf::transfer::Definition;
use golf::transfer::PlacementRecord;
use golf::transfer::geometry::Transform;

use super::Robot;
use super::RobotError;
use super::RobotLink;

/// The geometry included in a robot display or assembly.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RobotGeometry {
    /// URDF visuals, or collision geometry when no visual is supplied.
    Visual,
    /// The collision-first geometry used by robot queries.
    Collision,
}

impl RobotLink {
    /// One named part containing the link's geometry in millimetres, in its local frame.
    /// Overlapping bodies and sheets remain separate; frame-only links produce an empty part.
    ///
    /// # Errors
    /// [`RobotError::Geometry`] if golf cannot copy the link's geometry.
    pub fn display_part(&self, geometry: RobotGeometry) -> Result<Part, RobotError> {
        let parts = match geometry {
            RobotGeometry::Visual => self.visual_parts(),
            RobotGeometry::Collision => self.parts(),
        };
        let operands = parts
            .iter()
            .map(|p| (p.part(), Isometry3::IDENTITY))
            .collect::<Vec<_>>();
        let combined = golf::ops::combined_in_frames(&operands, None, Some(self.name()))
            .map_err(|e| RobotError::Geometry {
                name: self.name().into(),
                source: ModelError::new(ErrorKind::Failed, "robot display part", e.to_string()),
            })?
            .0;
        Part::from_part(combined).map_err(|source| RobotError::Geometry {
            name: self.name().into(),
            source,
        })
    }
}

impl Robot {
    /// One named part occurrence per link at zero independent joint positions, including mimic offsets.
    /// Assembly definitions follow the kinematic tree; each contains its link part and child assemblies.
    ///
    /// # Errors
    /// [`RobotError::Query`] if zero positions are outside joint limits;
    /// [`RobotError::Geometry`] if geometry cannot be copied.
    pub fn assembly(&self, geometry: RobotGeometry) -> Result<AssemblyModel, RobotError> {
        let state = self.state(&vec![0.; self.joint_count()], Location::IDENTITY)?;
        let placements = state.placements()?;
        let parts = self
            .links()
            .iter()
            .map(|link| link.display_part(geometry).map(Arc::new))
            .collect::<Result<Vec<_>, _>>()?;
        let mut layout = AssemblyLayout {
            assemblies: self
                .links()
                .iter()
                .enumerate()
                .map(|(index, link)| AssemblyDefinition {
                    name: link.name().into(),
                    children: vec![PlacementRecord {
                        target: Definition::Part(index),
                        location: Transform::default(),
                        name: Some(link.name().into()),
                        colour: None,
                    }],
                })
                .collect(),
            roots: Vec::new(),
        };
        for (index, link) in self.links().iter().enumerate() {
            let location = match link.parent() {
                Some(parent) => placements[parent]
                    .inverse()
                    .and_then(|inverse| inverse * placements[index]),
                None => Ok(placements[index]),
            }
            .map_err(|source| RobotError::Geometry {
                name: link.name().into(),
                source,
            })?;
            let occurrence = PlacementRecord {
                target: Definition::Assembly(index),
                location: Transform::from_kernel(location.pose()),
                name: Some(link.name().into()),
                colour: None,
            };
            match link.parent() {
                Some(parent) => layout.assemblies[parent].children.push(occurrence),
                None => layout.roots.push(occurrence),
            }
        }
        Ok(AssemblyModel { parts, layout })
    }

    /// Exports the zero-pose assembly with chord tolerance in millimetres and angle tolerance in degrees.
    ///
    /// # Errors
    /// The errors of [`assembly`](Self::assembly); [`RobotError::Geometry`] if tessellation or
    /// serialization fails.
    pub fn export_transfer(
        &self,
        geometry: RobotGeometry,
        chord: f64,
        angle: f64,
    ) -> Result<Vec<u8>, RobotError> {
        self.assembly(geometry)?
            .export_transfer(chord, angle, false)
            .map_err(|source| RobotError::Geometry {
                name: "robot assembly".into(),
                source,
            })
    }
}
