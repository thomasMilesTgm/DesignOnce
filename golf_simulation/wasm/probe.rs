/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use golf::modelling_api::Location;
use golf_simulation_physics::robot::OwnedRobotState;
use golf_simulation_physics::robot::Robot;

pub struct Probe {
    robot: Robot,
    pose: OwnedRobotState,
}

#[unsafe(no_mangle)]
pub extern "C" fn allocate(length: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; length].into_boxed_slice()).cast()
}

// Pointer arguments belong to this module's memory and cover the stated byte lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn from_urdf(
    xml: *const u8,
    length: usize,
    mesh: *const u8,
    mesh_length: usize,
) -> *mut Probe {
    let xml = unsafe { std::slice::from_raw_parts(xml, length) };
    let mesh = unsafe { std::slice::from_raw_parts(mesh, mesh_length) };
    let Ok(xml) = std::str::from_utf8(xml) else {
        return std::ptr::null_mut();
    };
    let Ok(robot) = Robot::from_urdf(xml, |_| Ok(mesh.to_vec())) else {
        return std::ptr::null_mut();
    };
    let Ok(pose) = robot.owned_state(&vec![0.; robot.joint_count()], Location::IDENTITY) else {
        return std::ptr::null_mut();
    };
    Box::into_raw(Box::new(Probe { robot, pose }))
}

// The handle is returned by from_urdf and has not been freed; positions holds count aligned f64s.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn placements(
    handle: *mut Probe,
    positions: *const f64,
    count: usize,
) -> *const f64 {
    let probe = unsafe { &mut *handle };
    let positions = unsafe { std::slice::from_raw_parts(positions, count) };
    if probe
        .pose
        .update(&probe.robot, positions, Location::IDENTITY)
        .is_err()
    {
        return std::ptr::null();
    }
    match probe.pose.packed_placements() {
        Ok(matrices) => matrices.as_ptr().cast(),
        Err(_) => std::ptr::null(),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn free_robot(handle: *mut Probe) {
    drop(unsafe { Box::from_raw(handle) });
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn free_bytes(bytes: *mut u8, length: usize) {
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(bytes, length)) });
}
