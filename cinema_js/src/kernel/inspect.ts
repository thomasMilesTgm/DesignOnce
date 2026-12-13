// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// Measurements through golf's `Inspection` (DESIGN.md §7.7): of one selection, or between two
// (`inspect`, behind `viewer.inspect`, in golf's millimetres and degrees), and golf's whole report on
// picked faces (`inspectFaces`, for experiment-JS's measure tool, which reads angles in radians).

import { invalid, ViewerError } from '../core/errors.ts';
import type { GolfModule } from './golf-types.ts';
import type { KernelHost } from './host.ts';

/** Entities of one instance: its model, its path, and entity ids (none for the whole part). */
export type SelectionRef = { model: string; path: string; ids: string[]; matrix?: number[] };

/** One face of an instance, for `inspectFaces`. */
export type FaceRef = { model: string; path: string; faceId: string; matrix?: number[] };

/** Where golf measured a value: in the world, and in the part's own space. */
export interface InspectWitness {
  selection: number;
  point: number[];
  local: number[];
  derived: boolean;
  entity?: string;
}

/** One value golf measured, with its estimated error, the selections it is of, and its points. */
export interface InspectMeasurement {
  field: string;
  unit: string;
  value?: number;
  error?: number;
  status: string;
  sources: number[];
  witnesses: InspectWitness[];
}

/** One selection's shape and values. */
export interface InspectItem {
  selection: number;
  kind: string;
  position?: number[];
  direction?: number[];
  /** The face's own axes; golf_js gives none, and the measure tool then uses the world's. */
  basis: number[][];
  curvature?: string;
  measurements: InspectMeasurement[];
  tolerance?: number;
}

/** golf's report as plain data. */
export interface InspectReport {
  items: InspectItem[];
  pairs: { selections: number[]; measurements: InspectMeasurement[] }[];
  totals: InspectMeasurement[];
  diagnostics: { selection: number | undefined; message: string }[];
}

type Inspection = InstanceType<GolfModule['Inspection']>;
type RawReport = ReturnType<Inspection['run']>;
type RawMeasurement = ReturnType<RawReport['totals']>[number];

/** Measures one selection, or the relation between two; `values` are the first of each field. */
export function inspect(
  host: KernelHost,
  a: SelectionRef,
  b?: SelectionRef,
): { values: Record<string, number>; report: InspectReport } {
  return withInspection(host, (inspection, occurrence) => {
    const select = (ref: SelectionRef): number[] => {
      const at = occurrence(ref.model, ref.path, ref.matrix);
      return ref.ids.length === 0
        ? [inspection.part(at)]
        : ref.ids.map((id) => inspection.entity(at, host.kernelId(ref.model, ref.path, id)));
    };
    const first = select(a);
    const second = b ? select(b) : [];
    if (first.length === 0) {
      throw invalid('selection', 'is empty');
    }
    inspection.properties(true);
    for (const x of first) {
      for (const y of second) {
        inspection.pair(x, y);
      }
    }
    const report = readReport(host.golf, inspection.run(), 1);
    const values: Record<string, number> = {};
    for (const entry of b ? report.pairs : report.items) {
      for (const m of entry.measurements) {
        // `MinimumDistance` → `minimumDistance`.
        const key = m.field.charAt(0).toLowerCase() + m.field.slice(1);
        if (m.value !== undefined && !(key in values)) {
          values[key] = m.value;
        }
      }
    }
    return { values, report };
  });
}

/**
 * golf's whole report on one or two faces, as experiment-JS's measure tool reads it: each face's
 * shape and values, the values between them, and the points each value was measured at.
 */
export function inspectFaces(
  host: KernelHost,
  faces: FaceRef[],
  options: { maximum?: boolean } = {},
): InspectReport {
  return withInspection(host, (inspection, occurrence) => {
    for (const face of faces) {
      inspection.entity(
        occurrence(face.model, face.path, face.matrix),
        host.kernelId(face.model, face.path, face.faceId),
      );
    }
    inspection.precision(5);
    inspection.maximum(options.maximum ?? false);
    return readReport(host.golf, inspection.run(), Math.PI / 180);
  });
}

/**
 * Runs `use` with a new inspection, freed after, and a function that adds an instance's part to it
 * once, where the model places it.
 */
function withInspection<T>(
  host: KernelHost,
  use: (
    inspection: Inspection,
    occurrence: (model: string, path: string, matrix?: number[]) => number,
  ) => T,
): T {
  const golf = host.golf;
  const inspection = new golf.Inspection();
  const occurrences = new Map<string, number>();
  const occurrence = (model: string, path: string, matrix?: number[]) => {
    const key = `${model}\u0000${path}`;
    let at = occurrences.get(key);
    if (at === undefined) {
      const instance = host.model(model)?.instance(path);
      if (!instance) {
        throw new ViewerError('NotFound', `model ${model} has no instance ${path}`);
      }
      const placement = matrix && host.locationOf(matrix);
      try {
        at = inspection.add_part(
          instance.part,
          placement || instance.location || golf.Location.IDENTITY,
        );
      } finally {
        placement?.free();
      }
      occurrences.set(key, at);
    }
    return at;
  };
  try {
    return use(inspection, occurrence);
  } finally {
    inspection.free();
  }
}

/**
 * golf's report as plain data, each of its objects freed once read; angles, which golf gives in
 * degrees, times `angleScale`.
 */
function readReport(golf: GolfModule, report: RawReport, angleScale: number): InspectReport {
  try {
    return {
      items: report.items().map((item) =>
        freed(item, () => {
          const kind = item.kind();
          const curvature = item.curvature();
          const position = item.position();
          const direction = item.direction();
          return {
            selection: item.selection(),
            kind: String(golf.InspectionShapeKind[kind ?? golf.InspectionShapeKind.Other]),
            position: position && [...position],
            direction: direction && [...direction],
            basis: [],
            tolerance: item.tolerance(),
            curvature: curvature === undefined ? undefined : String(golf.Curvature[curvature]),
            measurements: readMeasurements(golf, item.measurements(), angleScale),
          };
        }),
      ),
      pairs: report.pairs().map((pair) =>
        freed(pair, () => ({
          selections: [...pair.selections()],
          measurements: readMeasurements(golf, pair.measurements(), angleScale),
        })),
      ),
      totals: readMeasurements(golf, report.totals(), angleScale),
      diagnostics: report
        .diagnostics()
        .map((d) => freed(d, () => ({ selection: d.selection(), message: d.message() }))),
    };
  } finally {
    report.free();
  }
}

/** Measurements as plain data, angles times `angleScale`. */
function readMeasurements(
  golf: GolfModule,
  values: RawMeasurement[],
  angleScale: number,
): InspectMeasurement[] {
  return values.map((value) =>
    freed(value, () => {
      const field = String(golf.InspectionField[value.field()]);
      const unit = value.unit();
      const scale = unit === '°' ? angleScale : 1;
      const measured = value.value();
      const error = value.estimated_error();
      return {
        field,
        unit: unit === '°' && angleScale !== 1 ? 'rad' : unit,
        value: measured === undefined ? undefined : measured * scale,
        error: error === undefined ? undefined : error * scale,
        status: String(golf.InspectionStatus[value.status()]),
        sources: [...value.sources()],
        witnesses: value.witnesses().map((w) =>
          freed(w, () => ({
            selection: w.selection(),
            point: [...w.point()],
            local: [...w.local()],
            derived: w.derived(),
            entity: w.entity(),
          })),
        ),
      };
    }),
  );
}

/** `read()`'s result, with `object` freed after, as golf_js's objects must be. */
function freed<T>(object: { free(): void }, read: () => T): T {
  try {
    return read();
  } finally {
    object.free();
  }
}

/** What the viewer shows about a selection: the part's counts and volume, or an entity's values. */
export function info(host: KernelHost, ref: SelectionRef): Record<string, number | string> {
  const instance = host.model(ref.model)?.instance(ref.path);
  if (!instance) {
    throw new ViewerError('NotFound', `model ${ref.model} has no instance ${ref.path}`);
  }
  if (ref.ids.length > 0) {
    return inspect(host, ref).values;
  }
  const part = instance.part;
  return {
    name: part.name() ?? '',
    faces: part.num_faces(),
    edges: part.num_edges(),
    volume: part.volume(),
  };
}

/** Adds the `inspect`, `inspectFaces` and `info` requests to a kernel host. */
export function registerInspect(host: KernelHost): void {
  host.register('inspect', (p) => {
    const { a, b } = p as { a: SelectionRef; b?: SelectionRef };
    return inspect(host, a, b);
  });
  host.register('info', (p) => info(host, p as SelectionRef));
  host.register('inspectFaces', (p) => {
    const { faces, options } = p as { faces: FaceRef[]; options?: { maximum?: boolean } };
    return inspectFaces(host, faces, options);
  });
}
