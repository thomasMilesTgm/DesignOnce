/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use std::path::Path;

use golf::modelling_api::ErrorKind;
use golf::modelling_api::Location;
use golf::modelling_api::ModelError;
use golf::modelling_api::Part;
use golf::spaces::Isometry3;
use golf::spaces::Rotation3;
use golf::spaces::Vector3;

use super::Robot;
use super::RobotError;
use super::RobotJoint;
use super::RobotJointKind;

/// Design limit on raw and converted mimic multipliers, restricting amplification of input rounding.
const MAX_MIMIC_MULTIPLIER: f64 = 1e6;
const MM_PER_METRE: f64 = 1000.;

impl Robot {
    /// Loads a URDF with mesh paths relative to its directory. File URIs also work.
    /// Use [`from_urdf`](Self::from_urdf) to resolve package URIs.
    ///
    /// # Errors
    /// [`RobotError::Io`] for unreadable files; other errors are those of
    /// [`from_urdf`](Self::from_urdf).
    pub fn load_urdf(path: &Path) -> Result<Self, RobotError> {
        let xml = std::fs::read_to_string(path).map_err(|source| RobotError::Io {
            name: path.display().to_string(),
            source,
        })?;
        let directory = path.parent().unwrap_or(Path::new("."));
        Self::from_urdf(&xml, |filename| {
            std::fs::read(directory.join(filename.strip_prefix("file://").unwrap_or(filename)))
        })
    }

    /// Imports visual and collision geometry separately. Queries use visuals only when collisions are absent.
    /// Boxes, cylinders and spheres become golf solids; STL meshes become triangle-preserving sheets.
    ///
    /// # Inputs
    /// `read_mesh` resolves filenames and returns STL bytes; URDF metres and radians become
    /// millimetres and degrees.
    ///
    /// # Errors
    /// [`RobotError`] names invalid links, joints, unsupported geometry, unresolved files, or
    /// malformed XML.
    /// Mesh scale must be positive; floating and planar joints are rejected.
    /// Mimic joints consume no input and retain their affine relationship.
    /// Raw and converted mimic multiplier magnitudes must not exceed 1,000,000.
    /// Out-of-limit or uncertifiable positions return errors.
    pub fn from_urdf(
        xml: &str,
        mut read_mesh: impl FnMut(&str) -> std::io::Result<Vec<u8>>,
    ) -> Result<Self, RobotError> {
        let document = roxmltree::Document::parse(xml)?;
        let root = document.root_element();
        if !root.has_tag_name("robot") {
            return Err(RobotError::invalid("URDF", "root must be robot"));
        }
        root.descendants()
            .filter(|node| {
                node.has_tag_name("joint")
                    || node.has_tag_name("collision")
                    || node.has_tag_name("visual")
            })
            .try_for_each(|node| {
                let name = node
                    .ancestors()
                    .find(|n| n.has_tag_name("joint") || n.has_tag_name("link"))
                    .and_then(|n| n.attribute("name"))
                    .unwrap_or("URDF");
                [
                    ("geometry", "duplicate geometry"),
                    ("mimic", "duplicate mimic"),
                    ("parent", "duplicate parent"),
                    ("child", "duplicate child"),
                    ("origin", "duplicate origin"),
                    ("axis", "duplicate axis"),
                    ("limit", "duplicate limit"),
                ]
                .into_iter()
                .try_for_each(|(tag, reason)| {
                    if node
                        .children()
                        .filter(|n| n.has_tag_name(tag))
                        .nth(1)
                        .is_some()
                    {
                        Err(RobotError::invalid(name, reason))
                    } else {
                        Ok(())
                    }
                })
            })?;
        let mut materials = root
            .children()
            .filter(|node| node.has_tag_name("material"))
            .filter_map(|node| node.attribute("name").map(|name| (name, node)))
            .collect::<std::collections::BTreeMap<_, _>>();
        let mut visuals = std::collections::BTreeMap::new();
        let mut links = root
            .children()
            .filter(|n| n.has_tag_name("link"))
            .map(|node| {
                let element = Element::new(node)?;
                let collisions = node.children().any(|n| n.has_tag_name("collision"));
                let tag = if collisions { "collision" } else { "visual" };
                let parts = element.parts(tag, &mut read_mesh, &mut materials)?;
                if collisions {
                    let visual = element.parts("visual", &mut read_mesh, &mut materials)?;
                    if !visual.is_empty() {
                        visuals.insert(element.name, visual);
                    }
                }
                Ok((element.name, Some(parts)))
            })
            .collect::<Result<Vec<_>, RobotError>>()?;
        for (index, (name, _)) in links.iter().enumerate() {
            if links[..index].iter().any(|(other, _)| other == name) {
                return Err(RobotError::invalid(name, "duplicate link"));
            }
        }
        let joints = root
            .children()
            .filter(|n| n.has_tag_name("joint"))
            .map(|node| {
                let e = Element::new(node)?;
                let parent = e
                    .child("parent")
                    .and_then(|n| n.attribute("link"))
                    .ok_or_else(|| e.error("missing parent"))?;
                let child = e
                    .child("child")
                    .and_then(|n| n.attribute("link"))
                    .ok_or_else(|| e.error("missing child"))?;
                if !links.iter().any(|(n, _)| *n == parent)
                    || !links.iter().any(|(n, _)| *n == child)
                {
                    return Err(e.error("parent or child link does not exist"));
                }
                let kind = match node.attribute("type") {
                    Some("fixed") => RobotJointKind::Fixed,
                    Some("revolute" | "continuous") => RobotJointKind::Revolute,
                    Some("prismatic") => RobotJointKind::Prismatic,
                    _ => return Err(e.error("unsupported joint type")),
                };
                let axis = e
                    .numbers::<3>(e.child("axis").and_then(|n| n.attribute("xyz")))?
                    .unwrap_or([1., 0., 0.]);
                let convert = |value: f64| {
                    if kind == RobotJointKind::Prismatic {
                        value * MM_PER_METRE
                    } else {
                        value.to_degrees()
                    }
                };
                let (limits, speed_limit) = if kind == RobotJointKind::Fixed {
                    ([0., 0.], 0.)
                } else {
                    let limit = e.child("limit").ok_or_else(|| e.error("missing limit"))?;
                    let speed = e
                        .numbers::<1>(limit.attribute("velocity"))?
                        .ok_or_else(|| e.error("missing velocity"))?[0];
                    let limits = if node.attribute("type") == Some("continuous") {
                        [-f64::MAX, f64::MAX]
                    } else {
                        let [lower, upper] = ["lower", "upper"].map(|a| {
                            e.numbers::<1>(limit.attribute(a))
                                .and_then(|v| v.ok_or_else(|| e.error("missing position limit")))
                                .map(|v| convert(v[0]))
                        });
                        [lower?, upper?]
                    };
                    (limits, convert(speed))
                };
                Ok((
                    parent,
                    child,
                    RobotJoint {
                        name: e.name.into(),
                        origin: e.origin()?,
                        kind,
                        axis,
                        limits,
                        speed_limit,
                    },
                ))
            })
            .collect::<Result<Vec<_>, RobotError>>()?;
        for (index, (_, child, joint)) in joints.iter().enumerate() {
            if joints[..index].iter().any(|(_, c, _)| c == child) {
                return Err(RobotError::invalid(child, "multiple parents"));
            }
            if joints[..index].iter().any(|(_, _, j)| j.name == joint.name) {
                return Err(RobotError::invalid(&joint.name, "duplicate joint"));
            }
        }
        let roots = links
            .iter()
            .enumerate()
            .filter(|(_, (name, _))| !joints.iter().any(|(_, c, _)| c == name))
            .map(|(i, _)| i)
            .collect::<Vec<_>>();
        let [base] = roots.as_slice() else {
            let name = roots
                .first()
                .and_then(|i| links.get(*i))
                .or_else(|| links.first())
                .map_or("URDF", |(name, _)| *name);
            return Err(RobotError::invalid(name, "expected one base link"));
        };
        let (name, parts) = &mut links[*base];
        let mut robot = Robot::new(
            name,
            parts
                .take()
                .ok_or_else(|| RobotError::invalid(name, "link reused"))?,
        )?;
        let mut added = vec![false; joints.len()];
        while robot.links.len() < links.len() {
            let before = robot.links.len();
            for (index, (parent, child, joint)) in joints.iter().enumerate() {
                if added[index] {
                    continue;
                }
                let Some(parent) = robot.links.iter().position(|l| l.name == *parent) else {
                    continue;
                };
                let (_, parts) = links
                    .iter_mut()
                    .find(|(n, _)| n == child)
                    .ok_or_else(|| RobotError::invalid(child, "missing link"))?;
                robot.add_link(
                    parent,
                    child,
                    parts
                        .take()
                        .ok_or_else(|| RobotError::invalid(child, "link reused"))?,
                    joint.clone(),
                )?;
                added[index] = true;
            }
            if before == robot.links.len() {
                let name = joints
                    .iter()
                    .zip(&added)
                    .find(|(_, added)| !**added)
                    .map_or("URDF", |((_, _, joint), _)| joint.name.as_str());
                return Err(RobotError::invalid(name, "disconnected joint cycle"));
            }
        }
        for node in root.children().filter(|n| n.has_tag_name("joint")) {
            let e = Element::new(node)?;
            let Some(mimic) = e.child("mimic") else {
                continue;
            };
            let target_name = mimic
                .attribute("joint")
                .ok_or_else(|| e.error("missing mimic target"))?;
            let target = robot
                .links
                .iter()
                .position(|l| l.joint.as_ref().is_some_and(|j| j.name == target_name))
                .ok_or_else(|| e.error("mimic target does not exist"))?;
            let index = robot
                .links
                .iter()
                .position(|l| l.joint.as_ref().is_some_and(|j| j.name == e.name))
                .ok_or_else(|| e.error("missing mimic joint"))?;
            let unit = |index: usize| -> Result<f64, RobotError> {
                match robot.links[index].joint.as_ref().map(|j| j.kind) {
                    Some(RobotJointKind::Revolute) => Ok(1_f64.to_degrees()),
                    Some(RobotJointKind::Prismatic) => Ok(MM_PER_METRE),
                    _ => Err(e.error("mimic requires moving joints")),
                }
            };
            let raw_multiplier = e
                .numbers::<1>(mimic.attribute("multiplier"))?
                .unwrap_or([1.])[0];
            let multiplier = raw_multiplier * (unit(index)? / unit(target)?);
            let raw_offset = e.numbers::<1>(mimic.attribute("offset"))?.unwrap_or([0.])[0];
            let offset = raw_offset * unit(index)?;
            if !multiplier.is_finite() || !offset.is_finite() {
                return Err(e.error("mimic conversion overflow"));
            }
            if raw_multiplier.abs() > MAX_MIMIC_MULTIPLIER
                || multiplier.abs() > MAX_MIMIC_MULTIPLIER
            {
                return Err(e.error("mimic multiplier magnitude exceeds 1000000"));
            }
            robot.links[index].mimic_rounding = [
                if unit(index)? == unit(target)? {
                    0.
                } else {
                    golf::spaces::rounding::over(3, multiplier.abs()).next_up()
                },
                if raw_offset == 0. {
                    0.
                } else {
                    golf::spaces::rounding::over(2, offset.abs()).next_up()
                },
            ];
            robot.links[index].mimic = Some(super::RobotMimic {
                target,
                multiplier,
                offset,
            });
        }
        let mut resolved = robot
            .links
            .iter()
            .map(|l| l.mimic.is_none())
            .collect::<Vec<_>>();
        while resolved.iter().any(|done| !done) {
            let before = robot.mimic_order.len();
            for (index, link) in robot.links.iter().enumerate() {
                if let Some(mimic) = link.mimic
                    && !resolved[index]
                    && resolved[mimic.target]
                {
                    robot.mimic_order.push(index);
                    resolved[index] = true;
                }
            }
            if before == robot.mimic_order.len() {
                let name = robot
                    .links
                    .iter()
                    .zip(&resolved)
                    .find(|(_, done)| !**done)
                    .and_then(|(l, _)| l.joint.as_ref())
                    .map_or("URDF", |j| j.name.as_str());
                return Err(RobotError::invalid(name, "mimic cycle"));
            }
        }
        robot.joint_count = 0;
        robot.links.iter_mut().for_each(|link| {
            link.position_index = if link.mimic.is_none()
                && link
                    .joint
                    .as_ref()
                    .is_some_and(|j| j.kind != RobotJointKind::Fixed)
            {
                let index = robot.joint_count;
                robot.joint_count += 1;
                Some(index)
            } else {
                None
            };
        });
        robot.links.iter_mut().for_each(|link| {
            link.visuals = visuals.remove(link.name.as_str());
        });
        Ok(robot)
    }
}

#[cfg(test)]
mod mimic_tests {
    use golf::spaces::rounding;

    use super::*;
    use crate::robot::BaseSpeed;

    const MODEL: &str = r#"<robot name="m">
        <link name="base"/><link name="follower"/><link name="leader"/><link name="chained"/>
        <joint name="follow" type="prismatic"><parent link="base"/><child link="follower"/>
          <limit lower="-1" upper="1" velocity="0.001"/>
          <mimic joint="drive" multiplier="-2" offset="0.01"/></joint>
        <joint name="drive" type="prismatic"><parent link="base"/><child link="leader"/>
          <limit lower="-1" upper="1" velocity="0.1"/></joint>
        <joint name="chain" type="prismatic"><parent link="follower"/><child link="chained"/>
          <limit lower="-2" upper="2" velocity="0.001"/>
          <mimic joint="follow" multiplier="3" offset="0.02"/></joint>
        </robot>"#;

    #[test]
    fn subnormal_mimic_rate_survives_later_amplification() {
        const STEP_MM: f64 = 1e-170;
        const SECONDS: f64 = 1.0120112665365531e150;
        const MIN_SPEED_MM_S: f64 = 0.00988131291682493;
        let mut xml = String::from(
            "<robot name='r'><link name='base'/><link name='drive_link'/>
            <joint name='drive' type='prismatic'><parent link='base'/><child link='drive_link'/>
            <limit lower='-1e147' upper='1e147' velocity='1e-323'/></joint>",
        );
        for index in 0..55 {
            let target = if index == 0 {
                "drive".into()
            } else {
                format!("copy{}", index - 1)
            };
            let multiplier = if index == 0 { "1e-6" } else { "1e6" };
            xml.push_str(&format!(
                "<link name='link{index}'/>
                <joint name='copy{index}' type='prismatic'>
                <parent link='base'/><child link='link{index}'/>
                <limit lower='-1e147' upper='1e147' velocity='1'/>
                <mimic joint='{target}' multiplier='{multiplier}'/></joint>"
            ));
        }
        xml.push_str("</robot>");
        let mut robot = Robot::from_urdf(&xml, |_| panic!("no meshes")).expect("mimic chain");
        let tool = robot
            .add_link(
                56,
                "tool",
                vec![Part::cuboid(2., 2., 2., None).expect("cube")],
                RobotJoint {
                    name: "mount".into(),
                    origin: Location::IDENTITY,
                    kind: RobotJointKind::Fixed,
                    axis: [0.; 3],
                    limits: [0.; 2],
                    speed_limit: 0.,
                },
            )
            .expect("tool");
        let speeds = robot
            .speed_bounds(BaseSpeed::default())
            .expect("finite speed bounds");
        assert!(speeds[tool] >= MIN_SPEED_MM_S);
        let a = robot.state(&[0.], Location::IDENTITY).expect("start");
        let b = robot.state(&[STEP_MM], Location::IDENTITY).expect("end");
        let displacement = (b.placements().expect("valid")[tool].position()
            - a.placements().expect("valid")[tool].position())
        .length();
        assert!(displacement / SECONDS <= speeds[tool]);
    }

    #[test]
    fn mimic_resolves_forward_targets_chains_offsets_and_target_speed() {
        let mut robot = Robot::from_urdf(MODEL, |_| panic!("no meshes")).expect("mimic model");
        assert_eq!(robot.joint_count(), 1);
        assert_eq!(robot.links()[1].position_index(), None);
        assert_eq!(robot.links()[2].position_index(), Some(0));
        let state = robot.state(&[20.], Location::IDENTITY).expect("position");
        assert_eq!(state.placements().expect("valid")[1].position().x, -30.);
        assert_eq!(state.placements().expect("valid")[3].position().x, -100.);
        assert!(robot.state(&[600.], Location::IDENTITY).is_err());
        assert!(robot.state(&[20., 30.], Location::IDENTITY).is_err());
        // Geometry on the child includes the dependent joint's motion and its dependent ancestor.
        robot
            .add_link(
                3,
                "tool",
                vec![Part::cuboid(2., 2., 2., None).expect("cube")],
                RobotJoint {
                    name: "mount".into(),
                    origin: Location::IDENTITY,
                    kind: RobotJointKind::Fixed,
                    axis: [0.; 3],
                    limits: [0.; 2],
                    speed_limit: 0.,
                },
            )
            .expect("tool");
        let speeds = robot.speed_bounds(BaseSpeed::default()).expect("bounds");
        let tighter = robot
            .speed_bounds_with(BaseSpeed::default(), &[25.])
            .expect("custom mimic rates");
        assert_eq!(tighter[4], speeds[4] / 4.);
        assert!(speeds[4] >= 800.);
        assert!((speeds[4] - 800.).abs() <= rounding::over(16, 800.));
        let a = robot.state(&[20.], Location::IDENTITY).expect("state");
        let b = robot.state(&[21.], Location::IDENTITY).expect("state");
        let movement = (a.placements().expect("valid")[4].position()
            - b.placements().expect("valid")[4].position())
        .length();
        assert_eq!(movement, 8.);
        assert!(movement <= speeds[4] * 0.01);
        let zero = Robot::from_urdf(
            &MODEL.replace("multiplier=\"-2\"", "multiplier=\"0\""),
            |_| panic!("no meshes"),
        )
        .expect("constant mimic");
        assert_eq!(
            zero.state(&[500.], Location::IDENTITY)
                .expect("constant position")
                .placements()
                .expect("valid")[1]
                .position()
                .x,
            10.
        );
    }

    #[test]
    fn mimic_rejects_missing_nonfinite_and_cyclic_relationships_by_joint_name() {
        for (from, to) in [
            ("joint=\"drive\"", "joint=\"absent\""),
            ("joint=\"drive\"", ""),
            ("joint=\"drive\"", "joint=\"follow\""),
            ("joint=\"drive\"", "joint=\"chain\""),
            ("multiplier=\"-2\"", "multiplier=\"NaN\""),
            ("offset=\"0.01\"", "offset=\"inf\""),
        ] {
            assert!(
                matches!(Robot::from_urdf(&MODEL.replace(from, to), |_| panic!("no meshes")), Err(RobotError::Invalid { name, .. }) if name == "follow")
            );
        }
    }

    #[test]
    fn continuous_and_default_mimic_angles_keep_radians_to_degrees_conversion() {
        let xml = r#"<robot name="r"><link name="base"/><link name="a"/><link name="b"/>
            <joint name="spin" type="continuous"><parent link="base"/><child link="a"/>
            <limit velocity="1"/></joint>
            <joint name="copy" type="continuous"><parent link="base"/><child link="b"/>
            <limit velocity="0.01"/><mimic joint="spin" offset="1"/></joint></robot>"#;
        let robot = Robot::from_urdf(xml, |_| panic!("no meshes")).expect("continuous mimic");
        assert_eq!(robot.joint_count(), 1);
        let state = robot
            .state(&[1080.], Location::IDENTITY)
            .expect("unlimited angle");
        let expected = Location::rotation(1_f64.to_degrees(), 0., 0.).expect("one radian");
        assert!(
            (state.placements().expect("valid")[2].vector(Vector3::Y)
                - expected.vector(Vector3::Y))
            .length()
                <= rounding::of(1080.)
        );
    }
}

struct Element<'a, 'input> {
    node: roxmltree::Node<'a, 'input>,
    name: &'a str,
}

impl<'a, 'input> Element<'a, 'input> {
    fn parts(
        &self,
        tag: &str,
        read_mesh: &mut impl FnMut(&str) -> std::io::Result<Vec<u8>>,
        materials: &mut std::collections::BTreeMap<&'a str, roxmltree::Node<'a, 'input>>,
    ) -> Result<Vec<Part>, RobotError> {
        self.node
            .children()
            .filter(|n| n.has_tag_name(tag))
            .map(|node| {
                let geometry = Element {
                    node,
                    name: self.name,
                };
                let container = geometry
                    .child("geometry")
                    .ok_or_else(|| geometry.error("missing geometry"))?;
                let mut shapes = container.children().filter(|c| c.is_element());
                let shape = shapes
                    .next()
                    .ok_or_else(|| geometry.error("missing geometry"))?;
                if shapes.next().is_some() {
                    return Err(geometry.error("expected exactly one geometry shape"));
                }
                let shape_element = Element {
                    node: shape,
                    name: self.name,
                };
                let scalar = |attribute| -> Result<f64, RobotError> {
                    let value = shape_element
                        .numbers::<1>(shape.attribute(attribute))?
                        .ok_or_else(|| geometry.error("missing primitive dimension"))?[0];
                    if value <= 0. || !(value * MM_PER_METRE).is_finite() {
                        return Err(
                            geometry.error("primitive dimensions must be positive and finite")
                        );
                    }
                    Ok(value * MM_PER_METRE)
                };
                let built = match shape.tag_name().name() {
                    "box" => {
                        let size = shape_element
                            .numbers::<3>(shape.attribute("size"))?
                            .ok_or_else(|| geometry.error("missing box size"))?;
                        if size
                            .iter()
                            .any(|v| *v <= 0. || !(v * MM_PER_METRE).is_finite())
                        {
                            return Err(geometry.error("box size must be positive and finite"));
                        }
                        let [x, y, z] = size.map(|v| v * MM_PER_METRE);
                        Part::cuboid(x, y, z, None)
                    }
                    "cylinder" => Part::cylinder(scalar("radius")?, scalar("length")?, None),
                    "sphere" => Part::sphere(scalar("radius")?, None),
                    "mesh" => {
                        let filename = shape
                            .attribute("filename")
                            .ok_or_else(|| shape_element.error("missing mesh filename"))?;
                        let scale = shape_element
                            .numbers::<3>(shape.attribute("scale"))?
                            .unwrap_or([1.; 3]);
                        if scale.iter().any(|v| *v <= 0.) {
                            return Err(shape_element.error("mesh scale must be positive"));
                        }
                        let bytes = read_mesh(filename).map_err(|source| RobotError::Io {
                            name: format!("link {} mesh {filename}", self.name),
                            source,
                        })?;
                        let build = || -> Result<Part, golf::modelling_api::ModelError> {
                            let io = |e: &dyn std::fmt::Display| {
                                ModelError::new(ErrorKind::Io, "robot STL", e.to_string())
                            };
                            let facets = golf::facets::read_stl(&bytes).map_err(|e| io(&e))?;
                            let scale = Vector3::from_array(scale) * MM_PER_METRE;
                            let scaled = golf::facets::FacetBody::new(
                                facets.points().iter().map(|p| *p * scale).collect(),
                                facets.triangles().to_vec(),
                            )
                            .map_err(|e| io(&e))?;
                            Part::from_part(
                                golf::part::from_facet_surface(scaled).map_err(|e| io(&e))?,
                            )
                        };
                        build()
                    }
                    _ => return Err(geometry.error("unsupported geometry")),
                };
                let mut part = built.map_err(|source| RobotError::Geometry {
                    name: self.name.into(),
                    source,
                })?;
                part.move_by(&geometry.origin()?)
                    .map_err(|source| RobotError::Geometry {
                        name: self.name.into(),
                        source,
                    })?;
                if let Some(material) = geometry.child("material") {
                    let material = if let Some(name) = material.attribute("name") {
                        if let Some(known) = materials.get(name) {
                            *known
                        } else if material
                            .children()
                            .any(|node| node.has_tag_name("color") || node.has_tag_name("texture"))
                        {
                            materials.insert(name, material);
                            material
                        } else {
                            return Err(RobotError::UndefinedMaterial {
                                link: self.name.into(),
                                material: name.into(),
                            });
                        }
                    } else {
                        material
                    };
                    let colour = material.children().find(|node| node.has_tag_name("color"));
                    if let Some(colour) = colour {
                        let rgba = geometry
                            .numbers::<4>(colour.attribute("rgba"))?
                            .ok_or_else(|| geometry.error("missing material rgba"))?;
                        if rgba.iter().any(|v| !(0. ..=1.).contains(v)) {
                            return Err(
                                geometry.error("material rgba must be between zero and one")
                            );
                        }
                        let [red, green, blue, alpha] = rgba.map(|v| v as f32);
                        part.set_colour(Some(golf::part::Colour {
                            red,
                            green,
                            blue,
                            alpha: Some(alpha),
                        }))
                        .map_err(|source| RobotError::Geometry {
                            name: self.name.into(),
                            source,
                        })?;
                    }
                }
                Ok(part)
            })
            .collect()
    }
    fn new(node: roxmltree::Node<'a, 'input>) -> Result<Self, RobotError> {
        let name = node
            .attribute("name")
            .ok_or_else(|| RobotError::invalid(node.tag_name().name(), "missing name"))?;
        Ok(Self { node, name })
    }
    fn error(&self, reason: &'static str) -> RobotError {
        RobotError::invalid(self.name, reason)
    }
    fn child(&self, tag: &str) -> Option<roxmltree::Node<'a, 'input>> {
        self.node.children().find(|n| n.has_tag_name(tag))
    }
    fn numbers<const N: usize>(&self, text: Option<&str>) -> Result<Option<[f64; N]>, RobotError> {
        text.map(|text| {
            text.split_whitespace()
                .map(|v| v.parse::<f64>().ok().filter(|v| v.is_finite()))
                .collect::<Option<Vec<_>>>()
                .and_then(|v| v.try_into().ok())
                .ok_or_else(|| self.error("expected finite numbers of the correct count"))
        })
        .transpose()
    }
    fn origin(&self) -> Result<Location, RobotError> {
        let origin = self.child("origin");
        let xyz = self
            .numbers::<3>(origin.and_then(|n| n.attribute("xyz")))?
            .unwrap_or([0.; 3]);
        let [r, p, y] = self
            .numbers::<3>(origin.and_then(|n| n.attribute("rpy")))?
            .unwrap_or([0.; 3]);
        Location::from_pose(Isometry3::from_parts(
            Vector3::from_array(xyz) * MM_PER_METRE,
            Rotation3::from_rotation_z(y)
                * Rotation3::from_rotation_y(p)
                * Rotation3::from_rotation_x(r),
        ))
        .map_err(|source| RobotError::Geometry {
            name: self.name.into(),
            source,
        })
    }
}

#[cfg(test)]
mod singleton_tests {
    use super::*;

    #[test]
    fn inline_materials_are_shared_in_document_order() {
        let definition = "<visual><geometry><box size='0.01 0.01 0.01'/></geometry>
            <material name='red'><color rgba='1 0 0 0.5'/></material></visual>";
        let reference = "<visual><geometry><box size='0.01 0.01 0.01'/></geometry>
            <material name='red'/></visual>";
        // Link names and the joint tree deliberately differ from document order.
        let xml = format!(
            "<robot name='r'><link name='z'>{definition}{reference}</link>
            <link name='a'>{reference}</link>
            <joint name='fixed' type='fixed'><parent link='a'/><child link='z'/></joint>
            </robot>"
        );
        let robot = Robot::from_urdf(&xml, |_| panic!("no meshes")).expect("shared material");
        let colours = robot
            .links()
            .iter()
            .flat_map(|link| link.visual_parts().iter().map(Part::colour))
            .collect::<Vec<_>>();
        assert_eq!(
            colours,
            vec![
                Some(golf::part::Colour {
                    red: 1.,
                    green: 0.,
                    blue: 0.,
                    alpha: Some(0.5),
                });
                3
            ]
        );
    }

    #[test]
    fn registered_materials_take_precedence_over_inline_redefinitions() {
        let red = "<material name='paint'><color rgba='1 0 0 0.5'/></material>";
        let blue = "<material name='paint'><color rgba='0 0 1 1'/></material>";
        for root_material in [false, true] {
            let first = if root_material {
                "".into()
            } else {
                format!("<visual><geometry><box size='0.01 0.01 0.01'/></geometry>{red}</visual>")
            };
            let root = if root_material { red } else { "" };
            let xml = format!(
                "<robot name='r'><link name='body'>{first}
                <visual><geometry><box size='0.01 0.01 0.01'/></geometry>{blue}</visual>
                </link>{root}</robot>"
            );
            let robot = Robot::from_urdf(&xml, |_| panic!("no meshes")).expect("known material");
            let parts = robot.links()[0].visual_parts();
            assert_eq!(parts.len(), if root_material { 1 } else { 2 });
            parts.iter().for_each(|part| {
                assert_eq!(
                    part.colour(),
                    Some(golf::part::Colour {
                        red: 1.,
                        green: 0.,
                        blue: 0.,
                        alpha: Some(0.5),
                    })
                )
            });
        }
    }

    #[test]
    fn undefined_and_forward_material_references_name_link_and_material() {
        for later in [
            "",
            "<visual><geometry><box size='0.01 0.01 0.01'/></geometry>
            <material name='missing'><color rgba='1 0 0 0.5'/></material></visual>",
        ] {
            let xml = format!(
                "<robot name='r'><link name='body'>
                <visual><geometry><box size='0.01 0.01 0.01'/></geometry>
                <material name='missing'/></visual>{later}</link></robot>"
            );
            let error = Robot::from_urdf(&xml, |_| panic!("no meshes"))
                .err()
                .expect("undefined material");
            assert_eq!(error.to_string(), "link body: material missing undefined");
            assert!(
                matches!(error, RobotError::UndefinedMaterial { link, material }
                if link == "body" && material == "missing")
            );
        }
    }

    #[test]
    fn duplicate_geometry_is_rejected_by_link_name() {
        for tag in ["collision", "visual"] {
            let xml = format!(
                "<robot name='r'><link name='body'><{tag}>
                <geometry><mesh filename='tiny'/></geometry>
                <geometry><box size='1 1 1'/></geometry>
                </{tag}></link></robot>"
            );
            assert!(matches!(
                Robot::from_urdf(&xml, |_| panic!("validate before reading geometry")),
                Err(RobotError::Invalid { name, reason })
                    if name == "body" && reason == "duplicate geometry"
            ));
        }
    }

    #[test]
    fn duplicate_joint_singletons_are_rejected_by_joint_name() {
        for (element, reason) in [
            ("<mimic joint='drive'/>", "duplicate mimic"),
            ("<parent link='base'/>", "duplicate parent"),
            ("<child link='tip'/>", "duplicate child"),
            ("<origin/>", "duplicate origin"),
            ("<axis xyz='1 0 0'/>", "duplicate axis"),
            ("<limit velocity='1'/>", "duplicate limit"),
        ] {
            let xml = format!(
                "<robot name='r'><link name='base'/><link name='tip'/>
                <joint name='follow' type='fixed'>{element}{element}</joint></robot>"
            );
            assert!(matches!(
                Robot::from_urdf(&xml, |_| panic!("no meshes")),
                Err(RobotError::Invalid { name, reason: actual })
                    if name == "follow" && actual == reason
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TRIANGLE: &[u8] = b"solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0.001 0 0\nvertex 0 0.001 0\nendloop\nendfacet\nendsolid t\n";

    #[test]
    fn imports_all_collision_shapes_at_their_origins() {
        for mesh in [
            "",
            "<collision><geometry><mesh filename='tiny'/></geometry></collision>",
        ] {
            let xml = format!("<robot name='r'><link name='body'>{mesh}
                <visual><geometry><mesh filename='unused'/></geometry></visual>
                <collision><geometry><box size='1 1 1'/></geometry></collision>
                <collision><origin xyz='0 0 2'/><geometry><cylinder radius='0.01' length='0.04'/></geometry></collision>
                <collision><origin xyz='0 3 0'/><geometry><sphere radius='0.02'/></geometry></collision>
                </link></robot>");
            let robot = Robot::from_urdf(&xml, |name| {
                assert!(matches!(name, "tiny" | "unused"));
                Ok(TRIANGLE.to_vec())
            })
            .expect("all supported geometry imports");
            assert_eq!(
                robot.links()[0].parts().len(),
                if mesh.is_empty() { 3 } else { 4 }
            );
            let parts = robot.links()[0].parts();
            let cylinder = parts[parts.len() - 2]
                .bounding_box()
                .expect("cylinder bounds");
            assert_eq!(cylinder.min.z, 1980.);
            assert_eq!(cylinder.max.z, 2020.);
            let sphere = parts[parts.len() - 1]
                .bounding_box()
                .expect("sphere bounds");
            assert_eq!(sphere.min.y, 2980.);
            assert_eq!(sphere.max.y, 3020.);
            let cube = Robot::new(
                "obstacle",
                vec![Part::cuboid(2., 2., 2., None).expect("cube")],
            )
            .expect("model");
            let obstacle = cube
                .state(&[], Location::translation(100., 0., 0.).expect("pose"))
                .expect("state");
            let state = robot.state(&[], Location::IDENTITY).expect("state");
            assert!(
                state
                    .clearance(&[0.], &obstacle, &[0.])
                    .expect("clearance")
                    .expect("geometry")
                    .distance_mm
                    <= 0.
            );
        }
    }

    #[test]
    fn invalid_selected_geometry_is_named_and_never_uses_visual_fallback() {
        for shape in [
            "",
            "<cone/>",
            "<box/>",
            "<sphere radius='NaN'/>",
            "<box size='1 bad 1'/>",
            "<box size='1 1 1'/><sphere radius='1'/>",
        ] {
            let xml = format!(
                "<robot name='r'><link name='body'><visual><geometry><mesh filename='unused'/></geometry></visual><collision><geometry>{shape}</geometry></collision></link></robot>"
            );
            assert!(
                matches!(Robot::from_urdf(&xml, |_| panic!("must not load visual")), Err(RobotError::Invalid { name, .. }) if name == "body")
            );
        }
    }

    #[test]
    fn visual_package_mesh_supports_nonuniform_scale_and_named_read_failures() {
        let xml = "<robot name='r'><link name='body'><visual><geometry><mesh filename='package://robot/part.stl' scale='2 3 4'/></geometry></visual></link></robot>";
        let robot = Robot::from_urdf(xml, |name| {
            assert_eq!(name, "package://robot/part.stl");
            Ok(TRIANGLE.to_vec())
        })
        .expect("resolver and nonuniform scale");
        let bounds = robot.links()[0].parts()[0].bounding_box().expect("bounds");
        assert_eq!(bounds.max, Vector3::new(2., 3., 0.));
        assert!(
            matches!(Robot::from_urdf(xml, |_| Err(std::io::ErrorKind::NotFound.into())), Err(RobotError::Io { name, .. }) if name.contains("body") && name.contains("package://robot/part.stl"))
        );
        for scale in ["0 1 1", "-1 1 1", "1 NaN 1", "1 2"] {
            assert!(
                matches!(Robot::from_urdf(&xml.replace("2 3 4", scale), |_| panic!("invalid before read")), Err(RobotError::Invalid { name, .. }) if name == "body")
            );
        }
    }
}
