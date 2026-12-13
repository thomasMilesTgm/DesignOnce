# golf_simulation

Engineering tests for golf designs: assembly access checks and simulations of jointed mechanisms
(`golf_simulation::physics`, with Rapier), and unit-checked system models of signals, states, events
and lumped physical networks (`golf_simulation::system`). Callers use named CAD parts, golf
locations and axes, and reports with assertion methods. No Rapier type appears in the public API.

`golf_simulation` is part of [golf](https://crates.io/crates/golf), a CAD kernel written in Rust. It
re-exports `golf_simulation_internal`, which re-exports `golf_simulation_physics` as `physics` and
`golf_simulation_system` as `system`: depend on `golf_simulation`. API documentation:
[docs.rs/golf_simulation](https://docs.rs/golf_simulation).

## Example

```rust
use golf::modelling_api::{Location, Part};
use golf_simulation::physics::{Body, Insertion, Simulation};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let peg = Part::cuboid(2., 2., 10., None)?;
    let wall = Part::cuboid(1., 20., 20., None)?;
    let mut simulation = Simulation::default();
    simulation.add_part("peg", &peg, Body::Fixed, Location::translation(-20., 0., 0.)?)?;
    simulation.add_part("wall", &wall, Body::Fixed, Location::IDENTITY)?;
    let report = simulation.check_assembly(&[Insertion {
        part: "peg".into(),
        displacement_mm: [40., 0., 0.],
        clearance_mm: 0.1,
    }])?;
    // The wall is in the way, so the check names it.
    assert!(report.check_clear().is_err());
    Ok(())
}
```

[CONTRACT.md](CONTRACT.md) lists what the physics module promises; the tests in `tests/` check it.

[GUIDE.md](GUIDE.md) covers assembly procedures, joints and motion, playback in Cinema JS, the
Python API and system recordings.

## Robots without dynamics

`golf_simulation::physics::robot` builds trees of golf parts with fixed, revolute, and prismatic
joints, or imports URDF visual and collision geometry. Display geometry keeps material colours;
queries continue to use collision geometry first. `RobotState` reuses storage for forward kinematics,
conservative clearance with per-link growth, and containment certificates between two poses.
`Robot::speed_bounds_with(base, rates)` accepts enforced independent joint rate limits in
state-position order, in degrees/s or mm/s. Rates must be finite and nonnegative, with one entry
per independent joint; invalid inputs return named errors. Mimic joints follow their targets.
`speed_bounds` uses the imported joint limits. Both methods round bounds outward, including
positive subnormal rates. Callers must enforce the rates used to construct their bounds.

`Robot::speed_bounds` bounds every link's point speed over all joint positions. State updates and
queries, including failures, do not allocate; model construction and URDF import are setup
operations.

`Robot::export_transfer` exports visual or collision geometry as a CAD assembly, with one named
part per link. Export once, then update link occurrences from world placements. Overlapping
visuals remain separate bodies within one part. `OwnedRobotState` owns reusable pose storage
without borrowing the robot, and exposes packed column-major world matrices in millimetres.

See [the robot guide](GUIDE.md#kinematic-robots) for units, input ordering, guarantees, and external
model benchmarks. `RobotState::enclosures` exposes read-only clearance capsules for display.
