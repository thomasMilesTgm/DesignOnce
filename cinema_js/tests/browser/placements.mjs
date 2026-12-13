// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createViewer } from '/dist/cinema.js';
import { loadGolf } from '/dist/internals.js';

const stats = (values) => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { mean, sd: Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length) };
};
try {
  const golf = await loadGolf();
  const viewer = createViewer(document.getElementById('view'), {
    preloadKernel: false,
    motionSmoothing: 'none',
  });
  const block = golf.Part.cuboid(8, 6, 4);
  block.set_name('link');
  const collision = golf.Part.cuboid(9, 7, 5);
  collision.set_name('collision');
  let assembly = new golf.Group('robots');
  for (let robot = 0; robot < 5; robot++) {
    let group = new golf.Group(`robot-${robot}`);
    for (let link = 0; link < 14; link++) {
      group = group.with_group(
        new golf.Group(`link-${link}`).with_part(block).with_part(collision),
      );
    }
    assembly = assembly.with_group(group);
  }
  const flat = new URLSearchParams(location.search).has('flat');
  if (flat) {
    assembly = new golf.Group('robots');
    for (let i = 0; i < 70; i++) assembly = assembly.with_part(block).with_part(collision);
  }
  const model = await viewer.load(golf.export_transfer(assembly, 0.1, 15));
  const links = [];
  model.traverse((node) => {
    if (typeof node.faces === 'function') links.push(node);
  });
  links
    .filter((_, i) => i % 2)
    .forEach((link) => {
      link.style({ opacity: 0.2, color: '#ff8800' });
    });
  const matrices = new Float64Array(16 * links.length);
  const paths = links.map((link) => link.path);
  const update = (mode, frame) => {
    for (let i = 0; i < links.length; i++) {
      const link = Math.floor(i / 2);
      const angle = Math.sin(frame * 0.03 + link) * 0.25;
      const x = (link % 14) * 12;
      const y = Math.floor(link / 14) * 30 + Math.sin(frame * 0.03 + link) * 8;
      if (mode === 'style')
        links[i].style({
          position: [x, y, 0],
          rotation: [0, 0, (angle * 180) / Math.PI],
          duration: 0,
        });
      else
        matrices.set(
          [
            Math.cos(angle),
            Math.sin(angle),
            0,
            0,
            -Math.sin(angle),
            Math.cos(angle),
            0,
            0,
            0,
            0,
            1,
            0,
            x,
            y,
            0,
            1,
          ],
          i * 16,
        );
    }
    if (mode === 'matrix') model.setPlacements(paths, matrices);
  };
  update('style', 0);
  await Promise.resolve();
  viewer.camera.fit();
  const gl = viewer.three.renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const result = {
    ok: true,
    hierarchy: flat ? 'flat' : 'nested',
    instances: links.length,
    renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    modes: {},
  };
  for (const mode of ['style', ...(model.setPlacements ? ['matrix'] : [])]) {
    links.forEach((link) => {
      link.style({ position: [0, 0, 0], rotation: [0, 0, 0], duration: 0 });
    });
    await Promise.resolve();
    const cpu = [],
      frames = [];
    let previous;
    for (let frame = 0; frame < 240; frame++) {
      const now = await new Promise(requestAnimationFrame);
      if (frame >= 40 && previous !== undefined) frames.push(now - previous);
      previous = now;
      const start = performance.now();
      update(mode, frame);
      await Promise.resolve(); // Include the style path's deferred renderer work.
      if (frame >= 40) cpu.push(performance.now() - start);
    }
    result.modes[mode] = { updateMs: stats(cpu), frameMs: stats(frames), samples: cpu.length };
  }
  console.log(`MEASURE ${JSON.stringify(result)}`);
  viewer.dispose();
  window.__result = result;
} catch (error) {
  window.__result = { ok: false, error: String(error.stack ?? error) };
}
