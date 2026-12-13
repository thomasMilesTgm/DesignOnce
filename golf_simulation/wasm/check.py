# Copyright (C) 2026 Admix Pty. Ltd.
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Build and run a minimal robot wasm module, reporting its size before and after wasm-opt."""

import argparse
import json
from pathlib import Path
import shutil
import subprocess


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="directory for the wasm modules and build log")
    parser.add_argument("--wasm-opt", default=shutil.which("wasm-opt"))
    args = parser.parse_args()
    source = Path(__file__).resolve().parent
    root = source.parent.parent
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    build = subprocess.run(
        [
            "cargo",
            "build",
            "-p",
            "golf_simulation_physics",
            "--target",
            "wasm32-unknown-unknown",
            "--release",
            "--message-format=json",
        ],
        cwd=root,
        check=True,
        text=True,
        stdout=subprocess.PIPE,
    )
    (output / "build.jsonl").write_text(build.stdout)
    artifacts = {}
    for line in build.stdout.splitlines():
        message = json.loads(line)
        if message.get("reason") == "compiler-artifact":
            for filename in message["filenames"]:
                if filename.endswith(".rlib"):
                    artifacts[message["target"]["name"]] = Path(filename)
    physics = artifacts["golf_simulation_physics"]
    release = physics.parent
    if release.name == "deps":
        release = release.parent
    wasm = output / "robot-probe.wasm"
    subprocess.run(
        [
            "rustc",
            "--edition=2024",
            "--crate-type=cdylib",
            "--target=wasm32-unknown-unknown",
            "-C",
            "opt-level=3",
            "-C",
            "debuginfo=0",
            "-L",
            f"dependency={release / 'deps'}",
            "-L",
            f"dependency={release.parent.parent / 'release' / 'deps'}",
            "--extern",
            f"golf={artifacts['golf']}",
            "--extern",
            f"golf_simulation_physics={physics}",
            str(source / "probe.rs"),
            "-o",
            str(wasm),
        ],
        cwd=root,
        check=True,
    )
    modules = [wasm]
    if args.wasm_opt:
        optimized = output / "robot-probe.opt.wasm"
        subprocess.run(
            [args.wasm_opt, "-Oz", "--all-features", str(wasm), "-o", str(optimized)],
            check=True,
        )
        modules.append(optimized)
    else:
        print("wasm-opt unavailable; reporting the unoptimized module only")
    subprocess.run(["node", str(source / "check.cjs"), *map(str, modules)], check=True)


if __name__ == "__main__":
    main()
