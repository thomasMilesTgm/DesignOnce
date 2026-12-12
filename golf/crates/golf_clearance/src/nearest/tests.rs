/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use std::sync::Arc;

use golf_core::part::Part;
use golf_facets::FacetBody;
use golf_spaces::Isometry3;
use golf_spaces::Point3;
use golf_spaces::Vector3;
use golf_spaces::real;
use golf_spaces::rounding;

use crate::MeshedFaces;
use crate::distance;

fn sheet(points: [Point3; 3]) -> MeshedFaces<'static> {
    let facets = FacetBody::new(points.to_vec(), vec![[0, 1, 2]]).expect("a triangle mesh");
    let part = golf_core::part::from_facets(&facets, 0.).expect("an open triangle sheet");
    meshed(part)
}

fn meshed(part: Part) -> MeshedFaces<'static> {
    MeshedFaces::of_part(Arc::new(part), None).expect("the fixture meshes")
}

fn triangle() -> [Point3; 3] {
    [
        Point3::new(-20., -2., 0.),
        Point3::new(20., -2., 0.),
        Point3::new(0., 2., 0.),
    ]
}

fn pose(angle: f64, height: f64) -> Isometry3 {
    Isometry3::from_parts(
        Vector3::new(0., 0., height),
        real::rotation3(Vector3::Y, angle.to_radians()),
    )
}

#[test]
fn rotated_triangle_sheets_keep_their_seventy_millimetre_gap() {
    let a = sheet(triangle());
    let b = a.moved(&pose(30., 80.)).expect("a rigid placement");
    let found = distance(&a, &b).expect("sheet distance");
    assert!(
        (found.distance - 70.).abs() <= rounding::of(80.),
        "{found:?}"
    );
}

#[test]
fn sheet_distances_match_closed_forms_in_both_orders() {
    for (angle, height, expected) in [
        (0., 80., 80.),
        (30., 80., 70.),
        (-30., 80., 70.),
        (90., 80., 60.),
        (30., 10., 0.),
        (30., 0., 0.),
    ] {
        let a = sheet(triangle());
        let b = a.moved(&pose(angle, height)).expect("a rigid placement");
        for (a, b) in [(&a, &b), (&b, &a)] {
            let found = distance(a, b).expect("sheet distance");
            assert!(
                (found.distance - expected).abs() <= rounding::of(80.),
                "angle {angle}, height {height}: {found:?}"
            );
        }
    }
    let a = sheet(triangle()).moved(&pose(30., 0.)).expect("a rotation");
    let b = a
        .moved(&Isometry3::from_parts(
            pose(30., 0.).rotation * Vector3::Z * 80.,
            Default::default(),
        ))
        .expect("a normal offset");
    assert!(
        (distance(&a, &b).expect("parallel oblique sheets").distance - 80.).abs()
            <= rounding::of(80.)
    );
}

#[test]
fn triangle_and_solid_distances_match_closed_forms() {
    let solid = meshed(golf_ops::cuboid(100., 100., 10.).expect("a box").0)
        .moved(&Isometry3::translation(-50., -50., 0.))
        .expect("a centered box");
    for (angle, height, expected) in [
        (0., 80., 70.),
        (30., 80., 60.),
        (30., 20., 0.),
        (30., 10., 0.),
    ] {
        let a = sheet(triangle())
            .moved(&pose(angle, height))
            .expect("a rigid placement");
        for (a, b) in [(&a, &solid), (&solid, &a)] {
            let found = distance(a, b).expect("triangle to solid distance");
            assert!(
                (found.distance - expected).abs() <= rounding::of(100.),
                "angle {angle}, height {height}: {found:?}"
            );
        }
    }
}

#[test]
#[ignore = "run directly under hyperfine to compare release builds"]
fn clearance_benchmark() {
    let a = sheet(triangle());
    let b = a.moved(&pose(30., 80.)).expect("a rigid placement");
    let solid = meshed(golf_ops::cuboid(100., 100., 10.).expect("a box").0)
        .moved(&Isometry3::translation(-50., -50., 0.))
        .expect("a centered box");
    for _ in 0..1000 {
        std::hint::black_box(distance(&a, &b).expect("sheet distance"));
        std::hint::black_box(distance(&b, &solid).expect("sheet to solid distance"));
        std::hint::black_box(distance(&solid, &solid).expect("solid distance"));
    }
}

fn projected_inside(point: Point3, tri: [Point3; 3]) -> bool {
    let normal = (tri[1] - tri[0]).cross(tri[2] - tri[0]);
    (0..3).all(|i| {
        let a = tri[i];
        let b = tri[(i + 1) % 3];
        (b - a).cross(point - a).dot(normal) >= 0.
    })
}

// Enumerate vertex/face, edge/edge and edge/face features without a BVH or face refinement.
fn brute_distance(a: [Point3; 3], b: [Point3; 3]) -> f64 {
    let mut best = f64::INFINITY;
    for (a, b) in [(a, b), (b, a)] {
        let normal = (b[1] - b[0]).cross(b[2] - b[0]).normalize();
        best = a
            .into_iter()
            .filter_map(|point| {
                let height = (point - b[0]).dot(normal);
                let foot = point - height * normal;
                projected_inside(foot, b).then_some(height.abs())
            })
            .fold(best, f64::min);
        for i in 0..3 {
            let ends = [a[i], a[(i + 1) % 3]];
            let heights = ends.map(|p| (p - b[0]).dot(normal));
            if heights[0] * heights[1] < 0. {
                let t = heights[0] / (heights[0] - heights[1]);
                if projected_inside(ends[0] + t * (ends[1] - ends[0]), b) {
                    return 0.;
                }
            }
            best = (0..3)
                .map(|j| {
                    let other = [b[j], b[(j + 1) % 3]];
                    golf_spaces::segments_nearest(&ends, &other).2
                })
                .fold(best, f64::min);
        }
    }
    best
}

#[test]
fn seeded_triangle_pairs_match_exhaustive_feature_distances() {
    const SEED: u64 = 0x6a09_e667_f3bc_c909;
    const MULTIPLIER: u64 = 6364136223846793005;
    let mut seed = SEED;
    let mut coordinate = || {
        seed = seed.wrapping_mul(MULTIPLIER).wrapping_add(1);
        ((seed >> 11) as f64 / ((1_u64 << 53) as f64) - 0.5) * 80.
    };
    for case in 0..256 {
        let a = core::array::from_fn(|_| Point3::new(coordinate(), coordinate(), coordinate()));
        let b = core::array::from_fn(|_| Point3::new(coordinate(), coordinate(), coordinate()));
        let expected = brute_distance(a, b);
        let found = distance(&sheet(a), &sheet(b)).expect("random sheet distance");
        let bound = rounding::of(rounding::size_of(a.into_iter().chain(b)));
        assert!(
            (found.distance - expected).abs() <= bound,
            "case {case}: {found:?}, expected {expected}, triangles {a:?}, {b:?}"
        );
    }
}

#[test]
fn sheet_gap_survives_common_placement_and_scaling() {
    for scale in [0.01, 1., 100.] {
        for offset in [Vector3::ZERO, Vector3::splat(1e6)] {
            let a = triangle().map(|p| p * scale);
            let b = triangle().map(|p| pose(30., 80.) * p * scale);
            let common = Isometry3::from_parts(offset, real::rotation3(Vector3::X, 0.7));
            let a = a.map(|p| common * p);
            let b = b.map(|p| common * p);
            let found = distance(&sheet(a), &sheet(b)).expect("placed sheet distance");
            let bound = rounding::of(rounding::size_of(a.into_iter().chain(b)));
            assert!((found.distance - 70. * scale).abs() <= bound, "{found:?}");
        }
    }
}
