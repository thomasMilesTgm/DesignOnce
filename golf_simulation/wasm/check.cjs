/* Copyright (C) 2026 Admix Pty. Ltd.
SPDX-License-Identifier: MIT OR Apache-2.0 */

const fs = require("node:fs");
(async () => {
  for (const file of process.argv.slice(2)) {
    const { instance } = await WebAssembly.instantiate(
      fs.readFileSync(file),
      {},
    );
    const e = instance.exports;
    const input = (text) => {
      const bytes = new TextEncoder().encode(text);
      const ptr = e.allocate(bytes.length);
      new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
      return [ptr, bytes.length];
    };
    const xml = input(
      `<robot name='r'><link name='base'><visual><geometry><sphere radius='0.01'/></geometry></visual><collision><geometry><box size='0.01 0.01 0.01'/></geometry></collision></link><link name='tip'><visual><geometry><mesh filename='memory.stl' scale='2 3 4'/></geometry></visual></link><joint name='slide' type='prismatic'><parent link='base'/><child link='tip'/><axis xyz='1 0 0'/><origin xyz='0 0.02 0'/><limit lower='-1' upper='1' velocity='1'/></joint></robot>`,
    );
    const mesh = input(
      "solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 0.001 0 0\nvertex 0 0.001 0\nendloop\nendfacet\nendsolid t\n",
    );
    const handle = e.from_urdf(...xml, ...mesh);
    if (!handle) throw Error("URDF failed");
    const q = e.allocate(8);
    if (q % 8 !== 0) throw Error("unaligned position buffer");
    new Float64Array(e.memory.buffer, q, 1)[0] = 25;
    const ptr = e.placements(handle, q, 1);
    if (!ptr) throw Error("pose failed");
    const matrices = new Float64Array(e.memory.buffer, ptr, 32);
    const expected = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 25, 20, 0, 1];
    if (!expected.every((v, i) => v === matrices[16 + i]))
      throw Error("wrong packed matrix");
    new Float64Array(e.memory.buffer, q, 1)[0] = NaN;
    if (e.placements(handle, q, 1) !== 0) throw Error("invalid pose accepted");
    e.free_robot(handle);
    e.free_bytes(...xml);
    e.free_bytes(...mesh);
    e.free_bytes(q, 8);
    console.log(
      `${file}: ${fs.statSync(file).size} bytes; URDF primitives + mesh, mm placements and invalid pose passed`,
    );
  }
})();
