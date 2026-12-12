/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */
#![allow(clippy::disallowed_methods, reason = "tests use the system math")]

//! CONTRACT.md, Distances and contacts.

use core::f64::consts::PI;

use golf_modelling_api::DiffMethod;
use golf_modelling_api::EntityId;
use golf_modelling_api::ErrorKind;
use golf_modelling_api::Estimate;
use golf_modelling_api::How;
use golf_modelling_api::Location;
use golf_modelling_api::MeshedFaces;
use golf_modelling_api::ModellingFace;
use golf_modelling_api::Overlap;
use golf_modelling_api::Part;
use golf_modelling_api::Point3;
use golf_modelling_api::State;
use golf_modelling_api::Vector3;
use golf_modelling_api::contacts;
use golf_modelling_api::contacts_within;

/// How far a computed point or distance may be from its closed form by rounding.
const ROUNDING: f64 = 1e-9;
/// How near, relative to it, an integrated volume must be to another.
const INTEGRATED: f64 = 1e-9;
/// The distance up to which faces touch.
const TOUCH: f64 = 1e-6;

fn cube(size: f64, at: [f64; 3]) -> Part {
    let mut part = Part::cuboid(size, size, size, None).expect("a cube");
    part.move_by(&Location::translation(at[0], at[1], at[2]).expect("finite location"))
        .expect("the fixture operation accepts");
    part
}

/// The face of the part whose outward normal is `normal`.
fn facing(part: &Part, normal: Vector3) -> ModellingFace {
    part.faces()
        .iter()
        .find(|f| {
            f.normal(part)
                .is_ok_and(|n| (n - normal).length() <= ROUNDING)
        })
        .cloned()
        .expect("the part has a face with that normal")
}

fn meshed(part: &Part) -> MeshedFaces {
    MeshedFaces::of_part(part, None).expect("the part meshes")
}

/// A plate 4 thick with a hole of radius 3 along z, and a pin of `radius` in it, as long.
fn pin_in_hole(radius: f64) -> (Part, Part) {
    let mut plate = Part::cuboid(10., 20., 4., None).expect("a plate");
    plate
        .cut(&Part::cylinder(3., 4., None).expect("a pin"))
        .expect("a hole through the plate");
    (plate, Part::cylinder(radius, 4., None).expect("a pin"))
}

#[test]
fn the_meshes_overlap_estimates_the_faces_within_its_uncertainty() {
    // Flat faces are meshed exactly, so the estimate is the overlap.
    let e = meshed(&cube(10., [0.; 3]))
        .estimate_overlap(&meshed(&cube(10., [5.; 3])))
        .expect("the meshes are closed");
    assert!((e.volume - 125.).abs() <= ROUNDING * 125.);
    assert_eq!(e.uncertainty, 0.);
    let b = e.bounding_box.expect("the overlap has a box");
    assert!(b.min.abs().max_element() <= ROUNDING);
    assert!((b.max - Vector3::splat(5.)).abs().max_element() <= ROUNDING);

    // A ring 0.05 thick, meshed finely enough to measure it.
    let (plate, tight) = pin_in_hole(3.05);
    let fine = |p: &Part| {
        MeshedFaces::new(p, &p.mesh(1e-3, 15.).expect("the part meshes"), None)
            .expect("the mesh is the part's")
    };
    let e = fine(&plate)
        .estimate_overlap(&fine(&tight))
        .expect("the meshes are closed");
    // Each triangle's area times its face's deviation: the walls' only, as the flat faces' triangles
    // lie on them.
    const UNCERTAINTY: f64 = 0.1520364190299107;
    let ring = PI * (3.05f64.powi(2) - 9.) * 4.;
    assert!((e.volume - ring).abs() <= e.uncertainty);
    assert!((e.uncertainty - UNCERTAINTY).abs() <= ROUNDING);

    let e = meshed(&cube(1., [0.; 3]))
        .estimate_overlap(&meshed(&cube(1., [2., 0., 0.])))
        .expect("the meshes are closed");
    assert_eq!((e.volume, e.bounding_box), (0., None));
}

/// The mesh of `part`, less its first `leave_out` triangles, read back as an STL file: a part of
/// mesh faces, which the kernel's Booleans do not take.
fn read_as_stl(part: &Part, leave_out: usize) -> Part {
    let mesh = part.mesh(0.1, 15.).expect("the part meshes");
    let facet = |t: &[u32; 3]| {
        let corners = t
            .map(|i| {
                let p = mesh.points[i as usize];
                format!("vertex {} {} {}\n", p.x, p.y, p.z)
            })
            .concat();
        format!("facet normal 0 0 0\nouter loop\n{corners}endloop\nendfacet\n")
    };
    let facets = mesh
        .triangles
        .iter()
        .skip(leave_out)
        .map(facet)
        .collect::<String>();
    let text = format!("solid part\n{facets}endsolid part\n");
    golf_modelling_api::import_stl(text.as_bytes(), 10.).expect("an STL file")
}

#[test]
fn an_intersection_that_fails_is_estimated_on_the_meshes_with_a_warning_where_that_fails_too() {
    let other = cube(10., [5.; 3]);
    let c = contacts_within(
        &meshed(&read_as_stl(&cube(10., [0.; 3]), 0)),
        &meshed(&other),
        0.,
    )
    .expect("the parts are measured")
    .expect("the parts overlap");
    let Overlap::Failed {
        error,
        estimate: Some(e),
    } = &c.overlap
    else {
        panic!(
            "the intersection fails and the meshes' is found: {:?}",
            c.overlap
        );
    };
    assert_eq!(error.kind, ErrorKind::Unsupported, "{error}");
    // Flat faces are meshed exactly, so the estimate is the overlap.
    assert!((e.volume - 125.).abs() <= ROUNDING * 125., "{e:?}");
    let b = e.bounding_box.expect("the overlap has a box");
    assert!(b.min.abs().max_element() <= ROUNDING, "{b:?}");
    assert!(
        (b.max - Vector3::splat(5.)).abs().max_element() <= ROUNDING,
        "{b:?}"
    );
    assert_eq!(
        (c.state, c.warnings),
        (State::Overlap, Vec::<String>::new())
    );

    // A mesh with a triangle left out is open, so a Boolean of the meshes fails too.
    let c = contacts_within(
        &meshed(&read_as_stl(&cube(10., [0.; 3]), 1)),
        &meshed(&other),
        0.,
    )
    .expect("the parts are measured")
    .expect("the parts overlap");
    assert!(
        matches!(c.overlap, Overlap::Failed { estimate: None, .. }),
        "{:?}",
        c.overlap
    );
    // Faces that cross where the intersection failed still show the overlap.
    assert_eq!(c.state, State::Overlap);
    assert_eq!(
        c.warnings,
        vec![
            "the meshes' intersection, in place of the faces': overlap: a Boolean of a body with 3 \
             open edges; at the contacts' chord, estimate_overlap: a Boolean of a body with 3 open \
             edges"
                .to_owned()
        ]
    );
}

#[test]
fn touching_parts_whose_intersection_fails_and_whose_meshes_enclose_nothing_are_unclear() {
    let c = contacts_within(
        &meshed(&read_as_stl(&cube(10., [0.; 3]), 0)),
        &meshed(&cube(10., [10., 0., 0.])),
        0.,
    )
    .expect("the parts are measured")
    .expect("the parts touch");
    let Overlap::Failed { error, estimate } = &c.overlap else {
        panic!(
            "the intersection of a part made of mesh faces fails: {:?}",
            c.overlap
        );
    };
    assert_eq!(error.kind, ErrorKind::Unsupported, "{error}");
    assert_eq!(
        estimate,
        &Some(Estimate {
            volume: 0.,
            bounding_box: None,
            uncertainty: 0.,
        })
    );
    assert_eq!(
        (c.state, c.warnings),
        (State::Unclear, Vec::<String>::new())
    );
    assert!(c.nearest.distance.abs() <= golf_spaces::rounding::of(20.));
}

#[test]
fn the_closest_point_of_a_face_is_on_its_surface_or_else_its_edge() {
    let part = Part::cuboid(10., 20., 4., None).expect("a plate");
    let top = facing(&part, Vector3::Z);
    let above = top
        .closest_point(&part, Point3::new(1., 2., 5.))
        .expect("the point projects");
    assert!((above - Point3::new(1., 2., 2.)).length() <= ROUNDING);
    let beside = top
        .closest_point(&part, Point3::new(8., 2., 5.))
        .expect("the point projects");
    assert!((beside - Point3::new(5., 2., 2.)).length() <= ROUNDING);
}

#[test]
fn parts_apart_are_their_gap_apart_on_the_faces_across_it() {
    let a = cube(2., [0., 0., 0.]);
    let b = cube(2., [3., 0.5, 0.]);
    let d = a.distance_to(&b).expect("the parts are measured");
    assert!((d.distance - 1.).abs() <= ROUNDING);
    assert!((d.points[0].x - 1.).abs() <= ROUNDING);
    assert!((d.points[1].x - 2.).abs() <= ROUNDING);
    assert_eq!(
        d.faces,
        [facing(&a, Vector3::X).id(), facing(&b, -Vector3::X).id()]
    );
    let faces = facing(&a, Vector3::Z)
        .distance_to(&a, &facing(&a, -Vector3::Z), None)
        .expect("the faces are measured");
    assert!((faces.distance - 2.).abs() <= ROUNDING);
}

#[test]
fn a_pin_in_a_hole_is_coaxial_with_the_radial_gap_between_them() {
    let (plate, loose) = pin_in_hole(2.9);
    let c = contacts_within(&meshed(&plate), &meshed(&loose), 0.2)
        .expect("the parts are measured")
        .expect("the pin is within 0.2 of the hole");
    assert_eq!(c.state, State::Gap);
    assert!((c.nearest.distance - 0.1).abs() <= ROUNDING);
    let across = c
        .faces
        .iter()
        .filter(|f| f.how != How::Edge)
        .collect::<Vec<_>>();
    let [coaxial] = across.as_slice() else {
        panic!("one pair of faces lies across within 0.2: {:?}", c.faces);
    };
    let How::Coaxial {
        radii,
        gap: Some(gap),
    } = coaxial.how
    else {
        panic!("the hole and the pin are coaxial: {:?}", coaxial.how);
    };
    assert_eq!(radii, [3., 2.9]);
    assert!((gap - 0.1).abs() <= ROUNDING);
    assert_eq!(
        contacts_within(&meshed(&plate), &meshed(&loose), 0.).expect("the parts are measured"),
        None
    );
}

#[test]
fn a_pin_as_wide_as_its_hole_touches_and_a_wider_one_overlaps_by_the_ring_between() {
    let (plate, fitting) = pin_in_hole(3.);
    let c = contacts(&meshed(&plate), &meshed(&fitting), 0.).expect("the parts are measured");
    assert_eq!(c.state, State::Touch);
    let gaps = c
        .faces
        .iter()
        .filter_map(|f| match f.how {
            How::Coaxial { gap, .. } => gap,
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(gaps.len(), 1);
    assert!(gaps[0].abs() <= ROUNDING);

    let (plate, tight) = pin_in_hole(3.05);
    let c = contacts(&meshed(&plate), &meshed(&tight), 0.).expect("the parts are measured");
    assert_eq!(c.state, State::Overlap);
    let Overlap::Volume { volume, .. } = c.overlap else {
        panic!("the pin and plate share a ring: {:?}", c.overlap);
    };
    let ring = PI * (3.05f64.powi(2) - 9.) * 4.;
    assert!((volume - ring).abs() <= INTEGRATED * ring);
    let coaxial = c
        .faces
        .iter()
        .find_map(|f| match f.how {
            How::Coaxial { gap, .. } => gap,
            _ => None,
        })
        .expect("the hole and the pin are coaxial");
    assert!((coaxial + 0.05).abs() <= ROUNDING);
}

#[test]
fn a_block_on_another_faces_it_and_one_beside_it_meets_it_at_an_edge() {
    let a = cube(2., [0., 0., 0.]);
    let on = cube(2., [0.5, 0.5, 2.]);
    let c = contacts(&meshed(&a), &meshed(&on), 0.).expect("the blocks are measured");
    assert_eq!(c.state, State::Touch);
    let top: [EntityId; 2] = [facing(&a, Vector3::Z).id(), facing(&on, -Vector3::Z).id()];
    let (seated, edges): (Vec<_>, Vec<_>) = c.faces.iter().partition(|f| f.how != How::Edge);
    let [seat] = seated.as_slice() else {
        panic!("one pair of faces is seated: {seated:?}");
    };
    assert_eq!(seat.faces, top);
    assert_eq!(
        seat.how,
        How::Facing {
            normal: Vector3::Z,
            gap: 0.
        }
    );
    assert!(!edges.is_empty());

    let beside = cube(2., [2., 0., 2.]);
    let c = contacts(&meshed(&a), &meshed(&beside), 0.).expect("the blocks are measured");
    assert_eq!(c.state, State::Touch);
    assert!(c.faces.iter().all(|f| f.how == How::Edge), "{:?}", c.faces);
}

#[test]
fn a_part_inside_another_overlaps_it() {
    let c = contacts(
        &meshed(&cube(10., [0., 0., 0.])),
        &meshed(&cube(1., [0.5, 0.5, 0.5])),
        0.,
    )
    .expect("the parts are measured");
    assert_eq!(c.state, State::Overlap);
    assert_eq!(c.overlap, Overlap::Inside { inner: 1 });
}

#[test]
fn parts_further_apart_than_asked_have_no_contacts_but_a_distance() {
    let (a, b) = (
        meshed(&cube(2., [0., 0., 0.])),
        meshed(&cube(2., [3., 0., 0.])),
    );
    assert_eq!(contacts_within(&a, &b, 0.5).expect("measured"), None);
    let c = contacts(&a, &b, 0.5).expect("the parts are measured");
    assert_eq!(c.state, State::Gap);
    assert!((c.nearest.distance - 1.).abs() <= ROUNDING);
    assert_eq!(c.faces, []);
    let refused = contacts(&a, &b, -1.).expect_err("a distance below zero is refused");
    assert_eq!(refused.kind, ErrorKind::InvalidArgument);
}

fn plate() -> Part {
    Part::cuboid(40., 40., 4., None).expect("a plate")
}

#[test]
fn a_cylinder_lying_on_a_plate_touches_it_along_a_line() {
    let mut lying = Part::cylinder(3., 20., None).expect("a rod");
    lying
        .move_by(
            &(Location::translation(0., 0., 5.).expect("finite location")
                * Location::rotation(0., 90., 0.).expect("finite location"))
            .expect("finite product"),
        )
        .expect("the fixture operation accepts");
    let c = contacts(&meshed(&plate()), &meshed(&lying), 0.).expect("the parts are measured");
    assert_eq!(c.state, State::Touch);
    assert!(c.nearest.distance <= ROUNDING, "{}", c.nearest.distance);
    let gap = c
        .faces
        .iter()
        .find_map(|f| match f.how {
            How::CylinderAlongPlane { gap } => Some(gap),
            _ => None,
        })
        .expect("the rod lies along the plate");
    assert!(gap.abs() <= ROUNDING, "{gap}");
}

#[test]
fn a_cylinder_under_a_plate_is_its_gap_from_the_near_face_and_not_behind_the_far_one() {
    // The rod lies 5 under the plate's lower face. Its upper face, 9 away, has the rod behind it
    // by 15: the plate is too thin for that to be an overlap.
    let mut under = Part::cylinder(3., 20., None).expect("a rod");
    let at = (Location::translation(0., 0., -10.).expect("finite shift")
        * Location::rotation(0., 90., 0.).expect("quarter turn"))
    .expect("finite placement");
    under.move_by(&at).expect("the fixture operation accepts");
    let c = contacts_within(&meshed(&plate()), &meshed(&under), 20.)
        .expect("the parts are measured")
        .expect("parts within the distance are listed");
    assert_eq!(c.state, State::Gap, "{:?}", c.faces);
    assert!(
        (c.nearest.distance - 5.).abs() <= ROUNDING,
        "{}",
        c.nearest.distance
    );
}

#[test]
fn a_ball_resting_on_a_plate_touches_it_at_a_point_across_its_face() {
    let mut ball = Part::sphere(5., None).expect("a ball");
    ball.move_by(&Location::translation(3., 4., 7.).expect("finite location"))
        .expect("the fixture operation accepts");
    let c = contacts(&meshed(&plate()), &meshed(&ball), 0.).expect("the parts are measured");
    assert_eq!(c.state, State::Touch);
    assert!(c.nearest.distance <= ROUNDING, "{}", c.nearest.distance);
    assert!((c.nearest.points[0] - Point3::new(3., 4., 2.)).length() <= ROUNDING);
    assert!(c.faces.iter().any(|f| f.how == How::Other), "{:?}", c.faces);
}

#[test]
fn a_pin_against_one_side_of_its_hole_is_no_distance_from_it() {
    let (plate, mut pin) = pin_in_hole(2.9);
    let d = plate
        .distance_to(&{
            pin.move_by(&Location::translation(0.1, 0., 0.).expect("finite location"))
                .expect("the fixture operation accepts");
            pin
        })
        .expect("the parts are measured");
    assert!(d.distance <= TOUCH, "{}", d.distance);
}

#[test]
fn a_ball_sunk_slightly_into_a_plate_overlaps_it() {
    let mut ball = Part::sphere(5., None).expect("a ball");
    ball.move_by(&Location::translation(0., 0., 6.99).expect("finite location"))
        .expect("the fixture operation accepts");
    let c = contacts_within(&meshed(&plate()), &meshed(&ball), 0.)
        .expect("the parts are measured")
        .expect("parts that overlap are listed");
    assert_eq!(c.state, State::Overlap);
}

#[test]
fn a_press_fit_pin_in_a_blind_hole_is_coaxial_with_the_hole() {
    let mut block = Part::cuboid(20., 20., 10., None).expect("a block");
    block
        .cut(&{
            let mut part = Part::cylinder(3., 8., None).expect("a drill");
            part.move_by(&Location::translation(0., 0., 1.).expect("finite location"))
                .expect("the fixture operation accepts");
            part
        })
        .expect("a blind hole");
    let mut pin = Part::cylinder(3.05, 8., None).expect("a pin");
    pin.move_by(&Location::translation(0., 0., 4.).expect("finite location"))
        .expect("the fixture operation accepts");
    let c = contacts(&meshed(&block), &meshed(&pin), 0.).expect("the parts are measured");
    assert_eq!(c.state, State::Overlap);
    let gap = c
        .faces
        .iter()
        .find_map(|f| match f.how {
            How::Coaxial { gap, .. } => gap,
            _ => None,
        })
        .expect("the pin is coaxial with the hole");
    assert!((gap + 0.05).abs() <= ROUNDING, "{gap}");
}

#[test]
fn cubes_sunk_into_each_other_overlap_where_their_faces_cross() {
    let c = contacts(
        &meshed(&cube(2., [0., 0., 0.])),
        &meshed(&cube(2., [1., 0.5, 0.25])),
        0.,
    )
    .expect("the cubes are measured");
    assert_eq!(c.state, State::Overlap);
    let Overlap::Volume { volume, .. } = c.overlap else {
        panic!("the cubes share a box: {:?}", c.overlap);
    };
    assert!((volume - 1. * 1.5 * 1.75).abs() <= INTEGRATED * volume);
    assert!(
        c.faces.iter().any(|f| f.how == How::Crossing),
        "{:?}",
        c.faces
    );
}

fn ball_at(centre: Vector3) -> Part {
    let mut part = Part::sphere(1., None).expect("a ball");
    part.move_by(&Location::translation(centre.x, centre.y, centre.z).expect("finite location"))
        .expect("the fixture operation accepts");
    part
}

#[test]
fn balls_touching_along_a_slant_touch_and_balls_a_little_nearer_overlap() {
    let along = Vector3::new(1., 2., 3.).normalize();
    let one = meshed(&ball_at(Vector3::ZERO));
    let c = contacts(&one, &meshed(&ball_at(along * 2.)), 0.).expect("the balls are measured");
    assert_eq!(c.state, State::Touch);
    assert!(c.nearest.distance <= TOUCH, "{}", c.nearest.distance);
    let c = contacts(&one, &meshed(&ball_at(along * 1.999)), 0.).expect("the balls are measured");
    assert_eq!(c.state, State::Overlap);
}

#[test]
fn a_solid_of_a_part_inside_another_part_overlaps_it() {
    let mut two = cube(1., [20., 0., 0.]);
    two.fuse(&cube(1., [0., 0., 0.])).expect("two cubes apart");
    let c = contacts(&meshed(&two), &meshed(&cube(10., [0., 0., 0.])), 0.)
        .expect("the parts are measured");
    assert_eq!(c.state, State::Overlap);
    assert_eq!(c.overlap, Overlap::Inside { inner: 0 });
}

#[test]
fn a_small_patch_where_one_block_sits_on_another_faces_it() {
    let a = cube(2., [0., 0., 0.]);
    let corner = cube(2., [1.9, 1.9, 2.]);
    let c = contacts(&meshed(&a), &meshed(&corner), 0.).expect("the blocks are measured");
    assert_eq!(c.state, State::Touch);
    let seat = c
        .faces
        .iter()
        .find(|f| matches!(f.how, How::Facing { .. }))
        .expect("the patch faces the block below");
    assert_eq!(
        seat.faces,
        [
            facing(&a, Vector3::Z).id(),
            facing(&corner, -Vector3::Z).id()
        ]
    );
}

#[test]
fn an_overlap_is_the_exact_intersection_where_it_passes() {
    let mut owner = cube(10., [0.; 3]);
    owner.set_name("left").expect("name the left box");
    let mut right = cube(10., [5.; 3]);
    // A read-only snapshot is enough to overlap.
    let left = owner.snapshot();
    let [left_key, right_key] = [left.part().key(), right.part().key()];
    let c = left
        .overlap(&right, None)
        .expect("overlap reads a snapshot");
    assert_eq!(
        [left.part().key(), right.part().key()],
        [left_key, right_key]
    );
    for input in [&mut owner, &mut right] {
        input
            .move_by(&Location::translation(1., 0., 0.).expect("finite location"))
            .expect("each input stays editable after the overlap");
    }
    assert_eq!(
        (c.method, c.fallback.clone(), c.regions.len(), c.uncertainty),
        (DiffMethod::Exact, None, 1, 0.)
    );
    assert_eq!(c.regions[0].part().expect("overlap solid").name(), None);
    assert!((c.volume - 125.).abs() <= INTEGRATED * 125., "{}", c.volume);
}

#[test]
fn an_overlap_whose_intersection_fails_is_the_meshes_with_each_face_from_its_part() {
    let mesh = read_as_stl(&cube(10., [0.; 3]), 0);
    let other = cube(10., [5.; 3]);
    let c = mesh.overlap(&other, None).expect("the meshes are closed");
    assert_eq!((c.method, c.regions.len()), (DiffMethod::Mesh, 1));
    assert!(c.fallback.is_some());
    // Flat faces and faces of triangles lie on their meshes: the overlap is exact.
    assert!((c.volume - 125.).abs() <= ROUNDING * 125., "{}", c.volume);
    assert_eq!(c.uncertainty, 0.);
    // Three faces of each cube bound the overlap.
    let sources = c.regions[0].sources().expect("the region's faces");
    let from = |side: usize| {
        sources
            .iter()
            .filter(|f| !f.sources[side].is_empty())
            .count()
    };
    assert_eq!((from(0), from(1)), (3, 3));
    assert!(matches!(
        mesh.overlap(&other, Some(0.)),
        Err(e) if e.kind == ErrorKind::InvalidArgument
    ));
}

#[test]
fn retained_clearance_mesh_measures_the_original_after_its_part_moves() {
    let part = cube(2., [0., 0., 0.]);
    let other = meshed(&cube(2., [10., 0., 0.]));
    let saved = meshed(&part);
    let mut moved = part;
    moved
        .move_by(&Location::translation(3., 0., 0.).expect("finite location"))
        .expect("move");
    let gap = |a| {
        golf_modelling_api::distance(a, &other)
            .expect("distance")
            .distance
    };
    assert!((gap(&saved) - 8.).abs() <= ROUNDING);
    assert!((gap(&meshed(&moved)) - 5.).abs() <= ROUNDING);
}
