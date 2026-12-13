# golf_simulation_physics

Assembly access checks and simulations of jointed mechanisms for golf parts, with the Rapier physics
engine. A `Simulation` holds named golf parts, fixed or free to move, and joints between them. It
checks that ordered straight moves can assemble the parts, and simulates the mechanism, driven by
motors. Reports have `check_*` methods that return an error naming the part or joint. No Rapier type
is in the public API. Lengths are in millimetres, angles in degrees, masses in kilograms and times
in seconds.

`golf_simulation_physics` is part of [golf_simulation](https://crates.io/crates/golf_simulation),
which re-exports it as `golf_simulation::physics`: depend on `golf_simulation`. API documentation:
[docs.rs/golf_simulation](https://docs.rs/golf_simulation) and
[docs.rs/golf_simulation_physics](https://docs.rs/golf_simulation_physics).

## Example

```rust
use golf::modelling_api::{Location, Part};
use golf_simulation_physics::{Body, Insertion, Simulation};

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

The [golf_simulation README](../../README.md) describes assembly procedures, joints and recordings,
and its [CONTRACT.md](../../CONTRACT.md) lists what this crate promises.

## Kinematic robots

`robot::Robot` assembles golf parts in a joint tree or imports URDF collision geometry. It provides
reusable kinematic states, point speed bounds, conservative clearance with per-link growth, and
displacement bounds for containment checks. These operations use no dynamics world. State updates
and queries allocate no memory after setup, including failures. The public API uses mm, degrees, and
seconds.

For browser builds, `Robot::from_urdf` accepts mesh bytes from a caller-supplied resolver.
`Robot::export_transfer` exports one named CAD part per link, with visual or collision geometry.
`OwnedRobotState` stores reusable world placements without borrowing the robot and exposes packed
column-major matrices in millimetres. See the [robot guide](../../GUIDE.md#checking-the-browser-build)
for the wasm build and runtime check.
