/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use std::collections::HashSet;

use golf_spaces::Point3;
use golf_spaces::Vector3;

use crate::geometry::AccessError;
use crate::geometry::DomainError;
use crate::geometry::Face;
use crate::geometry::GeometryError;
use crate::geometry::ProjectError;
use crate::geometry::UVmm;
use crate::geometry::VertexKey;

impl Face {
    /// The face's outward unit normal at the surface's parameters `uv`, in the body's frame; `None`
    /// where the surface has no normal.
    pub fn normal_local(&self, uv: UVmm) -> Option<Vector3> {
        self.surface_local().outward_normal(uv, self.same_sense())
    }
    /// The outward unit normal at the nearest point of the surface, in the body's frame,
    /// ignoring face loops and reversed when `same_sense` is false.
    pub fn surface_normal_at_local(&self, point: Point3) -> Result<Vector3, FaceError> {
        Ok(self
            .surface_local()
            .outward_normal_at(point, self.same_sense())?)
    }

    /// The vertices at the ends of the face's edges, in loop order, each once.
    pub fn vertex_keys(&self) -> Vec<VertexKey> {
        let mut seen = HashSet::new();
        self.loops
            .iter()
            .flatten()
            .flat_map(|coedge| coedge.edge.ends())
            .filter(|key| seen.insert(*key))
            .collect()
    }
}

/// A frame on a plane face: a point on the plane and two unit axes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PlaneFrame {
    /// The frame's origin, on the plane.
    pub origin: Point3,
    /// The frame's first axis, a unit vector in the plane.
    pub x_dir: Vector3,
    /// The face's outward unit normal.
    pub z_dir: Vector3,
}

/// Why a question about a face, such as its nearest point or its axis, cannot be answered.
#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum FaceError {
    /// The part cannot be read, or the face's placement is missing; see [`AccessError`].
    #[error(transparent)]
    Access(#[from] AccessError),
    /// The face's loops do not make a domain; see [`DomainError`].
    #[error(transparent)]
    Domain(#[from] DomainError),
    /// The face's box, needed to place a frame or axis, cannot be found; see [`DomainError`].
    #[error(transparent)]
    BoundingBox(DomainError),
    /// The nearest point of the surface cannot be found; see [`ProjectError`].
    #[error(transparent)]
    Project(#[from] ProjectError),
    /// The surface has no normal at the point, such as at the apex of a cone.
    #[error("the surface has no normal there")]
    NoNormal,
    /// An axis cannot be built from the face's surface; see [`GeometryError`].
    #[error(transparent)]
    Geometry(#[from] GeometryError),
}

impl Face {
    pub(super) fn nearest_edge_point_local(&self, point: Point3) -> Option<Point3> {
        let mut seen = HashSet::new();
        let distance = |p: &Point3| (*p - point).length();
        self.loops
            .iter()
            .flatten()
            .filter(|coedge| seen.insert(coedge.edge.key))
            .flat_map(|coedge| {
                let edge = &*coedge.edge;
                let (curve, (from, to)) = (edge.curve_local(), edge.range());
                let foot = curve.as_free().and_then(|(free, placement)| {
                    free.project_for(
                        &placement.inverse_transform_point(point),
                        None,
                        crate::geometry::ProjectionRequest::Foot(self.tolerance()),
                    )
                    .ok()
                    .filter(|t| (from.0..=to.0).contains(&t.0))
                });
                let nearest = match foot {
                    Some(t) => curve.point(t),
                    None => crate::geometry::meet::nearest(&curve, (from.0, to.0), point).point,
                };
                [nearest, curve.point(from), curve.point(to)]
            })
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))
    }
}

impl From<crate::geometry::NormalError> for FaceError {
    fn from(error: crate::geometry::NormalError) -> Self {
        match error {
            crate::geometry::NormalError::Project(error) => Self::Project(error),
            crate::geometry::NormalError::NoNormal => Self::NoNormal,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::geometry::Cylinder;
    use crate::geometry::Plane;
    use crate::geometry::Surface;

    fn unbounded(surface: Surface) -> Face {
        Face::new(
            crate::geometry::Handle::new(crate::geometry::SurfaceKey::default(), Arc::new(surface)),
            golf_spaces::Rigid::IDENTITY,
            true,
            Vec::new(),
            crate::geometry::BASE_TOLERANCE,
        )
    }

    fn bounded(surface: Surface, high: golf_spaces::Point2, tolerance: f64) -> Face {
        use golf_spaces::Point2;

        use crate::geometry::Coedge;
        use crate::geometry::Curve;
        use crate::geometry::Edge;
        use crate::geometry::Handle;
        use crate::geometry::Line;
        use crate::geometry::Pcurve;
        use crate::geometry::StoredCurve;
        use crate::geometry::Umm;
        use crate::geometry::Vertex;

        let surface = Handle::new(crate::geometry::SurfaceKey::default(), Arc::new(surface));
        let corners = [
            Point2::ZERO,
            Point2::new(high.x, 0.),
            high,
            Point2::new(0., high.y),
        ];
        let vertices = core::array::from_fn::<_, 4, _>(|i| {
            Handle::new(
                VertexKey::from_parts(i as u32 + 1, 1).expect("a nonzero key"),
                Arc::new(Vertex {
                    point_local: surface.point(UVmm(corners[i])),
                    tolerance,
                    maximum: false,
                }),
            )
        });
        let boundary = (0..4)
            .map(|i| {
                let j = (i + 1) % 4;
                let (line, placement) =
                    Line::between(&corners[i], &corners[j]).expect("distinct corners");
                let length = line.length();
                let pcurve = Arc::new(Pcurve::new(
                    Curve::Line(line),
                    golf_spaces::Rigid::new(placement).expect("a rigid line"),
                ));
                let curve = Handle::new(
                    crate::geometry::CurveKey::from_parts(i as u32 + 1, 1).expect("a nonzero key"),
                    Arc::new(
                        StoredCurve::on_surface_at_depth(surface.clone(), pcurve, 1)
                            .expect("a surface edge"),
                    ),
                );
                let edge = Handle::new(
                    crate::geometry::EdgeKey::from_parts(i as u32 + 1, 1).expect("a nonzero key"),
                    Arc::new(Edge::new(
                        curve,
                        golf_spaces::Rigid::IDENTITY,
                        (Umm(0.), Umm(length)),
                        [vertices[i].clone(), vertices[j].clone()],
                        tolerance,
                        false,
                    )),
                );
                Coedge::new(edge, false)
            })
            .collect();
        Face::new(
            surface,
            golf_spaces::Rigid::IDENTITY,
            true,
            vec![boundary],
            tolerance,
        )
    }

    /// Near the axis of an extrusion of a NURBS quarter circle a
    /// foot or a parameter at a fine face tolerance cannot be resolved. The face queries then give
    /// the ordinary projection.
    #[test]
    fn face_queries_near_the_centre_of_a_nurbs_arc_give_the_ordinary_projection() {
        const TOLERANCE: f64 = 1e-12;
        let arc = crate::nurbs::Spline::new(
            crate::nurbs::KnotVector::bezier(2).expect("quadratic knots"),
            vec![
                golf_spaces::Point2::X,
                golf_spaces::Point2::ONE,
                golf_spaces::Point2::Y,
            ],
            Some(vec![1., core::f64::consts::FRAC_1_SQRT_2, 1.]),
        )
        .expect("a quarter circle");
        let curve = crate::geometry::Curve::Nurbs(
            crate::geometry::NurbsCurve::new(arc).expect("a unit span"),
        );
        let surface: Surface =
            crate::geometry::Extrusion::new(curve, golf_spaces::Isometry2::IDENTITY)
                .expect("a quarter cylinder")
                .into();
        let query = Point3::new(1e-10 * 3f64.sqrt() / 2., 1e-10 * 0.5, 3.);
        let request = crate::geometry::ProjectionRequest::Foot(TOLERANCE);
        assert_eq!(
            surface.project_for(&query, None, request),
            Err(ProjectError::Unsettled)
        );
        let ordinary = surface
            .project(&query, None)
            .expect("the ordinary projection");
        let face = bounded(surface.clone(), golf_spaces::Point2::new(1., 6.), TOLERANCE);
        let faces = face.uncached();
        assert_eq!(faces.surface_uv_local(query), Ok((ordinary, true)));
        assert_eq!(
            faces.nearest_local(query),
            Ok((ordinary, surface.point(ordinary)))
        );
        assert_eq!(faces.foot_local(query), Ok(Some(surface.point(ordinary))));
        assert_eq!(faces.strictly_holds_local(query), Ok(true));
    }

    #[test]
    fn a_face_without_a_domain_returns_its_error_for_point_queries() {
        let face = unbounded(Surface::Plane(Plane));
        let point = Point3::new(2., 3., 4.);
        let query = face.uncached();
        assert_eq!(
            query.surface_uv_local(point),
            Err(FaceError::Domain(DomainError::NoOuterLoop))
        );
        assert_eq!(
            query.nearest_local(point),
            Err(FaceError::Domain(DomainError::NoOuterLoop))
        );
        assert_eq!(
            query.foot_local(point),
            Err(FaceError::Domain(DomainError::NoOuterLoop))
        );
        assert_eq!(
            query.strictly_holds_local(point),
            Err(FaceError::Domain(DomainError::NoOuterLoop))
        );
    }

    #[test]
    fn a_face_returns_the_foot_on_a_nurbs_sheet_for_near_and_far_points() {
        let basis = crate::nurbs::KnotVector::bezier(1).expect("linear basis");
        let patch = crate::nurbs::SplineSurface::new(
            basis.clone(),
            basis,
            vec![
                Point3::ZERO,
                Vector3::Y,
                Vector3::X,
                Vector3::X + Vector3::Y,
            ],
            None,
        )
        .expect("bilinear sheet");
        let face = bounded(
            Surface::Nurbs(crate::geometry::NurbsSurface::new(patch)),
            golf_spaces::Point2::ONE,
            crate::geometry::BASE_TOLERANCE,
        );
        let foot = Point3::new(0.25, 0.5, 0.);
        for height in [1e-9, 10.] {
            let query = foot + Vector3::Z * height;
            assert_eq!(
                face.uncached().nearest_local(query),
                Ok((UVmm::new(foot.x, foot.y), foot))
            );
            assert_eq!(face.uncached().foot_local(query), Ok(Some(foot)));
        }
    }

    #[test]
    fn ambiguous_projection_has_no_foot_and_remains_a_projection_error_for_uv() {
        let face = unbounded(Surface::Cylinder(
            Cylinder::new(2.).expect("the radius is positive"),
        ));
        assert_eq!(face.uncached().foot_local(Point3::ZERO), Ok(None));
        assert_eq!(
            face.uncached().surface_uv_local(Point3::ZERO),
            Err(FaceError::Project(ProjectError::Ambiguous))
        );
    }
}
