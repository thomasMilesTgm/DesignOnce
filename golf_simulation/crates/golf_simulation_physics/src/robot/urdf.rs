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

const MM_PER_METRE: f64 = 1000.;
/// STL facets stay separate at sharp edges; this does not change their geometry.
const STL_FACE_ANGLE_DEGREES: f64 = 30.;

impl Robot {
    /// Loads a URDF with mesh paths relative to its directory. File URIs also work.
    /// Use [`from_urdf`](Self::from_urdf) to resolve package URIs.
    ///
    /// # Errors
    /// [`RobotError::Io`] for unreadable files; other errors are those of [`from_urdf`](Self::from_urdf).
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

    /// Imports collision geometry, or visual geometry when a link has no collisions, using golf's STL reader.
    /// `read_mesh` resolves filenames and returns STL bytes; URDF metres and radians become millimetres and degrees.
    ///
    /// # Errors
    /// [`RobotError`] names invalid links, joints, unsupported geometry, unresolved files, or malformed XML.
    /// Mesh scale must be positive; mimic, floating, and planar joints are rejected.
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
        let mut links = root
            .children()
            .filter(|n| n.has_tag_name("link"))
            .map(|node| {
                let element = Element::new(node)?;
                let collisions = node.children().any(|n| n.has_tag_name("collision"));
                let tag = if collisions { "collision" } else { "visual" };
                let parts = node
                    .children()
                    .filter(|n| n.has_tag_name(tag))
                    .map(|node| {
                        let geometry = Element {
                            node,
                            name: element.name,
                        };
                        let shape = node
                            .children()
                            .find(|n| n.has_tag_name("geometry"))
                            .and_then(|n| n.children().find(|c| c.is_element()))
                            .ok_or_else(|| geometry.error("missing geometry"))?;
                        if !shape.has_tag_name("mesh") {
                            return Err(geometry.error("geometry must be an STL mesh"));
                        }
                        let mesh = Element {
                            node: shape,
                            name: element.name,
                        };
                        let filename = shape
                            .attribute("filename")
                            .ok_or_else(|| mesh.error("missing mesh filename"))?;
                        let scale = mesh
                            .numbers::<3>(shape.attribute("scale"))?
                            .unwrap_or([1.; 3]);
                        if scale.iter().any(|v| *v <= 0.) {
                            return Err(mesh.error("mesh scale must be positive"));
                        }
                        let bytes = read_mesh(filename).map_err(|source| RobotError::Io {
                            name: format!("link {} mesh {filename}", element.name),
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
                                golf::part::from_facets(
                                    &scaled,
                                    STL_FACE_ANGLE_DEGREES.to_radians(),
                                )
                                .map_err(|e| io(&e))?,
                            )
                        };
                        let mut part = build().map_err(|source| RobotError::Geometry {
                            name: element.name.into(),
                            source,
                        })?;
                        part.move_by(&geometry.origin()?).map_err(|source| {
                            RobotError::Geometry {
                                name: element.name.into(),
                                source,
                            }
                        })?;
                        Ok(part)
                    })
                    .collect::<Result<Vec<_>, RobotError>>()?;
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
                if e.child("mimic").is_some() {
                    return Err(e.error("mimic joints are unsupported"));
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
                        ["lower", "upper"]
                            .map(|a| {
                                e.numbers::<1>(limit.attribute(a))
                                    .and_then(|v| {
                                        v.ok_or_else(|| e.error("missing position limit"))
                                    })
                                    .map(|v| convert(v[0]))
                            })
                            .into_iter()
                            .collect::<Result<Vec<_>, _>>()?
                            .try_into()
                            .map_err(|_| e.error("invalid limits"))?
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
            return Err(RobotError::invalid("URDF", "expected one base link"));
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
                return Err(RobotError::invalid("URDF", "disconnected joint cycle"));
            }
        }
        Ok(robot)
    }
}

struct Element<'a, 'input> {
    node: roxmltree::Node<'a, 'input>,
    name: &'a str,
}

impl<'a, 'input> Element<'a, 'input> {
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
