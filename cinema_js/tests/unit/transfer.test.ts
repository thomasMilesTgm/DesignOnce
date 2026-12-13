// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// Transfer files written by golf_js, read without the kernel.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { KernelHost } from '../../src/kernel/host.ts';
import { registerInspect } from '../../src/kernel/inspect.ts';
import { fileKind, registerLoad } from '../../src/kernel/load.ts';
import type { BodyChanges } from '../../src/kernel/mesh.ts';
import type { KernelEvent } from '../../src/kernel/protocol.ts';
import { decode } from '../../src/transfer/msgpack.ts';
import { faceSuccessors, project, replayOwned } from '../../src/transfer/ownership.ts';
import {
  asBody,
  asId,
  asTransform,
  faceIdentity,
  idText,
  instanceColours,
  instances,
  isTransfer,
  modelEvents,
  readTransfer,
  type TransferModel,
} from '../../src/transfer/read.ts';
import { golf, wireAndPoint } from './golf.ts';

const assembly = () => {
  const block = golf.Part.cuboid(10, 8, 6);
  block.set_name('block');
  const pin = golf.Part.cylinder(2, 12);
  pin.set_name('pin');
  const placed = pin.fork();
  placed.move_by(golf.Location.translation(30, 0, 0));
  const placed2 = pin.fork();
  placed2.move_by(golf.Location.translation(20, 0, 0));
  return new golf.Group('assembly').with_part(block).with_part(placed2).with_part(placed);
};

const model = (bytes: Uint8Array): TransferModel => {
  const file = readTransfer(bytes);
  assert.equal(file.kind, 'model');
  return (file as { model: TransferModel }).model;
};

test('transfer history proves an unchanged face but not its removal and re-addition', () => {
  const plate = golf.Part.cuboid(1, 2, 3);
  const before = plate.fork();
  const source = model(golf.export_transfer(new golf.Group('').with_part(plate), 0.1, 15));
  const face = plate.faces().to_array()[0];
  const id = face.id();
  const original = faceIdentity(source, '/0', id);
  assert.ok(original);
  plate.set_face_colour(face, [1, 0, 0]);
  const delta = readTransfer(golf.transfer_change(before, plate, 0.1, 15));
  assert.equal(delta.kind, 'change');
  const change = delta.change;
  const next = replayOwned(source, change);
  assert.deepEqual(faceSuccessors(source, next, change)(original), faceIdentity(next, '/0', id));
  const parsed = /^Face\((\d+)v(\d+)\)$/.exec(id);
  assert.ok(parsed);
  const versioned = { index: Number(parsed[1]), version: Number(parsed[2]) };
  const sameFace = next.bodies[0].faces?.find(
    (f) => f.id.index === versioned.index && f.id.version === versioned.version,
  );
  assert.ok(sameFace);
  const replacement = {
    ...change,
    bodies: change.bodies.map((row) => ({
      ...row,
      removed: { ...row.removed, faces: [...(row.removed.faces ?? []), versioned] },
      added: {
        ...row.added,
        faces: [...(row.added.faces ?? []), sameFace],
      },
    })),
  };
  const replaced = replayOwned(source, replacement);
  assert.ok(faceIdentity(replaced, '/0', id)); // The ID and path were reused.
  assert.equal(faceSuccessors(source, replaced, replacement)(original), null);
  const missing = {
    ...next,
    bodies: next.bodies.map((body) => ({
      ...body,
      faces: body.faces?.filter(
        (face) => face.id.index !== versioned.index || face.id.version !== versioned.version,
      ),
    })),
  };
  assert.equal(faceSuccessors(source, missing, change)(original), null);
  const newLeaf = '[999,1]';
  const occurrence = {
    ...next,
    root: {
      ...next.root,
      children: next.root.children?.map((node) => ({ ...node, leaf: newLeaf })),
    },
    source: {
      ...next.source,
      tree: {
        ...next.source.tree,
        leaves: next.source.tree.leaves.map((leaf) => ({ ...leaf, key: newLeaf })),
      },
    },
  };
  assert.equal(faceSuccessors(source, occurrence, change)(original), null);
  const part = {
    ...next.source.parts[0],
    ownership: { ...next.source.parts[0].ownership, part: { index: 999, version: 1 } },
  };
  const definition = {
    ...next,
    source: {
      ...next.source,
      parts: [part],
      tree: {
        ...next.source.tree,
        leaves: next.source.tree.leaves.map((leaf) => ({ ...leaf, part: '[999,1]' })),
      },
    },
  };
  assert.equal(faceSuccessors(source, definition, change)(original), null);
});

test('committed transfer recolour keeps proven attachments, while kernel rebuild removes them', async () => {
  const { viewer } = await transferViewer(false);
  try {
    const plate = golf.Part.cuboid(1, 2, 3);
    const loaded = await viewer.load(
      golf.export_transfer(new golf.Group('').with_part(plate), 0.1, 15),
    );
    const face = loaded.instance('/0').faceIds[0];
    const on = { path: '/0', id: face };
    const point = viewer.addReference({ kind: 'point', model: loaded, at: [0, 0, 0], on });
    const free = viewer.addReference({ kind: 'point', model: loaded, at: [1, 0, 0] });
    const line = viewer.addReference({
      kind: 'line',
      model: loaded,
      from: point.name,
      to: free.name,
    });
    const axis = viewer.addReference({
      kind: 'axis',
      model: loaded,
      anchor: [0, 0, 0],
      direction: [1, 0, 0],
      on,
    });
    const plane = viewer.addReference({
      kind: 'plane',
      model: loaded,
      origin: [0, 0, 0],
      normal: [0, 0, 1],
      on,
    });
    const before = plate.fork();
    const changed = plate
      .faces()
      .to_array()
      .find((f) => f.id() === face);
    assert.ok(changed);
    plate.set_face_colour(changed, [1, 0, 0]);
    await loaded.applyChange(golf.transfer_change(before, plate, 0.1, 15));
    assert.deepEqual(
      viewer.references.map((ref) => ref.name),
      [point, axis, plane].map((ref) => ref.name),
    );
    assert.ok([free, line].every((ref) => ref.removed));
    // The kernel does not provide proof even if it returns the same face ID.
    const event = modelEvents(
      loaded.name,
      model(golf.export_transfer(new golf.Group('').with_part(plate), 0.1, 15)),
    );
    // A committed kernel geometry update has no transfer history.
    viewer.session.accept({ v: 1, kind: 'changes', payload: event.bodies[0] });
    assert.deepEqual(
      viewer.references.map((ref) => ref.name),
      [],
    );
    assert.ok([point, free, line, axis, plane].every((ref) => ref.removed));
  } finally {
    viewer.dispose();
  }
});

test('a transfer change that re-adds the same face ID removes its attached handles', async () => {
  const { viewer } = await transferViewer(false);
  try {
    const plate = golf.Part.cuboid(1, 2, 3);
    const bytes = golf.export_transfer(new golf.Group('').with_part(plate), 0.1, 15);
    const loaded = await viewer.load(bytes);
    const face = loaded.instance('/0').faceIds[0];
    const on = { path: '/0', id: face };
    const point = viewer.addReference({ kind: 'point', model: loaded, at: [0, 0, 0], on });
    const free = viewer.addReference({ kind: 'point', model: loaded, at: [1, 0, 0] });
    const line = viewer.addReference({
      kind: 'line',
      model: loaded,
      from: point.name,
      to: free.name,
    });
    const axis = viewer.addReference({
      kind: 'axis',
      model: loaded,
      anchor: [0, 0, 0],
      direction: [1, 0, 0],
      on,
    });
    const plane = viewer.addReference({
      kind: 'plane',
      model: loaded,
      origin: [0, 0, 0],
      normal: [0, 0, 1],
      on,
    });
    const before = plate.fork();
    const changed = plate
      .faces()
      .to_array()
      .find((row) => row.id() === face);
    assert.ok(changed);
    plate.set_face_colour(changed, [1, 0, 0]);
    const [kind, record] = decodeFile(golf.transfer_change(before, plate, 0.1, 15));
    const edit = (record[0] as unknown[][])[0];
    const removed = edit[0] as unknown[][];
    const added = edit[1] as unknown[][];
    const original = (decodeFile(bytes)[1][0] as unknown[][])[0];
    const faceRows = original[4] as unknown[][];
    const row = faceRows.find((row) => idText('Face', asId(row[0])) === face);
    assert.ok(row);
    const faceRow = structuredClone(row);
    const edges = original[3] as unknown[][];
    for (const loop of faceRow[4] as unknown[][][])
      for (const coedge of loop) if (typeof coedge[0] === 'number') coedge[0] = edges[coedge[0]][0];
    removed[4] = [row[0]];
    added[4] = [faceRow];
    await loaded.applyChange(fileBytes([kind, record]));
    assert.ok(loaded.instance('/0').faceIds.includes(face));
    assert.deepEqual(
      viewer.references.map((ref) => ref.name),
      [],
    );
    assert.ok([point, free, line, axis, plane].every((ref) => ref.removed));
  } finally {
    viewer.dispose();
  }
});

test('accepted transfer rotations preserve length', () => {
  assert.deepEqual(
    asTransform([
      [0, 0, 0],
      [0, 0, 1.0000002, 0],
    ]).rotation,
    [0, 0, 1, 0],
  );
  assert.throws(() =>
    asTransform([
      [0, 0, 0],
      [0, 0, 2, 0],
    ]),
  );
  assert.throws(() =>
    asTransform([
      [Infinity, 0, 0],
      [0, 0, 1, 0],
    ]),
  );
});

test('a box has six faces with Face(…v…) ids, and twelve edge lines', () => {
  const block2 = golf.Part.cuboid(10, 8, 6);
  block2.set_name('block');
  const block = new golf.Group('').with_part(block2);
  const bytes = golf.export_transfer(block, 0.1, 15);
  assert.ok(isTransfer(bytes));
  const { nodes, bodies } = modelEvents('m', model(bytes));
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].faces.length, 6);
  // A flat face's one normal in the file is every point's in the scene.
  assert.ok(bodies[0].faces.every((f) => f.normals.length === f.positions.length));
  assert.ok(bodies[0].faces.every((f) => /^Face\(\d+v\d+\)$/.test(f.id)));
  assert.equal(bodies[0].edges.length, 12);
  assert.ok(bodies[0].edges.every((e) => e.vertices.length === 2));
  assert.deepEqual(bodies[0].bounds, { min: [0, 0, 0], max: [10, 8, 6] });
  const instance = nodes.find((n) => n.kind === 'instance');
  assert.deepEqual(instance?.location?.slice(12, 15), [-5, -4, -3]);
  assert.equal(bodies[0].closed, true);
  assert.equal(nodes.filter((n) => n.kind === 'instance').length, 1);
});

test('transfer faces list their edges', () => {
  const file = model(
    golf.export_transfer(new golf.Group('').with_part(golf.Part.cuboid(10, 8, 6)), 0.1, 15),
  );
  const body = file.bodies[0];
  const face = body.faces?.[0];
  assert.ok(face);
  const expected = (face.edges ?? []).map((reference) => {
    const edge = typeof reference === 'number' ? body.edges?.[reference] : reference;
    assert.ok(edge, `face edge ${JSON.stringify(reference)} is missing`);
    return idText('Edge', edge.id);
  });
  const drawn = modelEvents('m', file).bodies[0].faces.find(
    (mesh) => mesh.id === idText('Face', face.id),
  );
  assert.deepEqual(drawn?.edges, expected);
});

test('every part is an instance with its own body, where it was moved', () => {
  const { nodes, bodies } = modelEvents('m', model(golf.export_transfer(assembly(), 0.1, 15)));
  const instances = nodes.filter((n) => n.kind === 'instance');
  assert.equal(instances.length, 3);
  assert.equal(bodies.length, 3);
  assert.deepEqual(
    bodies.map(
      (b, i) => (b.bounds.min[0] + b.bounds.max[0]) / 2 + (instances[i].location?.[12] ?? 0),
    ),
    [0, 20, 30],
  );
});

test('face colour overrides the leaf, then the body and nearest node supply defaults', () => {
  const file = model(golf.export_transfer(assembly(), 0.1, 15));
  const red = { rgb: [1, 0, 0], alpha: 0.1 };
  const green = { rgb: [0, 1, 0] };
  const blue = { rgb: [0, 0, 1] };
  const yellow = { rgb: [1, 1, 0] };
  const children = file.root.children;
  const faces = file.bodies[0].faces;
  assert.ok(children);
  assert.ok(faces);
  file.parts[0].colour = yellow;
  children[0].colour = blue;
  file.bodies[0].colour = green;
  faces[0].colour = red;
  file.parts[1].colour = red;
  const placed = instances(file);
  const colours = instanceColours(file, placed);
  const first = faces[0].id;
  assert.equal(colours.get('block')?.base, '#ffff00');
  assert.equal(colours.get('block')?.faces.get(idText('Face', first)), '#ff0000');
  file.parts[0].colour = null;
  const inherited = instanceColours(file, instances(file)).get('block');
  assert.equal(inherited?.base, '#00ff00');
  assert.equal(inherited?.faces.get(idText('Face', first)), '#ff0000');
  file.bodies[0].colour = null;
  assert.equal(instanceColours(file, instances(file)).get('block')?.base, '#0000ff');
  assert.equal(colours.get('pin')?.base, '#ff0000');
  file.parts[1].colour = null;
  assert.equal(instanceColours(file, instances(file)).get('pin')?.base, '');
});

test('repeated part names agree between the transfer reader and kernel loader', async () => {
  const bytes = golf.export_transfer(assembly(), 0.1, 15);
  const names = instances(model(bytes)).map((instance) => instance.name);
  assert.deepEqual(names, ['block', 'pin', 'pin_2']);
  const host = new KernelHost(golf, 'page');
  registerLoad(host);
  const reply = await host.handle({
    v: 1,
    id: 1,
    kind: 'load',
    payload: { model: 'm', name: 'assembly.golf-transfer', bytes },
  });
  assert.equal(reply.kind, 'result');
  assert.deepEqual((reply.payload as { parts: string[] }).parts, names);
});

test('unnamed transfer parts and explicit fallback names stay addressable in the kernel', async () => {
  const group = ['', 'part-1', 'part-1_2', 'part-5', '', 'part-5_2'].reduce((group, name) => {
    const part = golf.Part.cuboid(1, 2, 3);
    part.set_name(name);
    return group.with_part(part);
  }, new golf.Group('root'));
  const bytes = golf.export_transfer(group, 0.1, 15);
  const names = instances(model(bytes)).map((instance) => instance.name);
  assert.deepEqual(names, ['part-1', 'part-1_2', 'part-1_2_2', 'part-5', 'part-5_2', 'part-5_2_2']);
  const host = new KernelHost(golf, 'page');
  registerLoad(host);
  const reply = await host.handle({
    v: 1,
    id: 1,
    kind: 'load',
    payload: { model: 'm', name: 'unnamed.golf-transfer', bytes },
  });
  assert.equal(reply.kind, 'result');
  assert.deepEqual((reply.payload as { parts: string[] }).parts, names);
  for (const name of names) {
    const removed = await host.handle({
      v: 1,
      id: 2,
      kind: 'remove',
      payload: { model: 'm', name },
    });
    assert.equal(removed.kind, 'result', JSON.stringify(removed.payload));
  }
  assert.deepEqual(host.model('m')?.nodes(), []);
});

test('an instance knows every group it is in, the outermost first', () => {
  const lead2 = golf.Part.cylinder(1, 4);
  lead2.set_name('lead');
  const loose2 = golf.Part.cuboid(1, 1, 1);
  loose2.set_name('loose');
  const nested = new golf.Group('assembly')
    .with_part(loose2)
    .with_group(new golf.Group('pencil').with_group(new golf.Group('tip').with_part(lead2)));
  const placed = instances(model(golf.export_transfer(nested, 0.1, 15)));
  assert.deepEqual(
    placed.map((i) => [i.name, i.group, i.groups]),
    [
      ['loose', undefined, []],
      ['lead', 'pencil', ['pencil', 'tip']],
    ],
  );
});

test('a node placement becomes its instance location', () => {
  const file = model(golf.export_transfer(assembly(), 0.1, 15));
  file.root.children = [
    {
      ...(file.root.children?.[0] ?? file.root),
      placement: { translation: [1, 2, 3], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
    },
  ];
  const instance = modelEvents('m', file).nodes.find((n) => n.kind === 'instance');
  const location = instance?.location ?? [];
  // The node also rotates the cuboid's body-local origin offset of (-5, -4, -3).
  assert.ok(location.slice(12, 15).every((v, i) => Math.abs(v - [5, -3, 0][i]) < 1e-12));
  // A quarter turn about z takes x to y.
  assert.ok(Math.abs(location[1] - 1) < 1e-12 && Math.abs(location[0]) < 1e-12);
});

test('the ids are the ones the kernel names after import', () => {
  const bytes = golf.export_transfer(assembly(), 0.1, 15);
  const read = golf.import_transfer(bytes);
  const { bodies } = modelEvents('m', model(bytes));
  const fileIds = read.file_ids(0).filter((id: string) => id.startsWith('Face('));
  assert.deepEqual(new Set(fileIds), new Set(bodies[0].faces.map((f) => f.id)));
});

/** MessagePack for the values `decode` gives, so a test can write a file or change a written one. */
function encodeValue(value: unknown, out: number[] = []): number[] {
  const word = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  if (value === null || value === undefined) out.push(0xc0);
  else if (typeof value === 'boolean') out.push(value ? 0xc3 : 0xc2);
  else if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 128)
    out.push(value);
  else if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 2 ** 32)
    out.push(0xce, ...word(value));
  else if (typeof value === 'number') {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, value);
    out.push(0xcb, ...bytes);
  } else if (value instanceof Uint8Array) {
    out.push(0xc6, ...word(value.length));
    for (const byte of value) out.push(byte);
  } else if (typeof value === 'string') {
    const text = new TextEncoder().encode(value);
    out.push(0xdb, ...word(text.length), ...text);
  } else if (Array.isArray(value)) {
    out.push(0xdd, ...word(value.length));
    for (const item of value) encodeValue(item, out);
  } else if (typeof value === 'object') {
    const entries = Object.entries(value);
    out.push(0xdf, ...word(entries.length));
    for (const [key, item] of entries) encodeValue(item, encodeValue(key, out));
  } else throw new Error('unsupported test value');
  return out;
}
const fileBytes = (value: unknown, version = 15) =>
  new Uint8Array([
    ...new TextEncoder().encode('GOLFTRNS'),
    version & 255,
    version >> 8,
    ...encodeValue(value),
  ]);
/** A file's kind and record, to change and write again with `fileBytes`. */
const decodeFile = (bytes: Uint8Array) => decode(bytes.subarray(10)) as [string, unknown[]];
const pose = [
  [0, 0, 0],
  [0, 0, 0, 1],
];
/** An assembly of one root node and no leaves. */
const emptyAssembly = [[1, 1], [[[1, 1], '', pose, null, []]], [], []];
/** An ownership table of part version 1v1. */
const ownershipRow = (bodies: unknown[] = [], others: unknown[] = []) => [[1, 1], bodies, others];

test('display slots default and preserve styles, named and directional views', () => {
  for (const view of ['top', [1, 0, 0]]) {
    const display = [
      [['cube', true, false, ['Face(1v1)'], true]],
      view,
      [[0, 0, 1, 0]],
      true,
      true,
      ['cube'],
      [0, 0, 0, 1, 1, 1],
    ];
    assert.deepEqual(model(fileBytes(['model', [[], [], display, emptyAssembly]])).display, {
      parts: [{ name: 'cube', faint: true, hidden: false, highlight: ['Face(1v1)'], opaque: true }],
      view,
      section: [[0, 0, 1, 0]],
      section_ghost: true,
      show_hidden_edges: true,
      frame: ['cube'],
      frame_box: [0, 0, 0, 1, 1, 1],
    });
  }
  assert.equal(model(fileBytes(['model', [[], [], null, emptyAssembly]])).display, null);
  assert.deepEqual(
    model(fileBytes(['model', [[], [], [[['cube']], 'top'], emptyAssembly]])).display,
    {
      parts: [{ name: 'cube', faint: false, hidden: false, highlight: [], opaque: false }],
      view: 'top',
      section: [],
      section_ghost: false,
      show_hidden_edges: false,
      frame: [],
      frame_box: null,
    },
  );
});

test('a saved model draws the same occurrences as its ordinary export', () => {
  const group = assembly();
  const snapshot = golf.export_transfer(group, 0.1, 15, true);
  assert.equal(snapshot[8], 15);
  assert.deepEqual(model(snapshot), model(golf.export_transfer(group, 0.1, 15)));
});

test('older versions ask for a rerun, and other versions and malformed files are refused', () => {
  const bytes = fileBytes(['model', [[], [], null, emptyAssembly]]);
  assert.equal(readTransfer(bytes).kind, 'model');
  for (const version of [2, 5, 6, 13, 14]) {
    bytes[8] = version;
    assert.throws(
      () => readTransfer(bytes),
      new RegExp(`version ${version} came from an older golf-live; rerun the script`),
    );
  }
  for (const version of [0, 1, 16]) {
    bytes[8] = version;
    assert.throws(
      () => readTransfer(bytes),
      new RegExp(`version ${version}; this viewer reads version 15$`),
    );
  }
  assert.throws(() => readTransfer(new Uint8Array([1, 2, 3])), /not a transfer file/);
  // The final field carries the shared assembly definitions and display roots.
  const record = [[], [], null, emptyAssembly, [], [], [[], []]];
  assert.equal(readTransfer(fileBytes(['model', record])).kind, 'model');
  assert.throws(() => readTransfer(fileBytes(['model', [...record, null]])), /extra fields/);
  assert.throws(() => readTransfer(fileBytes(['model', record.slice(0, 3)])), /missing fields/);
});

test('a part reads its marks, and needs its ownership and marks', () => {
  const line = new Uint8Array(new Float32Array([0, 0, 0, 1, 2, 3]).buffer);
  const pcurve = [
    ['line', [0, 0], [1, 0]],
    [0, 0],
    [1, 0],
  ];
  const part = [
    [],
    [],
    [],
    [],
    [],
    null,
    'marked',
    ownershipRow(),
    [[0, [[pcurve, [0, 2], 1e-6, [line]]]]],
  ];
  assert.deepEqual(asBody(part).marks, [
    {
      face: 0,
      marks: [{ range: [0, 2], tolerance: 1e-6, line: new Float32Array([0, 0, 0, 1, 2, 3]) }],
    },
  ]);
  assert.deepEqual(asBody([...part.slice(0, 8), []]).marks, []);
  assert.throws(() => asBody([...part.slice(0, 8), null]), /a part's marks is not a record/);
  assert.deepEqual(asBody([...part.slice(0, 8), [[0, []]]]).marks, [{ face: 0, marks: [] }]);
  assert.throws(() => asBody([...part.slice(0, 8), [[0, null]]]), /mark list is not a record/);
  assert.throws(() => asBody([...part.slice(0, 8), [[0]]]), /a face's marks is missing fields/);
  assert.throws(() => asBody(part.slice(0, 8)), /a part is missing fields/);
  assert.throws(() => asBody([...part.slice(0, 7), null, []]), /body table is not a record/);
  assert.throws(() => asBody([...part, null]), /extra fields/);
});

test("a face's marks are lines named by the face, and a change replaces them", () => {
  const part = golf.Part.cuboid(10, 20, 30);
  const top = () => part.faces().highest(part, golf.Axis.Z).get(0);
  const mark = (xy: number[]) =>
    part.add_mark(top(), golf.Chain.polyline(xy).moved(golf.Location.translation(0, 0, 15)));
  mark([-2, -3, 3, 4]);
  const once = new golf.Group('').with_part(part).fork_part(0);
  const marked = model(golf.export_transfer(new golf.Group('').with_part(once), 0.1, 15));
  const lines = (file: TransferModel) =>
    modelEvents('m', file).bodies[0].edges.filter((e) => e.face);
  const [first, ...others] = lines(marked);
  assert.deepEqual(others, []);
  assert.equal(first.face, top().id());
  assert.equal(first.id, `Mark(${top().id()}, 0)`);
  assert.deepEqual(first.vertices, []);
  // A line is drawn with one segment, from end to end, in the body's frame.
  assert.equal(first.points.length, 6);

  // A second mark on the face: the change's row replaces the face's marks.
  mark([-4, 5, -1, 8]);
  const changed = readTransfer(golf.transfer_change(once, part, 0.1, 15));
  assert.equal(changed.kind, 'change');
  if (changed.kind !== 'change') return;
  assert.deepEqual(
    lines(replayOwned(marked, changed.change)).map((e) => e.id),
    [0, 1].map((i) => `Mark(${top().id()}, ${i})`),
  );
});

test('malformed packed positions, normals and triangle widths are rejected', () => {
  for (const [positions, normals, triangles] of [
    [[0], [], [2]],
    [[], [0], [2]],
    [[], [], []],
    [[], [], [3]],
    [[], [], [2, 0]],
    [[], [], [4, 0]],
  ]) {
    const mesh = [new Uint8Array(positions), new Uint8Array(normals), new Uint8Array(triangles)];
    const face = [
      [1, 1],
      0,
      [
        [0, 0, 0],
        [0, 0, 0, 1],
      ],
      true,
      [],
      0,
      false,
      null,
      mesh,
    ];
    const part = [[], [], [], [], [face], null, null, ownershipRow(), []];
    assert.throws(
      () => readTransfer(fileBytes(['model', [[part], [], null, emptyAssembly]])),
      /whole points|whole triangles/,
    );
  }
});

test('same-named group occurrences have distinct references and preserve body copies', () => {
  const source = model(golf.export_transfer(assembly(), 0.1, 15));
  const part = (index: number) => ({
    name: 'copy',
    placement: { translation: [0, 0, 0], rotation: [0, 0, 0, 1] },
    part: index,
    children: [],
  });
  source.root.children = [0, 1].map(() => ({
    name: 'same',
    placement: source.root.placement,
    children: [part(0), part(0)],
  }));
  const nodes = modelEvents('m', source).nodes;
  assert.deepEqual(
    nodes.filter((n) => n.kind === 'instance').map((n) => [n.groups, n.groupRefs, n.body]),
    [
      [['same'], ['/0'], 0],
      [['same'], ['/0'], 0],
      [['same'], ['/1'], 0],
      [['same'], ['/1'], 0],
    ],
  );
});

test('the kernel reads a transfer without replacing its drawing, and inspects by its file ids', async () => {
  const host = new KernelHost(golf, 'page');
  registerLoad(host);
  registerInspect(host);
  const events: KernelEvent[] = [];
  host.emit = (event) => events.push(event);
  const bytes = golf.export_transfer(assembly(), 0.1, 15);
  assert.equal(fileKind('model.golf-transfer', bytes), 'transfer');
  const reply = await host.handle({
    v: 1,
    id: 1,
    kind: 'load',
    payload: { model: 'm', name: 'model.golf-transfer', bytes },
  });
  assert.equal(reply.kind, 'result');
  await new Promise((resolve) => setTimeout(resolve, 0));
  // The page drew the file itself: the kernel's tree and meshes would replace that drawing.
  assert.deepEqual(events, []);
  const drawn = modelEvents('m', model(bytes));
  assert.deepEqual(
    host
      .model('m')
      ?.nodes()
      .map((n) => n.path),
    drawn.nodes.map((n) => n.path),
  );
  const face = drawn.bodies[0].faces[0].id;
  const measured = await host.handle({
    v: 1,
    id: 2,
    kind: 'inspect',
    payload: { a: { model: 'm', path: '/0', ids: [face] } },
  });
  assert.equal(measured.kind, 'result', JSON.stringify(measured.payload));
});

test('the kernel applies change files to a transfer file before it reads it', async () => {
  const host = new KernelHost(golf, 'page');
  registerLoad(host);
  registerInspect(host);
  const before = golf.Part.cuboid(10, 8, 6);
  before.set_name('block');
  const after = before;
  const saved = new golf.Group('').with_part(before).fork_part(0);
  after.set_face_colour(before.faces().to_array()[0], [1, 0, 0]);
  const bytes = golf.export_transfer(new golf.Group('').with_part(saved), 0.1, 15);
  const change = golf.transfer_change(saved, after, 0.1, 15);
  await host.handle({
    v: 1,
    id: 1,
    kind: 'load',
    payload: { model: 'm', name: 'model.golf-transfer', bytes, changes: [change] },
  });
  const changed = readTransfer(change);
  assert.equal(changed.kind, 'change');
  const added =
    changed.kind === 'change' ? changed.change.bodies[0].faceColours[0]?.[0] : undefined;
  assert.ok(added, 'the change names the recoloured face');
  // The kernel knows the recoloured face by the change file's id.
  const measured = await host.handle({
    v: 1,
    id: 2,
    kind: 'inspect',
    payload: { a: { model: 'm', path: '/0', ids: [idText('Face', added)] } },
  });
  assert.equal(measured.kind, 'result', JSON.stringify(measured.payload));
});

test('an instance lists its drawn faces and finds their middle', async () => {
  const { createViewer } = await import('../../src/api/viewer.ts');
  const { FakeRenderer } = await import('../../src/api/fake-renderer.ts');
  const { Session } = await import('../../src/api/session.ts');
  const { createKernel } = await import('../../src/kernel/kernel.ts');
  const { directTransport } = await import('../../src/kernel/client.ts');
  const { dataModuleLoader } = await import('../../src/kernel/module-loader.ts');
  const session = new Session(async (s) => {
    s.host = createKernel(golf, 'page', dataModuleLoader);
    return directTransport(s.host);
  }, 'page');
  const viewer = createViewer(
    {} as HTMLElement,
    { kernel: 'page' },
    { session, port: () => new FakeRenderer() },
  );
  const bytes = golf.export_transfer(assembly(), 0.1, 15);
  const loaded = await viewer.load(bytes);
  const pin = loaded.children[1] as import('../../src/api/model.ts').Instance;
  assert.equal(pin.faceIds.length, 3);
  // A cylinder's edges include its two end circles.
  assert.ok(pin.edgeIds.length >= 2, `the pin's edges: ${pin.edgeIds}`);
  assert.ok(pin.edgeIds.every((id) => id.startsWith('Edge(')));
  const centre = pin.centre() ?? [];
  // The mean of the drawn points: inside the pin, which has radius 2 about x = 20, y = 0.
  assert.ok(Math.hypot(centre[0] - 20, centre[1]) < 2, `the middle is inside the pin: ${centre}`);
  assert.equal(pin.centre('Face(999v1)'), undefined);
});

test('a loaded transfer keeps its nested groups after the first kernel inspection', async () => {
  const { createViewer } = await import('../../src/api/viewer.ts');
  const { FakeRenderer } = await import('../../src/api/fake-renderer.ts');
  const { Session } = await import('../../src/api/session.ts');
  const { createKernel } = await import('../../src/kernel/kernel.ts');
  const { directTransport } = await import('../../src/kernel/client.ts');
  const { dataModuleLoader } = await import('../../src/kernel/module-loader.ts');
  const session = new Session(async (s) => {
    s.host = createKernel(golf, 'page', dataModuleLoader);
    return directTransport(s.host);
  }, 'page');
  const viewer = createViewer(
    {} as HTMLElement,
    { kernel: 'page' },
    {
      session,
      port: () => new FakeRenderer(),
    },
  );
  try {
    const lead2 = golf.Part.cuboid(1, 2, 3);
    lead2.set_name('lead');
    const assembly = new golf.Group('root').with_group(
      new golf.Group('outer').with_group(new golf.Group('inner').with_part(lead2)),
    );
    const model = await viewer.load(golf.export_transfer(assembly, 0.1, 15));
    const lead = model.find('lead') as import('../../src/api/model.ts').Instance;
    assert.deepEqual(
      [lead.group, lead.groups, lead.groupRefs],
      ['outer', ['outer', 'inner'], ['/0', '/0/0']],
    );
    await viewer.inspect(lead);
    assert.deepEqual(
      [lead.group, lead.groups, lead.groupRefs],
      ['outer', ['outer', 'inner'], ['/0', '/0/0']],
    );
  } finally {
    viewer.dispose();
  }
});

async function transferViewer(
  preloadKernel = true,
  modelColours = true,
  mode: 'page' | 'worker' = 'worker',
) {
  const { createViewer } = await import('../../src/api/viewer.ts');
  const { FakeRenderer } = await import('../../src/api/fake-renderer.ts');
  const { Session } = await import('../../src/api/session.ts');
  const { createKernel } = await import('../../src/kernel/kernel.ts');
  const { directTransport } = await import('../../src/kernel/client.ts');
  const { dataModuleLoader } = await import('../../src/kernel/module-loader.ts');
  const loads: number[] = [];
  let crash: (reason: string) => void = () => {};
  let refuse = false;
  const session = new Session(async (s) => {
    const host = createKernel(golf, 'page', dataModuleLoader);
    const handle = host.handle.bind(host);
    host.handle = async (request) => {
      if (request.kind === 'load') {
        loads.push((request.payload as { changes?: Uint8Array[] }).changes?.length ?? 0);
        if (refuse) {
          refuse = false;
          return {
            v: 1,
            id: request.id,
            kind: 'error',
            payload: { name: 'Error', message: 'read refused' },
          };
        }
      }
      return handle(request);
    };
    s.host = host;
    return {
      ...directTransport(host),
      onFailure: (handler) => {
        crash = handler;
      },
    };
  }, mode);
  const port = new FakeRenderer();
  const viewer = createViewer(
    {} as HTMLElement,
    { kernel: mode, preloadKernel, modelColours },
    { session, port: () => port },
  );
  return {
    viewer,
    port,
    session,
    loads,
    crash: () => crash('worker stopped'),
    refuse: () => {
      refuse = true;
    },
  };
}

async function untilTransfer(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i += 1)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(ready(), 'the transfer request settled');
}

for (const kernel of ['before', 'after'] as const)
  test(`a face-only recolour draws the new colour and sends no face mesh (${kernel} the kernel reads the file)`, async () => {
    const block = golf.Part.cuboid(10, 8, 6);
    block.set_name('block');
    const { viewer, port, loads } = await transferViewer(false);
    try {
      const loaded = await viewer.load(
        golf.export_transfer(new golf.Group('').with_part(block), 0.1, 15),
      );
      const instance = loaded.instance('/0');
      if (kernel === 'after') await instance.info();
      const face = block.faces().to_array()[0];
      const before = block.fork();
      block.set_face_colour(face, [1, 0, 0]);
      const bytes = golf.transfer_change(before, block, 0.1, 15);
      const change = readTransfer(bytes);
      assert.equal(change.kind, 'change');
      if (change.kind !== 'change') return;
      assert.deepEqual(
        change.change.bodies[0].faceColours.map(([id]) => idText('Face', id)),
        [face.id()],
      );
      assert.deepEqual(
        change.change.record?.changed.map((id) => id.replace(/\(.*/, '')),
        ['Face'],
      );
      port.calls.length = 0;
      await loaded.applyChange(bytes);
      // A request waits for the kernel to read the change.
      if (kernel === 'after') await instance.info();
      await new Promise<void>(queueMicrotask);
      for (const [update] of port.of('applyChanges') as [BodyChanges][]) {
        assert.equal(update.whole, false);
        assert.deepEqual([update.faces, update.removedFaces], [[], []]);
      }
      assert.deepEqual(port.of('removeBody'), []);
      const rows = port.of('setStyles').at(-1)?.[2] as Array<{
        faces: Array<{ id: string; style: { color: string } }>;
      }>;
      assert.equal(rows[0].faces.find((f) => f.id === face.id())?.style.color, '#ff0000');
      assert.deepEqual(loads, kernel === 'after' ? [0, 1] : []);
    } finally {
      viewer.dispose();
    }
  });

test('default transfer preload fits the full model but does not refit a moved camera on recovery', async () => {
  const { viewer, loads, crash } = await transferViewer();
  try {
    const model = await viewer.load(golf.export_transfer(assembly(), 0.1, 15));
    const fitted = viewer.camera.fittedState();
    assert.ok(fitted);
    assert.deepEqual(viewer.camera.target.toArray(), fitted.target);
    assert.equal(viewer.camera.height, fitted.height);
    await untilTransfer(() => loads.length === 1);
    await viewer.inspect(model.children[0]);
    assert.deepEqual(viewer.camera.target.toArray(), fitted.target);
    assert.equal(viewer.camera.height, fitted.height);

    viewer.camera.target.x += 12;
    const moved = viewer.camera.toJSON();
    crash();
    await viewer.inspect(model.children[0]);
    assert.deepEqual(
      viewer.camera.toJSON(),
      moved,
      'kernel recovery must not refit a moved camera',
    );
  } finally {
    viewer.dispose();
  }
});

test('loaded colours, page styles, reset and modelColours option', async () => {
  const part = golf.Part.cuboid(2, 3, 4);
  part.set_name('coloured');
  part.set_colour([0, 1, 0]);
  const painted = part;
  painted.set_face_colour(part.faces().to_array()[0], [1, 0, 0]);
  const bytes = golf.export_transfer(new golf.Group('root').with_part(painted), 0.1, 15);
  const file = model(bytes);
  const faces = file.bodies[0].faces;
  assert.ok(faces);
  const coloured = faces.find((f) => f.colour);
  assert.ok(coloured);
  const face = idText('Face', coloured.id);
  const { viewer, port } = await transferViewer(false);
  const grey = await transferViewer(false, false);
  try {
    const loaded = await viewer.load(bytes);
    const uncoloured = await grey.viewer.load(bytes);
    const instance = loaded.find('coloured') as import('../../src/api/model.ts').Instance;
    const other = uncoloured.find('coloured') as import('../../src/api/model.ts').Instance;
    const drawn = (renderer: typeof port) => {
      const rows = renderer.of('setStyles').at(-1)?.[2] as Array<{
        face: { color: string };
        faces: Array<{ id: string; style: { color: string } }>;
      }>;
      assert.ok(rows?.length);
      return rows[0];
    };
    await new Promise<void>(queueMicrotask);
    const base = instanceColours(file, instances(file)).get('coloured');
    assert.ok(base);
    assert.equal(drawn(port).face.color, base.base);
    assert.equal(drawn(port).faces.find((f) => f.id === face)?.style.color, '#ff0000');
    assert.equal(drawn(grey.port).face.color, '');
    assert.equal(
      drawn(grey.port).faces.find((f) => f.id === face),
      undefined,
    );
    instance.style({ color: '#0000ff' });
    await new Promise<void>(queueMicrotask);
    assert.equal(drawn(port).faces.find((f) => f.id === face)?.style.color, '#0000ff');
    instance.style(null);
    await new Promise<void>(queueMicrotask);
    assert.equal(drawn(port).face.color, base.base);
    assert.equal(drawn(port).faces.find((f) => f.id === face)?.style.color, '#ff0000');
    other.faces(face).style({ color: '#0000ff' });
    await new Promise<void>(queueMicrotask);
    assert.equal(drawn(grey.port).faces.find((f) => f.id === face)?.style.color, '#0000ff');
    other.faces(face).style(null);
    await new Promise<void>(queueMicrotask);
    assert.equal(
      drawn(grey.port).faces.find((f) => f.id === face),
      undefined,
    );
    grey.viewer.set({ modelColours: true });
    await new Promise<void>(queueMicrotask);
    assert.equal(drawn(grey.port).faces.find((f) => f.id === face)?.style.color, '#ff0000');

    // A face recoloured by a change keeps its new file colour after a page style is removed.
    const previous = painted.fork();
    const changed = painted;
    changed.set_face_colour(painted.faces().to_array()[1], [0, 0, 1]);
    const change = golf.transfer_change(previous, changed, 0.1, 15);
    await loaded.applyChange(change);
    const updated = readTransfer(change);
    assert.equal(updated.kind, 'change');
    if (updated.kind === 'change') {
      const blue = updated.change.bodies[0].faceColours.find(([, c]) => c?.rgb[2] === 1);
      assert.ok(blue);
      await new Promise<void>(queueMicrotask);
      assert.equal(
        drawn(port).faces.find((f) => f.id === idText('Face', blue[0]))?.style.color,
        '#0000ff',
      );
    }
    for (const target of [changed.faces().to_array()[1], changed.faces().to_array()[0]]) {
      const saved = changed.fork();
      changed.set_face_colour(target, undefined);
      await loaded.applyChange(golf.transfer_change(saved, changed, 0.1, 15));
      await new Promise<void>(queueMicrotask);
      assert.equal(
        drawn(port).faces.find((f) => f.id === target.id()),
        undefined,
      );
      assert.equal(drawn(port).face.color, '#00ff00');
    }
    const saved = changed.fork();
    changed.set_colour(undefined);
    await loaded.applyChange(golf.transfer_change(saved, changed, 0.1, 15));
    await new Promise<void>(queueMicrotask);
    assert.equal(drawn(port).face.color, '');
  } finally {
    viewer.dispose();
    grey.viewer.dispose();
  }
});

test('default preload and body changes survive worker recovery with occurrence metadata', async () => {
  const { viewer, loads, crash } = await transferViewer();
  try {
    const before = golf.Part.cuboid(10, 8, 6);
    before.set_name('lead');
    const after = before;
    const saved = new golf.Group('').with_part(before).fork_part(0);
    after.set_face_colour(before.faces().to_array()[0], [1, 0, 0]);
    const source = new golf.Group('root').with_group(new golf.Group('same').with_part(saved));
    const model = await viewer.load(golf.export_transfer(source, 0.1, 15));
    const lead = model.find('lead') as import('../../src/api/model.ts').Instance;
    await untilTransfer(() => loads.length === 1);
    await viewer.inspect(lead);
    await model.applyChange(golf.transfer_change(saved, after, 0.1, 15));
    await viewer.inspect(lead);
    assert.deepEqual(loads, [0, 1]);
    const metadata = [lead.groups, lead.groupRefs, lead.body];
    lead.hidden = true;
    crash();
    assert.deepEqual([lead.groups, lead.groupRefs, lead.body], metadata);
    assert.equal(lead.hidden, true);
    await viewer.inspect(lead);
    assert.deepEqual(loads, [0, 1, 1]);
    assert.deepEqual([lead.groups, lead.groupRefs, lead.body], metadata);
    assert.equal(lead.hidden, true);
    await model.remove();
    assert.deepEqual(viewer.models, []);
  } finally {
    viewer.dispose();
  }
});

test('a model the kernel never read is removed without the kernel', async () => {
  const lazy = await transferViewer(false);
  try {
    const kept = await lazy.viewer.load(golf.export_transfer(assembly(), 0.1, 15));
    const other = await lazy.viewer.load(golf.export_transfer(assembly(), 0.1, 15));
    await other.remove();
    assert.deepEqual(lazy.loads, []);
    assert.deepEqual(
      lazy.viewer.models.map((m) => m.name),
      [kept.name],
    );
  } finally {
    lazy.viewer.dispose();
  }
});

test('a hidden model draws no box, and a hidden node keeps its own', async () => {
  const lazy = await transferViewer(false);
  try {
    const kept = await lazy.viewer.load(golf.export_transfer(assembly(), 0.1, 15));
    const other = await lazy.viewer.load(golf.export_transfer(assembly(), 0.1, 15));
    other.hidden = true;
    assert.equal(other.hidden, true);
    assert.equal(other.bounds(), null);
    assert.notEqual(kept.bounds(), null);
    // A node keeps its box while hidden, for pages that frame a part before they show it.
    assert.notEqual(
      (other.children[0] as import('../../src/api/model.ts').Instance).bounds(),
      null,
    );
    other.hidden = false;
    assert.notEqual(other.bounds(), null);
  } finally {
    lazy.viewer.dispose();
  }
});

test('preload opt-out waits for inspection and a failed background read can be retried', async () => {
  const lazy = await transferViewer(false);
  try {
    const model = await lazy.viewer.load(golf.export_transfer(assembly(), 0.1, 15));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(lazy.loads, []);
    await lazy.viewer.inspect(model.children[0]);
    assert.deepEqual(lazy.loads, [0]);
  } finally {
    lazy.viewer.dispose();
  }
  const retry = await transferViewer();
  try {
    const warnings: string[] = [];
    retry.viewer.on('warning', (event) => warnings.push(event.message));
    retry.refuse();
    const model = await retry.viewer.load(golf.export_transfer(assembly(), 0.1, 15));
    await untilTransfer(() => warnings.some((message) => message.includes('read refused')));
    await retry.viewer.inspect(model.children[0]);
    assert.deepEqual(retry.loads, [0, 0]);
  } finally {
    retry.viewer.dispose();
  }
});

test('a shared transfer can recover after the viewer that loaded it is disposed', async () => {
  const { viewer, session, loads, crash } = await transferViewer();
  const { createViewer } = await import('../../src/api/viewer.ts');
  const { FakeRenderer } = await import('../../src/api/fake-renderer.ts');
  const otherPort = new FakeRenderer();
  const other = createViewer(
    {} as HTMLElement,
    { kernel: 'worker' },
    { session, port: () => otherPort },
  );
  try {
    const coloured = golf.Part.cuboid(1, 2, 3);
    coloured.set_colour([0, 1, 0]);
    const source = new golf.Group('root').with_group(new golf.Group('same').with_part(coloured));
    const model = await viewer.load(golf.export_transfer(source, 0.1, 15));
    await viewer.inspect(model.instance('/0/0'));
    const shared = other.add(model);
    await new Promise<void>(queueMicrotask);
    const rows = otherPort.of('setStyles').at(-1)?.[2] as Array<{ face: { color: string } }>;
    assert.equal(rows[0].face.color, '#00ff00');
    const before = (shared.instance('/0/0') as import('../../src/api/model.ts').Instance).groupRefs;
    viewer.dispose();
    crash();
    await other.inspect(shared.instance('/0/0'));
    assert.deepEqual(loads, [0, 0]);
    assert.deepEqual(
      (shared.instance('/0/0') as import('../../src/api/model.ts').Instance).groupRefs,
      before,
    );
  } finally {
    other.dispose();
    viewer.dispose();
  }
});

test('a kernel tree edit supersedes the saved transfer and its group references', async () => {
  const { viewer, crash } = await transferViewer();
  try {
    const before = golf.Part.cuboid(1, 2, 3);
    before.set_name('lead');
    const source = new golf.Group('root').with_group(new golf.Group('same').with_part(before));
    const model = await viewer.load(golf.export_transfer(source, 0.1, 15));
    const parts = new golf.PartList();
    parts.push(golf.Part.cuboid(2, 3, 4));
    await viewer.show(golf.export_step(parts), 'changed', { model: model.name });
    await untilTransfer(() => model.children.some((node) => node.name === 'changed'));
    assert.deepEqual(
      model.children.map((node) => (node as import('../../src/api/model.ts').Instance).groupRefs),
      [[], []],
    );
    const after = before;
    const saved = new golf.Group('').with_part(before).fork_part(0);
    after.move_by(golf.Location.translation(1, 0, 0));
    await assert.rejects(
      model.applyChange(golf.transfer_change(saved, after, 0.1, 15)),
      /not loaded from a transfer file/,
    );
    crash();
    assert.deepEqual(viewer.models, []);
  } finally {
    viewer.dispose();
  }
});

test('a viewer renames repeated named and anonymous script members', async () => {
  for (const [old, count, names] of [
    ['old', 1, ['new']],
    ['old', 2, ['new', 'new_2']],
    [undefined, 1, ['new']],
    [undefined, 2, ['new', 'new_2']],
  ] as const) {
    const block = golf.Part.cuboid(1, 2, 3);
    if (old) block.set_name(old);
    const before = block.fork();
    let group = new golf.Group('assembly');
    for (let i = 0; i < count; ++i) group = group.with_part(block);
    const { viewer } = await transferViewer(false);
    try {
      const loaded = await viewer.load(golf.export_transfer(group, 0.1, 15));
      block.set_name('new');
      const change = golf.transfer_change(before, block, 0.1, 15);
      await loaded.applyChange(change);
      assert.deepEqual(
        loaded.children.map((child) => child.name),
        names,
      );
      assert.ok(loaded.children.every((child) => 'faceIds' in child && child.faceIds.length === 6));
    } finally {
      viewer.dispose();
    }
  }
});

test('rejecting a change with a missing part version or colour face leaves both models queryable', async () => {
  const { viewer } = await transferViewer(false);
  try {
    const bytes = golf.export_transfer(assembly(), 0.1, 15);
    const first = await viewer.load(bytes);
    const other = await viewer.load(bytes);
    const expected = await Promise.all([first.instance('/0').info(), other.instance('/0').info()]);
    const version = model(bytes).source.parts[0].ownership.part;
    const source = [version.index, version.version];
    const successor = [version.index, version.version + 2];
    const absent = [version.index + 99, version.version];
    for (const [from, face, refused] of [
      [source, 99, /colour refers to a missing face/],
      [absent, 1, /part change version mismatch/],
    ] as const) {
      const change = fileBytes([
        'change',
        [
          [
            [
              [[], [], [], [], []],
              [[], [], [], [], [], null, null, [successor, [], []], []],
              [[[face, 1], null]],
              null,
              [from, successor, null, []],
            ],
          ],
          null,
        ],
      ]);
      await assert.rejects(first.applyChange(change), refused);
      assert.deepEqual(
        await Promise.all([first.instance('/0').info(), other.instance('/0').info()]),
        expected,
      );
    }
  } finally {
    viewer.dispose();
  }
});

test('getter forks still find and replace their definition after a transfer recolour', async () => {
  const { viewer } = await transferViewer(false, true, 'page');
  try {
    const plate = golf.Part.cuboid(1, 2, 3);
    plate.set_name('plate');
    const before = plate.fork();
    const loaded = await viewer.load(
      golf.export_transfer(new golf.Group('').with_part(plate), 0.1, 15),
    );
    const instance = loaded.instance('/0');
    await instance.info();
    const held = instance.part;
    assert.ok('fork' in held);
    assert.deepEqual(
      loaded.instancesOf(held).map((i) => i.path),
      ['/0'],
    );
    plate.set_colour([1, 0, 0]);
    await loaded.applyChange(golf.transfer_change(before, plate, 0.1, 15));
    await instance.info();
    assert.deepEqual(
      loaded.instancesOf(held).map((i) => i.path),
      ['/0'],
    );
    await loaded.replace(held, golf.Part.cylinder(1, 2));
    assert.equal(instance.faceIds.length, 3);
  } finally {
    viewer.dispose();
  }
});

test('loaded display references follow a rename, including repeated names', async () => {
  const block = golf.Part.cuboid(1, 2, 3);
  block.set_name('plate');
  const before = block.fork();
  const [kind, record] = decodeFile(
    golf.export_transfer(new golf.Group('').with_part(block).with_part(block), 0.1, 15),
  );
  record[2] = [
    [['plate_2', false, true, ['Face(1v1)']]],
    null,
    [],
    false,
    false,
    ['plate', 'plate_2'],
    null,
  ];
  const { viewer } = await transferViewer(false);
  try {
    const loaded = await viewer.load(fileBytes([kind, record]));
    block.set_name('cover');
    await loaded.applyChange(golf.transfer_change(before, block, 0.1, 15));
    assert.equal(loaded.display?.parts[0].name, 'cover_2');
    assert.equal(loaded.display?.parts[0].hidden, true);
    assert.deepEqual(loaded.display?.parts[0].highlight, ['Face(1v1)']);
    assert.deepEqual(loaded.display?.frame, ['cover', 'cover_2']);
  } finally {
    viewer.dispose();
  }
});

test('a colour change keeps an unmeshed face in the file and the mesh open', async () => {
  const plate = golf.Part.cuboid(1, 2, 3);
  plate.set_name('plate');
  const [kind, record] = decodeFile(
    golf.export_transfer(new golf.Group('').with_part(plate), 0.1, 15),
  );
  const faces = (record[0] as unknown[][])[0][4] as unknown[][];
  // The second face has no mesh, as a face that does not mesh has none.
  faces[1][8] = null;
  const [meshed, unmeshed] = faces.slice(0, 2).map((face) => idText('Face', asId(face[0])));
  const { viewer, session } = await transferViewer(false);
  try {
    const loaded = await viewer.load(fileBytes([kind, record]));
    const closed = () => session.models.get(loaded.name)?.bodies.get('plate')?.closed;
    assert.equal(closed(), false);
    assert.equal(loaded.instance('/0').faceIds.length, 5);
    assert.ok(!loaded.instance('/0').faceIds.includes(unmeshed));
    for (const id of [meshed, unmeshed]) {
      const before = plate.fork();
      const face = plate
        .faces()
        .to_array()
        .find((f) => f.id() === id);
      assert.ok(face, `the part has ${id}`);
      plate.set_face_colour(face, [1, 0, 0]);
      await loaded.applyChange(golf.transfer_change(before, plate, 0.1, 15));
      assert.equal(closed(), false);
      assert.ok(!loaded.instance('/0').faceIds.includes(unmeshed));
    }
  } finally {
    viewer.dispose();
  }
});

test('two uses of one committed body share one local mesh', () => {
  const box = golf.Part.cuboid(2, 4, 6);
  const group = new golf.Group('').with_part(box).with_part(box);
  const events = modelEvents('shared', model(golf.export_transfer(group, 0.1, 15)));
  assert.equal(events.bodies.length, 1);
  assert.equal(events.nodes.length, 2);
  assert.equal(events.nodes[0].part, events.nodes[1].part);
  assert.notEqual(events.instances[0].leaf, events.instances[1].leaf);
});

test('splitting a leaf preserves another leaf’s selection and visibility', async () => {
  const beam = golf.Part.cuboid(4, 4, 4);
  beam.set_name('beam');
  const other = golf.Part.cuboid(1, 2, 3);
  other.set_name('other');
  const group = new golf.Group('').with_part(beam).with_part(other);
  const before = group.fork_part(0);
  const { viewer } = await transferViewer(false);
  try {
    const model = await viewer.load(golf.export_transfer(group, 0.1, 15));
    const [old, kept] = model.children;
    kept.hidden = true;
    viewer.select([old, kept]);
    beam.cut(golf.Part.cuboid(1, 8, 8));
    await model.applyChange(golf.transfer_change(before, beam, 0.1, 15));
    assert.equal(model.children.length, 3);
    assert.deepEqual(
      model.children.filter((node) => node.hidden).map((node) => node.name),
      ['other'],
    );
    assert.deepEqual(
      viewer.selection.map((item) => 'name' in item && item.name),
      ['other'],
    );
  } finally {
    viewer.dispose();
  }
});

test('two cuts allocate the same real leaves in combined and sequential replay', () => {
  const beam = golf.Part.cuboid(8, 2, 2);
  const group = new golf.Group('').with_part(beam);
  const before = group.fork_part(0);
  const source = model(golf.export_transfer(group, 0.1, 15)).source;
  const tree = source.tree;
  const first = '[1,1]';
  const start = project(
    {
      parts: source.parts,
      tree: {
        ...tree,
        leaves: tree.leaves.map((leaf) => ({ ...leaf, key: first })),
        nodes: tree.nodes.map((node) => ({
          ...node,
          children: node.children.map((c) => ('leaf' in c ? { leaf: first } : c)),
        })),
      },
    },
    null,
    [],
  );
  const apply = (input: TransferModel, bytes: Uint8Array) => {
    const file = readTransfer(bytes);
    assert.equal(file.kind, 'change');
    return replayOwned(input, file.change);
  };
  beam.cut(golf.Part.cuboid(1, 6, 6));
  const once = apply(start, golf.transfer_change(before, beam, 0.1, 15));
  const middle = beam.fork();
  beam.cut(golf.Part.cuboid(0.5, 6, 6, golf.Location.translation(-2, 0, 0)));
  const staged = apply(once, golf.transfer_change(middle, beam, 0.1, 15));
  const combined = apply(start, golf.transfer_change(before, beam, 0.1, 15));
  assert.deepEqual(combined.source.tree, staged.source.tree);
  assert.equal(combined.source.tree.retired.size, 2);
});

test('a native placement keeps an empty scripted group unchanged', () => {
  const group = new golf.Group('empty');
  const bytes = golf.export_transfer(group, 0.1, 15);
  const scripted = model(bytes);
  assert.deepEqual(scripted.source.scriptUses, []);
  assert.equal(scripted.source.layout, undefined);
  const original = structuredClone(scripted.source);
  const [, empty] = decodeFile(bytes);
  const [, filled] = decodeFile(
    golf.export_transfer(group.with_part(golf.Part.cuboid(2, 2, 2)), 0.1, 15),
  );
  const [beforeRoot] = (empty[3] as [unknown, unknown[][]])[1];
  const [, , [scriptedLeaf]] = filled[3] as [unknown, unknown, unknown[][]];
  const leafId = [1, 1];
  const leaf = [leafId, ...scriptedLeaf.slice(1)];
  const afterRoot = [...beforeRoot.slice(0, 4), [{ leaf: leafId }]];
  const delta = readTransfer(
    fileBytes([
      'change',
      [
        [],
        null,
        [[], [leaf[1]], filled[0], [[null, leaf]], [[beforeRoot, afterRoot]], [[[leafId], []]]],
      ],
    ]),
  );
  assert.equal(delta.kind, 'change');
  const native = model(fileBytes(['model', empty.slice(0, 4)]));
  assert.equal(instances(replayOwned(native, delta.change)).length, 1);
  assert.throws(() => replayOwned(scripted, delta.change), /missing assembly definitions/);
  assert.deepEqual(scripted.source, original);
  assert.equal(instances(scripted).length, 0);
});

test('standalone occurrence replay validates retirements before changing the viewer', async () => {
  const fixture = (name: string) =>
    new Uint8Array(readFileSync(new URL(`../data/occurrences/${name}.golf`, import.meta.url)));
  const { viewer } = await transferViewer(false);
  try {
    const model = await viewer.load(fixture('two'));
    for (const name of ['mixed-0', 'mixed-2', 'reuse', 'missing-retirement', 'adjacent']) {
      await assert.rejects(model.applyChange(fixture(name)));
      assert.equal(model.children.length, 2);
    }
    const replay = (source: TransferModel, name: string) => {
      const file = readTransfer(fixture(name));
      assert.equal(file.kind, 'change');
      return replayOwned(source, file.change);
    };
    const unchanged = readTransfer(fixture('two'));
    assert.equal(unchanged.kind, 'model');
    assert.deepEqual(
      replay(unchanged.model, 'place-remove').source,
      replay(replay(unchanged.model, 'place'), 'remove').source,
    );
    const four = replay(unchanged.model, 'four');
    assert.throws(() => replay(four, 'three'));
    assert.throws(() => replay(unchanged.model, 'four-three'));
    assert.throws(() => replay(replay(four, 'four-remove'), 'place'));
    assert.throws(() => replay(unchanged.model, 'four-remove-three'));
    assert.deepEqual(
      replay(unchanged.model, 'place-twice').source,
      replay(replay(unchanged.model, 'place'), 'place-four').source,
    );
    for (const name of ['last-generation', 'last-slot']) {
      const limit = readTransfer(fixture(name));
      assert.equal(limit.kind, 'model');
      const before = structuredClone(limit.model.source.tree);
      assert.throws(() => replay(limit.model, 'two-cuts'));
      assert.deepEqual(limit.model.source.tree, before);
      assert.equal(instances(limit.model).length, 1);
    }
    const start = readTransfer(fixture('start'));
    assert.equal(start.kind, 'model');
    for (const invalid of ['zero', 'even']) assert.throws(() => replay(start.model, invalid));
    const target = readTransfer(fixture('split-place-target'));
    assert.equal(target.kind, 'model');
    assert.deepEqual(replay(start.model, 'split-place').source.tree, target.model.source.tree);
    const mid = replay(start.model, 'retarget');
    const beam = readTransfer(fixture('beam'));
    assert.equal(beam.kind, 'model');
    assert.throws(() => replay(beam.model, 'bad-terminal'), /missing terminal body/);
    assert.equal(replay(beam.model, 'two-cuts').source.tree.leaves.length, 3);
    assert.deepEqual(
      replay(mid, 'cut').source.tree.retired,
      new Map([
        ['[1,1]', ['[1,3]', '[3,1]']],
        ['[1,3]', ['[1,5]', '[4,1]']],
        ['[2,1]', ['[2,3]', '[5,1]']],
      ]),
    );
    const split = await viewer.load(fixture('two'));
    await split.applyChange(fixture('place-and-split'));
    assert.equal(split.children.length, 4);
    await model.children[0].info();
    await model.applyChange(fixture('delete'));
    assert.equal(model.children.length, 1);
  } finally {
    viewer.dispose();
  }
});

test('a body whose bounding shell is open, a wire or a point is refused', () => {
  const fixture = (name: string) =>
    new Uint8Array(readFileSync(new URL(`../data/occurrences/${name}.golf`, import.meta.url)));
  /** The part with each sheet and wireframe of its ownership table made a body. */
  const asBodies = (part: unknown[]) => {
    const [version, bodies, others] = part[7] as [unknown, unknown[], unknown[][]];
    const made = others.map(([, id, first, placement, colour, shell]) => [
      id,
      first,
      placement,
      colour,
      shell,
      [],
    ]);
    return [...part.slice(0, 7), [version, [...bodies, ...made], []], part[8]];
  };
  const refused = /a body whose bounding shell is open, a wire or a point/;
  const sheetAndPoint = fixture('sheet-and-point');
  const wire = golf.export_transfer(
    new golf.Group('').with_part(wireAndPoint(0, [1, 0, 0])),
    0.1,
    15,
  );
  for (const bytes of [sheetAndPoint, wire]) {
    assert.equal(readTransfer(bytes).kind, 'model');
    const [kind, record] = decodeFile(bytes);
    const parts = record[0] as unknown[][];
    assert.throws(
      () => readTransfer(fileBytes([kind, [parts.map(asBodies), ...record.slice(1)]])),
      refused,
    );
  }
  // A part-only change adds its part's records with the part's whole ownership table.
  const part = wireAndPoint(0, [1, 0, 0]);
  const before = part.fork();
  part.set_name('renamed');
  const renamed = golf.transfer_change(before, part, 0.1, 15);
  assert.equal(readTransfer(renamed).kind, 'change');
  const [kind, change] = decodeFile(renamed);
  const partChanges = change[0] as unknown[][];
  assert.equal(partChanges.length, 1);
  const [partChange] = partChanges;
  const open = [[partChange[0], asBodies(partChange[1] as unknown[]), ...partChange.slice(2)]];
  assert.throws(() => readTransfer(fileBytes([kind, [open, ...change.slice(1)]])), refused);
  // An assembly change adds the parts its leaves use.
  const placed = fixture('place');
  assert.equal(readTransfer(placed).kind, 'change');
  const [, occurrenceChange] = decodeFile(placed);
  const occurrences = occurrenceChange[2] as unknown[];
  const withAdded = (added: unknown[]) => [
    ...occurrences.slice(0, 2),
    added,
    ...occurrences.slice(3),
  ];
  const [sheet] = decodeFile(sheetAndPoint)[1][0] as unknown[][];
  assert.equal(readTransfer(fileBytes(['change', [[], null, withAdded([sheet])]])).kind, 'change');
  assert.throws(
    () => readTransfer(fileBytes(['change', [[], null, withAdded([asBodies(sheet)])]])),
    refused,
  );
  // A closed solid whose bounding shell's closed flag alone is false, in each of the three places.
  const unclosed = (part: unknown[]) => {
    const [version, bodies, others] = part[7] as [unknown, unknown[][], unknown];
    const opened = bodies.map((body) => {
      const [id, contents] = body[4] as unknown[];
      return [...body.slice(0, 4), [id, contents, false], ...body.slice(5)];
    });
    return [...part.slice(0, 7), [version, opened, others], part[8]];
  };
  const solid = golf.Part.cuboid(1, 2, 3);
  const solidModel = golf.export_transfer(new golf.Group('').with_part(solid), 0.1, 15);
  const [modelKind, modelRecord] = decodeFile(solidModel);
  const solidParts = modelRecord[0] as unknown[][];
  assert.equal(readTransfer(solidModel).kind, 'model');
  assert.throws(
    () => readTransfer(fileBytes([modelKind, [solidParts.map(unclosed), ...modelRecord.slice(1)]])),
    refused,
  );
  const solidBefore = solid.fork();
  solid.set_name('renamed');
  const [, solidChange] = decodeFile(golf.transfer_change(solidBefore, solid, 0.1, 15));
  const [solidPartChange] = solidChange[0] as unknown[][];
  const solidAdded = solidPartChange[1] as unknown[];
  assert.equal(
    readTransfer(fileBytes(['change', [[solidPartChange], ...solidChange.slice(1)]])).kind,
    'change',
  );
  const unclosedChange = [solidPartChange[0], unclosed(solidAdded), ...solidPartChange.slice(2)];
  assert.throws(
    () => readTransfer(fileBytes(['change', [[unclosedChange], ...solidChange.slice(1)]])),
    refused,
  );
  assert.equal(
    readTransfer(fileBytes(['change', [[], null, withAdded([solidParts[0]])]])).kind,
    'change',
  );
  assert.throws(
    () => readTransfer(fileBytes(['change', [[], null, withAdded([unclosed(solidParts[0])])]])),
    refused,
  );
});

test('a sheet and point draw, and a change that moves them replays', async () => {
  const fixture = (name: string) =>
    new Uint8Array(readFileSync(new URL(`../data/occurrences/${name}.golf`, import.meta.url)));
  const file = readTransfer(fixture('sheet-and-point'));
  assert.equal(file.kind, 'model');
  const [sheet, point] = file.model.bodies;
  assert.equal(file.model.bodies.length, 2);
  assert.equal(sheet.faces?.length, 6);
  assert.equal(sheet.closed, false);
  assert.equal(point.faces?.length, 0);
  assert.equal(point.vertices?.length, 1);
  assert.deepEqual(
    file.model.source.tree.leaves.map((leaf) => leaf.body),
    ['["sheet",[1,1]]', '["wireframe",[1,1]]'],
  );
  const change = readTransfer(fixture('sheet-moved'));
  assert.equal(change.kind, 'change');
  const moved = replayOwned(file.model, change.change);
  assert.deepEqual(
    moved.bodies.map((body) => body.placement?.translation),
    [
      [0, 0, 7],
      [0, 0, 7],
    ],
  );
  const { viewer } = await transferViewer(false);
  try {
    const model = await viewer.load(fixture('sheet-and-point'));
    assert.equal(model.children.length, 2);
    await model.applyChange(fixture('sheet-moved'));
    assert.equal(model.children.length, 2);
  } finally {
    viewer.dispose();
  }
  const { localBodies, meshOf } = await import('../../src/kernel/golf-types.ts');
  const [part] = golf.import_transfer(fixture('sheet-and-point')).fork_parts();
  const [row] = localBodies(part);
  assert.equal(row.scope.kind, 'sheet');
  assert.equal(row.key, 'sheet:1v1');
  assert.equal(meshOf(row.part, 0.1, 15, row.scope).triangles().length, 36);
});

test('a change reuses a target version already present in either member order', async () => {
  const part = golf.Part.cuboid(1, 2, 3);
  const held = new golf.Group('').with_part(part);
  const original = held.fork_part(0);
  part.set_name('new');
  const change = golf.transfer_change(original, part, 0.1, 15);
  for (const group of [
    new golf.Group('').with_part(original).with_part(part),
    new golf.Group('').with_part(part).with_part(original),
  ]) {
    const { viewer } = await transferViewer(false);
    try {
      const loaded = await viewer.load(golf.export_transfer(group, 0.1, 15));
      await loaded.applyChange(change);
      assert.deepEqual(
        loaded.children.map((child) => child.name),
        ['new', 'new_2'],
      );
      assert.ok(loaded.children.every((child) => 'faceIds' in child && child.faceIds.length === 6));
    } finally {
      viewer.dispose();
    }
  }
});

test('a split preserves the transform and colour of each authored body occurrence', () => {
  const beam = golf.Part.cuboid(4, 4, 4);
  const group = new golf.Group('').with_part(beam);
  const old = group.fork_part(0);
  const start = model(golf.export_transfer(group, 0.1, 15));
  const [use] = start.source.scriptUses ?? [];
  assert.ok(use);
  use.location = { ...use.location, translation: [7, 0, 0] };
  use.colour = { rgb: [1, 0, 0] };
  const leaf = start.source.tree.leaves[0];
  leaf.placement = use.location;
  leaf.colour = use.colour;
  start.source.layout = {
    assemblies: [],
    roots: [{ kind: 'part', index: 0, name: use.name, location: use.location, colour: use.colour }],
  };
  beam.cut(golf.Part.cuboid(1, 8, 8));
  const delta = readTransfer(golf.transfer_change(old, beam, 0.1, 15));
  assert.equal(delta.kind, 'change');
  const split = replayOwned(start, delta.change);
  assert.equal(split.source.tree.leaves.length, 2);
  for (const child of split.source.tree.leaves) {
    assert.deepEqual(child.placement, use.location);
    assert.deepEqual(child.colour, use.colour);
  }
});

test('authored placement replay matches a full export and rejects a stale source', () => {
  const fixture = (name: string) =>
    new Uint8Array(readFileSync(new URL(`../data/occurrences/${name}.golf`, import.meta.url)));
  const start = model(fixture('authored-model'));
  const target = model(fixture('authored-moved'));
  const delta = readTransfer(fixture('authored-change'));
  assert.equal(delta.kind, 'change');
  if (delta.kind !== 'change') throw Error('expected change');
  const original = structuredClone(start.source);
  const native = structuredClone(delta.change);
  if (!native.occurrences) throw Error('expected occurrence edits');
  native.occurrences.authoring = null;
  assert.throws(() => replayOwned(start, native), /missing assembly definitions/);
  const staleTarget = structuredClone(delta.change);
  if (!staleTarget.occurrences) throw Error('expected occurrence edits');
  const tables = staleTarget.occurrences.authoring as [unknown, unknown];
  tables[1] = structuredClone(tables[0]);
  assert.throws(() => replayOwned(start, staleTarget), /differs from its occurrence tree/);
  assert.deepEqual(start.source, original);
  const [, badRows] = decodeFile(fixture('authored-model'));
  const partRows = badRows[0] as unknown[];
  partRows.push(structuredClone(partRows[0]));
  assert.throws(() => model(fileBytes(['model', badRows])), /duplicate authored part version/);
  const applied = replayOwned(start, delta.change);
  assert.deepEqual(applied.source.layout, target.source.layout);
  assert.deepEqual(instances(applied), instances(target));
  assert.throws(() => replayOwned(target, delta.change), /stale assembly/);
  assert.deepEqual(start.source.layout?.roots[1].location.translation, [0, 0, 0]);
  assert.deepEqual(applied.source.layout?.roots[1].location.translation, [12, 0, 0]);
});

test('nested transfer groups are public nodes and hide/select their descendants', async () => {
  const { viewer, port } = await transferViewer(false);
  try {
    const box = golf.Part.cuboid(2, 4, 6);
    box.set_name('link');
    const source = new golf.Group('root')
      .with_group(new golf.Group('robot').with_group(new golf.Group('arm').with_part(box)))
      .with_part(box);
    const loaded = await viewer.load(golf.export_transfer(source, 0.1, 15));
    const robot = loaded.node('/0');
    const arm = loaded.node('/0/0');
    const link = loaded.instance('/0/0/0');
    assert.deepEqual(
      loaded.children.map((node) => node.path),
      ['/0', '/1'],
    );
    assert.equal(robot.name, 'robot');
    assert.equal(arm.name, 'arm');
    assert.equal(link.name, 'link');
    assert.equal(link.parent?.path, arm.path);
    assert.deepEqual(
      arm.children.map((node) => node.path),
      [link.path],
    );
    const paths: string[] = [];
    loaded.traverse((node) => paths.push(node.path));
    assert.deepEqual(paths, ['/0', '/0/0', '/0/0/0', '/1']);
    viewer.select(robot);
    assert.equal(viewer.selection.length, 1);
    robot.hidden = true;
    await Promise.resolve();
    assert.equal(port.picks.isDrawn(loaded.name, link.path), false);
    assert.equal(port.picks.isDrawn(loaded.name, '/1'), true);
    robot.hidden = false;
    await viewer.inspect(link);
    assert.equal(link.parent?.name, 'arm');
    assert.ok(Math.abs(Number((await link.info()).volume) - 48) < 1e-10); // Floating-point volume integration.
  } finally {
    viewer.dispose();
  }
});

for (const ArrayType of [Float32Array, Float64Array]) {
  test(`world placements update shared geometry, bounds, picks and inspection (${ArrayType.name})`, async () => {
    const { viewer, port } = await transferViewer(false);
    try {
      const box = golf.Part.cuboid(2, 4, 6);
      box.set_name('link');
      const shifted = box.fork();
      shifted.move_by(golf.Location.translation(50, 0, 0));
      const loaded = await viewer.load(
        golf.export_transfer(
          new golf.Group('root').with_group(
            new golf.Group('robot').with_part(shifted).with_part(box),
          ),
          0.1,
          15,
        ),
      );
      const a = loaded.instance('/0/0'),
        b = loaded.instance('/0/1');
      assert.throws(() => loaded.setPlacements(['/0'], new Float64Array(16)), {
        name: 'ViewerError',
        code: 'InvalidValue',
        path: 'setPlacements',
        message: 'setPlacements: unknown or repeated instance /0',
      });
      const paths = [b.path, a.path];
      const matrices = new ArrayType([
        ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 120, 50, 0, 1],
        ...[0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1],
      ]);
      await Promise.resolve();
      port.pickRay([50, 0, 20], [0, 0, -1]);
      assert.ok([...port.picks.bodies.values()].some((body) => body.faceTree));
      const styles = port.of('setStyles').length;
      const meshes = port.of('applyChanges').length;
      const trees = [...port.picks.bodies.values()].map((body) => body.faceTree);
      assert.equal(loaded.setPlacements(paths, matrices), loaded);
      matrices.fill(0); // The caller can reuse or release its WASM buffer immediately.
      assert.equal(port.of('setStyles').length, styles);
      assert.equal(port.of('applyChanges').length, meshes);
      [...port.picks.bodies.values()].forEach((body, i) => {
        assert.equal(body.faceTree, trees[i]);
      });
      assert.deepEqual(a.bounds(), { min: [98, 49, -3], max: [102, 51, 3] });
      assert.deepEqual(loaded.node('/0').bounds(), { min: [98, 48, -3], max: [121, 52, 3] });
      assert.ok(port.pickRay([99, 50, 20], [0, 0, -1]).some((hit) => hit.instance === a.path));
      assert.equal(port.pickRay([51, 1, 20], [0, 0, -1]).length, 0);
      const report = await viewer.inspect(a, b);
      assert.ok(Math.abs(report.values.minimumDistance - 17) < 1e-6, JSON.stringify(report.values));
      const pickedInstance = port.picks.instance(loaded.name, a.path);
      assert.ok(pickedInstance);
      const placedMatrix = [...pickedInstance.matrix];
      a.style({ color: '#ff0000' });
      await Promise.resolve();
      assert.deepEqual(port.picks.instance(loaded.name, a.path)?.matrix, placedMatrix);
      viewer.setDisplayLayer('temporary', [{ target: a, style: { outline: '#00ff00' } }]);
      viewer.setDisplayLayer('temporary', null);
      assert.deepEqual(port.picks.instance(loaded.name, a.path)?.matrix, placedMatrix);
    } finally {
      viewer.dispose();
    }
  });
}

test('placement batches validate atomically and reject stale model handles', async () => {
  const { viewer, port } = await transferViewer(false);
  try {
    const loaded = await viewer.load(golf.export_transfer(assembly(), 0.1, 15));
    await Promise.resolve();
    const original = loaded.bounds();
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const valid = new Float64Array([...identity, ...identity]);
    const rejects = (paths: string[], matrices: Float64Array, message: string) => {
      const before = ['/0', '/1'].map((path) => [...viewer.placement(loaded.name, path)]);
      assert.throws(() => loaded.setPlacements(paths, matrices), {
        name: 'ViewerError',
        code: 'InvalidValue',
        path: 'setPlacements',
        message: `setPlacements: ${message}`,
      });
      assert.deepEqual(
        ['/0', '/1'].map((path) => [...viewer.placement(loaded.name, path)]),
        before,
      );
      assert.equal(port.of('setPlacements').length, 0);
      assert.deepEqual(loaded.bounds(), original);
    };
    for (const [offset, value] of [
      [0, NaN],
      [0, Infinity],
      [0, 2],
      [0, -1],
      [4, 0.5],
      [3, 0.5],
    ]) {
      const matrices = valid.slice();
      matrices[12] = 42;
      matrices[16 + offset] = value;
      rejects(
        ['/0', '/1'],
        matrices,
        Number.isFinite(value)
          ? 'needs proper rigid matrices (no scale, shear or reflection)'
          : 'needs finite matrices',
      );
    }
    rejects(['/0', '/0'], valid, 'unknown or repeated instance /0');
    rejects(['/0', '/missing'], valid, 'unknown or repeated instance /missing');
    rejects(['/0'], valid, 'needs paths and exactly 16 typed-array values per path');
    const sparse = new Array<string>(2);
    sparse[1] = '/1';
    const moving = valid.slice();
    moving[28] = 42;
    rejects(sparse, moving, 'paths[0] needs a string instance path');
    rejects(
      ['/0', undefined as unknown as string],
      moving,
      'paths[1] needs a string instance path',
    );
    loaded.setPlacements([], new Float64Array());
    await loaded.remove();
    assert.throws(() => loaded.setPlacements([], new Float64Array()), { code: 'NotFound' });
  } finally {
    viewer.dispose();
  }
});

test('nested face identity survives a recolour at its public path', () => {
  const box = golf.Part.cuboid(2, 4, 6);
  const old = box.fork();
  const before = model(
    golf.export_transfer(
      new golf.Group('root').with_group(
        new golf.Group('robot').with_group(new golf.Group('arm').with_part(old)),
      ),
      0.1,
      15,
    ),
  );
  const face = box.faces().to_array()[0];
  const identity = faceIdentity(before, '/0/0/0', face.id());
  assert.ok(identity);
  box.set_face_colour(face, [1, 0, 0]);
  const delta = readTransfer(golf.transfer_change(old, box, 0.1, 15));
  assert.equal(delta.kind, 'change');
  const after = replayOwned(before, delta.change);
  assert.deepEqual(
    faceSuccessors(before, after, delta.change)(identity),
    faceIdentity(after, '/0/0/0', face.id()),
  );
});
