/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! External timing driver: robot_queries arm|humanoid setup|kinematics|clearance|containment COUNT.
//! GOLF_ROBOT_MODELS names the external models directory; no models are bundled.

use std::hint::black_box;
use std::path::PathBuf;

use golf::modelling_api::Location;
use golf_simulation_physics::robot::Robot;
use golf_simulation_physics::robot::RobotJointKind;

/// Robots compared with the moving robot in each clearance iteration.
const NEIGHBOURS: usize = 8;
/// Distinct joint configurations repeated by the timing loop.
const POSTURES: usize = 64;
/// Radius of the circle of neighbouring robot bases.
const NEIGHBOUR_DISTANCE_MM: f64 = 1500.;
/// Geometry growth applied to every link of both robots.
const GROWTH_MM: f64 = 10.;

/// Angular sampling range on either side of zero, in degrees; a design choice.
const SAMPLE_ANGLE_DEGREES: f64 = 180.;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let Some(root) = std::env::var_os("GOLF_ROBOT_MODELS") else {
        eprintln!("skipping: set GOLF_ROBOT_MODELS to the external models directory");
        return Ok(());
    };
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let [model, mode, count] = args.as_slice() else {
        return Err(
            "usage: robot_queries arm|humanoid setup|kinematics|clearance|containment COUNT".into(),
        );
    };
    let relative = match model.as_str() {
        "arm" => "rebot_arm/urdf/ReBot_Arm_DM.urdf",
        "humanoid" => "rpo/urdf/rpo.urdf",
        _ => return Err("unknown model".into()),
    };
    let count = count.parse::<usize>()?;
    let robot = Robot::load_urdf(&PathBuf::from(root).join(relative))?;
    let mut positions = vec![0.; robot.joint_count()];
    robot.links().iter().for_each(|link| {
        if let (Some(i), Some(joint)) = (link.position_index(), link.joint()) {
            positions[i] = joint.limits[0] / 2. + joint.limits[1] / 2.;
        }
    });
    let postures = (0..POSTURES)
        .map(|sample| {
            let mut positions = positions.clone();
            robot.links().iter().for_each(|link| {
                if let (Some(i), Some(joint)) = (link.position_index(), link.joint()) {
                    let phase = ((sample * 7 + i * 3) % POSTURES) as f64 / POSTURES as f64;
                    let [low, high] = match joint.kind {
                        RobotJointKind::Revolute => [
                            joint.limits[0].max(-SAMPLE_ANGLE_DEGREES),
                            joint.limits[1].min(SAMPLE_ANGLE_DEGREES),
                        ],
                        _ => joint.limits,
                    };
                    positions[i] = low + (high - low) * phase;
                }
            });
            positions
        })
        .collect::<Vec<_>>();
    let mut own = robot.state(&positions, Location::IDENTITY)?;
    let comparison = robot.state(&postures[POSTURES / 2], Location::translation(5., 0., 0.)?)?;
    let neighbours = (0..NEIGHBOURS)
        .map(|i| {
            let angle = i as f64 * std::f64::consts::TAU / NEIGHBOURS as f64;
            robot
                .state(
                    &positions,
                    Location::translation(
                        NEIGHBOUR_DISTANCE_MM * angle.cos(),
                        NEIGHBOUR_DISTANCE_MM * angle.sin(),
                        0.,
                    )?,
                )
                .map_err(Box::<dyn std::error::Error>::from)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let growth = vec![GROWTH_MM; robot.links().len()];
    let mut movement = vec![0.; robot.links().len()];
    for i in 0..count {
        match mode.as_str() {
            "setup" => {}
            "kinematics" => own.update(
                black_box(&postures[i % POSTURES]),
                black_box(Location::IDENTITY),
            )?,
            "clearance" => {
                own.update(black_box(&postures[i % POSTURES]), Location::IDENTITY)?;
                for neighbour in &neighbours {
                    black_box(own.clearance(
                        black_box(&growth),
                        black_box(neighbour),
                        black_box(&growth),
                    )?);
                }
            }
            "containment" => {
                own.displacement_bounds(black_box(&comparison), black_box(&mut movement))?
            }
            _ => return Err("unknown query".into()),
        }
    }
    println!(
        "{model}: {} links, {} joints; {mode} x {count}",
        robot.links().len(),
        robot.joint_count()
    );
    Ok(())
}
