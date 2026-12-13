// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const [packageDir, reference, target] = process.argv.slice(2);
const entry = join(resolve(packageDir), "golf_js.js");
const g = target === "web" ? await import(pathToFileURL(entry)) : createRequire(import.meta.url)(entry);
const wasm = target === "web"
  ? g.initSync({ module: readFileSync(join(resolve(packageDir), "golf_js_bg.wasm")) })
  : undefined;
const temporary = mkdtempSync(join(tmpdir(), "golf-js-robots-"));
const oracle = (...args) => JSON.parse(execFileSync(reference, args, { encoding: "utf8" }));
const invalid = (call, name) => assert.throws(call, error => error.name === "GolfError" && (!name || error.message.includes(name)));
const xml = `<robot name="r">
<link name="base"><visual><geometry><box size="0.01 0.02 0.03"/></geometry></visual><collision><geometry><box size="0.005 0.005 0.005"/></geometry></collision></link>
<link name="arm"><visual><geometry><mesh filename="triangle.stl"/></geometry></visual></link>
<link name="tip"/><link name="copy"/>
<joint name="spin" type="revolute"><parent link="base"/><child link="arm"/><origin xyz="0.1 0.2 0.3" rpy="0.1 0.2 0.3"/><axis xyz="0 1 0"/><limit lower="-2" upper="2" velocity="1"/></joint>
<joint name="slide" type="prismatic"><parent link="arm"/><child link="tip"/><axis xyz="0 0 1"/><limit lower="-1" upper="1" velocity="1"/></joint>
<joint name="mimic" type="prismatic"><parent link="base"/><child link="copy"/><limit lower="-2" upper="2" velocity="1"/><mimic joint="slide" multiplier="-1" offset="0.01"/></joint></robot>`;
const mesh = new TextEncoder().encode("solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0.001 0 0\nvertex 0 0.001 0\nendloop\nendfacet\nendsolid t\n");

function check(path, count) {
  const xml = readFileSync(path, "utf8");
  const names = [...new Set([...xml.matchAll(/filename\s*=\s*["']([^"']+)["']/g)].map(m => m[1]))];
  const robot = g.Robot.from_urdf(xml, names, names.map(name => new Uint8Array(readFileSync(resolve(dirname(path), name)))));
  const expected = oracle(path);
  const links = robot.links();
  assert.equal(links.length, count);
  assert.deepEqual(links.map(link => ({ name: link.name(), parent: link.parent() ?? null })), expected.links);
  const linkNames = links.map(link => link.name());
  links.forEach(link => link.free());
  const joints = robot.joints();
  assert.equal(joints.length, expected.cases[0].positions.length);
  for (const joint of joints) {
    assert.ok(["revolute", "prismatic"].includes(joint.kind()));
    assert.equal(joint.limits().length, 2);
    joint.free();
  }
  const pose = robot.pose();
  const placements = pose.placements();
  assert.ok(placements instanceof Float64Array);
  if (wasm) wasm.memory.grow(1);
  assert.equal(placements.length, 16 * count);
  for (const sample of expected.cases) {
    pose.update(new Float64Array(sample.positions), new Float64Array(sample.base));
    assert.equal(pose.placements(), placements);
    // Native and WASM libm can differ in the last bits. Use golf's rounding convention
    // for the number of link compositions and the largest world-coordinate operand.
    const rounding = 1e-12 * 4 * count * Math.max(1, ...sample.placements.map(Math.abs));
    sample.placements.forEach((value, index) => assert.ok(Math.abs(placements[index] - value) <= rounding, `${index}: ${placements[index]} != ${value}`));
  }
  const q = new Float64Array(expected.cases[0].positions);
  const base = new Float64Array(4);
  for (let i = 0; i < 1000; i++) {
    pose.update(q, base);
    assert.equal(pose.placements(), placements);
  }
  invalid(() => pose.update(new Float64Array(q.length + 1), base));
  invalid(() => pose.placements());
  pose.update(q, base);
  base[0] = NaN;
  invalid(() => pose.update(q, base));
  invalid(() => pose.placements());
  base[0] = 0;
  pose.update(q, base);
  if (q.length) {
    q[0] = NaN;
    invalid(() => pose.update(q, base));
    invalid(() => pose.placements());
    q[0] = 0;
  }
  const bytes = [];
  for (const method of ["visual_assembly", "collision_assembly"]) {
    const transfer = robot[method](0.5, 15);
    const file = join(temporary, `${method}.golf`);
    writeFileSync(file, transfer);
    assert.deepEqual(oracle("--transfer", file), { names: linkNames, count });
    bytes.push(transfer.length);
  }
  robot.free();
  pose.update(q, base);
  assert.equal(pose.placements(), placements);
  pose.free();
  assert.equal(placements.length, 16 * count); // JS owns this buffer after free().
  console.log(`${path}: ${count} links, ${q.length} joints, 3 Rust pose comparisons, 1000 reused updates; transfer bytes ${bytes.join(" / ")}`);
}

try {
  const path = join(temporary, "robot.urdf");
  writeFileSync(path, xml);
  writeFileSync(join(temporary, "triangle.stl"), mesh);
  invalid(() => g.Robot.from_urdf(xml, [], []), "arm");
  invalid(() => g.Robot.from_urdf(xml, ["triangle.stl"], []));
  invalid(() => g.Robot.from_urdf(xml, ["triangle.stl"], [[]]));
  invalid(() => g.Robot.from_urdf(xml, ["triangle.stl", "triangle.stl"], [mesh, mesh]));
  invalid(() => g.Robot.from_urdf(xml.replace('size="0.01 0.02 0.03"', 'size="-1 1 1"'), ["triangle.stl"], [mesh]), "base");
  const robot = g.Robot.from_urdf(xml, ["triangle.stl"], [mesh]);
  const joints = robot.joints();
  assert.deepEqual(joints.map(j => [j.name(), j.kind()]), [["spin", "revolute"], ["slide", "prismatic"]]);
  assert.deepEqual(Array.from(joints[1].limits()), [-1000, 1000]);
  joints.forEach(j => j.free());
  assert.notDeepEqual(robot.visual_assembly(0.5, 15), robot.collision_assembly(0.5, 15));
  const pose = robot.pose();
  const output = pose.placements();
  invalid(() => pose.update(new Float64Array([1000, 0]), new Float64Array(4)), "arm");
  invalid(() => pose.placements());
  pose.update(new Float64Array(2), new Float64Array(4));
  structuredClone(output.buffer, { transfer: [output.buffer] });
  invalid(() => pose.placements(), "detached");
  pose.free();
  robot.free();
  check(path, 4);
  const root = process.env.GOLF_ROBOT_MODELS || "/home/user/code/qnx-hackathon/fore/models";
  for (const [file, count] of [["rebot_arm/urdf/ReBot_Arm_DM.urdf", 10], ["rpo/urdf/rpo.urdf", 24]]) {
    const path = join(root, file);
    if (existsSync(path)) check(path, count);
    else console.log(`SKIP absent external model: ${path}`);
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
