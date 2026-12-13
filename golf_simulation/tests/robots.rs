/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

// Contract: golf_simulation/CONTRACT.md, kinematic robots.

use golf::modelling_api::Location;
use golf::modelling_api::Part;
use golf::spaces::Vector3;
use golf_simulation::physics::robot::BaseSpeed;
use golf_simulation::physics::robot::Robot;
use golf_simulation::physics::robot::RobotJoint;
use golf_simulation::physics::robot::RobotJointKind;

type TestResult = Result<(), Box<dyn std::error::Error>>;

#[test]
fn articulated_point_motion_stays_within_speed_and_containment_certificates() -> TestResult {
    let mut robot = Robot::new("base", vec![Part::cuboid(4., 4., 4., None)?])?;
    let shoulder = robot.add_link(
        0,
        "arm",
        vec![Part::cuboid(40., 4., 4., None)?],
        RobotJoint {
            name: "shoulder".into(),
            origin: Location::translation(0., 0., 20.)?,
            kind: RobotJointKind::Revolute,
            axis: [0., 1., 0.],
            limits: [-90., 90.],
            speed_limit: 40.,
        },
    )?;
    robot.add_link(
        shoulder,
        "tool",
        vec![Part::cuboid(2., 2., 8., None)?],
        RobotJoint {
            name: "slide".into(),
            origin: Location::translation(20., 0., 0.)?,
            kind: RobotJointKind::Prismatic,
            axis: [1., 0., 0.],
            limits: [-5., 10.],
            speed_limit: 10.,
        },
    )?;
    const STEP: f64 = 1e-5;
    let bounds = robot.speed_bounds(BaseSpeed {
        translation_mm_s: 5.,
        rotation_degrees_s: 20.,
    })?;
    let vertices = robot
        .links()
        .iter()
        .map(|link| link.parts()[0].mesh(0.1, 10.).map(|m| m.points))
        .collect::<Result<Vec<_>, _>>()?;
    let mut movement = vec![0.; robot.links().len()];
    let mut seed = 0x73656564_u64;
    let mut random = || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (seed >> 11) as f64 / 9007199254740992.
    };
    let mut largest_ratio: f64 = 0.;
    for _ in 0..2000 {
        let phase = random();
        let q = [-80. + 160. * random(), -4. + 12. * random()];
        let rates = [40. * (2. * random() - 1.), 10. * (2. * random() - 1.)];
        let translation = 5. * (2. * random() - 1.);
        let rotation = 20. * (2. * random() - 1.);
        let base =
            (Location::translation(1e6, 0., 0.)? * Location::rotation(0., 0., phase * 360.)?)?;
        let moved_base = (Location::translation(1e6 + translation * STEP, 0., 0.)?
            * Location::rotation(0., 0., phase * 360. + rotation * STEP)?)?;
        let a = robot.state(&q, base)?;
        let b = robot.state(
            &[q[0] + rates[0] * STEP, q[1] + rates[1] * STEP],
            moved_base,
        )?;
        a.displacement_bounds(&b, &mut movement)?;
        for (i, points) in vertices.iter().enumerate() {
            for p in points {
                let actual = (a.placements()?[i].point(*p) - b.placements()?[i].point(*p)).length();
                assert!(actual <= movement[i]);
                assert!(
                    actual
                        <= bounds[i] * STEP
                            + golf::spaces::rounding::over(robot.links().len(), 1e6)
                );
                largest_ratio = largest_ratio.max(actual / (bounds[i] * STEP));
            }
        }
    }
    eprintln!("2000 seeded configurations: maximum speed/bound ratio {largest_ratio}");
    Ok(())
}

#[test]
fn external_robot_models_import_and_certify_mesh_motion() -> TestResult {
    let Some(root) = std::env::var_os("GOLF_ROBOT_MODELS") else {
        eprintln!("skipping external robot models: GOLF_ROBOT_MODELS is unset");
        return Ok(());
    };
    for (relative, count, visual_count) in [
        ("rebot_arm/urdf/ReBot_Arm_DM.urdf", 10, 34),
        ("rpo/urdf/rpo.urdf", 24, 24),
    ] {
        let robot = Robot::load_urdf(&std::path::PathBuf::from(&root).join(relative))?;
        assert_eq!(robot.links().len(), count);
        assert_eq!(
            robot
                .links()
                .iter()
                .map(|link| link.visual_parts().len())
                .sum::<usize>(),
            visual_count
        );
        assert_eq!(
            robot
                .links()
                .iter()
                .map(|link| link.parts().len())
                .sum::<usize>(),
            count
        );
        check_assembly(&robot)?;
        let mut q = vec![0.; robot.joint_count()];
        robot.links().iter().for_each(|link| {
            if let (Some(i), Some(joint)) = (link.position_index(), link.joint()) {
                q[i] = joint.limits[0] / 2. + joint.limits[1] / 2.;
            }
        });
        check_owned_placements(&robot, &q)?;
        let a = robot.state(&q, Location::IDENTITY)?;
        let b = robot.state(&q, Location::translation(3., 4., 0.)?)?;
        let mut moved = vec![0.; count];
        a.displacement_bounds(&b, &mut moved)?;
        for bound in moved {
            assert!(bound >= 5.);
        }
        assert!(
            robot
                .speed_bounds(BaseSpeed::default())?
                .iter()
                .all(|s| s.is_finite())
        );
        let distant = robot.state(&q, Location::translation(5000., 0., 0.)?)?;
        let growth = vec![0.; count];
        assert!(
            a.clearance(&growth, &distant, &growth)?
                .expect("nonempty robots")
                .distance_mm
                > 0.
        );
        assert_eq!(a.placements()?[0].point(Vector3::ZERO), Vector3::ZERO);
    }
    Ok(())
}

#[test]
fn growth_changes_the_pair_determining_clearance() -> TestResult {
    let cube = || Part::cuboid(2., 2., 2., None);
    let mut robot = Robot::new("base", vec![cube()?])?;
    robot.add_link(
        0,
        "tip",
        vec![cube()?],
        RobotJoint {
            name: "mount".into(),
            origin: Location::translation(100., 0., 0.)?,
            kind: RobotJointKind::Fixed,
            axis: [0.; 3],
            limits: [0., 0.],
            speed_limit: 0.,
        },
    )?;
    let obstacle = Robot::new("obstacle", vec![cube()?])?;
    let a = robot.state(&[], Location::IDENTITY)?;
    let b = obstacle.state(&[], Location::translation(300., 0., 0.)?)?;
    let fresh = a.clearance(&[0., 0.], &b, &[0.])?.expect("geometry");
    let grown = a.clearance(&[200., 0.], &b, &[0.])?.expect("geometry");
    assert_eq!((fresh.first_link, fresh.second_link), (1, 0));
    assert_eq!((grown.first_link, grown.second_link), (0, 0));
    Ok(())
}

thread_local! {
    static ALLOCATIONS: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
}

struct CountingAllocator;

// The system allocator owns every allocation; thread-local counting does not allocate.
unsafe impl std::alloc::GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: std::alloc::Layout) -> *mut u8 {
        ALLOCATIONS.with(|count| count.set(count.get().map(|n| n + 1)));
        unsafe { std::alloc::System.alloc(layout) }
    }
    unsafe fn alloc_zeroed(&self, layout: std::alloc::Layout) -> *mut u8 {
        ALLOCATIONS.with(|count| count.set(count.get().map(|n| n + 1)));
        unsafe { std::alloc::System.alloc_zeroed(layout) }
    }
    unsafe fn realloc(&self, ptr: *mut u8, layout: std::alloc::Layout, size: usize) -> *mut u8 {
        ALLOCATIONS.with(|count| count.set(count.get().map(|n| n + 1)));
        unsafe { std::alloc::System.realloc(ptr, layout, size) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: std::alloc::Layout) {
        unsafe { std::alloc::System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

#[test]
fn successful_and_failed_queries_allocate_nothing() -> TestResult {
    let xml = r#"<robot name="r"><link name="base"/><link name="a"/><link name="b">
        <collision><geometry><box size="0.002 0.002 0.002"/></geometry></collision></link>
        <joint name="a" type="prismatic"><parent link="base"/><child link="a"/>
        <limit lower="-1" upper="1" velocity="1"/></joint>
        <joint name="b" type="prismatic"><parent link="a"/><child link="b"/>
        <limit lower="-1" upper="1" velocity="1"/><mimic joint="a"/></joint></robot>"#;
    let robot = Robot::from_urdf(xml, |_| panic!("primitive geometry"))?;
    let mut a = robot.state(&[0.], Location::IDENTITY)?;
    let b = robot.state(&[1.], Location::IDENTITY)?;
    let mut output = [0.; 3];
    let growth = [0.; 3];
    ALLOCATIONS.with(|count| count.set(Some(0)));
    for _ in 0..1000 {
        a.update(&[0.5], Location::IDENTITY)?;
        assert!(a.clearance(&growth, &b, &growth)?.is_some());
        a.displacement_bounds(&b, &mut output)?;
        assert_eq!(a.enclosures()?.count(), 1);
    }
    let success = ALLOCATIONS.with(|count| count.replace(None));
    assert_eq!(success, Some(0));

    let cube = || Part::cuboid(2., 2., 2., None);
    let other = Robot::new("other", vec![cube()?])?;
    let far = other.state(&[], Location::translation(1e308, 0., 0.)?)?;
    let opposite = other.state(&[], Location::translation(-1e308, 0., 0.)?)?;
    let mut overflow = Robot::new("base", vec![])?;
    overflow.add_link(
        0,
        "far",
        vec![],
        RobotJoint {
            name: "offset".into(),
            origin: Location::IDENTITY,
            kind: RobotJointKind::Prismatic,
            axis: [1., 0., 0.],
            limits: [-f64::MAX, f64::MAX],
            speed_limit: 1.,
        },
    )?;
    let mut overflow_state = overflow.state(&[0.], Location::IDENTITY)?;
    let huge = Location::translation(1e308, 0., 0.)?;
    ALLOCATIONS.with(|count| count.set(Some(0)));
    for _ in 0..1000 {
        assert!(a.update(&[], Location::IDENTITY).is_err());
        assert!(a.placements().is_err());
        assert!(a.enclosures().is_err());
        assert!(a.clearance(&growth, &b, &growth).is_err());
        assert!(b.clearance(&growth, &a, &growth).is_err());
        assert!(a.displacement_bounds(&b, &mut output).is_err());
        assert!(b.displacement_bounds(&a, &mut output).is_err());
        assert!(a.update(&[f64::NAN], Location::IDENTITY).is_err());
        assert!(a.update(&[1001.], Location::IDENTITY).is_err());
        a.update(&[0.], Location::IDENTITY)?;
        assert!(a.clearance(&[], &b, &growth).is_err());
        assert!(a.clearance(&[0., -1., 0.], &b, &growth).is_err());
        assert!(a.clearance(&growth, &b, &[0., f64::NAN, 0.]).is_err());
        assert!(a.displacement_bounds(&b, &mut []).is_err());
        assert!(a.displacement_bounds(&far, &mut output).is_err());
        assert!(overflow_state.update(&[f64::MAX], huge).is_err());
        assert!(far.clearance(&[0.], &opposite, &[0.]).is_err());
        assert!(far.displacement_bounds(&opposite, &mut [0.]).is_err());
    }
    let failure = ALLOCATIONS.with(|count| count.replace(None));
    assert_eq!(failure, Some(0));
    let error = a
        .update(&[1001.], Location::IDENTITY)
        .expect_err("limit violation");
    assert_eq!((error.robot, error.link), (0, Some(1)));
    assert_eq!(robot.links()[1].joint().expect("joint").name, "a");
    eprintln!("1000 successful cycles and 1000 failure cycles: zero allocations");
    Ok(())
}

#[test]
fn guide_robot_example() -> TestResult {
    use golf::modelling_api::Location;
    use golf::modelling_api::Part;
    use golf_simulation::physics::robot::BaseSpeed;
    use golf_simulation::physics::robot::Robot;
    use golf_simulation::physics::robot::RobotJoint;
    use golf_simulation::physics::robot::RobotJointKind;

    let mut robot = Robot::new("base", vec![Part::cuboid(20., 20., 10., None)?])?;
    robot.add_link(
        0,
        "arm",
        vec![Part::cuboid(100., 10., 10., None)?],
        RobotJoint {
            name: "shoulder".into(),
            origin: Location::translation(0., 0., 10.)?,
            kind: RobotJointKind::Revolute,
            axis: [0., 0., 1.],
            limits: [-180., 180.],
            speed_limit: 60.,
        },
    )?;
    let speeds = robot.speed_bounds(BaseSpeed::default())?;
    let mut now = robot.state(&[0.], Location::IDENTITY)?;
    let earlier = robot.state(&[0.], Location::IDENTITY)?;
    now.update(&[1.], Location::IDENTITY)?;
    let mut displacement = vec![0.; robot.links().len()];
    now.displacement_bounds(&earlier, &mut displacement)?;
    let age_seconds = 0.02;
    // Application-selected extra growth, in mm, also covers numerical uncertainty.
    let geometric_margin_mm = 0.001;
    let contained = displacement
        .iter()
        .zip(&speeds)
        .all(|(moved, speed)| *moved <= speed * age_seconds + geometric_margin_mm);
    assert!(contained);
    let neighbour = robot.state(&[45.], Location::translation(1000., 0., 0.)?)?;
    let own_growth = vec![0.; robot.links().len()];
    let neighbour_growth = speeds
        .iter()
        .map(|s| s * age_seconds + geometric_margin_mm)
        .collect::<Vec<_>>();
    let clearance = now.clearance(&own_growth, &neighbour, &neighbour_growth)?;
    assert!(clearance.is_some_and(|bound| bound.distance_mm > 0.));
    Ok::<(), Box<dyn std::error::Error>>(())
}

#[test]
fn guide_robot_example_matches_documented_source() {
    let guide = include_str!("../GUIDE.md")
        .split("## Kinematic robots")
        .nth(1)
        .expect("robot section")
        .split("```rust\n")
        .nth(1)
        .expect("Rust example")
        .split("\n```")
        .next()
        .expect("example body")
        .replace("# Ok", "Ok");
    let test = include_str!("robots.rs")
        .split("fn guide_robot_example() -> TestResult {\n")
        .nth(1)
        .expect("example test")
        .split("\n}\n")
        .next()
        .expect("test body");
    let normalize = |text: &str| text.split_whitespace().collect::<String>();
    assert_eq!(normalize(&guide), normalize(test));
}

#[test]
fn displayed_enclosures_follow_placements_and_reject_invalid_states() -> TestResult {
    let mut robot = Robot::new("empty", vec![])?;
    robot.add_link(
        0,
        "cube",
        vec![Part::cuboid(2., 2., 2., None)?],
        RobotJoint {
            name: "slide".into(),
            origin: Location::IDENTITY,
            kind: RobotJointKind::Prismatic,
            axis: [1., 0., 0.],
            limits: [0., 10.],
            speed_limit: 1.,
        },
    )?;
    let mut state = robot.state(&[0.], Location::IDENTITY)?;
    let original = state.enclosures()?.collect::<Vec<_>>();
    assert_eq!(original.len(), 1);
    assert_eq!(original[0].link, 1);
    state.update(&[5.], Location::translation(10., 0., 0.)?)?;
    let moved = state.enclosures()?.collect::<Vec<_>>();
    assert_eq!(moved.len(), 1);
    assert_eq!(moved[0].radius_mm, original[0].radius_mm);
    assert_eq!(
        moved[0].segment_mm,
        original[0].segment_mm.map(|[x, y, z]| [x + 15., y, z]),
    );
    assert!(state.update(&[11.], Location::IDENTITY).is_err());
    assert!(state.enclosures().is_err());
    Ok(())
}

#[test]
fn supplied_rates_scale_a_prismatic_chain_and_reject_invalid_inputs() -> TestResult {
    use golf::spaces::rounding;
    use golf_simulation::physics::robot::RobotError;

    let mut robot = Robot::new("base", vec![])?;
    let first = robot.add_link(
        0,
        "first",
        vec![Part::cuboid(2., 2., 2., None)?],
        RobotJoint {
            name: "slide_one".into(),
            origin: Location::IDENTITY,
            kind: RobotJointKind::Prismatic,
            axis: [1., 0., 0.],
            limits: [0., 10.],
            speed_limit: 8.,
        },
    )?;
    robot.add_link(
        first,
        "second",
        vec![Part::cuboid(2., 2., 2., None)?],
        RobotJoint {
            name: "slide_two".into(),
            origin: Location::IDENTITY,
            kind: RobotJointKind::Prismatic,
            axis: [0., 1., 0.],
            limits: [0., 10.],
            speed_limit: 4.,
        },
    )?;
    let base = BaseSpeed::default();
    let imported = robot.speed_bounds(base)?;
    let tighter = robot.speed_bounds_with(base, &[2., 1.])?;
    assert_eq!(
        imported,
        vec![
            0.,
            (8. + rounding::over(2, 8.)).next_up(),
            (12. + rounding::over(3, 12.)).next_up()
        ]
    );
    assert_eq!(
        tighter,
        vec![
            0.,
            (2. + rounding::over(2, 2.)).next_up(),
            (3. + rounding::over(3, 3.)).next_up()
        ]
    );
    assert_eq!(
        tighter,
        imported.iter().map(|speed| speed / 4.).collect::<Vec<_>>()
    );
    assert_eq!(robot.speed_bounds_with(base, &[0., 0.])?, vec![0.; 3]);
    for rates in [vec![], vec![1.], vec![1., 2., 3.]] {
        assert!(matches!(robot.speed_bounds_with(base, &rates),
            Err(RobotError::Invalid { name, reason: "wrong independent joint rate count" })
                if name == "joint rates"));
    }
    for rate in [-1., f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        assert!(matches!(robot.speed_bounds_with(base, &[1., rate]),
            Err(RobotError::Invalid { name, reason: "rate must be nonnegative and finite" })
                if name == "slide_two"));
    }
    Ok(())
}

#[test]
fn visuals_preserve_collision_query_bits_and_materials() -> TestResult {
    let collision = "<collision><geometry><box size='0.01 0.02 0.03'/></geometry></collision>";
    let xml = |visual: &str| {
        format!(
            "<robot name='r'><material name='red'><color rgba='1 0 0 0.5'/></material><link name='base'>{collision}{visual}</link></robot>"
        )
    };
    let plain = Robot::from_urdf(&xml(""), |_| panic!("no meshes"))?;
    let shown = Robot::from_urdf(
        &xml(
            "<visual><origin xyz='10 20 30'/><geometry><sphere radius='1'/></geometry><material name='red'/></visual>",
        ),
        |_| panic!("no meshes"),
    )?;
    let visual = &shown.links()[0].visual_parts()[0];
    assert_eq!(
        visual.colour(),
        Some(golf::part::Colour {
            red: 1.,
            green: 0.,
            blue: 0.,
            alpha: Some(0.5)
        })
    );
    assert_eq!(
        visual.bounding_box()?.max,
        Vector3::new(11000., 21000., 31000.)
    );
    assert_eq!(plain.links()[0].visual_parts().len(), 1);
    let speeds = |r: &Robot| {
        r.speed_bounds(BaseSpeed {
            translation_mm_s: 1.,
            rotation_degrees_s: 10.,
        })
        .map(|v| v.into_iter().map(f64::to_bits).collect::<Vec<_>>())
    };
    assert_eq!(speeds(&plain)?, speeds(&shown)?);
    let a = plain.state(&[], Location::IDENTITY)?;
    let b = shown.state(&[], Location::IDENTITY)?;
    let other = plain.state(&[], Location::translation(100., 0., 0.)?)?;
    let ca = a.clearance(&[2.], &other, &[3.])?.expect("geometry");
    let cb = b.clearance(&[2.], &other, &[3.])?.expect("geometry");
    assert_eq!(ca.distance_mm.to_bits(), cb.distance_mm.to_bits());
    assert_eq!(
        (ca.first_link, ca.second_link),
        (cb.first_link, cb.second_link)
    );
    let mut da = [0.];
    let mut db = [0.];
    a.displacement_bounds(&other, &mut da)?;
    let moved = shown.state(&[], Location::translation(100., 0., 0.)?)?;
    b.displacement_bounds(&moved, &mut db)?;
    assert_eq!(da.map(f64::to_bits), db.map(f64::to_bits));
    let enclosure = |state: &golf_simulation::physics::robot::RobotState<'_>| -> Result<Vec<_>, _> {
        state.enclosures().map(|items| {
            items
                .map(|e| {
                    (
                        e.link,
                        e.segment_mm.map(|p| p.map(f64::to_bits)),
                        e.radius_mm.to_bits(),
                    )
                })
                .collect()
        })
    };
    assert_eq!(enclosure(&a)?, enclosure(&b)?);
    for shape in ["<cone/>", "<sphere radius='-1'/>"] {
        let bad = xml(&format!("<visual><geometry>{shape}</geometry></visual>"));
        assert!(
            matches!(Robot::from_urdf(&bad, |_| panic!("no meshes")), Err(golf_simulation::physics::robot::RobotError::Invalid { name, .. }) if name == "base")
        );
    }
    Ok(())
}

fn check_assembly(robot: &Robot) -> TestResult {
    use golf::modelling_api::AssemblyTransferImport;
    use golf::transfer::Definition;
    use golf_simulation::physics::robot::RobotGeometry;
    for geometry in [RobotGeometry::Visual, RobotGeometry::Collision] {
        let model = robot.assembly(geometry)?;
        assert_eq!(model.parts.len(), robot.links().len());
        assert_eq!(model.layout.assemblies.len(), robot.links().len());
        for (index, link) in robot.links().iter().enumerate() {
            assert_eq!(model.parts[index].name(), Some(link.name()));
            let occurrence = &model.layout.assemblies[index].children[0];
            assert_eq!(occurrence.target, Definition::Part(index));
            assert_eq!(occurrence.name.as_deref(), Some(link.name()));
            if let Some(parent) = link.parent() {
                assert_eq!(
                    model.layout.assemblies[parent]
                        .children
                        .iter()
                        .filter(|p| p.target == Definition::Assembly(index))
                        .count(),
                    1
                );
            }
        }
        let bytes = robot.export_transfer(geometry, 0.5, 15.)?;
        let restored = AssemblyTransferImport::read(&bytes)?;
        assert!(restored.warnings.is_empty(), "{:?}", restored.warnings);
        assert_eq!(restored.model.layout, model.layout);
        assert_eq!(restored.model.parts.len(), robot.links().len());
        for (part, link) in restored.model.parts.iter().zip(robot.links()) {
            assert_eq!(part.name(), Some(link.name()));
        }
        let zero = robot.state(&vec![0.; robot.joint_count()], Location::IDENTITY)?;
        let mut world = vec![Location::IDENTITY; robot.links().len()];
        for (index, link) in robot.links().iter().enumerate() {
            let siblings = link
                .parent()
                .map_or(&restored.model.layout.roots, |parent| {
                    &restored.model.layout.assemblies[parent].children
                });
            let occurrence = siblings
                .iter()
                .find(|p| p.target == Definition::Assembly(index))
                .expect("one assembly occurrence per link");
            let local = Location::from(occurrence.location.to_kernel()?);
            world[index] = match link.parent() {
                Some(parent) => (world[parent] * local)?,
                None => local,
            };
            // Allow rounding from inverse, relative and world composition along the tree.
            let rounding = golf::spaces::rounding::over(
                4 * robot.links().len(),
                golf::spaces::rounding::size_of([
                    world[index].position(),
                    zero.placements()?[index].position(),
                ]) + 1.,
            );
            for point in [Vector3::ZERO, Vector3::X, Vector3::Y, Vector3::Z] {
                assert!(
                    (world[index].point(point) - zero.placements()?[index].point(point)).length()
                        <= rounding
                );
            }
        }
        eprintln!(
            "{geometry:?}: {} link occurrences round-tripped, {} transfer bytes",
            model.parts.len(),
            bytes.len()
        );
    }
    Ok(())
}

#[test]
fn link_parts_keep_overlapping_solids_and_meshes_and_empty_frames() -> TestResult {
    use golf_simulation::physics::robot::RobotGeometry;
    let xml = "<robot name='r'><link name='body'>
        <visual><geometry><box size='0.002 0.002 0.002'/></geometry><material><color rgba='1 0 0 1'/></material></visual>
        <visual><geometry><box size='0.002 0.002 0.002'/></geometry></visual>
        <visual><geometry><mesh filename='triangle'/></geometry></visual>
        <visual><geometry><mesh filename='triangle'/></geometry></visual>
        <collision><geometry><box size='0.001 0.001 0.001'/></geometry></collision>
        <collision><geometry><box size='0.001 0.001 0.001'/></geometry></collision>
        </link><link name='frame'/><joint name='mount' type='fixed'><parent link='body'/><child link='frame'/><origin xyz='0.01 0 0'/></joint></robot>";
    let stl = b"solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0.001 0 0\nvertex 0 0.001 0\nendloop\nendfacet\nendsolid t\n";
    let robot = Robot::from_urdf(xml, |_| Ok(stl.to_vec()))?;
    let visual = robot.links()[0].display_part(RobotGeometry::Visual)?;
    assert_eq!(visual.part().bodies().count(), 2);
    assert_eq!(visual.part().sheets().count(), 2);
    let colours = visual
        .part()
        .bodies()
        .map(|(_, body)| body.colour)
        .collect::<Vec<_>>();
    assert_eq!(
        colours,
        vec![
            Some(golf::part::Colour {
                red: 1.,
                green: 0.,
                blue: 0.,
                alpha: Some(1.)
            }),
            None
        ]
    );
    let collision = robot.links()[0].display_part(RobotGeometry::Collision)?;
    assert_eq!(collision.part().bodies().count(), 2);
    assert_eq!(collision.part().sheets().count(), 0);
    check_assembly(&robot)?;
    Ok(())
}

fn check_owned_placements(robot: &Robot, positions: &[f64]) -> TestResult {
    let mut owned = robot.owned_state(positions, Location::IDENTITY)?;
    let address = owned.packed_placements()?.as_ptr();
    for base in [
        Location::IDENTITY,
        (Location::translation(1000., -2000., 3000.)? * Location::rotation(31., -22., 17.)?)?,
    ] {
        owned.update(robot, positions, base)?;
        let borrowed = robot.state(positions, base)?;
        assert_eq!(owned.placements()?, borrowed.placements()?);
        assert_eq!(address, owned.packed_placements()?.as_ptr());
        for (matrix, location) in owned
            .packed_placements()?
            .iter()
            .zip(borrowed.placements()?)
        {
            assert_eq!(&matrix[12..15], &location.position().to_array());
            assert_eq!(
                [matrix[3], matrix[7], matrix[11], matrix[15]],
                [0., 0., 0., 1.]
            );
            for (column, axis) in
                matrix
                    .chunks_exact(4)
                    .take(3)
                    .zip([Vector3::X, Vector3::Y, Vector3::Z])
            {
                assert_eq!(&column[..3], &location.vector(axis).to_array());
            }
        }
    }
    Ok(())
}

#[test]
fn owned_pose_survives_robot_moves_and_updates_without_allocating() -> TestResult {
    let xml = "<robot name='r'><link name='base'/><link name='arm'/><link name='tip'/><link name='copy'/>
        <joint name='spin' type='revolute'><parent link='base'/><child link='arm'/><origin xyz='0.1 0.2 0.3' rpy='0.1 0.2 0.3'/><axis xyz='0 1 0'/><limit lower='-2' upper='2' velocity='1'/></joint>
        <joint name='slide' type='prismatic'><parent link='arm'/><child link='tip'/><axis xyz='0 0 1'/><limit lower='-1' upper='1' velocity='1'/></joint>
        <joint name='mimic' type='prismatic'><parent link='base'/><child link='copy'/><limit lower='-2' upper='2' velocity='1'/><mimic joint='slide' multiplier='-2' offset='0.01'/></joint></robot>";
    let robot = Robot::from_urdf(xml, |_| panic!("no meshes"))?;
    let pose = robot.owned_state(&[0., 0.], Location::IDENTITY)?;
    let (robot, mut pose) = (robot, pose);
    for positions in [[0., 0.], [45., 100.], [-90., -200.]] {
        check_owned_placements(&robot, &positions)?;
    }
    let different = Robot::new("frame", vec![])?;
    ALLOCATIONS.with(|count| count.set(Some(0)));
    for _ in 0..1000 {
        pose.update(&robot, &[45., 100.], Location::IDENTITY)?;
        assert_eq!(pose.placements()?.len(), 4);
        assert_eq!(pose.packed_placements()?.len(), 4);
        assert!(
            pose.update(&robot, &[f64::NAN, 0.], Location::IDENTITY)
                .is_err()
        );
        assert!(pose.placements().is_err());
        assert!(pose.packed_placements().is_err());
        assert!(pose.update(&different, &[], Location::IDENTITY).is_err());
        assert!(pose.update(&robot, &[], Location::IDENTITY).is_err());
    }
    let allocations = ALLOCATIONS.with(|count| count.replace(None));
    assert_eq!(allocations, Some(0));
    pose.update(&robot, &[0., 0.], Location::IDENTITY)?;
    assert_eq!(
        pose.placements()?,
        robot.state(&[0., 0.], Location::IDENTITY)?.placements()?
    );
    eprintln!("owned pose: 1000 successful updates, 3000 failed updates, zero allocations");
    Ok(())
}
