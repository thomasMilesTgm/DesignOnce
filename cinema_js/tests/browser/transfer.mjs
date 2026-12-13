// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// A transfer file drawn without the golf WASM, picked by the file's ids, and measured, which loads
// the kernel. A display record's section view with two planes cuts away only what is below both.

import { applyDisplay, createViewer, look } from '/dist/cinema.js';

const check = (ok, what) => {
  if (!ok) {
    throw new Error(what);
  }
};
const wasmFetched = () =>
  performance.getEntriesByType('resource').some((r) => r.name.endsWith('.wasm'));

const occurrences = (model) => {
  const result = [];
  model.traverse((node) => {
    if (node.faceIds) result.push(node);
  });
  return result;
};
let viewer;
try {
  // Without the early read, nothing fetches the golf WASM until a request needs the kernel.
  viewer = createViewer(document.getElementById('a'), {
    kernel: 'worker',
    preloadKernel: false,
  });
  const fits = [];
  viewer.on('camerachange', () => {
    fits.push({ height: viewer.camera.height, target: viewer.camera.target.toArray() });
  });
  const model = await viewer.load('assembly.golf-transfer');
  const hasGroups = () =>
    occurrences(model).every(
      (instance) =>
        instance.group === 'context' && JSON.stringify(instance.groups) === '["context","parts"]',
    );
  check(hasGroups(), 'the transfer keeps outermost group and every nested group');
  const tree = document.querySelector('#a .golf-assembly-tree');
  check(tree?.querySelector('[role=tree]'), 'the default assembly tree is accessible');
  const root = viewer.tree.rows[0];
  check(root.count === occurrences(model).length, 'each transfer occurrence has a tree leaf');
  check(root.children[0]?.target.path === model.children[0]?.path, 'tree rows use hierarchy paths');
  let treeChanges = 0;
  viewer.on('treechange', () => treeChanges++);
  const rootRow = tree.querySelector('[role=treeitem][data-model]');
  const captureBeforeTarget = new Uint8Array(await (await viewer.capture()).arrayBuffer());
  rootRow.querySelector('.golf-assembly-name').click();
  const captureAfterTarget = new Uint8Array(await (await viewer.capture()).arrayBuffer());
  check(
    JSON.stringify([...captureBeforeTarget]) === JSON.stringify([...captureAfterTarget]),
    'tree outline is excluded from captures',
  );
  viewer.setDisplayLayer('capture-check', [{ target: model, style: { color: '#ff0000' } }]);
  const captureWithLayer = new Uint8Array(await (await viewer.capture()).arrayBuffer());
  check(
    JSON.stringify([...captureWithLayer]) !== JSON.stringify([...captureAfterTarget]),
    'a display layer with capture enabled appears in captures',
  );
  viewer.setDisplayLayer('capture-check', null);
  check(
    viewer.tree.state.selected?.model === model.name && !viewer.selection.length,
    'tree target does not change face selection',
  );
  const currentRootRow = () => tree.querySelector('[role=treeitem][data-model]');
  currentRootRow().focus();
  currentRootRow().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  check(
    viewer.tree.state.hidden.length === 1 && viewer.tree.rows[0].children[0].effectiveHidden,
    'Space hides the root and its children',
  );
  currentRootRow().dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
  check(viewer.tree.state.hidden.length === 0, 'H shows the root again');
  currentRootRow().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  check(
    viewer.tree.state.selected === null && treeChanges === 4,
    'Escape clears only the tree target',
  );
  const press = (key) =>
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  currentRootRow().focus();
  press('ArrowDown');
  const groupRow = document.activeElement;
  check(
    groupRow.dataset.path === root.children[0].target.path,
    'ArrowDown focuses the first child node',
  );
  if (root.children[0].children.length) {
    press('ArrowLeft');
    check(
      document.activeElement.getAttribute('aria-expanded') === 'false',
      'ArrowLeft collapses a node',
    );
    press('ArrowRight');
    check(
      document.activeElement.getAttribute('aria-expanded') === 'true',
      'ArrowRight expands a node',
    );
  }
  press('h');
  check(
    viewer.tree.state.hidden[0]?.path === root.children[0].target.path,
    'H hides the focused node',
  );
  press('h');
  check(viewer.tree.state.hidden.length === 0, 'H restores the focused group');
  const leafEye = [...tree.querySelectorAll('.golf-assembly-row[data-path] .golf-assembly-eye')].at(
    -1,
  );
  const leafPath = leafEye.closest('[role="treeitem"]').dataset.path;
  leafEye.focus();
  leafEye.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
  check(viewer.tree.state.hidden[0]?.path === leafPath, 'H on a non-first eye hides its own leaf');
  await Promise.resolve();
  check(
    document.activeElement?.dataset.path === leafPath,
    'hiding from a child eye preserves focus on its own replacement row',
  );
  press(' ');
  check(viewer.tree.state.hidden.length === 0, 'Space on the focused child row shows its leaf');
  await Promise.resolve();
  check(
    document.activeElement?.dataset.path === leafPath,
    'both keyboard actions keep the leaf focused',
  );
  const leafName = tree.querySelector(
    `.golf-assembly-row[data-path="${leafPath}"] .golf-assembly-name`,
  );
  leafName.click();
  await Promise.resolve();
  check(document.activeElement?.dataset.path === leafPath, 'name click focuses its row');
  document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  check(viewer.tree.state.selected === null, 'Escape clears the focused tree row');
  for (const file of ['LICENSE-three.txt', 'LICENSE-golf-MIT.txt', 'LICENSE-golf-APACHE.txt']) {
    const response = await fetch(`/dist/${file}`);
    check(response.ok && (await response.text()).length > 0, `the runtime ships ${file}`);
  }
  check(
    Math.abs(fits[0]?.height - 86.06) < 0.02 && JSON.stringify(fits[0]?.target) === '[0,0,0]',
    `first body is the plate alone: ${JSON.stringify(fits)}`,
  );
  check(
    Math.abs(viewer.camera.height - 100.91) < 0.02 &&
      JSON.stringify(viewer.camera.target.toArray()) === '[0,0,10]',
    `both bodies determine the final fit: ${JSON.stringify(fits)}`,
  );
  const fitted = viewer.camera.fittedState();
  check(
    fitted &&
      Math.abs(viewer.camera.height - fitted.height) < 1e-5 &&
      JSON.stringify(viewer.camera.target.toArray()) === JSON.stringify(fitted.target),
    `initial camera fits the complete assembly: ${JSON.stringify(viewer.camera.toJSON())}, ${JSON.stringify(fitted)}`,
  );
  check(
    JSON.stringify(model.bounds()) === JSON.stringify({ min: [-30, -20, -15], max: [30, 20, 35] }),
    `assembly bounds: ${JSON.stringify(model.bounds())}`,
  );
  const image = await createImageBitmap(await viewer.capture());
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const [r, g, b] = context.getImageData(200, 150, 1, 1).data;
  check(r < 240 || g < 240 || b < 240, `the model is drawn at the middle: ${[r, g, b]}`);
  check(!wasmFetched(), 'no WASM is fetched to draw the file');

  // A page that switches versions keeps another model loaded and hidden. Hidden, a model draws
  // nothing and has no box; shown, it draws again with no new load; removed before the kernel read
  // it, it goes without golf's WASM.
  const middle = async () => {
    const bitmap = await createImageBitmap(await viewer.capture());
    const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    c.drawImage(bitmap, 0, 0);
    return [...c.getImageData(200, 150, 1, 1).data.slice(0, 3)];
  };
  // The background is a light theme colour, not white: compare with it, not with a fixed level.
  const differs = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 40);
  const drawn = await middle();
  const copy = await viewer.load('assembly.golf-transfer');
  model.hidden = true;
  copy.hidden = true;
  check(model.hidden && copy.hidden, 'a model reports that it is hidden');
  check(model.bounds() === null && copy.bounds() === null, 'a hidden model has no box');
  const empty = await middle();
  check(
    differs(drawn, empty) && empty.every((v) => v > 200),
    `two hidden models draw nothing: ${empty}, drawn ${drawn}`,
  );
  copy.hidden = false;
  check(differs(await middle(), empty), 'a model shown again draws at once');
  await copy.remove();
  model.hidden = false;
  check(viewer.models.length === 1, `the removed model is gone: ${viewer.models.length}`);
  check(differs(await middle(), empty), 'the first model draws again');
  check(!wasmFetched(), 'hiding, showing and removing a model the kernel never read needs no WASM');

  // Capture options: a transparent background, WebP, several views in a grid, and styles for
  // the picture only.
  const pixel = async (blob, x, y) => {
    const bitmap = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    c.drawImage(bitmap, 0, 0);
    return { size: [bitmap.width, bitmap.height], rgba: [...c.getImageData(x, y, 1, 1).data] };
  };
  const clear = await pixel(await viewer.capture({ alpha: true }), 2, 2);
  check(clear.rgba[3] === 0, `a transparent capture's corner is clear: ${clear.rgba}`);
  const opaque = await pixel(await viewer.capture(), 2, 2);
  check(opaque.rgba[3] === 255, `a plain capture's corner is opaque: ${opaque.rgba}`);
  const canvasElement = viewer.three.renderer.domElement;
  const lose = canvasElement.getContext('webgl2').getExtension('WEBGL_lose_context');
  if (lose) {
    const lost = new Promise((resolve) =>
      canvasElement.addEventListener('webglcontextlost', resolve, { once: true }),
    );
    lose.loseContext();
    await lost;
    const restored = new Promise((resolve) =>
      canvasElement.addEventListener('webglcontextrestored', resolve, { once: true }),
    );
    const pending = viewer.capture();
    let back = false;
    restored.then(() => {
      back = true;
    });
    for (let tries = 0; !back && tries < 50; tries += 1) {
      lose.restoreContext();
      await Promise.race([restored, new Promise((resolve) => setTimeout(resolve, 100))]);
    }
    check(back, 'the browser restores the WebGL context');
    const recovered = await pixel(await pending, 2, 2);
    check(
      recovered.rgba[3] === 255,
      `capture after context restoration is opaque: ${recovered.rgba}`,
    );
  }
  const webp = await viewer.capture({ format: 'webp', quality: 0.9 });
  check(webp.type === 'image/webp', `the capture is WebP: ${webp.type}`);
  const sheet = await pixel(
    await viewer.capture({ views: ['front', 'top', 'right'], columns: 2, width: 120, height: 90 }),
    0,
    0,
  );
  check(
    sheet.size[0] === 240 && sheet.size[1] === 180,
    `three views on two columns: ${sheet.size}`,
  );
  const first = occurrences(model)[0];
  const before = JSON.stringify(first.style());
  const styled = await pixel(
    await viewer.capture({
      style: occurrences(model).map((target) => ({ target, style: { color: '#ff0000' } })),
    }),
    200,
    150,
  );
  check(styled.rgba[0] > 100 && styled.rgba[1] < 90, `the picture has the style: ${styled.rgba}`);
  check(JSON.stringify(first.style()) === before, 'the styles are as they were after the picture');
  const after = await pixel(await viewer.capture(), 200, 150);
  check(
    !(after.rgba[0] > 100 && after.rgba[1] < 90),
    `the view has its own colours again: ${after.rgba}`,
  );

  const rect = viewer.three.renderer.domElement.getBoundingClientRect();
  const hits = viewer
    .pickAt({ clientX: rect.left + 200, clientY: rect.top + 150 })
    .filter((h) => h.kind === 'face');
  check(hits.length > 0, 'a face is under the middle');
  check(/^Face\(\d+v\d+\)$/.test(hits[0].id), `the face has the file's id: ${hits[0].id}`);

  const instance = model.instance(hits[0].instance);
  const { values } = await viewer.inspect(instance.faces(hits[0].id));
  check(Object.keys(values).length > 0, `the face is measured: ${JSON.stringify(values)}`);
  check(wasmFetched(), 'measuring loads the kernel');
  check(hasGroups(), 'nested group metadata survives a worker inspection');
  const again = viewer
    .pickAt({ clientX: rect.left + 200, clientY: rect.top + 150 })
    .filter((h) => h.kind === 'face');
  check(
    again[0]?.id === hits[0].id,
    `the id stays once the kernel reads the file: ${again[0]?.id}`,
  );
  // The block is 60 × 40 × 20 mm about the origin, the pin above it to z = 35. From the front
  // (looking along +y, 3 px per mm, z = 0 at row 180), the planes y = 0 and x = 0 cut away only
  // the front left quarter: on the left the cap at y = 0 shows, in the look's section colour; on
  // the right the block's front face stays.
  const display = (ghost) => ({
    parts: [],
    view: 'front',
    section: [
      [0, 1, 0, 0],
      [1, 0, 0, 0],
    ],
    section_ghost: ghost,
    show_hidden_edges: false,
    frame: [],
    frame_box: null,
  });
  const sides = async () => {
    const shot = await viewer.capture();
    return [(await pixel(shot, 140, 180)).rgba, (await pixel(shot, 260, 180)).rgba];
  };
  const wholeScene = applyDisplay(viewer, model, { ...display(false), section: [] });
  const [, wholeRight] = await sides();
  wholeScene.clear();
  const cut = applyDisplay(viewer, model, display(false));
  const [left, right] = await sides();
  cut.clear();
  // The cap is in the look's section colour, its blue to red ratio apart from the part's (near 1.23).
  const fill = parseInt(look.sectionFill.slice(1), 16);
  const fillRatio = (fill & 0xff) / (fill >> 16);
  const cap = ([r, , b]) => r > 100 && Math.abs(b / r - fillRatio) < 0.06;
  check(cap(left), `the cut on the left is capped in the section colour: ${left}`);
  const near = (a, b) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < 12);
  check(near(right, wholeRight), `the front right is kept: ${right} against ${wholeRight}`);
  // From the top, the quarter cut away shows the background, and with the ghost its faint top.
  const corners = async (ghost) => {
    const scene = applyDisplay(viewer, model, { ...display(ghost), view: 'top' });
    const shot = await viewer.capture();
    scene.clear();
    return [(await pixel(shot, 130, 115)).rgba, (await pixel(shot, 130, 185)).rgba];
  };
  const background = (await pixel(await viewer.capture(), 2, 2)).rgba;
  const white = (p) => near(p, background);
  const bare = await corners(false);
  const gone = bare.findIndex(white);
  check(
    gone >= 0 && !bare.every(white),
    `one top corner is cut away: ${JSON.stringify({ bare, background, camera: viewer.camera.toJSON() })}`,
  );
  const ghost = (await corners(true))[gone];
  check(!white(ghost), `the ghost draws the cut corner faintly: ${ghost}`);
  check(viewer.sections.length === 0, 'clearing the display takes its sections away');
  // Unlike the lazy viewer above, this one uses the default background kernel preload.
  const second = document.createElement('div');
  second.style.width = '400px';
  second.style.height = '300px';
  document.body.append(second);
  const eager = createViewer(second, { kernel: 'worker' });
  try {
    const loaded = await eager.load('assembly.golf-transfer');
    const whole = eager.camera.fittedState();
    check(
      whole &&
        Math.abs(eager.camera.height - whole.height) < 1e-5 &&
        JSON.stringify(eager.camera.target.toArray()) === JSON.stringify(whole.target),
      'default preload fits both bodies before the background read',
    );
    await eager.inspect(occurrences(loaded)[0]);
    check(
      Math.abs(eager.camera.height - whole.height) < 1e-5 &&
        JSON.stringify(eager.camera.target.toArray()) === JSON.stringify(whole.target),
      'the kernel read keeps the complete fit',
    );
    eager.camera.target.x += 10;
    const moved = JSON.stringify(eager.camera.toJSON());
    await eager.inspect(occurrences(loaded)[0]);
    check(
      JSON.stringify(eager.camera.toJSON()) === moved,
      'an inspection does not refit a moved camera',
    );
  } finally {
    eager.dispose();
    second.remove();
  }
  await model.remove();
  const { loadGolf } = await import('/dist/internals.js');
  const golf = await loadGolf();
  const block = golf.Part.cuboid(10, 10, 10);
  block.set_name('block');
  block.set_colour([0, 1, 0]);
  const coloured = await viewer.load(
    golf.export_transfer(new golf.Group('root').with_part(block), 0.1, 15),
  );
  viewer.camera.setView('top');
  const top = block.faces().highest(block, golf.Axis.Z).to_array()[0];
  const center = async () => (await pixel(await viewer.capture(), 200, 150)).rgba;
  const green = await center();
  const update = async (edit) => {
    const before = block.fork();
    edit();
    await coloured.applyChange(golf.transfer_change(before, block, 0.1, 15));
  };
  await update(() => block.set_face_colour(top, [1, 0, 0]));
  const red = await center();
  check(
    red[0] > red[1] && green[1] > green[0],
    `face colour reaches the drawing: ${red}, ${green}`,
  );
  await update(() => block.set_face_colour(top, undefined));
  check(near(await center(), green), 'clearing the face restores the body colour');
  await update(() => block.set_colour(undefined));
  check(!near(await center(), green), 'clearing the body restores the viewer colour');
  viewer.select(coloured.find('block').faces(top.id()));
  await update(() => block.set_name('renamed'));
  const renamed = coloured.find('renamed');
  check(renamed?.faceIds.includes(top.id()), 'the renamed part keeps its drawn face');
  check(viewer.selection[0]?.ids.includes(top.id()), 'the selected face survives the rename');
  const measurement = await viewer.inspect(renamed.faces(top.id()));
  check(Object.keys(measurement.values).length > 0, 'the kernel resolves the renamed drawn face');
  viewer.dispose();
  viewer = createViewer(document.getElementById('a'), { kernel: 'worker', preloadKernel: false });
  // A part of a cube at (x, -6, 0), a line wireframe from (x, -1, 0) to (x, 9, 0) and a point
  // wireframe at (x + 4, 4, 0).
  const wireAndPoint = (x, colour) => {
    const box = golf.Part.cuboid(2, 2, 2, golf.Location.translation(x, -6, 0));
    const corner = box.vertices().highest(box, golf.Axis.Z).to_array()[0];
    const [cx, cy, cz] = corner.point(box);
    const only = (vertex) => {
      const list = new golf.VertexList();
      list.push(vertex);
      return list;
    };
    // A vertex turned about an axis through it stays a point.
    const axis = new golf.Axis([cx, cy, cz], [0, 0, 1]);
    const pointed = box
      .revolve_entities(new golf.FaceList(), new golf.EdgeList(), only(corner), axis, 90)
      .part();
    const part = pointed
      .extrude_entities(
        new golf.FaceList(),
        new golf.EdgeList(),
        only(pointed.vertex(corner.id())),
        [0, 1, 0],
        10,
      )
      .part();
    for (const wireframe of part.wireframes()) {
      const line = wireframe.edges(part).length > 0;
      wireframe.move_by(
        part,
        line
          ? golf.Location.translation(x - cx, -1 - cy, -cz)
          : golf.Location.translation(x + 4 - cx, 4 - cy, -cz),
      );
    }
    part.set_colour(colour);
    return part;
  };
  const loose = await viewer.load(
    golf.export_transfer(
      new golf.Group('')
        .with_part(wireAndPoint(-12, [1, 0, 0]))
        .with_part(wireAndPoint(12, [0, 0, 1])),
      0.1,
      15,
    ),
  );
  check(loose.children.length === 6, `a body, a wire and a point of each part: ${loose.children}`);
  viewer.camera.setView('top');
  viewer.camera.fit(loose);
  const cube = viewer.pickRay([-12, -6, 10], [0, 0, -1]).find((hit) => hit.kind === 'face');
  check(cube?.instance === '/0', `a pick on the first cube gives its body: ${cube?.instance}`);
  const picked = await viewer.inspect(loose.instance(cube.instance).faces(cube.id));
  check(Object.keys(picked.values).length > 0, 'the kernel resolves the picked file face');
  const looseImage = await viewer.capture();
  const looseRect = viewer.three.renderer.domElement.getBoundingClientRect();
  for (const [x, channel] of [
    [-12, 0],
    [12, 2],
  ]) {
    for (const [offset, y, kind] of [
      [0, 4, 'edge'],
      [4, 4, 'vertex'],
    ]) {
      const at = viewer.screenPosition([x + offset, y, 0]);
      const rgba = (await pixel(looseImage, Math.floor(at.x), Math.floor(at.y))).rgba;
      check(rgba[channel] > rgba[(channel + 1) % 3] + 20, `coloured ${kind} at ${x}: ${rgba}`);
      check(
        viewer
          .pickAt({ clientX: looseRect.left + at.x, clientY: looseRect.top + at.y })
          .some((hit) => hit.kind === kind),
        `pick the drawn ${kind} at ${x}`,
      );
    }
  }
  window.__result = { ok: true };
} catch (error) {
  window.__result = { ok: false, error: String(error?.stack ?? error) };
} finally {
  viewer?.dispose();
}
