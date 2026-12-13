/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use golf_bind_macro::class;
#[cfg(any(feature = "python", feature = "js"))]
use golf_simulation::physics::robot as sim;

#[cfg(any(feature = "python", feature = "js"))]
use crate::api;

#[cfg(any(feature = "python", feature = "js"))]
mod types {
    use std::sync::Arc;

    use super::*;

    pub type Robot = Arc<sim::Robot>;
    pub use sim::RobotJoint;

    #[derive(Clone)]
    pub struct RobotLink {
        pub name: String,
        pub parent: Option<usize>,
    }

    pub struct RobotPose {
        pub robot: Robot,
        pub state: sim::OwnedRobotState,
        pub positions: Vec<f64>,
        pub valid: bool,
        #[cfg(feature = "js")]
        pub output: Option<js_sys::Float64Array>,
    }

    impl RobotPose {
        pub fn update(&mut self, base: &[f64]) -> api::Result<()> {
            self.valid = false;
            let [x, y, z, yaw] = *base else {
                return Err(crate::__convert::invalid(
                    "RobotPose.update",
                    "base requires [x, y, z, yaw] in mm and degrees",
                ));
            };
            let base =
                (api::Location::translation(x, y, z)? * api::Location::rotation(0., 0., yaw)?)?;
            self.state
                .update(&self.robot, &self.positions, base)
                .map_err(|e| {
                    let name = e
                        .link
                        .and_then(|i| self.robot.links().get(i))
                        .map_or("robot", |link| link.name());
                    crate::__convert::invalid("RobotPose.update", format!("{name}: {}", e.reason))
                })?;
            self.valid = true;
            Ok(())
        }

        pub fn placements(&self) -> api::Result<&[f64]> {
            if !self.valid {
                return Err(crate::__convert::invalid(
                    "RobotPose.placements",
                    "pose requires a successful update",
                ));
            }
            self.state
                .packed_placements()
                .map(<[_]>::as_flattened)
                .map_err(|e| crate::__convert::invalid("RobotPose.placements", e.to_string()))
        }
    }
}

#[cfg(any(feature = "python", feature = "js"))]
fn error(operation: &'static str, error: sim::RobotError) -> api::ModelError {
    let kind = match &error {
        sim::RobotError::Geometry { source, .. } => source.kind,
        sim::RobotError::Io { .. } => api::ErrorKind::Io,
        _ => api::ErrorKind::InvalidArgument,
    };
    api::ModelError::new(kind, operation, error.to_string())
}

#[class(wraps = types::Robot)]
impl Robot {
    /// Imports URDF synchronously; mesh names match the filename attributes exactly.
    fn from_urdf(
        xml: String,
        mesh_names: Vec<String>,
        mesh_bytes: Vec<Vec<u8>>,
    ) -> api::Result<types::Robot> {
        if mesh_names.len() != mesh_bytes.len() {
            return Err(crate::__convert::invalid(
                "Robot.from_urdf",
                "mesh names and bytes must have equal lengths",
            ));
        }
        let mut meshes = std::collections::HashMap::new();
        for (name, bytes) in mesh_names.into_iter().zip(mesh_bytes) {
            if meshes.insert(name.clone(), bytes).is_some() {
                return Err(crate::__convert::invalid(
                    "Robot.from_urdf",
                    format!("duplicate mesh name {name}"),
                ));
            }
        }
        sim::Robot::from_urdf(&xml, |name| {
            meshes.get(name).cloned().ok_or_else(|| {
                std::io::Error::new(std::io::ErrorKind::NotFound, format!("missing mesh {name}"))
            })
        })
        .map(std::sync::Arc::new)
        .map_err(|e| error("Robot.from_urdf", e))
    }

    /// Link order is shared by parent indices, assembly part indices and pose matrices.
    fn links(&self) -> Vec<types::RobotLink> {
        self.links()
            .iter()
            .map(|link| types::RobotLink {
                name: link.name().into(),
                parent: link.parent(),
            })
            .collect()
    }

    /// Independent joints in position order; fixed and mimic joints consume no positions.
    fn joints(&self) -> Vec<types::RobotJoint> {
        let mut joints = self
            .links()
            .iter()
            .filter_map(|link| Some((link.position_index()?, link.joint()?.clone())))
            .collect::<Vec<_>>();
        joints.sort_by_key(|(index, _)| *index);
        joints.into_iter().map(|(_, joint)| joint).collect()
    }

    /// Assembly transfer bytes at zero positions, with chord in mm and angle in degrees.
    fn visual_assembly(&self, chord: f64, angle: f64) -> api::Result<Vec<u8>> {
        self.export_transfer(sim::RobotGeometry::Visual, chord, angle)
            .map_err(|e| error("Robot.visual_assembly", e))
    }

    /// Collision geometry as assembly transfer bytes; tolerances use mm and degrees.
    fn collision_assembly(&self, chord: f64, angle: f64) -> api::Result<Vec<u8>> {
        self.export_transfer(sim::RobotGeometry::Collision, chord, angle)
            .map_err(|e| error("Robot.collision_assembly", e))
    }

    /// Creates independent pose storage at zero positions, retaining the robot until freed.
    fn pose(&self) -> api::Result<types::RobotPose> {
        let positions = vec![0.; self.joint_count()];
        let state = self
            .owned_state(&positions, api::Location::IDENTITY)
            .map_err(|e| error("Robot.pose", e))?;
        Ok(types::RobotPose {
            robot: self.clone(),
            state,
            positions,
            valid: true,
            #[cfg(feature = "js")]
            output: None,
        })
    }
}

#[class(wraps = types::RobotLink)]
impl RobotLink {
    fn name(&self) -> String {
        self.name.clone()
    }
    /// Parent index in links(), or no parent for the root.
    fn parent(&self) -> Option<usize> {
        self.parent
    }
}

#[class(wraps = types::RobotJoint)]
impl RobotJoint {
    fn name(&self) -> String {
        self.name.clone()
    }
    /// Revolute positions use degrees; prismatic positions use mm.
    fn kind(&self) -> String {
        match self.kind {
            sim::RobotJointKind::Fixed => "fixed",
            sim::RobotJointKind::Revolute => "revolute",
            sim::RobotJointKind::Prismatic => "prismatic",
        }
        .into()
    }
    /// Inclusive position limits in degrees or mm, according to kind().
    fn limits(&self) -> [f64; 2] {
        self.limits
    }
}

#[class(wraps = types::RobotPose, mutable, unsendable)]
impl RobotPose {
    /// Updates reusable storage; base is [x, y, z, yaw] in mm and degrees.
    #[bind(js_only)]
    fn update(
        &mut self,
        positions: js_sys::Float64Array,
        base: js_sys::Float64Array,
    ) -> api::Result<()> {
        self.valid = false;
        if positions.length() as usize != self.positions.len() || base.length() != 4 {
            return Err(crate::__convert::invalid(
                "RobotPose.update",
                "expected one position per independent joint and four base values",
            ));
        }
        self.positions
            .iter_mut()
            .enumerate()
            .for_each(|(i, p)| *p = positions.get_index(i as u32));
        let base = std::array::from_fn::<_, 4, _>(|i| base.get_index(i as u32));
        self.update(&base)
    }

    #[bind(python_only)]
    fn update(&mut self, positions: Vec<f64>, base: Vec<f64>) -> api::Result<()> {
        self.valid = false;
        if positions.len() != self.positions.len() {
            return Err(crate::__convert::invalid(
                "RobotPose.update",
                "expected one position per independent joint",
            ));
        }
        self.positions.copy_from_slice(&positions);
        self.update(&base)
    }

    /// Returns the same JS-owned array on every call; successful calls overwrite its values.
    #[bind(js_only)]
    fn placements(&mut self) -> api::Result<js_sys::Float64Array> {
        let matrices = self.placements()?;
        let output = self
            .output
            .clone()
            .unwrap_or_else(|| js_sys::Float64Array::new_with_length(matrices.len() as u32));
        if output.length() as usize != matrices.len() {
            return Err(crate::__convert::invalid(
                "RobotPose.placements",
                "placement array was detached or resized",
            ));
        }
        matrices
            .iter()
            .enumerate()
            .for_each(|(i, value)| output.set_index(i as u32, *value));
        self.output = Some(output.clone());
        Ok(output)
    }

    /// Packed column-major world matrices in link order, with translations in mm.
    #[bind(python_only)]
    fn placements(&self) -> api::Result<Vec<f64>> {
        Ok(self.placements()?.to_vec())
    }
}
