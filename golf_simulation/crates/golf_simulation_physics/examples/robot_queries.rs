/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

//! External timing driver: robot_queries arm|humanoid setup|kinematics|clearance|containment COUNT.
//! GOLF_ROBOT_MODELS names the external models directory; no models are bundled.

use std::hint::black_box;
use std::path::PathBuf;

use golf::modelling_api::Location;
use golf_simulation_physics::robot::Robot;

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
    let mut own = robot.state(&positions, Location::IDENTITY)?;
    let neighbours = (0..8)
        .map(|i| {
            let angle = i as f64 * std::f64::consts::TAU / 8.;
            robot
                .state(
                    &positions,
                    Location::translation(2000. * angle.cos(), 2000. * angle.sin(), 0.)?,
                )
                .map_err(Box::<dyn std::error::Error>::from)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let growth = vec![10.; robot.links().len()];
    let mut movement = vec![0.; robot.links().len()];
    for _ in 0..count {
        match mode.as_str() {
            "setup" => {}
            "kinematics" => own.update(black_box(&positions), black_box(Location::IDENTITY))?,
            "clearance" => {
                for neighbour in &neighbours {
                    black_box(own.clearance(
                        black_box(&growth),
                        black_box(neighbour),
                        black_box(&growth),
                    )?);
                }
            }
            "containment" => {
                own.displacement_bounds(black_box(&neighbours[0]), black_box(&mut movement))?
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
