/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

use golf::modelling_api::AssemblyTransferImport;
use golf::modelling_api::Location;
use golf::modelling_api::Vector3;
use golf::transfer::Definition;
use golf_simulation::physics::robot::Robot;
use serde_json::json;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.first().is_some_and(|arg| arg == "--transfer") {
        let file = args.get(1).ok_or("expected transfer path")?;
        let import = AssemblyTransferImport::read(&std::fs::read(file)?)?;
        assert!(import.warnings.is_empty(), "{:?}", import.warnings);
        let layout = &import.model.layout;
        assert_eq!(layout.assemblies.len(), import.model.parts.len());
        let names = import
            .model
            .parts
            .iter()
            .map(|part| part.name())
            .collect::<Vec<_>>();
        let mut occurrences = vec![None; names.len()];
        let mut count = 0;
        for occurrence in layout.roots.iter().chain(
            layout
                .assemblies
                .iter()
                .flat_map(|assembly| &assembly.children),
        ) {
            if let Definition::Assembly(index) = occurrence.target {
                assert!(occurrences[index].is_none(), "duplicate link occurrence");
                occurrences[index] = occurrence.name.as_deref();
                count += 1;
            }
        }
        assert_eq!(count, names.len());
        assert_eq!(occurrences, names);
        import
            .model
            .parts
            .iter()
            .enumerate()
            .for_each(|(index, part)| {
                let occurrence = &layout.assemblies[index].children[0];
                assert_eq!(occurrence.target, Definition::Part(index));
                assert_eq!(occurrence.name.as_deref(), part.name());
            });
        println!("{}", json!({"names": occurrences, "count": count}));
        return Ok(());
    }
    let path = args.first().ok_or("expected URDF path")?;
    let robot = Robot::load_urdf(std::path::Path::new(path))?;
    let mut cases = Vec::new();
    for fraction in [0., 0.25, 0.75] {
        let mut positions = vec![0.; robot.joint_count()];
        robot.links().iter().for_each(|link| {
            if let (Some(index), Some(joint)) = (link.position_index(), link.joint()) {
                positions[index] = if fraction == 0. {
                    0.
                } else {
                    joint.limits[0] * (1. - fraction) + joint.limits[1] * fraction
                };
            }
        });
        let base = [
            100. * fraction,
            -200. * fraction,
            300. * fraction,
            40. * fraction,
        ];
        let location = (Location::translation(base[0], base[1], base[2])?
            * Location::rotation(0., 0., base[3])?)?;
        let state = robot.state(&positions, location)?;
        let matrices = state
            .placements()?
            .iter()
            .flat_map(|location| {
                let [x, y, z] = [Vector3::X, Vector3::Y, Vector3::Z].map(|v| location.vector(v));
                let p = location.position();
                [
                    x.x, x.y, x.z, 0., y.x, y.y, y.z, 0., z.x, z.y, z.z, 0., p.x, p.y, p.z, 1.,
                ]
            })
            .collect::<Vec<_>>();
        cases.push(json!({"positions": positions, "base": base, "placements": matrices}));
    }
    println!(
        "{}",
        json!({"cases": cases, "links": robot.links().iter().map(|link| json!({"name": link.name(), "parent": link.parent()})).collect::<Vec<_>>()})
    );
    Ok(())
}
