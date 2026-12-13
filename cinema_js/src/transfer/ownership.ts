// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import { invalid } from '../core/errors.ts';
import {
  asColour,
  asId,
  asTransform,
  type Colour,
  type DisplayRecord,
  type FaceIdentity,
  faceIdentity,
  type Id,
  instances,
  type Reference,
  row,
  type TransferBody,
  type TransferChange,
  type TransferFaceMarks,
  type TransferModel,
  type TransferNode,
  type TransferPart,
  type Transform,
} from './read.ts';

const bad = (message: string): never => {
  throw invalid('transfer', message);
};
const key = (id: Id) => JSON.stringify([id.index, id.version]);
const fileKey = (value: unknown) => JSON.stringify(value);
function leafKey(value: unknown): string {
  const [slot, generation] = row(value, 'leaf id', 2);
  if (
    !Array.isArray(generation) &&
    (!Number.isInteger(slot) ||
      Number(slot) <= 0 ||
      Number(slot) >= 0xffffffff ||
      !Number.isInteger(generation) ||
      Number(generation) <= 0 ||
      Number(generation) > 0xffffffff ||
      Number(generation) % 2 !== 1)
  )
    return bad('invalid assembly leaf id');
  return fileKey(value);
}

function compareLeaves(a: Leaf, b: Leaf): number {
  const [i, x] = JSON.parse(a.key),
    [j, y] = JSON.parse(b.key);
  return typeof x === 'number' && typeof y === 'number' ? i - j || x - y : 0;
}
const variant = (value: unknown): [string, unknown] => {
  if (!value || typeof value !== 'object') return bad('missing variant');
  const entries = Object.entries(value);
  if (entries.length !== 1) return bad('invalid variant');
  return entries[0];
};

type Members = { faces: Id[] } | { wire: Id[] } | { point: Id };
type Shell = { closed: boolean; id: Id; members: Members };
/** A solid body, a sheet (one face shell with no inside) or a wireframe (a wire or a point). */
type OwnerKind = 'body' | 'sheet' | 'wireframe';
type Body = {
  kind: OwnerKind;
  id: Id;
  first: Id;
  placement: Transform;
  colour: Colour | null;
  shells: Shell[];
};
/** The part's bodies, then its sheets and wireframes. */
export type Ownership = { part: Id; bodies: Body[] };
/** An owner's id as the file writes it: a body's alone, a sheet's or wireframe's with its kind. */
const ownerValue = (kind: OwnerKind, id: Id): unknown =>
  kind === 'body' ? [id.index, id.version] : [kind, [id.index, id.version]];
const ownerKey = (body: Body) => fileKey(ownerValue(body.kind, body.id));
/** Owner ids in the order golf_transfer sorts them: bodies, then sheets, then wireframes. */
function compareOwners(a: string, b: string): number {
  const rank = (value: unknown): [number, number, number] => {
    const [first, second] = value as [unknown, unknown];
    if (typeof first === 'string') {
      const [index, version] = second as [number, number];
      return [first === 'sheet' ? 1 : 2, index, version];
    }
    return [0, first as number, second as number];
  };
  const [x, y] = [rank(JSON.parse(a)), rank(JSON.parse(b))];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
/** An owner id read from the file, as the key `ownerKey` gives. */
function ownerId(value: unknown): string {
  const [first, second] = row(value, 'owner id', 2);
  if (typeof first === 'string') {
    if (first !== 'sheet' && first !== 'wireframe') return bad('unknown owner kind');
    return fileKey(ownerValue(first, asId(second)));
  }
  return fileKey(ownerValue('body', asId(value)));
}
type Child = { node: string } | { leaf: string };
type Node = {
  key: string;
  name: string;
  placement: Transform;
  colour: Colour | null;
  children: Child[];
};
type Leaf = {
  key: string;
  part: string;
  body: string;
  name: string;
  placement: Transform;
  colour: Colour | null;
};
type Assembly = { root: string; nodes: Node[]; leaves: Leaf[]; retired: Map<string, string[]> };
type ScriptUse = {
  parent: string;
  position: number;
  part: string;
  fallback: string;
  location: Transform;
  name: string | null;
  colour: Colour | null;
};
export type OwnedModel = {
  parts: TransferPart[];
  tree: Assembly;
  scriptUses?: ScriptUse[];
  layout?: AssemblyLayout;
};
export function readScriptUses(value: unknown): ScriptUse[] | undefined {
  if (value == null) return undefined;
  return row(value, 'script part uses').map((use) => {
    const [parent, position, part, fallback, name, colour, location] = row(
      use,
      'script part use',
      7,
      7,
    );
    if (!Number.isSafeInteger(position) || Number(position) < 0 || typeof fallback !== 'string')
      return bad('invalid script part use');
    if (name !== null && typeof name !== 'string') return bad('invalid script use name');
    return {
      parent: fileKey(parent),
      position: Number(position),
      part: fileKey(part),
      fallback,
      location: asTransform(location),
      name,
      colour: occurrenceColour(colour),
    };
  });
}

type PlacementRecord = {
  kind: 'part' | 'assembly';
  index: number;
  location: Transform;
  name: string | null;
  colour: Colour | null;
};
export type AssemblyLayout = {
  assemblies: { name: string; children: PlacementRecord[] }[];
  roots: PlacementRecord[];
};

export function readLayout(value: unknown, parts: number): AssemblyLayout | undefined {
  if (value == null) return undefined;
  const [definitions, rootRows] = row(value, 'assembly layout', 2, 2);
  const records = row(definitions, 'assembly definitions');
  const limit = 1_000_000;
  let edges = 0;
  if (records.length > limit || parts > limit) return bad('too many definitions');
  const placements = (value: unknown): PlacementRecord[] => {
    const children = row(value, 'placements');
    edges += children.length;
    if (edges > limit) return bad('too many placements');
    return children.map((child) => {
      const [target, location, name, colour] = row(child, 'placement', 4, 4);
      const [kind, index] = variant(target);
      if (
        (kind !== 'part' && kind !== 'assembly') ||
        typeof index !== 'number' ||
        !Number.isSafeInteger(index) ||
        index < 0 ||
        index >= (kind === 'part' ? parts : records.length) ||
        (name !== null && typeof name !== 'string')
      )
        return bad('invalid placement target or name');
      return {
        kind,
        index,
        location: asTransform(location),
        name,
        colour: occurrenceColour(colour),
      };
    });
  };
  const assemblies = records.map((record) => {
    const [name, children] = row(record, 'assembly definition', 2, 2);
    if (typeof name !== 'string') return bad('invalid assembly name');
    return { name, children: placements(children) };
  });
  edges = 0;
  const roots = placements(rootRows);
  const sizes = new Map<number, { size: number; height: number }>();
  const active = new Set<number>();
  const measure = (index: number, depth: number): { size: number; height: number } => {
    if (depth > 256 || active.has(index)) return bad('cyclic or deeply nested assembly');
    const saved = sizes.get(index);
    if (saved) return saved;
    active.add(index);
    let size = 1,
      height = 1;
    for (const child of assemblies[index].children) {
      if (child.kind === 'part') size += 1;
      else {
        const nested = measure(child.index, depth + 1);
        size += nested.size;
        height = Math.max(height, nested.height + 1);
      }
      if (size > limit || height > 256) return bad('assembly expansion limit exceeded');
    }
    active.delete(index);
    const result = { size, height };
    sizes.set(index, result);
    return result;
  };
  for (const index of assemblies.keys()) measure(index, 1);
  if (
    roots.reduce(
      (size, root) => size + (root.kind === 'part' ? 1 : measure(root.index, 1).size),
      0,
    ) > limit
  )
    return bad('assembly expansion limit exceeded');
  return { assemblies, roots };
}

function readShell(value: unknown): Shell {
  const [id, contents, closed] = row(value, 'owned shell', 3);
  if (typeof closed !== 'boolean') return bad('invalid shell closure');
  const [kind, members] = variant(contents);
  if (kind === 'faces')
    return { id: asId(id), closed, members: { faces: row(members, 'shell faces').map(asId) } };
  if (kind === 'wire')
    return { id: asId(id), closed, members: { wire: row(members, 'wire edges').map(asId) } };
  if (kind === 'point') return { id: asId(id), closed, members: { point: asId(members) } };
  return bad('unknown shell contents');
}
/**
 * A part's ownership table. A body's bounding shell must be closed and hold faces: an open shell
 * belongs to a sheet, and a wire or point to a wireframe.
 */
export function readOwnership(value: unknown): Ownership {
  const [id, bodies, others] = row(value, 'body table', 3, 3);
  const owned = row(others, 'sheets and wireframes').map((value): Body => {
    const [kind, id, first, placement, colour, shell] = row(value, 'owned sheet or wireframe', 6);
    if (kind !== 'sheet' && kind !== 'wireframe') return bad('unknown owner kind');
    return {
      kind,
      id: asId(id),
      first: asId(first),
      placement: asTransform(placement),
      colour: asColour(colour),
      shells: [readShell(shell)],
    };
  });
  return {
    part: asId(id),
    bodies: [
      ...row(bodies, 'bodies').map((value): Body => {
        const [id, first, placement, colour, bounding, voids] = row(value, 'owned body', 6);
        const shell = readShell(bounding);
        if (!shell.closed || !('faces' in shell.members))
          return bad('a body whose bounding shell is open, a wire or a point');
        return {
          kind: 'body',
          id: asId(id),
          first: asId(first),
          placement: asTransform(placement),
          colour: asColour(colour),
          shells: [shell, ...row(voids, 'void shells').map(readShell)],
        };
      }),
      ...owned,
    ],
  };
}
function occurrenceColour(value: unknown): Colour | null {
  const colour = asColour(value);
  if (
    colour &&
    (!Array.isArray(colour.rgb) ||
      colour.rgb.length !== 3 ||
      [...colour.rgb, colour.alpha ?? 1].some((v) => !Number.isFinite(v) || v < 0 || v > 1))
  )
    return bad('colour outside [0, 1]');
  return colour;
}
function readNode(value: unknown): Node {
  const [id, name, pose, colour, children] = row(value, 'assembly node', 5);
  const node = asId(id);
  if (
    !Number.isInteger(node.index) ||
    node.index < 0 ||
    node.index >= 0xffffffff ||
    !Number.isInteger(node.version) ||
    node.version <= 0 ||
    node.version > 0xffffffff ||
    node.version % 2 === 0
  )
    return bad('invalid assembly node id');
  return {
    key: fileKey(id),
    name: String(name),
    placement: asTransform(pose),
    colour: occurrenceColour(colour),
    children: row(children, 'ordered children').map((child) => {
      const [kind, id] = variant(child);
      if (kind === 'node') return { node: fileKey(id) };
      if (kind === 'leaf') return { leaf: leafKey(id) };
      return bad('unknown assembly child');
    }),
  };
}
function readLeaf(value: unknown): Leaf {
  const [id, part, body, name, pose, colour] = row(value, 'placed body', 6);
  return {
    key: leafKey(id),
    part: fileKey(part),
    body: ownerId(body),
    name: String(name),
    placement: asTransform(pose),
    colour: occurrenceColour(colour),
  };
}
function addRetired(value: unknown, previous?: Map<string, string[]>): Map<string, string[]> {
  const result = new Map(previous);
  for (const pair of row(value, 'retired leaves')) {
    const [id, next] = row(pair, 'retired leaf', 2);
    const old = leafKey(id);
    if (result.has(old)) return bad('repeated retired leaf');
    result.set(old, row(next, 'successors').map(leafKey));
  }
  return result;
}
export function readAssembly(value: unknown): Assembly {
  const [root, nodes, leaves, retired] = row(value, 'assembly', 4);
  return {
    root: fileKey(root),
    retired: addRetired(retired),
    nodes: row(nodes, 'node table').map(readNode),
    leaves: row(leaves, 'leaf table').map(readLeaf),
  };
}
function deref<T extends { id: Id }>(table: T[], ref: Reference): Id {
  if (typeof ref !== 'number') return ref.id;
  return table[ref]?.id ?? bad('missing topology record');
}

/** Canonical references survive reordering and filtering a part's tables. */
export function byId<T extends TransferBody>(part: T): T {
  const edges = part.edges ?? [],
    vertices = part.vertices ?? [];
  return {
    ...part,
    edges: edges.map((e) => ({
      ...e,
      ends: e.ends.map((r) => ({ id: deref(vertices, r) })) as [{ id: Id }, { id: Id }],
    })),
    faces: part.faces?.map((f) => ({
      ...f,
      edges: f.edges?.map((r) => ({ id: deref(edges, r) })),
    })),
    marks: part.marks?.map((row) => ({ ...row, face: { id: deref(part.faces ?? [], row.face) } })),
  };
}
function bodyRecords(part: TransferBody, body: Body): TransferBody {
  const faces = new Set<string>(),
    edges = new Set<string>(),
    vertices = new Set<string>();
  for (const shell of body.shells) {
    const m = shell.members;
    if ('faces' in m) for (const f of m.faces) faces.add(key(f));
    if ('wire' in m) for (const e of m.wire) edges.add(key(e));
    if ('point' in m) vertices.add(key(m.point));
  }
  const selectedFaces = (part.faces ?? []).filter((f) => faces.has(key(f.id)));
  for (const face of selectedFaces)
    for (const e of face.edges ?? []) edges.add(key(deref(part.edges ?? [], e)));
  const selectedEdges = (part.edges ?? []).filter((e) => edges.has(key(e.id)));
  for (const e of selectedEdges)
    for (const end of e.ends) vertices.add(key(deref(part.vertices ?? [], end)));
  const selectedVertices = (part.vertices ?? []).filter((v) => vertices.has(key(v.id)));
  if (
    faces.size !== selectedFaces.length ||
    edges.size !== selectedEdges.length ||
    vertices.size !== selectedVertices.length
  )
    return bad('missing body member');
  return {
    closed: body.kind === 'body' && (body.shells[0]?.closed ?? false),
    placement: body.placement,
    faces: selectedFaces,
    edges: selectedEdges,
    vertices: selectedVertices,
    colour: body.colour ?? part.colour,
    marks: (part.marks ?? []).filter((row) => faces.has(key(deref(part.faces ?? [], row.face)))),
  };
}
function validateLayout(source: OwnedModel): void {
  const layout = source.layout;
  if (!layout) return;
  const fail = (): never => bad('assembly layout differs from its occurrence tree');
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (new Set(source.parts.map((part) => key(part.ownership.part))).size !== source.parts.length)
    bad('duplicate authored part version');
  if (source.tree.retired.size) bad('native leaf history in an authored model');
  const uses = source.scriptUses ?? fail();
  const slots = new Map(uses.map((use, i) => [`${use.parent}/${use.position}`, { use, i }]));
  const nodes = new Map(source.tree.nodes.map((n) => [n.key, n]));
  const leaves = new Map(source.tree.leaves.map((l) => [l.key, l]));
  const seen = new Set<string>();
  let used = 0,
    count = 0;
  const root = nodes.get(source.tree.root) ?? fail();
  if (
    !same(root.placement.translation, [0, 0, 0]) ||
    !same(root.placement.rotation, [0, 0, 0, 1]) ||
    root.colour
  )
    fail();
  const visit = (node: Node, rows: PlacementRecord[]) => {
    if (seen.has(node.key)) fail();
    seen.add(node.key);
    let cursor = 0;
    for (const [pos, row] of rows.entries()) {
      if (row.kind === 'assembly') {
        const child = node.children[cursor++];
        if (!child || !('node' in child)) return fail();
        const sub = nodes.get(child.node) ?? fail();
        const definition = layout.assemblies[row.index];
        if (
          sub.name !== (row.name ?? definition.name) ||
          !same(row.location, sub.placement) ||
          !same(row.colour, sub.colour)
        )
          fail();
        visit(sub, definition.children);
        continue;
      }
      const { use, i } = slots.get(`${node.key}/${pos}`) ?? fail();
      const part = source.parts[row.index];
      if (
        use.part !== key(part.ownership.part) ||
        row.name !== use.name ||
        !same(row.colour, use.colour) ||
        !same(row.location, use.location)
      )
        fail();
      used++;
      for (const body of part.ownership.bodies) {
        const child = node.children[cursor++];
        const id = fileKey([i, ownerValue(body.kind, body.first)]);
        if (!child || !('leaf' in child) || child.leaf !== id) fail();
        const leaf = leaves.get(id) ?? fail();
        if (
          leaf.body !== ownerKey(body) ||
          leaf.part !== use.part ||
          leaf.name !== (use.name ?? part.name ?? use.fallback) ||
          !same(leaf.colour, use.colour) ||
          !same(leaf.placement, use.location)
        )
          fail();
        count++;
      }
    }
    if (cursor !== node.children.length) fail();
  };
  visit(root, layout.roots);
  if (
    used !== uses.length ||
    seen.size !== source.tree.nodes.length ||
    count !== source.tree.leaves.length
  )
    fail();
}

export function project(
  source: OwnedModel,
  display: DisplayRecord | null,
  warnings: string[],
): TransferModel {
  validateLayout(source);
  const bodies: TransferBody[] = [],
    parts: TransferModel['parts'] = [];
  const bodyRows = new Map<string, number>();
  for (const input of source.parts) {
    const part = byId(input),
      own = part.ownership;
    for (const body of own.bodies) {
      const pair = `${key(own.part)}/${ownerKey(body)}`;
      if (bodyRows.has(pair)) return bad('duplicate body');
      bodyRows.set(pair, bodies.length);
      bodies.push(bodyRecords(part, body));
    }
  }
  const nodes = new Map(source.tree.nodes.map((n) => [n.key, n]));
  const leaves = new Map(source.tree.leaves.map((n) => [n.key, n]));
  if (nodes.size !== source.tree.nodes.length || leaves.size !== source.tree.leaves.length)
    return bad('repeated assembly node or leaf');
  const slots = new Map<number, number>();
  for (const leaf of leaves.keys()) {
    const [slot, generation] = JSON.parse(leaf);
    if (typeof generation === 'number') {
      if (slots.has(slot)) return bad('repeated live leaf slot');
      slots.set(slot, generation);
    }
  }
  if (slots.size < leaves.size && (slots.size || source.tree.retired.size))
    return bad('mixed script and assembly leaf ids');
  const children = new Set<string>();
  for (const [id, next] of source.tree.retired) {
    const [slot, generation] = JSON.parse(id);
    if (
      typeof generation !== 'number' ||
      (slots.get(slot) ?? Infinity) <= generation ||
      next.length === 1
    )
      return bad('invalid retired leaf');
    for (const child of next) {
      const [other, revision] = JSON.parse(child);
      if (
        typeof revision !== 'number' ||
        other < slot ||
        (other === slot && revision <= generation) ||
        children.has(child) ||
        !(leaves.has(child) || source.tree.retired.has(child))
      )
        return bad('invalid replacement chain');
      children.add(child);
    }
  }

  function walk(id: string): TransferNode {
    const node = nodes.get(id) ?? bad('missing or repeated node');
    nodes.delete(id);
    const children = node.children.map((c) => {
      if ('node' in c) return walk(c.node);
      const leaf = leaves.get(c.leaf) ?? bad('missing or repeated leaf');
      leaves.delete(c.leaf);
      const body = bodyRows.get(`${leaf.part}/${leaf.body}`) ?? bad('missing leaf body');
      const index = parts.push({ name: leaf.name, body, colour: leaf.colour }) - 1;
      return { leaf: leaf.key, name: leaf.name, part: index, placement: leaf.placement };
    });
    return { name: node.name, placement: node.placement, colour: node.colour, children };
  }
  const root = walk(source.tree.root);
  if (nodes.size || leaves.size) return bad('unreachable node or leaf');
  return { source, display, warnings, root, bodies, parts };
}

function updateRows<T extends { id: Id }>(old: T[], removed: Id[], added: T[]): T[] {
  const result = new Map(old.map((r) => [key(r.id), r]));
  for (const id of removed) if (!result.delete(key(id))) return bad('removed a missing record');
  for (const r of added) {
    if (result.has(key(r.id))) return bad('duplicate added record');
    result.set(key(r.id), r);
  }
  return [...result.values()].sort(
    (a, b) => a.id.index - b.id.index || a.id.version - b.id.version,
  );
}
/**
 * A part's marks after a change, by face id: each of `changed`'s rows replaces its face's marks, a
 * row of no marks clears them, and the marks of a face not in `faces` go with it.
 */
function updateMarks(
  old: TransferFaceMarks[],
  faces: { id: Id }[],
  changed: TransferFaceMarks[],
): TransferFaceMarks[] {
  const kept = new Set(faces.map((f) => key(f.id)));
  const result = new Map(
    old.map((row) => [key(deref(faces, row.face)), row] as const).filter(([k]) => kept.has(k)),
  );
  for (const row of changed) {
    const k = key(deref(faces, row.face));
    if (!kept.has(k)) return bad('marks refer to a missing face');
    if (row.marks.length) result.set(k, row);
    else result.delete(k);
  }
  return [...result.values()];
}
function editTreeRows<T extends { key: string }>(
  old: T[],
  edits: unknown,
  read: (r: unknown) => T,
): T[] {
  const rows = new Map(old.map((r) => [r.key, r]));
  const seen = new Set<string>();
  for (const edit of row(edits, 'occurrence changes')) {
    const [a, b] = row(edit, 'occurrence edit', 2);
    const from = a == null ? undefined : read(a),
      to = b == null ? undefined : read(b);
    const id = from?.key ?? to?.key ?? bad('empty occurrence edit');
    if (
      seen.has(id) ||
      JSON.stringify(rows.get(id)) !== JSON.stringify(from) ||
      (to && to.key !== id)
    )
      return bad('stale or repeated occurrence change');
    seen.add(id);
    if (to) rows.set(id, to);
    else rows.delete(id);
  }
  return [...rows.values()];
}
function occurrenceHistory(before: Assembly, after: Leaf[], steps: unknown) {
  const live = new Set(before.leaves.map((l) => l.key));
  const history = new Map(before.retired);
  let highest = [...live, ...history.keys()].reduce(
    (max, id) => Math.max(max, JSON.parse(id)[0]),
    0,
  );
  for (const step of row(steps, 'occurrence steps')) {
    const prior = highest;
    const [adds, pairs] = row(step, 'occurrence step', 2);
    const created = row(adds, 'created leaves').map(leafKey);
    const revisions = new Set<string>();
    for (const [id, next] of addRetired(pairs)) {
      const [slot, version] = JSON.parse(id);
      if (!live.delete(id) || history.has(id) || next.length === 1)
        return bad('replacement has no source leaf');
      history.set(id, next);
      for (const child of next) {
        if (!created.includes(child)) return bad('replacement reuses an existing leaf');
        if (child === fileKey([slot, version + 2])) revisions.add(child);
      }
    }
    for (const id of created) {
      const [slot, version] = JSON.parse(id);
      if (
        !(revisions.has(id) || (version === 1 && slot > prior)) ||
        live.has(id) ||
        history.has(id)
      )
        return bad('invalid leaf creation');
      live.add(id);
      highest = Math.max(highest, slot);
    }
  }
  if (live.size !== after.length || after.some((leaf) => !live.has(leaf.key)))
    return bad('missing leaf retirement or creation');
  return history;
}
/* A proof exists only across an applied change, never across a full reload or a kernel event. */
export function faceSuccessors(
  before: TransferModel,
  after: TransferModel,
  change: TransferChange,
): (old: FaceIdentity) => FaceIdentity | null {
  const previous = instances(before);
  const current = instances(after);
  return (old) => {
    const source = faceIdentity(before, old.path, old.face);
    if (!source || JSON.stringify(source) !== JSON.stringify(old)) return null;
    if (change.occurrences?.authoring != null) return null;
    if (
      change.occurrences &&
      row(change.occurrences.leaves, 'occurrence edits').some((edit) => {
        const [from, to] = row(edit, 'occurrence edit', 2);
        return [from, to].some(
          (leaf) => leaf != null && JSON.stringify(row(leaf, 'leaf')[0]) === old.leaf,
        );
      })
    )
      return null;
    const prior = previous.find((use) => use.path === old.path);
    const index = current.findIndex((use) => use.leaf === old.leaf);
    if (!prior || index < 0) return null;
    const next = faceIdentity(after, current[index].path, old.face);
    if (!next || next.leaf !== old.leaf || next.body !== old.body) return null;
    const edits = change.bodies.filter((edit) =>
      [edit.versions[0], edit.versions[2]].some((version) => fileKey(version) === old.part),
    );
    if (!edits.length) return next.part === old.part ? next : null;
    if (edits.length !== 1 || fileKey(edits[0].versions[1]) !== next.part) return null;
    const requested = fileKey(edits[0].versions[0]);
    const from = before.source.parts.some((part) => key(part.ownership.part) === requested)
      ? requested
      : fileKey(edits[0].versions[2]);
    if (old.part !== from) return null;
    // Each successor step must keep the same body. A later reuse of its ID is not continuity.
    for (const step of row(edits[0].versions[3], 'body successor steps')) {
      const [adds, pairs] = row(step, 'body successor step', 2);
      if (row(adds, 'created bodies').some((body) => ownerId(body) === old.body)) return null;
      const rule = row(pairs, 'body successors').find(
        (pair) => ownerId(row(pair, 'body successor', 2)[0]) === old.body,
      );
      if (
        !rule ||
        JSON.stringify(row(row(rule, 'body successor', 2)[1], 'targets').map(ownerId)) !==
          JSON.stringify([old.body])
      )
        return null;
    }
    const id = /^Face\((\d+)v(\d+)\)$/.exec(old.face);
    if (!id) return null;
    const sameFace = (face: Id) => face.index === Number(id[1]) && face.version === Number(id[2]);
    if (
      edits[0].removed.faces?.some(sameFace) ||
      edits[0].added.faces?.some((face) => sameFace(face.id))
    )
      return null;
    return next;
  };
}

export function replayOwned(model: TransferModel, change: TransferChange): TransferModel {
  const source = model.source;
  let parts = [...source.parts];
  let tree = { ...source.tree };
  let uses = source.scriptUses;
  let layout = source.layout;
  if (change.occurrences) {
    if (change.bodies.length) return bad('mixed assembly and part changes');
    const { sourceParts, targetParts, added, leaves, nodes, steps } = change.occurrences;
    const authoring = change.occurrences.authoring;
    if (authoring != null) {
      const [before, after] = row(authoring, 'assembly definitions change', 2, 2);
      const [from, oldUses] = row(before, 'source assembly definitions', 2, 2);
      const [to, newUses] = row(after, 'target assembly definitions', 2, 2);
      if (
        !layout ||
        JSON.stringify(readLayout(from, parts.length)) !== JSON.stringify(layout) ||
        !uses ||
        JSON.stringify(readScriptUses(oldUses)) !== JSON.stringify(uses)
      )
        return bad('stale assembly definitions; refresh the full model');
      if (tree.retired.size || row(steps, 'native steps').length)
        return bad('native leaf history in a scripted assembly change');
      layout =
        readLayout(to, row(targetParts, 'target parts').length) ?? bad('missing assembly layout');
      uses = readScriptUses(newUses) ?? bad('missing target uses');
    } else if (layout || uses !== undefined) {
      return bad('missing assembly definitions; refresh the full model');
    }
    const versions = new Map(parts.map((part) => [key(part.ownership.part), part]));
    if (
      JSON.stringify([...versions.keys()]) !==
      JSON.stringify(row(sourceParts, 'source versions').map(fileKey))
    )
      return bad('stale assembly part versions');
    for (const part of added) {
      const version = key(part.ownership.part);
      if (versions.has(version)) return bad('duplicate added part');
      versions.set(version, part);
    }
    parts = row(targetParts, 'target versions').map(
      (v) => versions.get(fileKey(v)) ?? bad('missing part version'),
    );
    const edited = editTreeRows(tree.leaves, leaves, readLeaf);
    tree = {
      ...tree,
      retired: authoring == null ? occurrenceHistory(tree, edited, steps) : new Map(),
      leaves: edited.sort(compareLeaves),
      nodes: editTreeRows(tree.nodes, nodes, readNode),
    };
  }
  for (const c of change.bodies) {
    const [requested, to, origin, steps] = row(c.versions, 'part versions', 4);
    const find = (id: unknown) => parts.findIndex((r) => key(r.ownership.part) === fileKey(id));
    const direct = find(requested);
    const index = direct >= 0 ? direct : find(origin);
    const old = byId(parts[index] ?? bad('part change version mismatch'));
    const from = direct >= 0 ? requested : origin;
    const add = byId(c.added);
    let faces = updateRows(old.faces ?? [], c.removed.faces ?? [], add.faces ?? []);
    const colours = new Map(c.faceColours.map(([id, colour]) => [key(id), colour]));
    faces = faces.map((face) => {
      const k = key(face.id);
      if (!colours.has(k)) return face;
      const colour = colours.get(k);
      colours.delete(k);
      return { ...face, colour };
    });
    if (colours.size) return bad('colour refers to a missing face');
    const own = add.ownership;
    if (key(old.ownership.part) !== fileKey(from) || key(own.part) !== fileKey(to))
      return bad('part change version mismatch');
    parts[index] = {
      ...add,
      name: c.rename ? c.rename[1] : old.name,
      faces,
      vertices: updateRows(old.vertices ?? [], c.removed.vertices ?? [], add.vertices ?? []),
      edges: updateRows(old.edges ?? [], c.removed.edges ?? [], add.edges ?? []),
      marks: updateMarks(old.marks ?? [], faces, add.marks ?? []),
    };
    let terminal = new Map(old.ownership.bodies.map((b) => [ownerKey(b), [ownerKey(b)]]));
    const ordered = row(steps, 'successor steps').map((step) => {
      const [adds, pairs] = row(step, 'body step', 2);
      const records = row(pairs, 'body successor rules');
      const rules = new Map(
        records.map((r) => {
          const [id, targets] = row(r, 'successor rule', 2);
          return [ownerId(id), row(targets, 'successor bodies').map(ownerId)] as const;
        }),
      );
      const active = new Set([...terminal.values()].flat());
      const created = new Set([...rules.values()].flat().filter((id) => !active.has(id)));
      const issued = row(adds, 'created bodies').map(ownerId);
      if (
        [...rules.values()].some((ids) => new Set(ids).size !== ids.length) ||
        rules.size !== records.length ||
        rules.size !== active.size ||
        [...active].some((id) => !rules.has(id)) ||
        created.size !== issued.length ||
        new Set(issued).size !== issued.length ||
        issued.some((id) => !created.has(id))
      )
        return bad('invalid body successor step');
      terminal = new Map(
        [...terminal].map(([id, next]) => {
          const targets = new Set(next.flatMap((b) => rules.get(b) ?? []));
          return [id, [...targets].sort(compareOwners)];
        }),
      );
      return rules;
    });
    const targetBodies = new Set(own.bodies.map(ownerKey));
    if (!ordered.length || [...terminal.values()].flat().some((b) => !targetBodies.has(b)))
      return bad('missing terminal body');
    const sequence = tree.leaves.some((leaf) => Array.isArray(JSON.parse(leaf.key)[1]))
      ? [terminal]
      : ordered;
    for (const [at, successors] of sequence.entries()) {
      const targetVersion = at + 1 === sequence.length ? fileKey(to) : fileKey(from);
      let maxIndex = [...tree.leaves.map((l) => l.key), ...tree.retired.keys()].reduce((m, id) => {
        const [i, v] = JSON.parse(id);
        return typeof v === 'number' ? Math.max(m, i) : m;
      }, 0);
      const replacements = new Map<string, string[]>();
      const leaves = [...tree.leaves].sort(compareLeaves).flatMap((leaf) => {
        if (leaf.part !== fileKey(from)) return [leaf];
        const [scope, body] = JSON.parse(leaf.key);
        const member = Array.isArray(body) ? uses?.[scope] : undefined;
        const name = member ? (member.name ?? parts[index].name ?? member.fallback) : leaf.name;
        const targets = successors.get(leaf.body) ?? bad('missing body successor rule');
        const [slot, v] = JSON.parse(leaf.key);
        const next = targets.map((target, i) => {
          let id = [slot, v];
          if (Array.isArray(v)) {
            const owner =
              own.bodies.find((b) => ownerKey(b) === target) ?? bad('missing successor body');
            id = [slot, ownerValue(owner.kind, owner.first)];
          } else if (targets.length > 1) {
            id = i === 0 ? [slot, v + 2] : [++maxIndex, 1];
          }
          return { ...leaf, key: leafKey(id), part: targetVersion, body: target, name };
        });
        replacements.set(
          leaf.key,
          next.map((l) => l.key),
        );
        return next;
      });
      const retired = new Map(tree.retired);
      for (const [old, next] of replacements) {
        if (typeof JSON.parse(old)[1] === 'number' && next.length !== 1) retired.set(old, next);
      }
      tree = {
        ...tree,
        retired,
        leaves: [...new Map(leaves.map((l) => [l.key, l])).values()].sort(compareLeaves),
        nodes: tree.nodes.map((n) => {
          const seen = new Set<string>();
          return {
            ...n,
            children: n.children
              .flatMap((child): Child[] =>
                'leaf' in child && replacements.has(child.leaf)
                  ? (replacements.get(child.leaf) ?? []).map((leaf) => ({ leaf }))
                  : [child],
              )
              .filter((c) => {
                if ('node' in c) return true;
                if (seen.has(c.leaf)) return false;
                seen.add(c.leaf);
                return true;
              }),
          };
        }),
      };
    }
    if (uses) {
      const slots = new Map<string, Map<number, Child[]>>();
      const leaves = new Map(tree.leaves.map((l) => [l.key, l]));
      uses = uses.map((use, scope) => {
        let ids: Child[];
        if (use.part === fileKey(from)) {
          const keep = new Set<string>();
          ids = own.bodies.map((body) => {
            const id = fileKey([scope, ownerValue(body.kind, body.first)]);
            keep.add(id);
            if (!leaves.has(id))
              leaves.set(id, {
                key: id,
                part: fileKey(to),
                body: ownerKey(body),
                name: use.name ?? parts[index].name ?? use.fallback,
                placement: use.location,
                colour: use.colour,
              });
            return { leaf: id };
          });
          for (const id of leaves.keys()) {
            const [i, k] = JSON.parse(id);
            if (Array.isArray(k) && i === scope && !keep.has(id)) leaves.delete(id);
          }
          use = { ...use, part: fileKey(to) };
        } else {
          const parent =
            tree.nodes.find((n) => n.key === use.parent) ?? bad('missing script use parent');
          ids = parent.children.filter((child) => {
            if ('node' in child) return false;
            const [i, k] = JSON.parse(child.leaf);
            return Array.isArray(k) && i === scope;
          });
        }
        const positions = slots.get(use.parent) ?? new Map<number, Child[]>();
        if (positions.has(use.position)) return bad('duplicate script position');
        positions.set(use.position, ids);
        slots.set(use.parent, positions);
        return use;
      });
      tree = {
        ...tree,
        leaves: [...leaves.values()],
        nodes: tree.nodes.map((node) => {
          const positions = slots.get(node.key);
          if (!positions) return node;
          const groups = node.children.filter((c) => 'node' in c);
          let next = 0;
          const children: Child[] = [];
          for (let i = 0; i < positions.size + groups.length; i++)
            children.push(
              ...(positions.get(i) ?? [groups[next++] ?? bad('invalid script group position')]),
            );
          return { ...node, children };
        }),
      };
    }
  }
  const seen = new Set<string>();
  parts = parts.filter((p) => {
    const id = key(p.ownership.part);
    if (seen.has(id)) {
      if (layout) return bad('merged assembly definitions; refresh the full model');
      return false;
    }
    seen.add(id);
    return true;
  });
  const old = new Set(model.warnings?.length ? meshWarnings(source.parts, source.tree) : []);
  const warnings = [
    ...(model.warnings ?? []).filter((w) => !old.has(w)),
    ...meshWarnings(parts, tree),
  ];
  return project({ parts, tree, scriptUses: uses, layout }, model.display ?? null, warnings);
}

function meshWarnings(parts: TransferPart[], tree: Assembly): string[] {
  const names = new Map<string, string>();
  for (const leaf of tree.leaves) if (!names.has(leaf.part)) names.set(leaf.part, leaf.name);
  return parts.flatMap((part) => {
    const id = key(part.ownership.part);
    const name = part.name ?? names.get(id) ?? 'part';
    return part.faces?.flatMap((f) => (f.meshWarning ? [`${name}: ${f.meshWarning}`] : [])) ?? [];
  });
}
