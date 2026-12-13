// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import { createViewer } from '/dist/cinema.js';
import { loadGolf } from '/dist/internals.js';

const check = (condition, message) => {
  if (!condition) throw new Error(message);
};
const matrix = (x, y = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1];
let viewer;
try {
  const golf = await loadGolf();
  viewer = createViewer(document.getElementById('view'), { preloadKernel: false });
  const box = golf.Part.cuboid(10, 10, 10);
  box.set_name('link');
  const model = await viewer.load(
    golf.export_transfer(
      new golf.Group('root').with_group(
        new golf.Group('robot').with_part(box).with_group(new golf.Group('arm').with_part(box)),
      ),
      0.1,
      15,
    ),
  );
  const a = model.instance('/0/0'),
    b = model.instance('/0/1/0');
  check(b.parent.name === 'arm', 'API keeps the nested group');
  check(
    viewer.tree.rows[0].children[0].children[1].children[0].target.path === b.path,
    'panel keeps the nested occurrence',
  );
  a.style({ outline: '#ff0000' });
  b.style({ opacity: 0.3 });
  viewer.select(a);
  await Promise.resolve();
  await viewer.capture();
  const { scene, renderer } = viewer.three;
  const panel = document.querySelector('.golf-assembly-list');
  const observer = new MutationObserver(() => {});
  observer.observe(panel, { childList: true, subtree: true });
  const stateGetter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(viewer.tree),
    'state',
  ).get;
  let stateReads = 0;
  Object.defineProperty(viewer.tree, 'state', {
    get() {
      stateReads++;
      return stateGetter.call(this);
    },
  });
  a.style({ position: [1, 2, 3], rotation: [0, 0, 10], duration: 0 });
  await Promise.resolve();
  check(
    observer.takeRecords().length === 0 && stateReads === 0,
    'nested transform styles do not refresh panel or read tree state',
  );
  a.style({ position: [0, 0, 0], rotation: [0, 0, 0] });
  await Promise.resolve();
  const geometry = new Set(),
    materials = new Set();
  scene.traverse((object) => {
    if (object.geometry) geometry.add(object.geometry);
    if (object.material) materials.add(object.material);
  });
  let outline;
  scene.traverse((object) => {
    if (
      object.isInstancedMesh &&
      object.instanceMatrix.array[0] === 1 &&
      object.instanceMatrix.array.slice(16, 32).every((value, i) => value === (i === 15 ? 1 : 0))
    )
      outline = object;
  });
  const matrices = new Float64Array([...matrix(-30), ...matrix(30)]);
  model.setPlacements([a.path, b.path], matrices);
  scene.traverse((object) => {
    check(!object.geometry || geometry.has(object.geometry), 'motion keeps geometry buffers');
    check(!object.material || materials.has(object.material), 'motion keeps appearance resources');
  });
  await Promise.resolve();
  check(
    observer.takeRecords().length === 0 && stateReads === 0,
    'placements do not refresh panel or read tree state',
  );
  observer.disconnect();
  viewer.camera.setView('top');
  viewer.camera.fit(model);
  await viewer.capture();
  const firstBounds = model.bounds();
  check(
    JSON.stringify(firstBounds) === JSON.stringify({ min: [-35, -5, -5], max: [35, 5, 5] }),
    'world bounds update',
  );
  check(
    viewer.pickRay([-30, 0, 20], [0, 0, -1]).some((hit) => hit.instance === a.path),
    'pick moved selected link',
  );
  check(!viewer.pickRay([0, 0, 20], [0, 0, -1]).length, 'old placement is empty');
  check(outline !== undefined, 'selected outline has a separate instance mesh');
  const expected = matrix(-35, -5);
  expected[14] = -5;
  check(
    Array.from(outline.instanceMatrix.array.slice(0, 16)).every(
      (value, i) => value === expected[i],
    ),
    'selected outline instance follows the full placement matrix',
  );
  const info = await viewer.inspect(a, b);
  check(Math.abs(info.values.minimumDistance - 50) < 1e-6, 'measurement uses moved placements');
  stateReads = 0;
  model.node('/0').hidden = true;
  await Promise.resolve();
  check(stateReads === 1, 'nested panel refresh reads tree state once');
  model.setPlacements([b.path], new Float32Array(matrix(60)));
  check(
    !viewer.pickRay([60, 0, 20], [0, 0, -1]).length,
    'moving a hidden descendant keeps it hidden',
  );
  model.node('/0').hidden = false;
  await Promise.resolve();
  check(
    viewer.pickRay([60, 0, 20], [0, 0, -1]).some((hit) => hit.instance === b.path),
    'show restores its latest placement',
  );
  const errors = renderer.getContext().getError();
  check(errors === 0, `WebGL error ${errors}`);
  window.__result = { ok: true };
} catch (error) {
  window.__result = { ok: false, error: String(error.stack ?? error) };
} finally {
  viewer?.dispose();
}
