/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! Kinematic trees of CAD parts, with conservative motion and separation queries.

mod display;
mod urdf;

pub use display::RobotGeometry;

/// One complete turn in degrees.
const DEGREES_PER_TURN: f64 = 360.;

use golf::modelling_api::Location;
use golf::modelling_api::ModelError;
use golf::modelling_api::Part;
use golf::spaces::Vector3;
use golf::spaces::rounding;

/// A robot input or geometry operation that could not be accepted.
#[derive(Debug, thiserror::Error)]
pub enum RobotError {
    /// A state could not be initialized with the supplied positions.
    #[error(transparent)]
    Query(#[from] RobotQueryError),
    /// A named link, joint, or query has an invalid input.
    #[error("{name}: {reason}")]
    Invalid {
        /// The link, joint, or query name.
        name: String,
        /// The input requirement that was not met.
        reason: &'static str,
    },
    /// A visual references a material that has not been defined.
    #[error("link {link}: material {material} undefined")]
    UndefinedMaterial {
        /// The link name.
        link: String,
        /// The unresolved material name.
        material: String,
    },
    /// Golf could not construct or place a named link's geometry.
    #[error("link {name}: {source}")]
    Geometry {
        /// The link name.
        name: String,
        /// The underlying golf error.
        source: ModelError,
    },
    /// A URDF or mesh file could not be read.
    #[error("{name}: {source}")]
    Io {
        /// The link or file name.
        name: String,
        /// The file error.
        source: std::io::Error,
    },
    /// The URDF is not well-formed XML.
    #[error(transparent)]
    Xml(#[from] roxmltree::Error),
}

impl RobotError {
    fn invalid(name: &str, reason: &'static str) -> Self {
        Self::Invalid {
            name: name.into(),
            reason,
        }
    }
}

/// An allocation-free query failure. Resolve names through the affected robot's links outside the query.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
#[error("robot {robot}, link {link:?}: {reason}")]
pub struct RobotQueryError {
    /// Zero for the receiver, one for the other state in a two-state query.
    pub robot: usize,
    /// Link index, also identifying its connecting joint; `None` for a whole-query failure.
    pub link: Option<usize>,
    /// The input requirement or arithmetic operation that failed.
    pub reason: &'static str,
}

/// How a child link moves in its joint frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RobotJointKind {
    /// The child keeps its joint origin placement.
    Fixed,
    /// Rotation about the axis, with positions and rates in degrees and degrees per second.
    Revolute,
    /// Translation along the axis, with positions and rates in millimetres and millimetres per
    /// second.
    Prismatic,
}

/// A child's zero placement and permitted motion relative to its parent.
#[derive(Clone, Debug)]
pub struct RobotJoint {
    /// Unique within the robot.
    pub name: String,
    /// The joint frame in its parent link, in millimetres.
    pub origin: Location,
    /// The permitted motion.
    pub kind: RobotJointKind,
    /// A nonzero direction in the joint frame; construction normalizes it. Fixed joints ignore this
    /// field.
    pub axis: [f64; 3],
    /// Inclusive limits, in degrees or millimetres. Fixed joints require `[0, 0]`.
    pub limits: [f64; 2],
    /// Nonnegative finite rate, in degrees/s or mm/s. Fixed joints require zero.
    /// Mimic bounds use the target rate and multiplier instead of this metadata.
    pub speed_limit: f64,
}

/// A dependent joint's position equals `multiplier * target_position + offset`.
#[derive(Clone, Copy, Debug)]
pub struct RobotMimic {
    /// Link index whose joint supplies the target position.
    pub target: usize,
    /// Multiplier in the dependent joint's units per target joint unit.
    pub multiplier: f64,
    /// Offset in degrees or millimetres, according to the dependent joint kind.
    pub offset: f64,
}

/// One link's geometry and connection in a robot tree.
pub struct RobotLink {
    name: String,
    parts: Vec<Part>,
    visuals: Option<Vec<Part>>,
    parent: Option<usize>,
    joint: Option<RobotJoint>,
    position_index: Option<usize>,
    mimic: Option<RobotMimic>,
    mimic_rounding: [f64; 2],
    vertices: Vec<Vector3>,
    capsule: Option<Capsule>,
    reach_mm: f64,
    geometry_rounding_mm: f64,
}

impl RobotLink {
    /// The link's unique name.
    pub fn name(&self) -> &str {
        &self.name
    }
    /// CAD parts expressed in the link frame, in millimetres.
    pub fn parts(&self) -> &[Part] {
        &self.parts
    }
    /// Visual CAD geometry in the link frame, with collision geometry when visuals are absent.
    pub fn visual_parts(&self) -> &[Part] {
        self.visuals.as_deref().unwrap_or(&self.parts)
    }

    /// The parent link index, or `None` for the base.
    pub fn parent(&self) -> Option<usize> {
        self.parent
    }
    /// The connecting joint, or `None` for the base.
    pub fn joint(&self) -> Option<&RobotJoint> {
        self.joint.as_ref()
    }
    /// The independent joint's position index; fixed and mimic joints and the base have none.
    pub fn position_index(&self) -> Option<usize> {
        self.position_index
    }

    /// The dependent position relationship, when this link has a mimic joint.
    pub fn mimic(&self) -> Option<RobotMimic> {
        self.mimic
    }

    /// An upper bound on distance from the link origin to its geometry, in millimetres.
    pub fn reach_mm(&self) -> f64 {
        self.reach_mm
    }

    fn new(name: &str, parts: Vec<Part>) -> Result<Self, RobotError> {
        if name.is_empty() {
            return Err(RobotError::invalid(name, "empty link name"));
        }
        let mut vertices = Vec::new();
        let mut geometry_rounding_mm: f64 = 0.;
        for part in &parts {
            if part.part().wireframes().next().is_some() {
                return Err(RobotError::invalid(
                    name,
                    "robot parts must contain only faces",
                ));
            }
            if part.part().faces().next().is_none() {
                return Err(RobotError::invalid(name, "part has no faces"));
            }
            for (key, _) in part.part().faces() {
                let face = part
                    .part()
                    .face(key)
                    .map_err(|_| RobotError::invalid(name, "invalid face"))?;
                let placement = face
                    .body_placement()
                    .map_err(|_| RobotError::invalid(name, "invalid body placement"))?
                    .rigid();
                let surface = face.surface_local();
                if let golf::geometry::Surface::Mesh(mesh) = surface.geometry.as_ref() {
                    let facets = mesh.facets();
                    let mut used = vec![false; facets.points().len()];
                    facets
                        .triangles()
                        .iter()
                        .flatten()
                        .for_each(|index| used[*index as usize] = true);
                    let points = || {
                        facets
                            .points()
                            .iter()
                            .zip(&used)
                            .filter_map(|(point, used)| used.then_some(*point))
                    };
                    let size = rounding::size_of(points())
                        + placement.translation().abs().max_element()
                        + surface.isometry.translation().abs().max_element();
                    geometry_rounding_mm = geometry_rounding_mm.max(rounding::over(2, size));
                    vertices.extend(
                        points().map(|p| {
                            placement.transform_point(surface.isometry.transform_point(p))
                        }),
                    );
                    continue;
                }
                let bounds = face
                    .enclosing_bounds_local()
                    .ok_or_else(|| RobotError::invalid(name, "face has no certified enclosure"))?;
                let size = rounding::size_of([bounds.min, bounds.max, placement.translation()]);
                geometry_rounding_mm = geometry_rounding_mm.max(rounding::of(size));
                vertices.extend((0..8).map(|i| {
                    placement.transform_point(Vector3::from_array(std::array::from_fn(|axis| {
                        if i & (1 << axis) == 0 {
                            bounds.min[axis]
                        } else {
                            bounds.max[axis]
                        }
                    })))
                }));
            }
        }
        if vertices.iter().any(|p| !p.is_finite()) {
            return Err(RobotError::invalid(name, "non-finite enclosure"));
        }
        if !vertices.is_empty() {
            match golf::facets::convex_hull(&vertices) {
                Ok(hull) => vertices = hull.points().to_vec(),
                Err(golf::facets::FacetError::Flat) => {
                    vertices.sort_by(|a, b| {
                        a.x.total_cmp(&b.x)
                            .then(a.y.total_cmp(&b.y))
                            .then(a.z.total_cmp(&b.z))
                    });
                    vertices.dedup();
                }
                Err(_) => return Err(RobotError::invalid(name, "invalid geometry enclosure")),
            }
        }
        let reach_mm = if vertices.is_empty() {
            0.
        } else {
            let reach = vertices.iter().map(|p| p.length()).fold(0., f64::max);
            (reach + geometry_rounding_mm + rounding::of(reach)).next_up()
        };
        if !reach_mm.is_finite() {
            return Err(RobotError::invalid(name, "geometry reach overflow"));
        }
        let capsule = Capsule::fit(&vertices, geometry_rounding_mm);
        if capsule
            .as_ref()
            .is_some_and(|c| !c.radius.is_finite() || c.segment.iter().any(|p| !p.is_finite()))
        {
            return Err(RobotError::invalid(name, "geometry enclosure overflow"));
        }
        Ok(Self {
            geometry_rounding_mm,
            reach_mm,
            capsule,
            name: name.into(),
            parts,
            visuals: None,
            parent: None,
            joint: None,
            position_index: None,
            mimic: None,
            mimic_rounding: [0.; 2],
            vertices,
        })
    }
}

/// A tree whose links contain golf parts; no dynamics world is allocated.
/// Lengths use millimetres and angles use degrees.
///
/// # Examples
///
/// ```
/// use golf::modelling_api::Part;
/// use golf_simulation_physics::robot::Robot;
/// let base = Part::cuboid(10., 10., 10., None)?;
/// let robot = Robot::new("base", vec![base])?;
/// assert_eq!(robot.links().len(), 1);
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
pub struct Robot {
    links: Vec<RobotLink>,
    joint_count: usize,
    mimic_order: Vec<usize>,
}

impl Robot {
    /// A base link containing `parts` in its local frame. Empty geometry represents a frame-only
    /// link.
    ///
    /// # Errors
    /// [`RobotError::Invalid`] for empty names or geometry without certified face enclosures.
    pub fn new(name: &str, parts: Vec<Part>) -> Result<Self, RobotError> {
        Ok(Self {
            links: vec![RobotLink::new(name, parts)?],
            joint_count: 0,
            mimic_order: Vec::new(),
        })
    }

    /// Appends a child to an existing parent and returns its link index.
    /// Moving joints consume positions in insertion order.
    ///
    /// # Errors
    /// [`RobotError::Invalid`] for duplicate names, missing parents, invalid joint limits, axes,
    /// rates, or geometry.
    pub fn add_link(
        &mut self,
        parent: usize,
        name: &str,
        parts: Vec<Part>,
        mut joint: RobotJoint,
    ) -> Result<usize, RobotError> {
        if parent >= self.links.len() || self.links.iter().any(|link| link.name == name) {
            return Err(RobotError::invalid(
                name,
                "missing parent or duplicate link name",
            ));
        }
        if joint.name.is_empty()
            || self
                .links
                .iter()
                .filter_map(|l| l.joint.as_ref())
                .any(|j| j.name == joint.name)
        {
            return Err(RobotError::invalid(
                &joint.name,
                "empty or duplicate joint name",
            ));
        }
        if !joint.speed_limit.is_finite()
            || joint.speed_limit < 0.
            || joint.limits.iter().any(|v| !v.is_finite())
            || joint.limits[0] > joint.limits[1]
            || (joint.kind == RobotJointKind::Fixed
                && (joint.limits != [0., 0.] || joint.speed_limit != 0.))
        {
            return Err(RobotError::invalid(
                &joint.name,
                "invalid position or speed limits",
            ));
        }
        let axis = if joint.kind == RobotJointKind::Fixed {
            Vector3::X
        } else {
            Vector3::from_array(joint.axis)
        }
        .try_normalize()
        .filter(|a| a.is_finite())
        .ok_or_else(|| RobotError::invalid(&joint.name, "axis must be finite and nonzero"))?;
        joint.axis = axis.to_array();
        let mut link = RobotLink::new(name, parts)?;
        link.parent = Some(parent);
        if joint.kind != RobotJointKind::Fixed {
            link.position_index = Some(self.joint_count);
            self.joint_count += 1;
        }
        link.joint = Some(joint);
        let index = self.links.len();
        self.links.push(link);
        Ok(index)
    }

    /// Links in insertion order, with every parent before its children.
    pub fn links(&self) -> &[RobotLink] {
        &self.links
    }
    /// The number of independent input positions, excluding fixed and mimic joints.
    pub fn joint_count(&self) -> usize {
        self.joint_count
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn joint(kind: RobotJointKind) -> RobotJoint {
        RobotJoint {
            name: "joint".into(),
            origin: Location::IDENTITY,
            kind,
            axis: [0., 0., 1.],
            limits: [-90., 90.],
            speed_limit: 30.,
        }
    }

    #[test]
    fn construction_rejects_named_invalid_connections_without_changing_tree() {
        let mut robot = Robot::new("base", vec![]).expect("empty base frame is valid");
        let mut invalid = joint(RobotJointKind::Revolute);
        invalid.limits = [1., -1.];
        assert!(matches!(robot.add_link(0, "arm", vec![], invalid),
            Err(RobotError::Invalid { name, .. }) if name == "joint"));
        assert_eq!(robot.joint_count(), 0);
        assert_eq!(robot.links().len(), 1);
        assert!(
            matches!(robot.add_link(7, "arm", vec![], joint(RobotJointKind::Revolute)),
            Err(RobotError::Invalid { name, .. }) if name == "arm")
        );
    }

    #[test]
    fn urdf_selects_collision_meshes_and_applies_units_and_origin() {
        let xml = r#"<robot name="r"><link name="base">
            <visual><geometry><mesh filename="unused"/></geometry></visual>
            <collision><origin xyz="1 0 0"/>
            <geometry><mesh filename="selected" scale="2 2 2"/></geometry></collision>
            </link></robot>"#;
        let stl = b"solid t\nfacet normal 0 0 1\nouter loop\n\
            vertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n";
        let robot = Robot::from_urdf(xml, |name| {
            assert!(matches!(name, "selected" | "unused"));
            Ok(stl.to_vec())
        })
        .expect("triangle mesh imports");
        let bounds = robot.links()[0].parts()[0]
            .bounding_box()
            .expect("mesh bounds");
        assert_eq!(bounds.min, Vector3::new(1000., 0., 0.));
        assert_eq!(bounds.max, Vector3::new(3000., 2000., 0.));
    }

    #[test]
    fn urdf_orders_joints_converts_limits_and_names_disconnected_cycles() {
        let xml = r#"<robot name="r">
            <link name="tip"/><link name="base"/><link name="arm"/>
            <joint name="slide" type="prismatic"><parent link="arm"/><child link="tip"/>
            <axis xyz="0 1 0"/><limit lower="0" upper="0.1" velocity="0.2"/></joint>
            <joint name="mount" type="fixed"><parent link="base"/><child link="arm"/>
            <origin xyz="1 0 0" rpy="0 0 1.5707963267948966"/></joint></robot>"#;
        let robot = Robot::from_urdf(xml, |_| panic!("no meshes")).expect("tree");
        assert_eq!(robot.links()[0].name(), "base");
        assert_eq!(robot.links()[2].name(), "tip");
        let slide = robot.links()[2].joint().expect("slider");
        assert_eq!(slide.limits, [0., 100.]);
        assert_eq!(slide.speed_limit, 200.);
        let state = robot.state(&[50.], Location::IDENTITY).expect("pose");
        let actual = state.placements().expect("valid")[2].position();
        assert!((actual - Vector3::new(950., 0., 0.)).length() <= rounding::of(1000.));
        let cycle = r#"<robot name="r"><link name="base"/><link name="a"/><link name="b"/>
            <joint name="a_to_b" type="fixed"><parent link="a"/><child link="b"/></joint>
            <joint name="b_to_a" type="fixed"><parent link="b"/><child link="a"/></joint>
            </robot>"#;
        assert!(matches!(Robot::from_urdf(cycle, |_| panic!("no meshes")),
            Err(RobotError::Invalid { name, .. }) if name == "a_to_b"));
    }
}

/// Reusable placements belonging to one immutable robot model.
/// Updates allocate no memory, including failures.
///
/// # Validity
/// A failed update invalidates the state until the next successful update.
pub struct RobotState<'a> {
    robot: &'a Robot,
    pose: OwnedRobotState,
}

/// Reusable pose storage with no borrow of a robot. Updates allocate no memory, including failures.
/// A failed update invalidates both placement accessors until the next successful update.
///
/// # Examples
///
/// ```
/// use golf::modelling_api::Location;
/// use golf_simulation_physics::robot::Robot;
/// let robot = Robot::new("base", vec![])?;
/// let mut pose = robot.owned_state(&[], Location::IDENTITY)?;
/// pose.update(&robot, &[], Location::translation(10., 0., 0.)?)?;
/// assert_eq!(pose.packed_placements()?[0][12], 10.);
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
pub struct OwnedRobotState {
    placements: Vec<Location>,
    joint_positions: Vec<f64>,
    joint_rounding: Vec<f64>,
    segments: Vec<[Vector3; 2]>,
    valid: bool,
    rounding_size_mm: f64,
    position_rounding_mm: f64,
    matrices: Vec<[f64; 16]>,
}

impl Robot {
    /// Allocates reusable storage and places the robot at the supplied joint positions and base.
    ///
    /// # Errors
    /// The errors of [`RobotState::update`].
    pub fn state(&self, positions: &[f64], base: Location) -> Result<RobotState<'_>, RobotError> {
        Ok(RobotState {
            robot: self,
            pose: self.owned_state(positions, base)?,
        })
    }

    /// Allocates independent pose storage, initialized with positions in degrees or millimetres.
    /// The returned state does not borrow this robot.
    ///
    /// # Errors
    /// The errors of [`OwnedRobotState::update`].
    pub fn owned_state(
        &self,
        positions: &[f64],
        base: Location,
    ) -> Result<OwnedRobotState, RobotError> {
        let mut state = OwnedRobotState {
            placements: vec![Location::IDENTITY; self.links.len()],
            joint_positions: vec![0.; self.links.len()],
            joint_rounding: vec![0.; self.links.len()],
            segments: vec![[Vector3::ZERO; 2]; self.links.len()],
            matrices: vec![[0.; 16]; self.links.len()],
            valid: false,
            rounding_size_mm: 0.,
            position_rounding_mm: 0.,
        };
        state.update(self, positions, base)?;
        Ok(state)
    }
}

impl RobotState<'_> {
    /// Replaces all link placements without allocating.
    /// Positions use independent joint order, in degrees or millimetres.
    ///
    /// # Errors
    /// [`RobotQueryError`] for a wrong count, positions outside limits, or coordinate overflow.
    pub fn update(&mut self, positions: &[f64], base: Location) -> Result<(), RobotQueryError> {
        self.pose.update(self.robot, positions, base)
    }

    /// World placements in link order, in millimetres.
    ///
    /// # Errors
    /// [`RobotQueryError`] after an unsuccessful update.
    pub fn placements(&self) -> Result<&[Location], RobotQueryError> {
        self.pose.placements()
    }
}

impl OwnedRobotState {
    /// Replaces all link placements without allocating; the robot must have the original link count.
    /// Positions follow [`RobotLink::position_index`], in degrees or millimetres.
    ///
    /// # Errors
    /// [`RobotQueryError`] for a wrong count, positions outside limits, or coordinate overflow.
    pub fn update(
        &mut self,
        robot: &Robot,
        positions: &[f64],
        base: Location,
    ) -> Result<(), RobotQueryError> {
        use golf::spaces::Isometry3;
        use golf::spaces::Rotation3;
        self.valid = false;
        if self.placements.len() != robot.links.len() {
            return Err(RobotQueryError {
                robot: 0,
                link: None,
                reason: "pose storage has a different link count",
            });
        }
        if positions.len() != robot.joint_count {
            return Err(RobotQueryError {
                robot: 0,
                link: None,
                reason: "expected one position per independent joint",
            });
        }
        robot
            .links
            .iter()
            .zip(&mut self.joint_positions)
            .for_each(|(link, value)| {
                *value = link.position_index.map_or(0., |i| positions[i]);
            });
        self.joint_rounding.fill(0.);
        for &index in &robot.mimic_order {
            if let Some(mimic) = robot.links[index].mimic {
                let target = self.joint_positions[mimic.target];
                let target_error = self.joint_rounding[mimic.target];
                let [multiplier_error, offset_error] = robot.links[index].mimic_rounding;
                // FMA rounds once, including when the product and offset cancel.
                let position = mimic.multiplier.mul_add(target, mimic.offset);
                let target_term = if target_error == 0. || mimic.multiplier == 0. {
                    0.
                } else {
                    (mimic.multiplier.abs() * target_error).next_up()
                };
                let multiplier_term = if multiplier_error == 0. {
                    0.
                } else {
                    (multiplier_error * (target.abs() + target_error).next_up()).next_up()
                };
                let evaluation_error = if target == 0.
                    || mimic.multiplier == 0.
                    || (mimic.offset == 0. && mimic.multiplier.abs() == 1.)
                {
                    0.
                } else {
                    rounding::of(position.abs()).next_up()
                };
                let error = target_term + multiplier_term + offset_error + evaluation_error;
                self.joint_positions[index] = position;
                self.joint_rounding[index] = if error == 0. {
                    0.
                } else {
                    (error + rounding::over(4, error)).next_up()
                };
            }
        }
        let mut rounding_size_mm = base.position().abs().max_element();
        let mut translation_error = 0.;
        let mut angle_error = 0.;
        for (index, link) in robot.links.iter().enumerate() {
            rounding_size_mm += link.reach_mm();
            let placement = match (&link.joint, link.parent) {
                (Some(joint), Some(parent)) => {
                    let position = self.joint_positions[index];
                    let error = self.joint_rounding[index];
                    if !error.is_finite()
                        || (error != 0.
                            && ((position - error).next_down() < joint.limits[0]
                                || (position + error).next_up() > joint.limits[1]))
                    {
                        return Err(RobotQueryError {
                            robot: 0,
                            link: Some(index),
                            reason: "position uncertainty cannot certify joint limits",
                        });
                    }
                    if !position.is_finite()
                        || position < joint.limits[0]
                        || position > joint.limits[1]
                    {
                        return Err(RobotQueryError {
                            robot: 0,
                            link: Some(index),
                            reason: "position is not finite or outside limits",
                        });
                    }
                    rounding_size_mm += joint.origin.position().length();
                    if joint.kind == RobotJointKind::Prismatic {
                        rounding_size_mm += (position.abs() + error).next_up();
                        translation_error = (translation_error + error).next_up();
                    } else if joint.kind == RobotJointKind::Revolute {
                        angle_error =
                            (angle_error + error + rounding::of(DEGREES_PER_TURN)).next_up();
                    }
                    let axis = Vector3::from_array(joint.axis);
                    let motion = match joint.kind {
                        RobotJointKind::Fixed => Isometry3::IDENTITY,
                        RobotJointKind::Revolute => {
                            Isometry3::from_rotation(Rotation3::from_axis_angle(
                                axis,
                                (position % DEGREES_PER_TURN).to_radians(),
                            ))
                        }
                        RobotJointKind::Prismatic => Isometry3::from_translation(axis * position),
                    };
                    let compose = || {
                        let frame = self.placements[parent]
                            .pose()
                            .compose(joint.origin.pose())?;
                        frame.compose(golf::spaces::Rigid::new(motion)?)
                    };
                    Location::from(compose().map_err(|_: golf::spaces::PlacementError| {
                        RobotQueryError {
                            robot: 0,
                            link: Some(index),
                            reason: "invalid or overflowing placement",
                        }
                    })?)
                }
                _ => base,
            };
            self.placements[index] = placement;
            if let Some(capsule) = &link.capsule {
                self.segments[index] = capsule.segment.map(|p| placement.point(p));
                if self.segments[index].iter().any(|p| !p.is_finite()) {
                    return Err(RobotQueryError {
                        robot: 0,
                        link: Some(index),
                        reason: "placed geometry overflow",
                    });
                }
            }
        }
        if !rounding_size_mm.is_finite() {
            return Err(RobotQueryError {
                robot: 0,
                link: None,
                reason: "coordinate bound overflow",
            });
        }
        // The sum of reaches, origins and prismatic travel bounds every downstream lever arm.
        let angular_travel = (angle_error.to_radians().next_up() * rounding_size_mm).next_up();
        let position_error = (translation_error + angular_travel).next_up();
        self.position_rounding_mm =
            (position_error + rounding::over(robot.links.len(), position_error)).next_up();
        if !self.position_rounding_mm.is_finite() {
            return Err(RobotQueryError {
                robot: 0,
                link: None,
                reason: "position uncertainty overflow",
            });
        }
        self.rounding_size_mm = rounding_size_mm;
        self.placements
            .iter()
            .zip(&mut self.matrices)
            .for_each(|(location, matrix)| {
                let x = location.vector(Vector3::X);
                let y = location.vector(Vector3::Y);
                let z = location.vector(Vector3::Z);
                let p = location.position();
                *matrix = [
                    x.x, x.y, x.z, 0., y.x, y.y, y.z, 0., z.x, z.y, z.z, 0., p.x, p.y, p.z, 1.,
                ];
            });
        self.valid = true;
        Ok(())
    }

    /// Placements in [`Robot::links`] order, transforming the original link geometry into world
    /// coordinates.
    ///
    /// # Errors
    /// [`RobotQueryError`] after an unsuccessful update.
    pub fn placements(&self) -> Result<&[Location], RobotQueryError> {
        if !self.valid {
            return Err(RobotQueryError {
                robot: 0,
                link: None,
                reason: "the last update failed",
            });
        }
        Ok(&self.placements)
    }
    /// Packed column-major world matrices in link order, with translations in millimetres.
    /// The returned storage remains allocated across updates.
    ///
    /// # Errors
    /// [`RobotQueryError`] after an unsuccessful update.
    pub fn packed_placements(&self) -> Result<&[[f64; 16]], RobotQueryError> {
        self.placements()?;
        Ok(&self.matrices)
    }
}

#[cfg(test)]
mod kinematics_tests {
    use golf::spaces::rounding;

    use super::*;

    #[test]
    fn branching_tree_composes_origins_before_motion_and_reuses_storage() {
        let mut robot = Robot::new("base", vec![]).expect("base frame");
        let arm = robot
            .add_link(
                0,
                "arm",
                vec![],
                RobotJoint {
                    name: "shoulder".into(),
                    origin: Location::translation(10., 0., 0.).expect("finite"),
                    kind: RobotJointKind::Revolute,
                    axis: [0., 0., 2.],
                    limits: [-180., 180.],
                    speed_limit: 30.,
                },
            )
            .expect("shoulder");
        robot
            .add_link(
                arm,
                "tip",
                vec![],
                RobotJoint {
                    name: "slide".into(),
                    origin: Location::translation(20., 0., 0.).expect("finite"),
                    kind: RobotJointKind::Prismatic,
                    axis: [1., 0., 0.],
                    limits: [0., 10.],
                    speed_limit: 2.,
                },
            )
            .expect("slider");
        robot
            .add_link(
                0,
                "fixed",
                vec![],
                RobotJoint {
                    name: "mount".into(),
                    origin: Location::translation(0., 0., 5.).expect("finite"),
                    kind: RobotJointKind::Fixed,
                    axis: [1., 0., 0.],
                    limits: [0., 0.],
                    speed_limit: 0.,
                },
            )
            .expect("fixed branch");
        let base = Location::translation(1e6, 0., 0.).expect("finite");
        let mut state = robot.state(&[0., 0.], base).expect("initial pose");
        let address = state.placements().expect("valid").as_ptr();
        state.update(&[90., 3.], base).expect("valid pose");
        assert_eq!(address, state.placements().expect("valid").as_ptr());
        let positions = state.placements().expect("valid");
        let expected = Vector3::new(1e6 + 10., 23., 0.);
        assert!((positions[2].position() - expected).length() <= rounding::of(1e6));
        assert_eq!(positions[3].position(), Vector3::new(1e6, 0., 5.));
        assert!(state.update(&[90., 11.], base).is_err());
        assert!(state.placements().is_err());
        state
            .update(&[-90., 0.], base)
            .expect("recovers after failure");
    }
}

/// Magnitude limits for translation and rotation of the base, about its origin.
#[derive(Clone, Copy, Debug, Default)]
pub struct BaseSpeed {
    /// Nonnegative translation speed in millimetres per second.
    pub translation_mm_s: f64,
    /// Nonnegative angular speed in degrees per second, about any axis.
    pub rotation_degrees_s: f64,
}

impl Robot {
    /// Upper bounds in mm/s for every link's points, over all positions within joint limits.
    /// The bounds assume the base rates and imported independent joint speed limits are enforced.
    ///
    /// # Errors
    /// [`RobotError::Invalid`] for negative or non-finite base rates, or arithmetic overflow.
    pub fn speed_bounds(&self, base: BaseSpeed) -> Result<Vec<f64>, RobotError> {
        let mut rates = vec![0.; self.joint_count];
        self.links.iter().for_each(|link| {
            if let (Some(index), Some(joint)) = (link.position_index, &link.joint) {
                rates[index] = joint.speed_limit;
            }
        });
        self.speed_bounds_with(base, &rates)
    }

    /// Upper point-speed bounds in mm/s, assuming the supplied base and joint rates are enforced.
    /// Rates use independent state-position order, in degrees/s for revolute joints and mm/s for
    /// prismatic joints. Mimic rates follow their targets, including chained multipliers.
    ///
    /// # Errors
    /// [`RobotError::Invalid`] for a wrong rate count, negative or non-finite rates, or overflow.
    pub fn speed_bounds_with(
        &self,
        base: BaseSpeed,
        rates: &[f64],
    ) -> Result<Vec<f64>, RobotError> {
        use golf::spaces::rounding;
        if rates.len() != self.joint_count {
            return Err(RobotError::invalid(
                "joint rates",
                "wrong independent joint rate count",
            ));
        }
        if [base.translation_mm_s, base.rotation_degrees_s]
            .iter()
            .any(|v| !v.is_finite() || *v < 0.)
        {
            return Err(RobotError::invalid(
                "base speed",
                "rates must be nonnegative and finite",
            ));
        }
        let mut rates = self
            .links
            .iter()
            .map(|link| {
                let rate = link.position_index.map_or(0., |index| rates[index]);
                if !rate.is_finite() || rate < 0. {
                    let name = link
                        .joint
                        .as_ref()
                        .map_or(link.name.as_str(), |joint| &joint.name);
                    return Err(RobotError::invalid(
                        name,
                        "rate must be nonnegative and finite",
                    ));
                }
                Ok(rate)
            })
            .collect::<Result<Vec<_>, _>>()?;
        for &index in &self.mimic_order {
            if let Some(mimic) = self.links[index].mimic {
                let multiplier = mimic.multiplier.abs() + self.links[index].mimic_rounding[0];
                rates[index] = upper_product(
                    if multiplier == 0. {
                        0.
                    } else {
                        multiplier.next_up()
                    },
                    rates[mimic.target],
                );
                if !rates[index].is_finite() {
                    return Err(RobotError::invalid(
                        &self.links[index].name,
                        "mimic speed overflow",
                    ));
                }
            }
        }
        self.links
            .iter()
            .enumerate()
            .map(|(index, link)| {
                if link.vertices.is_empty() {
                    return Ok(0.);
                }
                let reach = link.reach_mm();
                let mut distance = reach;
                let mut speed = base.translation_mm_s;
                let mut current = index;
                let mut count = 1;
                while let (Some(joint), Some(parent)) =
                    (&self.links[current].joint, self.links[current].parent)
                {
                    speed += match joint.kind {
                        RobotJointKind::Fixed => 0.,
                        RobotJointKind::Prismatic => rates[current],
                        RobotJointKind::Revolute => {
                            let radius = if current == index {
                                let axis = Vector3::from_array(joint.axis);
                                link.vertices
                                    .iter()
                                    .map(|p| p.cross(axis).length())
                                    .fold(0., f64::max)
                                    + link.geometry_rounding_mm
                            } else {
                                distance
                            };
                            upper_product(
                                upper_product(rates[current], 1_f64.to_radians().next_up()),
                                radius,
                            )
                        }
                    };
                    distance += joint.origin.position().length();
                    if joint.kind == RobotJointKind::Prismatic {
                        distance += joint.limits[0].abs().max(joint.limits[1].abs());
                    }
                    current = parent;
                    count += 1;
                }
                speed += upper_product(
                    upper_product(base.rotation_degrees_s, 1_f64.to_radians().next_up()),
                    distance,
                );
                let bound = if speed == 0. {
                    0.
                } else {
                    (speed + rounding::over(count, speed)).next_up()
                };
                if !bound.is_finite() {
                    return Err(RobotError::invalid(&link.name, "speed bound overflow"));
                }
                Ok(bound)
            })
            .collect()
    }
}

// Inputs are nonnegative bounds. Only zero operands make an exact zero product.
fn upper_product(a: f64, b: f64) -> f64 {
    if a == 0. || b == 0. {
        0.
    } else {
        (a * b).next_up()
    }
}

#[cfg(test)]
mod speed_tests {
    use golf::spaces::rounding;

    use super::*;

    #[test]
    fn subnormal_angular_rates_keep_positive_joint_and_base_speed_bounds() {
        const RATE: f64 = 1e-322;
        // Least representable upper bound for the analytic rate * pi / 180 * 10.
        const MIN_SPEED: f64 = f64::from_bits(4);
        let part = Part::cuboid(20., 2., 2., None).expect("radial geometry");
        let mut robot = Robot::new(
            "base",
            vec![Part::cuboid(20., 2., 2., None).expect("radial base geometry")],
        )
        .expect("base");
        robot
            .add_link(
                0,
                "tip",
                vec![part],
                RobotJoint {
                    name: "spin".into(),
                    origin: Location::IDENTITY,
                    kind: RobotJointKind::Revolute,
                    axis: [0., 0., 1.],
                    limits: [-180., 180.],
                    speed_limit: RATE,
                },
            )
            .expect("spindle");
        let speeds = robot
            .speed_bounds(BaseSpeed::default())
            .expect("joint bounds");
        assert_eq!(speeds[0], 0.);
        assert!(speeds[1] >= MIN_SPEED);
        assert_eq!(
            robot
                .speed_bounds_with(BaseSpeed::default(), &[RATE])
                .expect("custom tiny rate"),
            speeds,
        );
        let speeds = robot
            .speed_bounds(BaseSpeed {
                translation_mm_s: 0.,
                rotation_degrees_s: RATE,
            })
            .expect("base bounds");
        assert!(speeds[0] >= MIN_SPEED);
        assert_eq!(upper_product(0., RATE), 0.);
        assert_eq!(upper_product(RATE, 0.), 0.);
        assert_eq!(upper_product(RATE, RATE), f64::from_bits(1));
    }

    #[test]
    fn spindle_speed_uses_radial_geometry_and_ancestor_slider_travel() {
        let mut robot = Robot::new("base", vec![]).expect("base");
        let shaft = Part::cuboid(2., 2., 100., None).expect("shaft");
        let spindle = robot
            .add_link(
                0,
                "shaft",
                vec![shaft],
                RobotJoint {
                    name: "spin".into(),
                    origin: Location::IDENTITY,
                    kind: RobotJointKind::Revolute,
                    axis: [0., 0., 1.],
                    limits: [-180., 180.],
                    speed_limit: 1_f64.to_degrees(),
                },
            )
            .expect("spindle");
        robot
            .add_link(
                spindle,
                "slider",
                vec![Part::cuboid(2., 2., 2., None).expect("cube")],
                RobotJoint {
                    name: "slide".into(),
                    origin: Location::translation(10., 0., 0.).expect("offset"),
                    kind: RobotJointKind::Prismatic,
                    axis: [1., 0., 0.],
                    limits: [-20., 30.],
                    speed_limit: 5.,
                },
            )
            .expect("slider");
        let speed = robot.speed_bounds(BaseSpeed::default()).expect("bounds");
        assert_eq!(speed[0], 0.);
        let radial = 2_f64.sqrt();
        assert!((speed[1] - radial).abs() <= rounding::over(8, 100.));
        let expected = 5. + 10. + 30. + 3_f64.sqrt();
        assert!((speed[2] - expected).abs() <= rounding::over(16, 100.));
        const STEP: f64 = 0.001;
        let a = robot.state(&[0., 29.], Location::IDENTITY).expect("pose");
        let b = robot
            .state(&[STEP.to_degrees(), 29. + 5. * STEP], Location::IDENTITY)
            .expect("pose");
        robot.links.iter().enumerate().for_each(|(i, link)| {
            link.vertices.iter().for_each(|p| {
                let movement =
                    (a.pose.placements[i].point(*p) - b.pose.placements[i].point(*p)).length();
                assert!(movement <= speed[i] * STEP);
            });
        });
    }
}

struct Capsule {
    segment: [Vector3; 2],
    radius: f64,
}

impl Capsule {
    fn fit(vertices: &[Vector3], geometry_rounding_mm: f64) -> Option<Self> {
        use golf::spaces::rounding;
        let first = *vertices.first()?;
        let (min, max) = vertices
            .iter()
            .fold((first, first), |(min, max), p| (min.min(*p), max.max(*p)));
        let extent = max - min;
        let axis = if extent.x >= extent.y && extent.x >= extent.z {
            0
        } else if extent.y >= extent.z {
            1
        } else {
            2
        };
        let centre = min / 2. + max / 2.;
        let mut segment = [centre; 2];
        segment[0][axis] = min[axis];
        segment[1][axis] = max[axis];
        let radius = vertices
            .iter()
            .map(|p| golf::spaces::segment_distance(&segment, *p))
            .fold(0., f64::max);
        Some(Self {
            segment,
            radius: (radius
                + geometry_rounding_mm
                + rounding::of(rounding::size_of(vertices.iter().copied())))
            .next_up(),
        })
    }
}

/// A world-frame capsule used by the robot's clearance query, before growth.
#[derive(Clone, Copy, Debug)]
pub struct RobotEnclosure {
    /// Index in the robot's links.
    pub link: usize,
    /// Segment endpoints in millimetres.
    pub segment_mm: [[f64; 3]; 2],
    /// Capsule radius in millimetres, including geometry enclosure rounding.
    pub radius_mm: f64,
}

impl RobotState<'_> {
    /// The clearance capsules in link order, omitting links without geometry, without allocation.
    /// Query-specific arithmetic allowances and caller growth are not included.
    ///
    /// # Errors
    /// [`RobotQueryError`] when the state is invalid.
    pub fn enclosures(&self) -> Result<impl Iterator<Item = RobotEnclosure> + '_, RobotQueryError> {
        self.placements()?;
        Ok(self
            .robot
            .links
            .iter()
            .enumerate()
            .filter_map(|(link, model)| {
                model.capsule.as_ref().map(|capsule| RobotEnclosure {
                    link,
                    segment_mm: self.pose.segments[link].map(|point| point.to_array()),
                    radius_mm: capsule.radius,
                })
            }))
    }
}

/// A lower separation bound and the link pair that determines it.
#[derive(Clone, Copy, Debug)]
pub struct RobotClearance {
    /// A lower bound in millimetres; a nonpositive result does not prove that the geometry
    /// overlaps.
    pub distance_mm: f64,
    /// Index in the first robot's links. This pair need not be the nearest pair of actual CAD
    /// surfaces.
    pub first_link: usize,
    /// Index in the second robot's links.
    pub second_link: usize,
}

impl RobotState<'_> {
    /// A lower bound on distance between both robots after each link grows by its supplied distance
    /// in millimetres.
    /// Returns `None` when either robot has no geometry; the query allocates no memory.
    ///
    /// # Errors
    /// [`RobotQueryError`] for invalid states, growth counts, negative or non-finite growth, or
    /// arithmetic overflow.
    pub fn clearance(
        &self,
        growth_mm: &[f64],
        other: &RobotState<'_>,
        other_growth_mm: &[f64],
    ) -> Result<Option<RobotClearance>, RobotQueryError> {
        use golf::spaces::rounding;
        self.placements()?;
        other
            .placements()
            .map_err(|e| RobotQueryError { robot: 1, ..e })?;
        for (robot, (state, growth)) in [(self, growth_mm), (other, other_growth_mm)]
            .into_iter()
            .enumerate()
        {
            if growth.len() != state.robot.links.len() {
                return Err(RobotQueryError {
                    robot,
                    link: None,
                    reason: "expected one growth distance per link",
                });
            }
            if let Some(link) = growth.iter().position(|g| !g.is_finite() || *g < 0.) {
                return Err(RobotQueryError {
                    robot,
                    link: Some(link),
                    reason: "growth must be nonnegative and finite",
                });
            }
        }
        let mut nearest: Option<RobotClearance> = None;
        for (i, a) in self.robot.links.iter().enumerate() {
            let Some(a) = &a.capsule else {
                continue;
            };
            for (j, b) in other.robot.links.iter().enumerate() {
                let Some(b) = &b.capsule else {
                    continue;
                };
                let first = self.pose.segments[i];
                let second = other.pose.segments[j];
                let origin = first[0];
                let (_, _, distance) = golf::spaces::segments_nearest(
                    &first.map(|p| p - origin),
                    &second.map(|p| p - origin),
                );
                let size = rounding::size_of(first.into_iter().chain(second))
                    + self.pose.rounding_size_mm
                    + other.pose.rounding_size_mm
                    + a.radius
                    + b.radius
                    + growth_mm[i]
                    + other_growth_mm[j];
                let allowance =
                    rounding::over(self.robot.links.len() + other.robot.links.len(), size);
                let bound = (distance
                    - a.radius
                    - b.radius
                    - growth_mm[i]
                    - other_growth_mm[j]
                    - allowance)
                    .next_down();
                let bound = ((bound - self.pose.position_rounding_mm).next_down()
                    - other.pose.position_rounding_mm)
                    .next_down();
                if !bound.is_finite() {
                    return Err(RobotQueryError {
                        robot: 0,
                        link: Some(i),
                        reason: "distance overflow",
                    });
                }
                if nearest.is_none_or(|best| bound < best.distance_mm) {
                    nearest = Some(RobotClearance {
                        distance_mm: bound,
                        first_link: i,
                        second_link: j,
                    });
                }
            }
        }
        Ok(nearest)
    }
}

#[cfg(test)]
mod clearance_tests {
    use super::*;

    #[test]
    fn random_poses_bound_exact_golf_distance_with_growth_and_large_translations() {
        let part = Part::cuboid(40., 6., 4., None).expect("box");
        let robot = Robot::new("link", vec![part.snapshot()]).expect("model");
        let mut seed = 7_u64;
        let mut next = || {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (seed >> 11) as f64 / 9007199254740992.
        };
        let mut largest_slack: f64 = 0.;
        for offset in [0., 1e6, 1073741824.] {
            for _ in 0..32 {
                let turn = next() * 360.;
                let a = (Location::translation(offset, 0., 0.).expect("finite")
                    * Location::rotation(0., 0., turn).expect("rotation"))
                .expect("compose");
                let b = (Location::translation(offset + 80. + next() * 50., next() * 20., 0.)
                    .expect("finite")
                    * Location::rotation(next() * 90., next() * 90., next() * 360.)
                        .expect("rotation"))
                .expect("compose");
                let states = [
                    robot.state(&[], a).expect("pose"),
                    robot.state(&[], b).expect("pose"),
                ];
                let growth = [next() * 3., next() * 3.];
                let bound = states[0]
                    .clearance(&[growth[0]], &states[1], &[growth[1]])
                    .expect("query")
                    .expect("geometry");
                let mut placed_a = part.fork().expect("editable part");
                let mut placed_b = part.fork().expect("editable part");
                placed_a.move_by(&a).expect("place");
                placed_b.move_by(&b).expect("place");
                let exact = placed_a
                    .distance_to(&placed_b)
                    .expect("exact golf distance")
                    .distance;
                let grown = (exact - growth[0] - growth[1]).max(0.);
                assert!(
                    bound.distance_mm <= grown,
                    "bound {} exceeds {grown}",
                    bound.distance_mm
                );
                assert_eq!((bound.first_link, bound.second_link), (0, 0));
                largest_slack = largest_slack.max(grown - bound.distance_mm);
            }
        }
        eprintln!("box random-pose maximum clearance slack: {largest_slack} mm");
    }

    #[test]
    fn sheets_curves_and_nearly_parallel_capsules_bound_scaled_translated_geometry() {
        let mut largest_relative_slack: f64 = 0.;
        for scale in [0.001, 1., 1000.] {
            let facets = golf::facets::FacetBody::new(
                vec![
                    Vector3::new(-20., -2., 0.) * scale,
                    Vector3::new(20., -2., 0.) * scale,
                    Vector3::new(0., 2., 0.) * scale,
                ],
                vec![[0, 1, 2]],
            )
            .expect("triangle");
            let sheet = Part::from_part(golf::part::from_facet_surface(facets).expect("sheet"))
                .expect("part");
            let parts = [
                sheet,
                Part::sphere(2. * scale, None).expect("sphere"),
                Part::cylinder(2. * scale, 40. * scale, None).expect("cylinder"),
            ];
            for (kind, part) in parts.into_iter().enumerate() {
                let robot = Robot::new("part", vec![part.snapshot()]).expect("enclosure");
                for offset in [0., 1e6, 1073741824.] {
                    for angle in [0., 1e-8] {
                        let a = Location::translation(offset, 0., 0.).expect("pose");
                        let shift = if kind == 0 {
                            [offset, 0., 80. * scale]
                        } else {
                            [offset + 80. * scale, 0., 0.]
                        };
                        let b = (Location::translation(shift[0], shift[1], shift[2])
                            .expect("pose")
                            * Location::rotation(0., angle, 0.).expect("angle"))
                        .expect("compose");
                        let first = robot.state(&[], a).expect("state");
                        let second = robot.state(&[], b).expect("state");
                        let growth = scale;
                        let bound = first
                            .clearance(&[growth], &second, &[growth])
                            .expect("clearance")
                            .expect("geometry");
                        let mut left = part.fork().expect("editable");
                        let mut right = part.fork().expect("editable");
                        left.move_by(&a).expect("place");
                        right.move_by(&b).expect("place");
                        let exact = left.distance_to(&right).expect("golf distance").distance;
                        if angle == 0. {
                            let expected = if kind == 0 { 80. * scale } else { 76. * scale };
                            assert!(
                                (exact - expected).abs() <= rounding::over(8, offset + 80. * scale),
                                "reference distance {exact}, expected {expected}, kind {kind}"
                            );
                        }
                        let grown = (exact - 2. * growth).max(0.);
                        assert!(
                            bound.distance_mm <= grown,
                            "{} > {grown}, scale {scale}, offset {offset}, kind {kind}",
                            bound.distance_mm
                        );
                        largest_relative_slack =
                            largest_relative_slack.max((grown - bound.distance_mm) / scale);
                    }
                }
            }
        }
        eprintln!(
            "54 sheet/curve comparisons: maximum clearance slack / scale {largest_relative_slack} mm"
        );
    }

    #[test]
    fn containment_and_grown_overlap_do_not_report_positive_clearance() {
        let large = Robot::new(
            "outer",
            vec![Part::cuboid(20., 20., 20., None).expect("box")],
        )
        .expect("model");
        let small =
            Robot::new("inner", vec![Part::cuboid(2., 2., 2., None).expect("box")]).expect("model");
        let a = large.state(&[], Location::IDENTITY).expect("pose");
        let b = small.state(&[], Location::IDENTITY).expect("pose");
        assert!(
            a.clearance(&[0.], &b, &[0.])
                .expect("query")
                .expect("geometry")
                .distance_mm
                <= 0.
        );
        let far = small
            .state(&[], Location::translation(100., 0., 0.).expect("finite"))
            .expect("pose");
        assert!(
            a.clearance(&[100.], &far, &[0.])
                .expect("query")
                .expect("geometry")
                .distance_mm
                <= 0.
        );
        assert!(a.clearance(&[-1.], &b, &[0.]).is_err());
    }
}

impl RobotState<'_> {
    /// Writes upper bounds on each link's point displacement between these states, in millimetres,
    /// without allocating.
    /// A bound at most `d` certifies inclusion in the earlier geometry grown by `d`.
    ///
    /// # Guarantees
    /// Mesh bounds are exact apart from outward rounding; curved geometry bounds can be looser.
    /// This checks the two supplied poses, not the path between them.
    ///
    /// # Errors
    /// [`RobotQueryError`] for different model instances, invalid states, wrong output size, or
    /// arithmetic overflow.
    pub fn displacement_bounds(
        &self,
        other: &RobotState<'_>,
        output_mm: &mut [f64],
    ) -> Result<(), RobotQueryError> {
        use golf::spaces::rounding;
        self.placements()?;
        other
            .placements()
            .map_err(|e| RobotQueryError { robot: 1, ..e })?;
        if !std::ptr::eq(self.robot, other.robot) || output_mm.len() != self.robot.links.len() {
            return Err(RobotQueryError {
                robot: 0,
                link: None,
                reason: "states must share a model and output must match its links",
            });
        }
        for (index, (link, result)) in self.robot.links.iter().zip(output_mm).enumerate() {
            let a = self.pose.placements[index];
            let b = other.pose.placements[index];
            if std::ptr::eq(self, other) || link.vertices.is_empty() {
                *result = 0.;
                continue;
            }
            let translation = b.position() - a.position();
            let maximum = link
                .vertices
                .iter()
                .map(|p| (translation + b.vector(*p) - a.vector(*p)).length())
                .fold(0., f64::max);
            let size = self.pose.rounding_size_mm + other.pose.rounding_size_mm + link.reach_mm();
            *result = (maximum
                + 2. * link.geometry_rounding_mm
                + rounding::over(self.robot.links.len(), size))
            .next_up();
            *result = ((*result + self.pose.position_rounding_mm).next_up()
                + other.pose.position_rounding_mm)
                .next_up();
            if !result.is_finite() {
                return Err(RobotQueryError {
                    robot: 0,
                    link: Some(index),
                    reason: "displacement overflow",
                });
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod containment_tests {
    use golf::spaces::rounding;

    use super::*;

    #[test]
    fn displacement_certifies_full_geometry_for_rotation_translation_and_identity() {
        let robot =
            Robot::new("box", vec![Part::cuboid(20., 4., 2., None).expect("box")]).expect("model");
        let a = robot.state(&[], Location::IDENTITY).expect("pose");
        let mut output = [f64::NAN];
        a.displacement_bounds(&a, &mut output).expect("identity");
        assert_eq!(output, [0.]);
        let b = robot
            .state(&[], Location::translation(3., 4., 0.).expect("translation"))
            .expect("pose");
        a.displacement_bounds(&b, &mut output).expect("translation");
        assert!(output[0] >= 5.);
        assert!((output[0] - 5.).abs() <= rounding::over(8, 20.));
        let b = robot
            .state(&[], Location::rotation(0., 0., 180.).expect("rotation"))
            .expect("pose");
        a.displacement_bounds(&b, &mut output).expect("rotation");
        let expected = 2. * 104_f64.sqrt();
        assert!(output[0] >= expected);
        assert!((output[0] - expected).abs() <= rounding::over(8, 20.));
        for x in [-10., 0., 10.] {
            for y in [-2., 0., 2.] {
                for z in [-1., 0., 1.] {
                    let point = Vector3::new(x, y, z);
                    assert!((b.pose.placements[0].point(point) - point).length() <= output[0]);
                }
            }
        }
        let separate_model = Robot::new("box", vec![]).expect("model");
        let separate = separate_model.state(&[], Location::IDENTITY).expect("pose");
        assert!(a.displacement_bounds(&separate, &mut output).is_err());
    }
}

#[cfg(test)]
mod rounding_tests {
    use super::*;

    #[test]
    fn cancelling_joint_origins_keep_the_intermediate_coordinate_allowance() {
        let mut robot = Robot::new("base", vec![]).expect("base");
        let first = robot
            .add_link(
                0,
                "far",
                vec![],
                RobotJoint {
                    name: "out".into(),
                    origin: Location::translation(1e9, 0., 0.).expect("finite"),
                    kind: RobotJointKind::Fixed,
                    axis: [0.; 3],
                    limits: [0.; 2],
                    speed_limit: 0.,
                },
            )
            .expect("far frame");
        robot
            .add_link(
                first,
                "tip",
                vec![Part::cuboid(2., 2., 2., None).expect("cube")],
                RobotJoint {
                    name: "back".into(),
                    origin: Location::translation(-1e9, 0., 0.).expect("finite"),
                    kind: RobotJointKind::Fixed,
                    axis: [0.; 3],
                    limits: [0.; 2],
                    speed_limit: 0.,
                },
            )
            .expect("tip");
        let a = robot.state(&[], Location::IDENTITY).expect("pose");
        let b = robot
            .state(&[], Location::translation(1e-8, 0., 0.).expect("finite"))
            .expect("pose");
        let mut displacement = [0.; 3];
        a.displacement_bounds(&b, &mut displacement).expect("bound");
        assert_eq!(a.pose.placements[2], b.pose.placements[2]);
        assert!(displacement[2] >= 1e-8);
        assert!((displacement[2] - 1e-8).abs() <= rounding::over(8, 2e9));
    }
}

#[cfg(test)]
mod certificate_tests {
    use super::*;

    fn cancellation_model(multiplier: f64, upper_mm: f64) -> Result<Robot, RobotError> {
        Robot::from_urdf(
            &format!(
                r#"<robot name="cancel">
            <link name="base"/><link name="a"/><link name="b"/>
            <link name="c"><collision><geometry><box size="0.001 0.001 0.001"/>
            </geometry></collision></link>
            <joint name="A" type="prismatic"><parent link="base"/><child link="a"/>
            <limit lower="-1" upper="1" velocity="1"/></joint>
            <joint name="B" type="prismatic"><parent link="base"/><child link="b"/>
            <limit lower="-1" upper="1" velocity="1"/>
            <mimic joint="A" multiplier="3" offset="-0.003"/></joint>
            <joint name="C" type="prismatic"><parent link="base"/><child link="c"/>
            <limit lower="-1" upper="{}" velocity="1"/>
            <mimic joint="B" multiplier="{multiplier}"/></joint></robot>"#,
                upper_mm / 1000.
            ),
            |_| panic!("no mesh"),
        )
    }

    fn accepted_cancellation_model(multiplier: f64, upper_mm: f64) -> Option<Robot> {
        match cancellation_model(multiplier, upper_mm) {
            Ok(robot) => Some(robot),
            Err(RobotError::Invalid { name, reason }) => {
                assert_eq!(name, "C");
                assert_eq!(reason, "mimic multiplier magnitude exceeds 1000000");
                assert_eq!(multiplier, 1e16);
                None
            }
            Err(error) => panic!("unexpected import error: {error}"),
        }
    }

    #[test]
    fn amplified_cancellation_displacement_is_bounded_or_rejected_by_name() {
        let positions = ["1.00000000000000022", "1.00000000000000044"]
            .map(|q| q.parse::<f64>().expect("finite position"));
        for multiplier in [1e16, 1e6] {
            let Some(robot) = accepted_cancellation_model(multiplier, 1000.) else {
                continue;
            };
            let a = robot
                .state(&positions[..1], Location::IDENTITY)
                .expect("first pose");
            let b = robot
                .state(&positions[1..], Location::IDENTITY)
                .expect("second pose");
            let mut displacement = [0.; 4];
            a.displacement_bounds(&b, &mut displacement).expect("bound");
            let exact = 3. * (positions[1] - positions[0]) * multiplier;
            assert!(displacement[3] >= exact);
        }
    }

    #[test]
    fn amplified_cancellation_clearance_is_bounded_or_rejected_by_name() {
        let q = "1.00000000000000022"
            .parse::<f64>()
            .expect("finite position");
        for multiplier in [1e16, 1e6] {
            let Some(robot) = accepted_cancellation_model(multiplier, 1000.) else {
                continue;
            };
            let a = robot.state(&[q], Location::IDENTITY).expect("pose");
            let obstacle = Robot::new("cube", vec![Part::cuboid(1., 1., 1., None).expect("cube")])
                .expect("obstacle");
            let other = obstacle.state(&[], Location::IDENTITY).expect("origin");
            let clearance = a
                .clearance(&[0.; 4], &other, &[0.])
                .expect("query")
                .expect("geometry");
            let exact_gap = (3. * (q - 1.) * multiplier - 1.).max(0.);
            assert!(clearance.distance_mm <= exact_gap);
        }
    }

    #[test]
    fn amplified_cancellation_limit_violation_is_rejected() {
        let q = "1.00000000000000067"
            .parse::<f64>()
            .expect("finite position");
        for multiplier in [1e16, 1e6] {
            let Some(robot) = accepted_cancellation_model(multiplier, 18. * (multiplier / 1e16))
            else {
                continue;
            };
            assert!(matches!(
                robot.state(&[q], Location::IDENTITY),
                Err(RobotError::Query(RobotQueryError {
                    link: Some(3),
                    reason: "position uncertainty cannot certify joint limits",
                    ..
                }))
            ));
        }
    }

    #[test]
    fn multiplier_limit_accepts_boundary_and_rejects_adjacent_values() {
        for multiplier in [-1e6_f64, 1e6] {
            assert!(cancellation_model(multiplier, 1000.).is_ok());
            let outside = multiplier.abs().next_up().copysign(multiplier);
            assert!(matches!(cancellation_model(outside, 1000.),
                Err(RobotError::Invalid { name, reason:
                    "mimic multiplier magnitude exceeds 1000000" }) if name == "C"));
        }
    }

    #[test]
    fn repeated_permitted_multipliers_propagate_cancelled_operand_uncertainty() {
        let mut robot = cancellation_model(1e6, 1000.).expect("permitted multiplier");
        for (name, multiplier) in [("D", 1e6), ("E", 1e4)] {
            let target = robot.links.len() - 1;
            let index = robot
                .add_link(
                    0,
                    name,
                    vec![Part::cuboid(1., 1., 1., None).expect("cube")],
                    RobotJoint {
                        name: name.into(),
                        origin: Location::IDENTITY,
                        kind: RobotJointKind::Prismatic,
                        axis: [1., 0., 0.],
                        limits: [-1e20, 1e20],
                        speed_limit: 1.,
                    },
                )
                .expect("dependent joint");
            robot.links[index].mimic = Some(RobotMimic {
                target,
                multiplier,
                offset: 0.,
            });
            robot.links[index].position_index = None;
            robot.joint_count -= 1;
            robot.mimic_order.push(index);
        }
        let q = 1_f64.next_up();
        let a = robot.state(&[q], Location::IDENTITY).expect("first pose");
        let b = robot
            .state(&[q.next_up()], Location::IDENTITY)
            .expect("second pose");
        let mut displacement = [0.; 6];
        a.displacement_bounds(&b, &mut displacement).expect("bound");
        let exact = 3. * (q.next_up() - q) * 1e16;
        assert!(displacement[5] >= exact);
        // An error in B's converted offset reaches E even when B's rounded position is zero.
        let zero = robot
            .state(&[1.], Location::IDENTITY)
            .expect("cancellation");
        assert!(zero.pose.joint_rounding[5] >= robot.links[2].mimic_rounding[1] * 1e16);
        let obstacle = Robot::new(
            "obstacle",
            vec![Part::cuboid(1., 1., 1., None).expect("cube")],
        )
        .expect("model");
        let origin = obstacle.state(&[], Location::IDENTITY).expect("origin");
        assert!(
            a.clearance(&[0.; 6], &origin, &[0.])
                .expect("query")
                .expect("geometry")
                .distance_mm
                <= 3. * (q - 1.) * 1e16 - 1.
        );
    }

    #[test]
    fn large_unwrapped_angles_preserve_displacement_and_speed_certificates() {
        let mut robot = Robot::new("base", vec![]).expect("base");
        robot
            .add_link(
                0,
                "box",
                vec![Part::cuboid(20., 2., 2., None).expect("box")],
                RobotJoint {
                    name: "spin".into(),
                    origin: Location::IDENTITY,
                    kind: RobotJointKind::Revolute,
                    axis: [0., 0., 1.],
                    limits: [-f64::MAX, f64::MAX],
                    speed_limit: 1.,
                },
            )
            .expect("continuous joint");
        let speed = robot.speed_bounds(BaseSpeed::default()).expect("speed");
        for angle in [360000000000_f64, 360000000000000000., 360000000000000.] {
            let next = angle.next_up();
            let delta = next - angle;
            let a = robot
                .state(&[angle], Location::IDENTITY)
                .expect("large angle");
            let b = robot
                .state(&[next], Location::IDENTITY)
                .expect("adjacent angle");
            let exact = 2. * 101_f64.sqrt() * (delta.to_radians() / 2.).sin().abs();
            let mut displacement = [0.; 2];
            a.displacement_bounds(&b, &mut displacement).expect("bound");
            assert!(displacement[1] >= exact, "{} < {exact}", displacement[1]);
            assert!((displacement[1] - exact).abs() <= rounding::over(128, 20.));
            let point = Vector3::new(10., 1., 1.);
            let motion =
                (a.pose.placements[1].point(point) - b.pose.placements[1].point(point)).length();
            assert!(motion / delta <= speed[1]);
        }
        for angle in [-f64::MAX, f64::MAX, -360000000000000000.] {
            let a = robot
                .state(&[angle], Location::IDENTITY)
                .expect("finite angle");
            let b = robot
                .state(&[angle % DEGREES_PER_TURN], Location::IDENTITY)
                .expect("phase");
            assert_eq!(a.pose.placements, b.pose.placements);
            assert_eq!(a.pose.joint_positions[1], angle);
        }
    }

    #[test]
    fn mesh_motion_uses_only_vertices_referenced_by_triangles() {
        let facets = golf::facets::FacetBody::new(
            vec![
                Vector3::ZERO,
                Vector3::X,
                Vector3::Y,
                Vector3::new(1000., 0., 0.),
            ],
            vec![[0, 1, 2]],
        )
        .expect("triangle with unused point");
        let part =
            Part::from_part(golf::part::from_facet_surface(facets).expect("sheet")).expect("part");
        let robot = Robot::new("triangle", vec![part]).expect("robot");
        let a = robot.state(&[], Location::IDENTITY).expect("origin");
        let b = robot
            .state(&[], Location::rotation(0., 0., 180.).expect("turn"))
            .expect("rotated");
        let mut displacement = [0.];
        a.displacement_bounds(&b, &mut displacement).expect("bound");
        assert!(displacement[0] >= 2.);
        assert!((displacement[0] - 2.).abs() <= rounding::over(16, 2.));
        assert!((robot.links[0].reach_mm() - 1.).abs() <= rounding::over(8, 1.));
    }
}

#[cfg(test)]
mod exact_mimic_tests {
    use super::*;

    #[test]
    fn identity_mimics_certify_exact_limit_positions() {
        for multiplier in [-1., 1.] {
            let xml = format!(
                r#"<robot name="identity">
                <link name="base"/><link name="a"/><link name="b"/>
                <joint name="A" type="prismatic"><parent link="base"/><child link="a"/>
                <limit lower="0" upper="1" velocity="1"/></joint>
                <joint name="B" type="prismatic"><parent link="base"/><child link="b"/>
                <limit lower="-1" upper="1" velocity="1"/>
                <mimic joint="A" multiplier="{multiplier}"/></joint></robot>"#
            );
            let robot = Robot::from_urdf(&xml, |_| panic!("no meshes")).expect("identity mimic");
            for q in [0., 1000.] {
                let state = robot
                    .state(&[q], Location::IDENTITY)
                    .expect("exact limit pose");
                assert_eq!(state.pose.joint_positions[2], multiplier * q);
                assert_eq!(state.pose.joint_rounding[2], 0.);
            }
        }
    }
}
