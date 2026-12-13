// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// Transfer files (oss/golf/crates/golf_transfer) read into the events the kernel worker sends, so
// the scene draws a model from a file without the kernel.

import { parseColor } from '../core/color.ts';
import { CSS_COLORS } from '../core/css-colors.ts';
import { invalid } from '../core/errors.ts';
import type { ViewName } from '../core/views.ts';
import type { BodyChanges, EdgeLine, FaceMesh } from '../kernel/mesh.ts';
import type { TreeNodeData } from '../kernel/tree.ts';
import { decode } from './msgpack.ts';
import {
  type OwnedModel,
  type Ownership,
  project,
  readAssembly,
  readLayout,
  readOwnership,
  readScriptUses,
} from './ownership.ts';

const MAGIC = 'GOLFTRNS';
/** The one version this reader takes. */
export const TRANSFER_VERSION = 15;

export type Id = { index: number; version: number };
/** An index into this body's table in the file, or the id of a record the model already has. */
export type Reference = number | { id: Id };
export type Transform = { translation: number[]; rotation: number[] };
export type Colour = { rgb: number[]; alpha?: number | null };

/** A face's points and triangles; a flat face has one normal for all its points. */
export type TransferFaceMesh = {
  positions: Float32Array;
  normals: Float32Array;
  triangles: Uint32Array;
};
export type TransferVertex = { id: Id; point: number[] };
export type TransferEdge = {
  id: Id;
  ends: [Reference, Reference];
  line?: { points: Float32Array } | null;
};
export type TransferFace = {
  meshWarning?: string;
  id: Id;
  edges?: Reference[];
  colour?: Colour | null;
  mesh?: TransferFaceMesh | null;
};
/** A face's marks: curves on it that bound nothing, each with its line where the file has one. */
export type TransferFaceMarks = {
  face: Reference;
  marks: { range: [number, number]; tolerance: number; line: Float32Array | null }[];
};
export type TransferBody = {
  placement?: Transform;
  closed?: boolean;
  name?: string | null;
  vertices?: TransferVertex[];
  edges?: TransferEdge[];
  faces?: TransferFace[];
  colour?: Colour | null;
  marks?: TransferFaceMarks[];
};
/** A part as the file stores it, with its bodies, sheets and wireframes. */
export type TransferPart = TransferBody & { ownership: Ownership };
export type TransferNode = {
  leaf?: string;
  name: string;
  placement: Transform;
  part?: number | null;
  children?: TransferNode[];
  colour?: Colour | null;
};
export type DisplayRecord = {
  parts: Array<{
    name: string;
    faint: boolean;
    hidden: boolean;
    highlight: string[];
    /** Drawn solid though some of its faces are highlighted. */
    opaque?: boolean;
  }>;
  view: ViewName | [number, number, number] | null;
  section: Array<[number, number, number, number]>;
  section_ghost: boolean;
  show_hidden_edges: boolean;
  frame: string[];
  frame_box: [number, number, number, number, number, number] | null;
};

export type FaceIdentity = Readonly<{
  path: string;
  face: string;
  leaf: string;
  part: string;
  body: string;
}>;

export type TransferModel = {
  source: OwnedModel;
  display?: DisplayRecord | null;
  bodies: TransferBody[];
  parts: Array<{ name: string; body: number; colour?: Colour | null }>;
  root: TransferNode;
  warnings?: string[];
};
/** A change to the assembly's leaves and nodes, with the parts it adds. */
export type OccurrenceChange = {
  sourceParts: unknown;
  targetParts: unknown;
  added: TransferPart[];
  leaves: unknown;
  nodes: unknown;
  steps: unknown;
  authoring?: unknown;
};
export type TransferChange = {
  occurrences: OccurrenceChange | null;
  bodies: Array<{
    removed: { vertices?: Id[]; edges?: Id[]; faces?: Id[] };
    added: TransferPart;
    faceColours: Array<[Id, Colour | null]>;
    rename: [string | null, string | null] | null;
    /** The source and target part versions, the origin, and the successor steps. */
    versions: unknown[];
  }>;
  record?: { made: string[]; changed: string[]; removed: string[] } | null;
};
export type TransferFile =
  | { kind: 'model'; model: TransferModel }
  | { kind: 'change'; change: TransferChange };

/** Whether the bytes start as a transfer file does. */
export function isTransfer(bytes: Uint8Array): boolean {
  return bytes.length >= 10 && String.fromCharCode(...bytes.subarray(0, 8)) === MAGIC;
}

// Each record in the file is an array of its fields in the order golf_transfer's schema declares
// them; a mesh's points, normals and triangles and an edge line's points are little-endian bytes.
type Row = unknown[];
/** A record of at most `fields` fields, of which the first `required` must be present. */
export const row = (value: unknown, what: string, fields?: number, required = 0): Row => {
  if (!Array.isArray(value)) throw invalid('transfer', `${what} is not a record`);
  if (fields !== undefined && value.length > fields)
    throw invalid('transfer', `${what} has extra fields`);
  if (value.length < required) throw invalid('transfer', `${what} is missing fields`);
  return value;
};
const rows = <T>(value: unknown, read: (r: unknown) => T): T[] =>
  value === null || value === undefined ? [] : (value as unknown[]).map(read);
/** Bytes as a typed array, copied so the view starts on a four-byte boundary. */
const typed = <T>(value: unknown, make: (buffer: ArrayBuffer) => T, what: string): T => {
  if (!(value instanceof Uint8Array) || value.length % 12 !== 0)
    throw invalid('transfer', `${what} is not a byte string of whole points`);
  return make(value.slice().buffer);
};
/** Triangles' corners: a width byte, 2 or 4, then little-endian indices of that width. */
const indices = (value: unknown): Uint32Array => {
  const width = value instanceof Uint8Array ? value[0] : 0;
  if (
    !(value instanceof Uint8Array) ||
    (width !== 2 && width !== 4) ||
    (value.length - 1) % (3 * width) !== 0
  )
    throw invalid('transfer', "a mesh's triangles are not a width byte and whole triangles");
  const data = value.slice(1).buffer;
  return width === 2 ? Uint32Array.from(new Uint16Array(data)) : new Uint32Array(data);
};
export const asId = (value: unknown): Id => {
  const [index, version] = row(value, 'an id', 2) as number[];
  return { index, version };
};
const asReference = (value: unknown): Reference =>
  typeof value === 'number' ? value : { id: asId(value) };
export const asTransform = (value: unknown): Transform => {
  const [t, q] = row(value, 'a placement', 2);
  const translation = row(t, 'translation', 3) as number[];
  const rotation = row(q, 'rotation', 4) as number[];
  if (![...translation, ...rotation].every(Number.isFinite))
    throw invalid('transfer', 'non-finite placement');
  // Same squared-norm tolerance as the kernel's quaternion reader.
  const importTolerance = 2e-4;
  const squared = rotation.reduce((sum, v) => sum + v * v, 0);
  const error = Math.abs(squared - 1);
  if (error > importTolerance) throw invalid('transfer', 'non-unit rotation');
  return {
    translation,
    rotation: error <= 4 * Number.EPSILON ? rotation : rotation.map((v) => v / Math.sqrt(squared)),
  };
};
export const asColour = (value: unknown): Colour | null => {
  if (value === null || value === undefined) return null;
  const [rgb, alpha] = row(value, 'a colour', 2) as [number[], number | null];
  return { rgb, alpha };
};
const asMesh = (value: unknown): TransferFaceMesh | null => {
  if (value === null || value === undefined) return null;
  const [positions, normals, triangles] = row(value, 'a face mesh', 3);
  return {
    positions: typed(positions, (b) => new Float32Array(b), "a mesh's points"),
    normals: typed(normals, (b) => new Float32Array(b), "a mesh's normals"),
    triangles: indices(triangles),
  };
};
/** A part: its curves, surfaces, vertices, edges, faces, colour, name, ownership and marks. */
export const asBody = (value: unknown): TransferPart => {
  const [, , vertices, edges, faces, colour, name, ownership, marks] = row(value, 'a part', 9, 9);
  return {
    name: name as string | null,
    marks: row(marks, "a part's marks").map((m) => {
      const [face, faceMarks] = row(m, "a face's marks", 2, 2);
      return {
        face: asReference(face),
        marks: row(faceMarks, "a face's mark list").map((mark) => {
          const [, range, tolerance, line] = row(mark, 'a mark', 4);
          return {
            range: row(range, "a mark's range", 2) as [number, number],
            tolerance: tolerance as number,
            line:
              line == null
                ? null
                : typed(row(line, 'a mark line')[0], (b) => new Float32Array(b), 'a mark line'),
          };
        }),
      };
    }),
    ownership: readOwnership(ownership),
    vertices: rows(vertices, (v) => {
      const [id, point] = row(v, 'a vertex');
      return { id: asId(id), point: point as number[] };
    }),
    edges: rows(edges, (e) => {
      const [id, , , , ends, , , line] = row(e, 'an edge');
      const [a, b] = row(ends, "an edge's ends");
      return {
        id: asId(id),
        ends: [asReference(a), asReference(b)],
        line:
          line === null || line === undefined
            ? null
            : {
                points: typed(
                  row(line, 'an edge line')[0],
                  (b) => new Float32Array(b),
                  'an edge line',
                ),
              },
      };
    }),
    faces: rows(faces, (f) => {
      const [id, , , , loops, , , faceColour, mesh, warning] = row(f, 'a face');
      const edges = rows(loops, (loop) =>
        rows(loop, (coedge) => asReference(row(coedge, 'coedge')[0])),
      ).flat();
      return {
        id: asId(id),
        edges,
        colour: asColour(faceColour),
        mesh: asMesh(mesh),
        ...(warning ? { meshWarning: String(warning) } : {}),
      };
    }),
    colour: asColour(colour),
  };
};
const asDisplay = (value: unknown): DisplayRecord | null => {
  if (value == null) return null;
  const [parts, view, section, section_ghost, show_hidden_edges, frame, frame_box] = row(
    value,
    'display',
    7,
  );
  return {
    parts: rows(parts, (p) => {
      const [name, faint, hidden, highlight, opaque] = row(p, 'part display', 5);
      return {
        name: name as string,
        faint: (faint ?? false) as boolean,
        hidden: (hidden ?? false) as boolean,
        highlight: rows(highlight, (id) => id as string),
        opaque: (opaque ?? false) as boolean,
      };
    }),
    view: (view ?? null) as DisplayRecord['view'],
    section: rows(section, (p) => p as [number, number, number, number]),
    section_ghost: (section_ghost ?? false) as boolean,
    show_hidden_edges: (show_hidden_edges ?? false) as boolean,
    frame: rows(frame, (p) => p as string),
    frame_box: (frame_box ?? null) as DisplayRecord['frame_box'],
  };
};
/** A model: its parts, warnings, display, assembly, the script's part uses and slot generations. */
const asModel = (value: unknown): TransferModel => {
  const [parts, warnings, display, assembly, scriptUses, , layout] = row(value, 'a model', 7, 4);
  const definitions = rows(parts, asBody);
  return project(
    {
      parts: definitions,
      layout: readLayout(layout, definitions.length),
      tree: readAssembly(assembly),
      scriptUses: readScriptUses(scriptUses),
    },
    asDisplay(display),
    rows(warnings, (w) => String(w)),
  );
};
const asOccurrences = (value: unknown): OccurrenceChange | null => {
  if (value == null) return null;
  const [sourceParts, targetParts, added, leaves, nodes, steps, authoring] = row(
    value,
    'assembly change',
    7,
    6,
  );
  return {
    sourceParts,
    targetParts,
    added: row(added, 'added parts').map(asBody),
    authoring,
    leaves,
    nodes,
    steps,
  };
};
const asChange = (value: unknown): TransferChange => {
  const [bodies, record, occurrences] = row(value, 'a change', 3, 1);
  return {
    occurrences: asOccurrences(occurrences),
    bodies: rows(bodies, (c) => {
      const [removed, added, faceColours, rename, versions] = row(c, 'a part change', 5, 5);
      const [, , vertices, edges, faces] = row(removed, 'the records removed', 5);
      return {
        versions: row(versions, 'part versions', 4, 4),
        removed: {
          vertices: rows(vertices, asId),
          edges: rows(edges, asId),
          faces: rows(faces, asId),
        },
        added: asBody(added),
        faceColours: rows(faceColours, (pair) => {
          const [id, colour] = row(pair, 'a face colour', 2);
          return [asId(id), asColour(colour)];
        }),
        rename:
          rename == null ? null : (row(rename, 'a rename', 2) as [string | null, string | null]),
      };
    }),
    record: asRecord(record),
  };
};
const asRecord = (value: unknown): TransferChange['record'] => {
  if (value === null || value === undefined) return null;
  const [made, changed, removed] = row(value, 'a record', 5) as string[][];
  return { made, changed, removed };
};

/** The file; throws when it is not a transfer file of this version. */
export function readTransfer(bytes: Uint8Array): TransferFile {
  if (!isTransfer(bytes)) {
    throw invalid('transfer', 'not a transfer file');
  }
  const version = bytes[8] | (bytes[9] << 8);
  if (version >= 2 && version < TRANSFER_VERSION) {
    throw invalid(
      'transfer',
      `version ${version} came from an older golf-live; rerun the script with the current tool`,
    );
  }
  if (version !== TRANSFER_VERSION) {
    throw invalid('transfer', `version ${version}; this viewer reads version ${TRANSFER_VERSION}`);
  }
  const file = decode(bytes.subarray(10));
  if (Array.isArray(file) && file[0] === 'model') return { kind: 'model', model: asModel(file[1]) };
  if (Array.isArray(file) && file[0] === 'change')
    return { kind: 'change', change: asChange(file[1]) };
  throw invalid('transfer', 'neither a model nor a change');
}

/** An id as scripts and `inspect` write it, such as `Face(3v1)`. */
export function idText(kind: 'Vertex' | 'Edge' | 'Face' | 'Shell', id: Id): string {
  return `${kind}(${id.index}v${id.version})`;
}

/** A placement as a column-major 4x4 matrix. */
export function placementMatrix({ translation: [x, y, z], rotation: [qx, qy, qz, qw] }: Transform) {
  return [
    1 - 2 * (qy * qy + qz * qz),
    2 * (qx * qy + qz * qw),
    2 * (qx * qz - qy * qw),
    0,
    2 * (qx * qy - qz * qw),
    1 - 2 * (qx * qx + qz * qz),
    2 * (qy * qz + qx * qw),
    0,
    2 * (qx * qz + qy * qw),
    2 * (qy * qz - qx * qw),
    1 - 2 * (qx * qx + qy * qy),
    0,
    x,
    y,
    z,
    1,
  ];
}

function multiply(a: number[], b: number[], path: string): number[] {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      for (let k = 0; k < 4; k += 1) {
        out[column * 4 + row] += a[k * 4 + row] * b[column * 4 + k];
      }
    }
  }
  if (!out.every(Number.isFinite)) throw invalid('transfer', `world placement overflow at ${path}`);
  return out;
}

/** A transfer colour's RGB components are in the range 0–1; alpha is not drawn yet. */
export function fileColor(colour: Colour | null | undefined): string {
  if (!colour) return '';
  const [r, g, b] = colour.rgb;
  return parseColor({ r, g, b }, 'model colour', CSS_COLORS);
}

/** The file colours for each occurrence, from the part, body and individual faces. */
export function instanceColours(
  model: TransferModel,
  placed: TransferInstance[],
): Map<string, { base: string; faces: Map<string, string> }> {
  return new Map(
    placed.map((instance) => {
      const body = model.bodies[instance.body];
      return [
        instance.name,
        {
          base: fileColor(instance.occurrence ?? body?.colour ?? instance.colour),
          faces: new Map(
            (body?.faces ?? [])
              .filter((face) => face.colour != null && face.mesh != null)
              .map((face) => [idText('Face', face.id), fileColor(face.colour)]),
          ),
        },
      ] as const;
    }),
  );
}

/** The id golf gives the mark at `index` among the marks of `face`, a face's id. */
export const markId = (face: string, index: number): string => `Mark(${face}, ${index})`;

/**
 * Each mark's line, on the face its row names; `faces` are this body's, by table index. A mark the
 * file has no line for is left out.
 */
export function markLines(rows: TransferFaceMarks[], faces: TransferFace[]): EdgeLine[] {
  return rows.flatMap((row) => {
    const id = typeof row.face === 'number' ? faces[row.face]?.id : row.face.id;
    if (!id) throw invalid('transfer', 'marks refer to a missing face');
    const face = idText('Face', id);
    return row.marks.flatMap((mark, i) =>
      mark.line ? [{ id: markId(face, i), points: mark.line, vertices: [], face }] : [],
    );
  });
}

/** A placed use of a part, named as the kernel names it when it loads the file. */
export type TransferInstance = {
  /** Public occurrence path in the transfer tree. */
  path: string;
  leaf?: string;
  part: number;
  occurrence?: Colour | null;
  name: string;
  body: number;
  location: number[];
  partToWorld?: number[];
  bodyToPart?: number[];
  colour?: Colour | null;
  group?: string;
  groups: string[];
  groupRefs: string[];
};

/** A free part name, using its one-based position when unnamed. */
export function instanceName(
  own: string | undefined,
  names: readonly string[],
  base = 'part',
): string {
  const wanted = own || `${base}-${names.length + 1}`;
  let unique = wanted;
  for (let n = 2; names.includes(unique); n += 1) {
    unique = `${wanted}_${n}`;
  }
  return unique;
}

/**
 * Every instance of the tree, depth first, placed in the model's frame, each named by its part with
 * `_2`, `_3` and on added to repeated names, as the kernel's `load` names them.
 */
export function instances(model: TransferModel): TransferInstance[] {
  const out: TransferInstance[] = [];
  const names: string[] = [];
  const walk = (
    node: TransferNode,
    frame: number[],
    groups: string[],
    groupRefs: string[],
    path: string,
    inherited?: Colour | null,
  ) => {
    const ancestor = node.colour ?? inherited;
    const location = multiply(frame, placementMatrix(node.placement), path);
    const part = node.part === null || node.part === undefined ? undefined : model.parts[node.part];
    if (part) {
      const bodyPlacement = model.bodies[part.body]?.placement;
      const bodyToPart = bodyPlacement && placementMatrix(bodyPlacement);
      const unique = instanceName(part.name, names);
      names.push(unique);
      out.push({
        path: path || '/0',
        leaf: node.leaf,
        name: unique,
        part: node.part as number,
        occurrence: part.colour,
        body: part.body,
        location: bodyToPart ? multiply(location, bodyToPart, path) : location,
        partToWorld: bodyToPart && location,
        bodyToPart,
        colour: ancestor,
        group: groups[0],
        groups,
        groupRefs,
      });
    }
    // A node without a part below the root is a group.
    const inner = !part && node !== model.root ? [...groups, node.name] : groups;
    const refs = !part && node !== model.root ? [...groupRefs, path] : groupRefs;
    (node.children ?? []).forEach((child, index) => {
      walk(child, location, inner, refs, `${path}/${index}`, ancestor);
    });
  };
  walk(model.root, placementMatrix({ translation: [0, 0, 0], rotation: [0, 0, 0, 1] }), [], [], '');
  return out;
}

function faceMesh(face: TransferFace, edges: TransferEdge[]): FaceMesh | undefined {
  if (!face.mesh) {
    return undefined;
  }
  const edgeId = (reference: Reference) => {
    const id = typeof reference === 'number' ? edges[reference]?.id : reference.id;
    if (!id) throw invalid('transfer', `face edge ${JSON.stringify(reference)} names no edge`);
    return idText('Edge', id);
  };
  const { positions, normals, triangles } = face.mesh;
  // A flat face's one normal is every point's.
  const each =
    normals.length === 3 && positions.length > 3
      ? Float32Array.from({ length: positions.length }, (_, i) => normals[i % 3])
      : normals;
  return {
    id: idText('Face', face.id),
    edges: (face.edges ?? []).map(edgeId),
    positions,
    normals: each,
    triangles,
  };
}

/** Each edge's line, with its vertices' ids; `vertices` are this body's, by table index. */
function edgeLines(edges: TransferEdge[], vertices: TransferVertex[]): EdgeLine[] {
  const vertex = (r: Reference) => {
    const id = typeof r === 'number' ? vertices[r]?.id : r.id;
    if (!id) {
      throw invalid('transfer', `edge end ${JSON.stringify(r)} names no vertex`);
    }
    return idText('Vertex', id);
  };
  return edges
    .filter((e) => e.line)
    .map((e) => ({
      id: idText('Edge', e.id),
      points: e.line?.points ?? new Float32Array(),
      vertices: e.ends.map(vertex),
    }));
}

function bounds(faces: FaceMesh[], other: Float32Array[] = []): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const positions of [...faces.map((face) => face.positions), ...other]) {
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        min[k] = Math.min(min[k], positions[i + k]);
        max[k] = Math.max(max[k], positions[i + k]);
      }
    }
  }
  return min[0] <= max[0] ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] };
}

/** Resolve a face against its occurrence, part definition and owning body. */
export function faceIdentity(file: TransferModel, path: string, face: string): FaceIdentity | null {
  const use = instances(file).find((instance) => instance.path === path);
  if (!use?.leaf) return null;
  const leaf = file.source.tree.leaves.find((row) => row.key === use.leaf);
  const part = file.source.parts.find(
    (row) => JSON.stringify([row.ownership.part.index, row.ownership.part.version]) === leaf?.part,
  );
  if (
    !part ||
    !leaf ||
    !file.bodies[use.body]?.faces?.some((row) => idText('Face', row.id) === face)
  )
    return null;
  return {
    path,
    face,
    leaf: use.leaf,
    part: JSON.stringify([part.ownership.part.index, part.ownership.part.version]),
    body: leaf.body,
  };
}

/** The scene's events for a model file: its tree, and each instance's whole body. */
export function modelEvents(
  model: string,
  file: TransferModel,
): { nodes: TreeNodeData[]; bodies: BodyChanges[]; instances: TransferInstance[] } {
  const placed = instances(file);
  const shared = new Map<number, string>();
  // Uses of one body share its drawing.
  const geometry = placed.filter((use) => {
    if (shared.has(use.body)) return false;
    shared.set(use.body, use.name);
    return true;
  });
  const nodes = placed.map(
    (instance): TreeNodeData => ({
      path: instance.path,
      name: instance.name,
      kind: 'instance',
      parent: instance.path.slice(0, instance.path.lastIndexOf('/')),
      part: shared.get(instance.body) ?? instance.name,
      location: instance.location,
      partToWorld: instance.partToWorld,
      bodyToPart: instance.bodyToPart,
      group: instance.group,
      groups: instance.groups,
      groupRefs: instance.groupRefs,
      leaf: instance.leaf,
      body: instance.body,
    }),
  );
  const groups = (node: TransferNode, path: string) => {
    if (path && node.part == null)
      nodes.push({
        path,
        parent: path.slice(0, path.lastIndexOf('/')),
        name: node.name,
        kind: 'group',
      });
    (node.children ?? []).forEach((child, index) => {
      groups(child, `${path}/${index}`);
    });
  };
  groups(file.root, '');
  // Parents precede children; numeric child indices retain transfer order beyond nine children.
  nodes.sort((a, b) => {
    const left = a.path.split('/').slice(1).map(Number);
    const right = b.path.split('/').slice(1).map(Number);
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      if (left[i] !== right[i]) return left[i] - right[i];
    }
    return left.length - right.length;
  });
  const bodies = geometry.map((instance) => {
    const body = file.bodies[instance.body];
    if (!body) {
      throw invalid(
        'transfer',
        `${instance.name} names body ${instance.body} of ${file.bodies.length}`,
      );
    }
    const faces = (body.faces ?? [])
      .map((face) => faceMesh(face, body.edges ?? []))
      .filter((f) => f !== undefined);
    const unmeshed = (body.faces ?? []).length - faces.length;
    const edges = [
      ...edgeLines(body.edges ?? [], body.vertices ?? []),
      ...markLines(body.marks ?? [], body.faces ?? []),
    ];
    // A point wireframe has its one vertex and no other topology.
    const points =
      !body.edges?.length && !body.faces?.length
        ? (body.vertices ?? []).map((v) => ({
            id: idText('Vertex', v.id),
            position: new Float32Array(v.point),
          }))
        : [];
    return {
      model,
      body: instance.name,
      whole: true,
      faces,
      removedFaces: [],
      edges,
      points,
      removedEdges: [],
      bounds: bounds(faces, [...edges.map((e) => e.points), ...points.map((p) => p.position)]),
      closed: unmeshed === 0 && body.closed === true,
      warnings: unmeshed > 0 ? [`${unmeshed} faces of ${instance.name} have no mesh`] : [],
    } satisfies BodyChanges;
  });
  return { nodes, bodies, instances: placed };
}
