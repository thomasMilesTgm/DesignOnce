/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */
#![allow(clippy::disallowed_methods, reason = "tests use the system math")]

//! The mesh faces part of the contract in src/part/CONTRACT.md.

use core::f64::consts::TAU;

use golf_core::part::Issue;
use golf_core::part::ShellKind;
use golf_facets::FacetBody;
use golf_spaces::Isometry3;
use golf_spaces::Point3;

/// How near a measurement must be to its exact value, relative to it.
const NEAR: f64 = 1e-12;
const FEATURE: f64 = 0.5;

fn cube(size: f64) -> FacetBody {
    let points = (0..8)
        .map(|i| {
            Point3::new(
                size * f64::from(i & 1),
                size * f64::from((i >> 1) & 1),
                size * f64::from((i >> 2) & 1),
            )
        })
        .collect();
    let quads = [
        [0, 2, 3, 1],
        [4, 5, 7, 6],
        [0, 1, 5, 4],
        [2, 6, 7, 3],
        [0, 4, 6, 2],
        [1, 3, 7, 5],
    ];
    let triangles = quads
        .iter()
        .flat_map(|q| [[q[0], q[1], q[2]], [q[0], q[2], q[3]]])
        .collect();
    FacetBody::new(points, triangles).expect("the indices are in range")
}

/// A prism of `n` sides round the z axis, radius 1, height 1.
fn prism(n: u32) -> FacetBody {
    let mut points = Vec::new();
    for z in [0., 1.] {
        for k in 0..n {
            let a = TAU * f64::from(k) / f64::from(n);
            points.push(Point3::new(a.cos(), a.sin(), z));
        }
    }
    points.push(Point3::new(0., 0., 0.));
    points.push(Point3::new(0., 0., 1.));
    let (bottom, top) = (2 * n, 2 * n + 1);
    let mut triangles = Vec::new();
    for k in 0..n {
        let j = (k + 1) % n;
        triangles.push([k, j, j + n]);
        triangles.push([k, j + n, k + n]);
        triangles.push([bottom, j, k]);
        triangles.push([top, k + n, j + n]);
    }
    FacetBody::new(points, triangles).expect("the indices are in range")
}

#[test]
fn a_cube_mesh_with_a_cavity_turned_into_it_has_an_outer_shell_and_a_void() {
    let (outer, inner) = (cube(4.), cube(2.));
    let n = outer.points().len() as u32;
    let points = outer
        .points()
        .iter()
        .copied()
        .chain(inner.points().iter().map(|p| *p + Point3::splat(1.)))
        .collect();
    // The cavity's triangles run the other way round, so that they face into it.
    let triangles = outer
        .triangles()
        .iter()
        .copied()
        .chain(
            inner
                .triangles()
                .iter()
                .map(|&[a, b, c]| [a + n, c + n, b + n]),
        )
        .collect();
    let mesh = FacetBody::new(points, triangles).expect("the indices are in range");
    let part = golf_core::part::from_facets(&mesh, FEATURE).expect("the hollow cube converts");
    let bodies = part
        .bodies()
        .map(|(_, body)| body.shells().collect::<Vec<_>>())
        .collect::<Vec<_>>();
    assert_eq!(
        bodies,
        [part.shells().map(|(key, _)| key).collect::<Vec<_>>()]
    );
    let kinds = part
        .shells()
        .map(|(key, _)| part.shell_kind(key).expect("shell").expect("owned shell"))
        .collect::<Vec<_>>();
    assert_eq!(kinds, [ShellKind::Outer, ShellKind::Void]);
}

#[test]
fn a_sheet_does_not_change_a_closed_shells_orientation() {
    let outer = cube(4.);
    let inner = cube(2.);
    let points = outer
        .points()
        .iter()
        .copied()
        .chain(inner.points().iter().map(|p| *p + Point3::ONE))
        .chain([Point3::X * 6., Point3::X * 7., Point3::X * 6. + Point3::Y])
        .collect();
    let triangles = outer
        .triangles()
        .iter()
        .copied()
        .chain(
            inner
                .triangles()
                .iter()
                .map(|&[a, b, c]| [a + 8, c + 8, b + 8]),
        )
        .chain([[16, 17, 18]])
        .collect();
    let mesh = FacetBody::new(points, triangles).expect("all three components use stored points");
    let smooth =
        golf_core::part::from_facets(&mesh, std::f64::consts::PI).expect("smooth shell and sheet");
    assert_eq!(smooth.validate_with_warnings(), (vec![], vec![]));
    assert_eq!((smooth.bodies().count(), smooth.sheets().count()), (1, 1));
    assert!(smooth.faces().any(|(_, face)| face.loops().is_empty()));
    assert!(smooth.bodies().any(|(_, body)| body.voids.len() == 1));
    let part = golf_core::part::from_facets(&mesh, FEATURE).expect("the solid and sheet convert");
    assert_eq!(
        part.shells()
            .map(|(key, _)| part.shell_kind(key).expect("shell").expect("owned shell"))
            .collect::<Vec<_>>(),
        [ShellKind::Outer, ShellKind::Void, ShellKind::Outer]
    );
}

#[test]
fn triangles_with_one_group_share_a_shell_only_across_an_edge() {
    let points = vec![Point3::ZERO, Point3::X, Point3::Y, -Point3::X, -Point3::Y];
    for (second, shells) in [([0, 3, 4], 2), ([0, 2, 3], 1)] {
        let mesh = FacetBody::new(points.clone(), vec![[0, 1, 2], second])
            .expect("the triangles use stored points")
            .with_groups(vec![7, 7])
            .expect("each triangle has one face id");
        let part = golf_core::part::from_facets(&mesh, FEATURE).expect("both triangles convert");
        assert_eq!((part.bodies().count(), part.sheets().count()), (0, shells));
        assert_eq!(part.shells().count(), shells);
        assert_eq!(part.faces().count(), shells);
        assert_eq!(part.vertices().count(), shells);
    }
}

#[test]
fn a_cube_mesh_becomes_six_flat_faces_meeting_at_twelve_edges() {
    let part = golf_core::part::from_facets(&cube(2.), FEATURE).expect("the cube converts");
    assert_eq!(part.validate(), Vec::<Issue>::new());
    assert_eq!(
        (
            part.faces().count(),
            part.edges().count(),
            part.vertices().count()
        ),
        (6, 12, 8)
    );
    let mass = part.mass_properties().expect("every face has a domain");
    assert!((mass.volume - 8.).abs() <= NEAR * 8.);
    assert!((mass.area - 24.).abs() <= NEAR * 24.);
    assert!(
        (mass.centre.expect("the volume is not zero") - Point3::new(1., 1., 1.)).length() <= NEAR
    );
}

#[test]
fn a_faceted_cylinder_has_a_side_and_two_caps_bounded_by_closed_polylines() {
    let n = 32;
    let part = golf_core::part::from_facets(&prism(n), FEATURE).expect("the prism converts");
    assert_eq!(part.validate(), Vec::<Issue>::new());
    assert_eq!(
        (
            part.faces().count(),
            part.edges().count(),
            part.vertices().count()
        ),
        (3, 2, 2)
    );
    let area = f64::from(n) / 2. * (TAU / f64::from(n)).sin();
    let mass = part.mass_properties().expect("every face has a domain");
    assert!((mass.volume - area).abs() <= NEAR * area);
}

#[test]
fn face_ids_choose_the_faces() {
    let mesh = cube(1.);
    let ids = (0..12).collect::<Vec<u32>>();
    let part = golf_core::part::from_facets(&mesh.with_groups(ids).expect("one id each"), FEATURE)
        .expect("the cube converts");
    assert_eq!(part.validate(), Vec::<Issue>::new());
    assert_eq!((part.faces().count(), part.edges().count()), (12, 18));
    for (id, (_, face)) in part.faces().enumerate() {
        let patch = face.patch().expect("the imported face has a mesh patch");
        assert_eq!(patch.facets().groups(), Some([id as u32].as_slice()));
    }
}

#[test]
fn a_moved_mesh_part_measures_where_it_was_moved_to() {
    let part = golf_core::part::from_facets(&cube(2.), FEATURE).expect("the cube converts");
    let mut moved = part;
    moved
        .edit(|op| op.move_by(&Isometry3::translation(10., 0., 0.)))
        .expect("the translation is rigid");
    let mass = moved.mass_properties().expect("every face has a domain");
    assert!((mass.volume - 8.).abs() <= NEAR * 8.);
    assert!(
        (mass.centre.expect("the volume is not zero") - Point3::new(11., 1., 1.)).length()
            <= NEAR * 11.
    );
}

#[test]
fn a_mesh_part_is_not_mirrored() {
    let mut part = golf_core::part::from_facets(&cube(2.), FEATURE).expect("the cube converts");
    let mirror = golf_core::geometry::Mirror::new(Point3::ZERO, Point3::X).expect("a plane");
    assert_eq!(
        part.edit(|op| op.mirror_by(&mirror)).map(|_| ()),
        Err(golf_core::part::OperationError::Record(
            golf_core::part::PartError::Geometry(
                golf_core::geometry::GeometryError::UnsupportedSurface
            )
        ))
    );
}

#[test]
fn an_open_mesh_has_edges_used_once_round_its_hole() {
    // The cube with its top's two triangles left out.
    let closed = cube(1.);
    let triangles = closed.triangles()[..2]
        .iter()
        .chain(&closed.triangles()[4..])
        .copied()
        .collect();
    let open =
        FacetBody::new(closed.points().to_vec(), triangles).expect("the indices are in range");
    let part = golf_core::part::from_facets(&open, FEATURE).expect("the open box converts");
    assert_eq!(
        (
            part.faces().count(),
            part.edges().count(),
            part.vertices().count()
        ),
        (5, 12, 8)
    );
    let rim = part
        .edges()
        .filter(|&(e, _)| {
            part.edge_faces(e)
                .expect("the edge belongs to the part")
                .len()
                == 1
        })
        .collect::<Vec<_>>();
    assert_eq!(rim.len(), 4);
    assert_eq!((part.bodies().count(), part.sheets().count()), (0, 1));
    assert_eq!(part.validate(), vec![]);
    assert_eq!(part.validate(), vec![]);
}

#[test]
fn a_closed_mesh_in_one_group_is_one_face_with_no_loops() {
    let smooth = golf_core::part::from_facets(&cube(2.), 2.).expect("the cube converts");
    let one_id = golf_core::part::from_facets(
        &cube(2.).with_groups(vec![0; 12]).expect("one id each"),
        FEATURE,
    )
    .expect("the cube converts");
    for part in [smooth, one_id] {
        assert_eq!(part.validate(), Vec::<Issue>::new());
        assert_eq!((part.faces().count(), part.edges().count()), (1, 0));
        let (_, face) = part.faces().next().expect("the part has its face");
        assert!(face.loops().is_empty());
        let mass = part.mass_properties().expect("every face has a domain");
        assert!((mass.volume - 8.).abs() <= NEAR * 8.);
    }
}

#[test]
fn a_part_s_box_holds_its_faces_boxes() {
    let part = golf_core::part::from_facets(&cube(2.), FEATURE).expect("the cube converts");
    let expected = golf_bvh::Aabb {
        min: Point3::ZERO,
        max: Point3::splat(2.),
    };
    assert_eq!(part.bounds(), Ok(Some(expected)));
    assert_eq!(
        golf_core::part::Part::new()
            .expect("a part stream is available")
            .bounds(),
        Ok(None)
    );
}

#[test]
fn preparing_shell_walls_keeps_the_ordered_boxes_of_mesh_faces() {
    let part = golf_core::part::from_facets(&cube(2.), FEATURE).expect("the cube converts");
    let (key, record) = part.shells().next().expect("the cube has a shell");
    let shell = part.shell(key).expect("canonical shell");
    assert_eq!(shell.holds_face_tree(), Ok(false));
    let (faces, tree) = shell
        .prepared_shell_local()
        .expect("shell geometry prepares");
    assert_eq!(tree.len(), record.face_handles().len());
    assert_eq!(faces.len(), tree.len());
    let empty = golf_bvh::Aabb::around(core::iter::empty());
    let expected = golf_bvh::Bvh::new(
        &record
            .face_records()
            .map(|face| face.uncached().bounds_local().ok().unwrap_or(empty))
            .collect::<Vec<_>>(),
    );
    for (i, ((key, geometry), handle)) in faces.iter().zip(record.face_handles()).enumerate() {
        assert_eq!(*key, handle.key);
        assert!(geometry.is_none());
        assert_eq!(tree.aabb(i), expected.aabb(i));
    }
    let (_, warm) = shell
        .prepared_shell_local()
        .expect("reuse the prepared tree");
    assert!(std::sync::Arc::ptr_eq(&tree, &warm));
}

#[test]
fn a_mesh_face_s_domain_gives_the_patch_point_at_each_coedge_s_start() {
    let part = golf_core::part::from_facets(&cube(2.), FEATURE).expect("the cube converts");
    for (f, face) in part.faces() {
        let view = part.face(f).expect("the face is in the part");
        let held = view.bound_domain().expect("the mesh domain computes");
        let golf_core::part::FaceDomain::Facets(domain) = held.domain.as_ref() else {
            panic!("a mesh face's domain is its facets");
        };
        let patch = view.patch().expect("a mesh face has a patch");
        let starts = face
            .loops()
            .iter()
            .flatten()
            .map(|c| {
                let edge = part.edge(c.edge.key).expect("the edge is in the part");
                edge.ends()[usize::from(c.reversed)]
            })
            .collect::<Vec<_>>();
        let vertices = domain
            .vertices
            .iter()
            .map(|(v, _)| held.bindings.vertices[v].key)
            .collect::<Vec<_>>();
        assert_eq!(vertices, starts);
        for &(v, i) in &domain.vertices {
            let point = face.surface_local().isometry * patch.facets().points()[i as usize];
            let vertex = held
                .vertex(v)
                .expect("the numerical ID binds a current vertex");
            assert_eq!(point, vertex.point_local());
        }
    }
}

#[test]
fn a_faceted_cylinders_side_faces_outward_at_each_of_its_triangles() {
    let n = 32;
    let part = golf_core::part::from_facets(&prism(n), FEATURE).expect("the prism converts");
    // The side: the face whose triangles are not all level.
    let (_, side) = part
        .faces()
        .find(|(_, f)| match f.surface_local().as_geometry() {
            golf_core::geometry::Surface::Mesh(patch) => {
                patch.facets().points().iter().any(|p| p.z == 0.)
                    && patch.facets().points().iter().any(|p| p.z == 1.)
            }
            _ => false,
        })
        .expect("the prism has a side");
    let surface = side.surface_local();
    for k in 0..n {
        let a = TAU * (f64::from(k) + 0.5) / f64::from(n);
        // The middle of a side's facet, and its outward normal.
        let half = (TAU / f64::from(2 * n)).cos();
        let p = Point3::new(half * a.cos(), half * a.sin(), 0.5);
        let out = golf_spaces::Vector3::new(a.cos(), a.sin(), 0.);
        let uv = surface
            .geometry
            .project(&p, None)
            .expect("a mesh projects any point");
        assert!((surface.geometry.point(uv) - p).length() <= NEAR);
        let [du, dv] = surface.geometry.derivatives(uv);
        let normal = du.cross(dv) * if side.same_sense() { 1. } else { -1. };
        assert!(
            (normal - out).length() <= NEAR,
            "facet {k}: {normal} is not {out}"
        );
    }
}

#[test]
fn an_edge_used_twice_the_same_way_is_refused() {
    // Two triangles running the same way along the edge from 0 to 1.
    let points = vec![
        Point3::new(0., 0., 0.),
        Point3::new(1., 0., 0.),
        Point3::new(0., 1., 0.),
        Point3::new(0., -1., 0.5),
    ];
    let mesh =
        FacetBody::new(points, vec![[0, 1, 2], [0, 1, 3]]).expect("the indices are in range");
    assert_eq!(
        golf_core::part::from_facets(&mesh, FEATURE).map(|b| b.faces().count()),
        Err(golf_core::part::OperationError::Record(
            golf_core::part::PartError::Facets(
                "an edge of the mesh used more than once the same way"
            )
        ))
    );
}

#[test]
fn raw_surface_replacement_recomputes_its_domain_and_keeps_the_retained_facets() {
    let part = golf_core::part::from_facets(&cube(2.), FEATURE).expect("the cube converts");
    let (_, face) = part.faces().next().expect("the cube has faces");
    let retained = face
        .uncached()
        .domain()
        .expect("a mesh face's facets are its domain");
    let mut changed = face.clone();
    changed.surface = golf_core::geometry::Handle::new(
        changed.surface.key,
        std::sync::Arc::new(golf_core::geometry::Surface::Plane(
            golf_core::geometry::Plane,
        )),
    );
    assert!(matches!(
        retained.as_ref(),
        golf_core::part::FaceDomain::Facets(_)
    ));
    let changed = changed.uncached();
    assert!(matches!(
        changed
            .domain()
            .expect("the plane domain computes")
            .as_ref(),
        golf_core::part::FaceDomain::Parametric(_)
    ));
    assert_eq!(changed.area(), Ok(4.));
    assert_eq!(
        changed.extent_along_local(golf_spaces::Vector3::X),
        Ok(Some((0., 2.)))
    );
    assert_eq!(
        changed.bounds_local(),
        Ok(golf_bvh::Aabb {
            min: Point3::ZERO,
            max: Point3::new(2., 2., 0.)
        })
    );
}

/// Disjoint sets of cube triangles, with the requested origin, size and winding for each shell.
fn cube_shells(rows: &[(Point3, f64, bool)]) -> FacetBody {
    let mut points = Vec::new();
    let mut triangles = Vec::new();
    for &(origin, size, inward) in rows {
        let shape = cube(size);
        let offset = u32::try_from(points.len()).expect("small fixture");
        points.extend(shape.points().iter().map(|point| origin + *point));
        triangles.extend(shape.triangles().iter().map(|triangle| {
            let mut triangle = triangle.map(|i| i + offset);
            if inward {
                triangle.swap(1, 2);
            }
            triangle
        }));
    }
    FacetBody::new(points, triangles).expect("valid triangles")
}

#[test]
fn two_voids_have_one_owner_and_an_island_in_a_void_has_its_own_body() {
    let mesh = cube_shells(&[
        (Point3::ZERO, 12., false),
        (Point3::ONE, 4., true),
        (Point3::splat(7.), 3., true),
        (Point3::splat(2.), 2., false),
        (Point3::splat(2.5), 1., true),
    ]);
    let part = golf_core::part::from_facets(&mesh, FEATURE).expect("nested shells group");
    let shells = part.shells().map(|(key, _)| key).collect::<Vec<_>>();
    let groups = part
        .bodies()
        .map(|(_, body)| body.shells().collect::<Vec<_>>())
        .collect::<Vec<_>>();
    assert_eq!(
        groups,
        [
            vec![shells[0], shells[1], shells[2]],
            vec![shells[3], shells[4]]
        ]
    );
}

#[test]
fn two_overlapping_outer_shells_cannot_claim_the_same_void() {
    let mesh = cube_shells(&[
        (Point3::ZERO, 10., false),
        (Point3::splat(2.), 10., false),
        (Point3::splat(4.), 1., true),
    ]);
    let error = golf_core::part::from_facets(&mesh, FEATURE).expect_err("ambiguous containment");
    assert!(error.to_string().contains("no unique bounding shell"));
}

#[test]
fn two_nested_material_shells_cannot_claim_the_same_void() {
    let mesh = cube_shells(&[
        (Point3::ZERO, 10., false),
        (Point3::ONE, 6., false),
        (Point3::splat(2.), 1., true),
    ]);
    let error = golf_core::part::from_facets(&mesh, FEATURE).expect_err("two material owners");
    assert!(error.to_string().contains("no unique bounding shell"));
}

#[test]
fn a_cavity_between_touching_solids_groups_in_either_shell_order() {
    let mesh = cube_shells(&[
        (Point3::ZERO, 4., false),
        (Point3::new(4., 1., 1.), 2., false),
        (Point3::ONE, 1., true),
    ]);
    let part = golf_core::part::from_facets(&mesh, FEATURE).expect("touching solids");
    let shells: Vec<_> = part.shells().map(|(key, _)| key).collect();
    for order in [[0, 1, 2], [2, 1, 0]] {
        let keys = order.map(|i| shells[i]);
        let roles = golf_core::geometry::nested_shell_kinds(
            part.view(),
            &keys,
            golf_core::part::BASE_TOLERANCE,
        )
        .expect("touching outers");
        let groups = golf_core::geometry::grouped_with_roles(
            part.view(),
            keys.into_iter().zip(roles),
            golf_core::part::BASE_TOLERANCE,
        )
        .expect("cavity owner");
        assert!(groups.contains(&vec![shells[0], shells[2]]));
        assert!(groups.contains(&vec![shells[1]]));
    }
}

#[test]
fn an_inward_tetrahedron_is_a_void_only_with_volume_beyond_rounding() {
    for (height, void) in [(1e-13, false), (1e-11, true)] {
        let facets = FacetBody::new(
            vec![Point3::ZERO, Point3::X, Point3::Y, Point3::Z * height],
            vec![[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]],
        )
        .expect("tetrahedron")
        .with_groups(vec![0; 4])
        .expect("one group");
        let part = golf_core::part::from_facets(&facets, 0.);
        match void {
            true => assert!(
                part.expect_err("a void with no outer shell")
                    .to_string()
                    .contains("no unique bounding shell")
            ),
            false => {
                let part = part.expect("an outer shell");
                let (key, _) = part.shells().next().expect("one shell");
                assert_eq!(
                    part.shell_kind(key).expect("shell").expect("owned shell"),
                    ShellKind::Outer
                );
            }
        }
    }
}

#[test]
fn facet_surface_preserves_duplicate_and_nonmanifold_triangles() {
    let points = vec![Point3::ZERO, Point3::X, Point3::Y, Point3::Z];
    let triangles = vec![[0, 1, 2], [0, 1, 2], [0, 1, 3]];
    let facets =
        FacetBody::new(points.clone(), triangles.clone()).expect("finite indexed triangles");
    let part =
        golf_core::part::from_facet_surface(facets).expect("surface import preserves triangles");
    assert_eq!(part.faces().count(), 1);
    assert_eq!(part.sheets().count(), 1);
    assert_eq!(part.bodies().count(), 0);
    let (key, _) = part.faces().next().expect("one face");
    let face = part.face(key).expect("face query");
    let surface = face.surface_local();
    let golf_core::geometry::Surface::Mesh(mesh) = surface.geometry.as_ref() else {
        panic!("surface import must retain a mesh");
    };
    assert_eq!(mesh.facets().points(), points);
    assert_eq!(mesh.facets().triangles(), triangles);
}
