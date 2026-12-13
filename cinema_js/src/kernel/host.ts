// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// The kernel: golf_js and the models it holds, answering one request at a time in arrival order
// (DESIGN.md §7.1, §7.5). It runs in a worker, or on the page in page mode.

import { invalid, ViewerError } from '../core/errors.ts';
import { checkPlacement } from '../core/placements.ts';
import { bodyChanges } from './changes.ts';
import {
  type GolfLocation,
  type GolfModule,
  type GolfPart,
  type LocalBody,
  snapshot,
} from './golf-types.ts';
import { errorRecord, type KernelEvent, type Reply, type Request } from './protocol.ts';
import {
  drawingName,
  ModelTree,
  type ShowEffect,
  type ShowOptions,
  type ModelTree as Tree,
} from './tree.ts';

/** The payload of a `show` request. In worker mode a part from the page arrives as STEP bytes. */
export type ShowPayload = {
  model: string;
  name: string;
  part: GolfPart | Uint8Array;
  options?: { color?: string; group?: string; at?: Array<GolfLocation | number[]> };
};

/** The mesh tolerance the kernel sends: chord in model units, angle in degrees. */
const CHORD = 0.12;
const ANGLE = 15;

type Handler = (payload: unknown) => unknown | Promise<unknown>;

/** What happens after each request that changed a model: the kernel tells the viewer. */
export type ModelChange = {
  model: string;
  effect: ShowEffect;
  changedParts: string[];
  /** The part shown under that name before this change, if any. */
  before?: GolfPart;
  beforeBodies?: Pick<LocalBody, 'part' | 'key' | 'scope'>[];
};

function releaseBefore(change: ModelChange): void {
  change.before?.free();
  for (const row of change.beforeBodies ?? []) row.part.free();
}

/** Two instances, each with the matrix it is drawn at, and where their Boolean goes. */
export type CombinePayload = {
  op: 'difference' | 'intersection';
  a: { model: string; path: string; matrix: number[] };
  b: { model: string; path: string; matrix: number[] };
  into: { model: string; name: string };
};

export class KernelHost {
  readonly golf: GolfModule;
  readonly mode: 'worker' | 'page';
  private readonly models = new Map<string, Tree>();
  private readonly handlers = new Map<string, Handler>();
  private queue: Promise<unknown> = Promise.resolve();
  private pendingChanges: ModelChange[] = [];
  /**
   * For parts read from a transfer file, the file's id of each of the kernel's ids, by model and
   * part, so the scene and callers keep the file's ids.
   */
  private readonly fileIds = new Map<string, Map<string, Map<string, string>>>();
  /** Receives the events the kernel sends after a request's result. */
  emit: (event: KernelEvent) => void = () => {};
  /**
   * Turns the changes of one request into events: one tree per model, then each changed body's
   * meshes against the part it had before the request, however often the request showed it.
   */
  afterRequest: (changes: ModelChange[]) => void = (changes) => {
    const byModel = new Map<string, Map<string, ModelChange>>();
    for (const change of changes) {
      let parts = byModel.get(change.model);
      if (!parts) {
        parts = new Map();
        byModel.set(change.model, parts);
      }
      for (const name of change.changedParts) {
        if (!parts.has(name)) {
          parts.set(name, change);
        }
      }
    }
    for (const [model, parts] of byModel) {
      this.emit({ v: 1, kind: 'tree', payload: this.treeOf(model) });
      const tree = this.models.get(model);
      for (const [name, { before, beforeBodies }] of parts) {
        const definition = tree?.definition(name);
        if (!definition) continue;
        const rows = definition.bodies;
        if (!rows?.length) {
          const change = bodyChanges(model, name, before, definition.part, CHORD, ANGLE);
          if (change) this.emit({ v: 1, kind: 'changes', payload: this.withFileIds(change) });
          continue;
        }
        const sameStream =
          before?.part_key().split('v')[0] === definition.part.part_key().split('v')[0];
        const old = sameStream ? (beforeBodies ?? []) : [];
        const previousParts = new Map(old.map((r) => [drawingName(name, old, r), r]));
        for (const row of rows) {
          const id = drawingName(name, rows, row);
          const previous = previousParts.get(id);
          const change = bodyChanges(
            model,
            id,
            previous?.key === row.key ? previous.part : undefined,
            row.part,
            CHORD,
            ANGLE,
            sameStream,
            previous?.scope,
            row.scope,
          );
          if (change) this.emit({ v: 1, kind: 'changes', payload: this.withFileIds(change) });
        }
      }
    }
  };

  constructor(golf: GolfModule, mode: 'worker' | 'page') {
    this.golf = golf;
    this.mode = mode;
    this.register('show', (p) => this.show(p as ShowPayload));
    this.register('remove', (p) => {
      const { model, name } = p as { model: string; name: string };
      return this.removePart(model, name);
    });
    this.register('drop', (p) => this.dropModel((p as { model: string }).model));
    // golf's Boolean of two instances where they are drawn, shown as a part of another model.
    this.register('combine', (p) => {
      const { op, a, b, into } = p as CombinePayload;
      const placed = ({ model, path, matrix }: CombinePayload['a']) => {
        const found = this.models.get(model)?.instance(path);
        if (!found) {
          throw new ViewerError('NotFound', `model ${model} has no instance ${path}`);
        }
        return { part: found.part, location: this.locationOf(matrix) };
      };
      const [first, second] = [placed(a), placed(b)];
      const result =
        op === 'difference'
          ? first.part.difference_at(first.location, second.part, second.location)
          : first.part.intersection_at(first.location, second.part, second.location);
      return { effect: this.showPart(into.model, into.name, result) };
    });
    // A part as STEP bytes, to copy it to the page's own golf.
    this.register('toStep', (p) => {
      const { model, name } = p as { model: string; name: string };
      const part = this.models.get(model)?.forkPart(name);
      if (!part) {
        throw new ViewerError('NotFound', `model ${model} has no part ${name}`);
      }
      const list = new this.golf.PartList();
      try {
        list.push(part);
        return this.golf.export_step(list);
      } finally {
        list.free();
        part.free();
      }
    });
  }

  /** Adds or replaces the handler of a request kind. */
  register(kind: string, handler: Handler): void {
    this.handlers.set(kind, handler);
  }

  /** The model with a name, if the kernel holds one. */
  model(name: string): Tree | undefined {
    return this.models.get(name);
  }

  /** The model with a name, made empty if there is none yet. */
  modelOrNew(name: string): Tree {
    let tree = this.models.get(name);
    if (!tree) {
      tree = new ModelTree();
      this.models.set(name, tree);
    }
    return tree;
  }

  /** Every model's name. */
  modelNames(): string[] {
    return [...this.models.keys()];
  }

  /** Records that a request changed a model, for `afterRequest`. */
  noteChange(change: ModelChange): void {
    this.pendingChanges.push(change);
  }

  /** The tree of a model as plain data. */
  treeOf(model: string): { model: string; nodes: ReturnType<Tree['nodes']> } {
    return { model, nodes: this.models.get(model)?.nodes() ?? [] };
  }

  /** Answers a request, after every request before it. */
  handle(request: Request): Promise<Reply> {
    const run = async (): Promise<Reply> => {
      const handler = this.handlers.get(request.kind);
      try {
        if (!handler) {
          throw new ViewerError('CapabilityMissing', `the kernel has no request ${request.kind}`);
        }
        const value = await handler(request.payload);
        const changes = this.pendingChanges;
        this.pendingChanges = [];
        const reply: Reply = { v: 1, id: request.id, kind: 'result', payload: value };
        queueMicrotask(() => {
          try {
            this.afterRequest(changes);
          } finally {
            for (const change of changes) releaseBefore(change);
          }
        });
        return reply;
      } catch (error) {
        for (const change of this.pendingChanges) releaseBefore(change);
        this.pendingChanges = [];
        return { v: 1, id: request.id, kind: 'error', payload: errorRecord(error) };
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next;
    return next;
  }

  /** A golf part from what a request gives: the part itself, or STEP bytes from the page. */
  partOf(value: GolfPart | Uint8Array): GolfPart {
    if (value instanceof Uint8Array) {
      const imported = this.golf.import_step(value);
      if (!imported.num_parts()) {
        throw invalid('part', 'the STEP bytes hold no part');
      }
      return imported.fork_part(0);
    }
    return value;
  }

  /** A golf location from a location or a column-major matrix. */
  locationOf(value: GolfLocation | number[]): GolfLocation {
    if (!Array.isArray(value)) {
      return value;
    }
    if (value.length !== 16 || !value.every(Number.isFinite)) {
      throw invalid('at', 'needs golf Location values or column-major 4x4 matrices');
    }
    const m = value;
    checkPlacement(m, 0, 'at');
    const column = (i: number) => new Float64Array(m.slice(i, i + 3));
    const plane = new this.golf.Plane(column(12), column(0), column(8));
    try {
      return plane.location();
    } finally {
      plane.free();
    }
  }

  private show(payload: ShowPayload): { effect: ShowEffect } {
    const part = this.partOf(payload.part);
    const options: ShowOptions = {
      color: payload.options?.color,
      group: payload.options?.group,
      at: payload.options?.at?.map((l) => this.locationOf(l)),
    };
    return { effect: this.showPart(payload.model, payload.name, part, options) };
  }

  /** With `record` false, updates the kernel without replacing a transfer file's existing drawing. */
  showPart(
    model: string,
    name: string,
    part: GolfPart,
    options: ShowOptions = {},
    record = true,
  ): ShowEffect {
    const tree = this.models.get(model) ?? new ModelTree();
    const beforeBodies = record
      ? tree
          .definition(name)
          ?.bodies?.map((row) => ({ key: row.key, scope: row.scope, part: snapshot(row.part) }))
      : undefined;
    let effect: ShowEffect;
    try {
      effect = tree.show(part, name, options, record);
    } catch (error) {
      for (const row of beforeBodies ?? []) row.part.free();
      throw error;
    }
    this.models.set(model, tree);
    if (record) {
      const previous = tree.definition(name)?.previous;
      this.noteChange({
        model,
        effect,
        changedParts: [name],
        before: previous && snapshot(previous),
        beforeBodies,
      });
    }
    return effect;
  }

  /** Releases shown parts after the last queued request finishes. */
  close(): void {
    void this.queue.finally(() => {
      for (const name of this.models.keys()) this.dropModel(name);
    });
  }

  /** Forgets a model. */
  dropModel(model: string): void {
    this.models.get(model)?.dispose();
    this.models.delete(model);
    this.fileIds.delete(model);
  }

  prepareTransfer(model: string, names: string[], replay: boolean): void {
    if (!replay) this.dropModel(model);
    else {
      this.models.get(model)?.prepareReplay(names);
      this.fileIds.delete(model);
    }
  }

  /** Names a part's records by a transfer file's ids: `ids[i]` is the file's id of `kernel[i]`. */
  setFileIds(model: string, part: string, files: string[], kernel: string[]): void {
    const parts = this.fileIds.get(model) ?? new Map<string, Map<string, string>>();
    parts.set(part, new Map(kernel.map((id, i) => [id, files[i]])));
    this.fileIds.set(model, parts);
  }

  /** The kernel's id of an id a caller gives for the part at `path`. */
  kernelId(model: string, path: string, id: string): string {
    const part = this.models
      .get(model)
      ?.nodes()
      .find((n) => n.path === path)?.part;
    const ids = part === undefined ? undefined : this.fileIds.get(model)?.get(part);
    for (const [kernel, file] of ids ?? []) {
      if (file === id) {
        return kernel;
      }
    }
    return id;
  }

  private withFileIds<T extends { model: string; body: string }>(changes: T): T {
    const ids = this.fileIds.get(changes.model)?.get(changes.body);
    if (!ids) {
      return changes;
    }
    const file = (id: string) => ids.get(id) ?? id;
    const c = changes as unknown as import('./mesh.ts').BodyChanges;
    return {
      ...c,
      faces: c.faces.map((f) => ({ ...f, id: file(f.id), edges: f.edges?.map(file) })),
      removedFaces: c.removedFaces.map(file),
      edges: c.edges.map((e) => ({ ...e, id: file(e.id), vertices: e.vertices.map(file) })),
      removedEdges: c.removedEdges.map(file),
      points: c.points?.map((p) => ({ ...p, id: file(p.id) })),
    } as unknown as T;
  }

  /** Removes a part from a model. */
  removePart(model: string, name: string): { effect: ShowEffect } {
    const tree = this.models.get(model);
    if (!tree?.definition(name)) {
      throw new ViewerError('NotFound', `model ${model} has no part ${name}`);
    }
    const effect = tree.remove(name);
    this.noteChange({ model, effect, changedParts: [name] });
    return { effect };
  }
}
