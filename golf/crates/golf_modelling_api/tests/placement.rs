/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! CONTRACT.md, Placement: locations, axes and planes, against build123d 0.13's results.

use golf_modelling_api::Axis;
use golf_modelling_api::ErrorKind;
use golf_modelling_api::Location;
use golf_modelling_api::ModelError;
use golf_modelling_api::Plane;
use golf_modelling_api::Point3;
use golf_modelling_api::Vector3;

/// How far a placed point may be from build123d's by rounding, in millimetres.
const PLACEMENT_ROUNDING: f64 = 1e-12;

fn near(found: Point3, expected: [f64; 3]) -> bool {
    (found - Point3::from(expected)).length() <= PLACEMENT_ROUNDING
}

#[test]
fn a_rotation_turns_about_x_then_the_turned_y_then_the_turned_z() {
    // build123d: Rot(30, 40, 50) * Location((1, 2, 3)).
    const TURNED: [f64; 3] = [1.2471185278987917, 0.3418721610204736, 3.511099372403285];
    let found = Location::rotation(30., 40., 50.)
        .expect("finite location")
        .point(Point3::new(1., 2., 3.));
    assert!(near(found, TURNED), "{found:?}, expected {TURNED:?}");
}

#[test]
fn locations_compose_right_to_left() {
    // build123d: Pos(1, 2, 3) * Rot(10, 20, 30) * Pos(4, 5, 6) * Rot(-15, 25, 5).
    const POSITION: [f64; 3] = [3.9580800333867368, 7.312161826157598, 9.32698184356433];
    // The same location applied to (0.5, -1, 2).
    const POINT: [f64; 3] = [5.921013676998364, 7.349389871234218, 10.508297035812932];
    let translation = Location::translation(1., 2., 3.).expect("finite location");
    let turned = (translation * Location::rotation(10., 20., 30.).expect("finite rotation"))
        .expect("finite product");
    let moved = (turned * Location::translation(4., 5., 6.).expect("finite location"))
        .expect("finite product");
    let l = (moved * Location::rotation(-15., 25., 5.).expect("finite rotation"))
        .expect("finite product");
    assert!(near(l.position(), POSITION), "{:?}", l.position());
    let p = l.point(Point3::new(0.5, -1., 2.));
    assert!(near(p, POINT), "{p:?}");
    let back = l.inverse().expect("finite inverse").point(p);
    assert!(near(back, [0.5, -1., 2.]), "{back:?}");
}

#[test]
fn a_turn_about_an_axis_keeps_the_axis_where_it_is() {
    let axis = Axis::new(Point3::new(1., 0., 0.), Vector3::new(0., 0., 2.)).expect("a direction");
    let turned = Location::about(&axis, 90.)
        .expect("finite location")
        .point(Point3::new(2., 0., 5.));
    assert!(near(turned, [1., 1., 5.]), "{turned:?}");
}

#[test]
fn named_planes_face_as_build123ds_do() {
    for (plane, x, z) in [
        (Plane::XY, [1., 0., 0.], [0., 0., 1.]),
        (Plane::YZ, [0., 1., 0.], [1., 0., 0.]),
        (Plane::ZX, [0., 0., 1.], [0., 1., 0.]),
        (Plane::XZ, [1., 0., 0.], [0., -1., 0.]),
        (Plane::YX, [0., 1., 0.], [0., 0., -1.]),
        (Plane::ZY, [0., 0., 1.], [-1., 0., 0.]),
        (Plane::BACK, [-1., 0., 0.], [0., 1., 0.]),
        (Plane::LEFT, [0., -1., 0.], [-1., 0., 0.]),
        (Plane::BOTTOM, [1., 0., 0.], [0., 0., -1.]),
    ] {
        assert_eq!((plane.x_dir(), plane.z_dir()), (x.into(), z.into()));
    }
}

#[test]
fn a_location_in_a_planes_coordinates_moves_it_along_its_own_axes() {
    // build123d: Plane(Plane.XZ * Pos(6, 0) * Rot(0, 0, 30)).
    const X_DIR: [f64; 3] = [0.866025403784439, 0., 0.5];
    let plane = Plane::XZ
        .moved_local(
            &(Location::translation(6., 0., 0.).expect("finite location")
                * Location::rotation(0., 0., 30.).expect("finite location"))
            .expect("finite product"),
        )
        .expect("finite plane");
    assert!(near(plane.origin(), [6., 0., 0.]), "{:?}", plane.origin());
    assert!(near(plane.x_dir(), X_DIR), "{:?}", plane.x_dir());
    assert!(near(plane.z_dir(), [0., -1., 0.]), "{:?}", plane.z_dir());
}

#[test]
fn local_coordinates_are_along_the_planes_axes() {
    let plane = Plane::XZ.offset(2.).expect("finite offset");
    let p = Point3::new(1., 2., 3.);
    let local = plane.to_local(p);
    assert!(near(local, [1., 3., -4.]), "{local:?}");
    assert!(near(plane.to_world(local), [1., 2., 3.]));
    let through_location = plane.location().expect("finite plane").point(local);
    assert!(near(through_location, [1., 2., 3.]), "{through_location:?}");
}

#[test]
fn a_planes_directions_are_made_unit_and_perpendicular() {
    let plane = Plane::new(
        Point3::ZERO,
        Vector3::new(2., 0., 1.),
        Vector3::new(0., 0., 3.),
    )
    .expect("directions that are not parallel");
    assert_eq!((plane.x_dir(), plane.z_dir()), (Vector3::X, Vector3::Z));
    for (x, z) in [(Vector3::X, Vector3::ZERO), (Vector3::Z, Vector3::Z)] {
        let error = Plane::new(Point3::ZERO, x, z).expect_err("no plane");
        assert_eq!(error.kind, ErrorKind::InvalidArgument);
    }
    let error = Axis::new(Point3::ZERO, Vector3::ZERO).expect_err("no direction");
    assert_eq!(ModelError::geometry(error).kind, ErrorKind::InvalidArgument);
}

#[test]
fn a_location_rejects_nonfinite_inputs_and_overflowing_products() {
    let error = Location::translation(f64::INFINITY, 0., 0.).expect_err("nonfinite shift");
    assert_eq!(error.kind, ErrorKind::InvalidArgument);
    let limit = Location::translation(f64::MAX, 0., 0.).expect("finite location");
    assert_eq!(
        (limit * limit).expect_err("translation overflow").kind,
        ErrorKind::InvalidArgument
    );
    assert_eq!(limit.position(), Vector3::X * f64::MAX);
    assert_eq!(
        Plane::XY
            .offset(f64::INFINITY)
            .expect_err("nonfinite offset")
            .kind,
        ErrorKind::InvalidArgument
    );
}

#[test]
fn a_validated_rigid_pose_converts_without_changing_the_transform() {
    let location = (Location::translation(1e6, -12., 3.).expect("finite translation")
        * Location::rotation(30., -45., 80.).expect("finite rotation"))
    .expect("composition");
    assert_eq!(Location::from(location.pose()), location);
}
