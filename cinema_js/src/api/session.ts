// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// One kernel for every viewer on the page that uses the same mode, so a model can be shown in
// several viewers (`other.add(model)`). The session keeps each model's tree and meshes as the kernel
// sends them, and passes the kernel's events to the viewers that show that model.

import { ViewerError } from '../core/errors.ts';
import { directTransport, KernelClient, workerTransport } from '../kernel/client.ts';
import type { KernelHost } from '../kernel/host.ts';
import { createKernel } from '../kernel/kernel.ts';
import type { BodyChanges, EdgeLine, FaceMesh } from '../kernel/mesh.ts';
import { blobModuleLoader } from '../kernel/module-loader.ts';
import type { KernelEvent, Transport } from '../kernel/protocol.ts';
import type { TreeNodeData } from '../kernel/tree.ts';
import { kernelDir } from '../kernel/wasm-loader.ts';
import type {
  FaceIdentity,
  instanceColours,
  TransferInstance,
  TransferModel,
} from '../transfer/read.ts';
import { pageGolf } from './golf.ts';
import type { ModelOwnerToken, OwnerCommit } from './model-owner.ts';

/** One body's meshes as the kernel last sent them. */
export type BodyState = {
  points?: BodyChanges['points'];
  faces: Map<string, FaceMesh>;
  edges: Map<string, EdgeLine>;
  bounds: BodyChanges['bounds'];
  closed: boolean;
};

/** One model's tree and bodies. */
export type ModelState = {
  name: string;
  nodes: TreeNodeData[];
  bodies: Map<string, BodyState>;
  readonly owner: ModelOwnerToken;
  revision: number;
};

export type PathSuccessors = (path: string) => string[];

/** What a viewer hears from the session. */
export type SessionEvent =
  | { kind: 'tree'; model: string; existed: boolean; paths?: PathSuccessors }
  | { kind: 'changes'; model: string; changes: BodyChanges; gone: string[] }
  | { kind: 'lost'; models: string[] }
  | { kind: 'commit'; model: string; commit: OwnerCommit; phase?: 'reconcile' | 'notify' };

export class Session {
  readonly client: KernelClient;
  readonly mode: 'worker' | 'page';
  /** The kernel host, in page mode, once it has started. */
  host: KernelHost | undefined;
  readonly models = new Map<string, ModelState>();
  private readonly identity = Symbol('session');
  readonly transferProofs = new Map<
    string,
    { successor: (old: FaceIdentity) => FaceIdentity | null }
  >();
  private readonly transferReads = new Map<string, Set<symbol>>();

  expectTransferTree(model: string): () => void {
    const id = Symbol(model);
    let reads = this.transferReads.get(model);
    if (!reads) {
      reads = new Set();
      this.transferReads.set(model, reads);
    }
    reads.add(id);
    return () => {
      reads.delete(id);
      if (reads.size === 0) this.transferReads.delete(model);
    };
  }

  ownerFor(name: string): ModelOwnerToken {
    return (
      this.models.get(name)?.owner ??
      Object.freeze({ session: this.identity, incarnation: Symbol(name) })
    );
  }

  assertOwner(name: string, owner: ModelOwnerToken): void {
    if (this.models.get(name)?.owner !== owner)
      throw new ViewerError('NotFound', `model ${name} is no longer present`);
  }

  private commit(name: string, kind: OwnerCommit['kind']): void {
    const state = this.models.get(name);
    if (!state) return;
    if (kind !== 'remove') state.revision += 1;
    this.send({
      kind: 'commit',
      model: name,
      commit: { owner: state.owner, revision: state.revision, kind },
    });
  }

  /** Commits a transfer change that had no tree or mesh events. */
  commitTransfer(name: string): void {
    this.commit(name, 'geometry');
  }

  /** Invalidates the owner, reconciles every viewer, then delivers removal notifications. */
  remove(name: string, owner: ModelOwnerToken): void {
    this.assertOwner(name, owner);
    const state = this.models.get(name);
    if (!state) throw new ViewerError('NotFound', `model ${name} is no longer present`);
    const commit: OwnerCommit = { owner, revision: state.revision, kind: 'remove' };
    this.models.delete(name);
    this.transfers.delete(name);
    let failure: unknown;
    for (const phase of ['reconcile', 'notify'] as const) {
      try {
        this.send({ kind: 'commit', model: name, commit, phase });
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) throw failure;
  }
  readonly transfers = new Map<
    string,
    {
      name: string;
      bytes: Uint8Array;
      changes: Uint8Array[];
      file: TransferModel;
      display: TransferModel['display'];
      instances: TransferInstance[];
      colours: ReturnType<typeof instanceColours>;
      read?: Promise<void>;
    }
  >();
  private readonly listeners = new Set<(event: SessionEvent) => void>();
  users = 0;

  constructor(factory: (session: Session) => Promise<Transport>, mode: 'worker' | 'page') {
    this.mode = mode;
    this.client = new KernelClient(() => factory(this), mode);
    this.client.onChanges((event) => {
      if (event.kind === 'tree') {
        const model = (event.payload as { model: string }).model;
        const pending = this.transferReads.get(model);
        if (pending?.size) {
          const id = pending.values().next().value;
          if (id) pending.delete(id);
          if (!pending.size) this.transferReads.delete(model);
        } else this.transfers.delete(model);
      }
      this.receive(event);
    });
    this.client.onLost((models) => {
      for (const entry of this.transfers.values()) entry.read = undefined;
      let failure: unknown;
      for (const name of models) {
        const state = this.models.get(name);
        if (state && !this.transfers.has(name)) {
          try {
            this.remove(name, state.owner);
          } catch (error) {
            failure ??= error;
          }
        }
      }
      this.host = undefined;
      try {
        this.send({ kind: 'lost', models });
      } catch (error) {
        failure ??= error;
      }
      if (failure) throw failure;
    });
  }

  listen(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private send(event: SessionEvent): void {
    let failure: unknown;
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure) throw failure;
  }

  /** Takes an event made outside the kernel, such as a transfer file's, as the kernel's own. */
  accept(event: KernelEvent): void {
    this.receive(event);
  }

  /** Keeps meshes and selections at their paths when a transfer change renames instances. */
  renameInstances(model: string, names: ReadonlyMap<string, string>, nodes: TreeNodeData[]): void {
    const state = this.models.get(model);
    if (!state) return;
    const bodies = new Map<string, BodyState>();
    for (const [name, body] of state.bodies) {
      const target = names.get(name);
      if (target !== undefined) bodies.set(target, body);
    }
    state.bodies = bodies;
    let failure: unknown;
    try {
      this.accept({ v: 1, kind: 'tree', payload: { model, nodes } });
    } catch (error) {
      failure ??= error;
    }
    for (const [old, name] of names) {
      if (old === name) continue;
      const payload = this.wholeChange(model, name);
      if (payload) {
        try {
          this.accept({ v: 1, kind: 'changes', payload });
        } catch (error) {
          failure ??= error;
        }
      }
    }
    if (failure) throw failure;
  }

  private receive(event: KernelEvent): void {
    if (event.kind === 'tree') {
      const { model, nodes } = event.payload as { model: string; nodes: TreeNodeData[] };
      const existed = this.models.has(model);
      const state: ModelState = this.models.get(model) ?? {
        name: model,
        nodes: [],
        bodies: new Map(),
        owner: this.ownerFor(model),
        revision: 0,
      };
      let paths: Map<string, string> | undefined;
      if (state.nodes.some((node) => node.leaf !== undefined)) {
        const byLeaf = new Map(nodes.map((node) => [node.leaf, node.path]));
        paths = new Map([['', '']]);
        for (const node of state.nodes) {
          if (
            node.kind === 'group' &&
            nodes.some(
              (next) => next.kind === 'group' && next.path === node.path && next.name === node.name,
            )
          ) {
            paths.set(node.path, node.path);
            continue;
          }
          const path = byLeaf.get(node.leaf);
          if (path !== undefined && node.leaf !== undefined) paths.set(node.path, path);
        }
      }
      state.nodes = nodes;
      // Bodies no instance uses any more are dropped.
      const used = new Set(nodes.map((n) => n.part).filter((p) => p !== undefined));
      for (const body of [...state.bodies.keys()]) {
        if (!used.has(body)) {
          state.bodies.delete(body);
        }
      }
      this.models.set(model, state);
      let failure: unknown;
      if (existed) {
        try {
          this.commit(model, 'tree');
        } catch (error) {
          failure ??= error;
        }
      }
      const byPath = paths;
      try {
        this.send({
          kind: 'tree',
          model,
          existed,
          paths:
            byPath &&
            ((path) => {
              const next = byPath.get(path);
              return next === undefined ? [] : [next];
            }),
        });
      } catch (error) {
        failure ??= error;
      }
      if (failure) throw failure;
      return;
    }
    const changes = this.storeChanges(event.payload as BodyChanges);
    let failure: unknown;
    try {
      this.commit(changes.model, 'geometry');
    } catch (error) {
      failure ??= error;
    }
    try {
      this.send(changes);
    } catch (error) {
      failure ??= error;
    }
    if (failure) throw failure;
  }

  private storeChanges(changes: BodyChanges): Extract<SessionEvent, { kind: 'changes' }> {
    const state: ModelState = this.models.get(changes.model) ?? {
      name: changes.model,
      nodes: [],
      bodies: new Map(),
      owner: this.ownerFor(changes.model),
      revision: 0,
    };
    this.models.set(changes.model, state);
    let body = state.bodies.get(changes.body);
    if (!body || changes.whole) {
      body = { faces: new Map(), edges: new Map(), bounds: changes.bounds, closed: changes.closed };
      state.bodies.set(changes.body, body);
    }
    const before = new Set(body.faces.keys());
    for (const id of changes.removedFaces) {
      body.faces.delete(id);
    }
    for (const id of changes.removedEdges) {
      body.edges.delete(id);
    }
    for (const face of changes.faces) {
      body.faces.set(face.id, face);
    }
    for (const edge of changes.edges) {
      body.edges.set(edge.id, edge);
    }
    if (changes.points) body.points = changes.points;
    body.bounds = changes.bounds;
    body.closed = changes.closed;
    const gone = [...before].filter((id) => !body.faces.has(id));
    return { kind: 'changes', model: changes.model, changes, gone };
  }

  /** A body's whole state as one change, for a viewer that starts showing a model. */
  wholeChange(model: string, name: string): BodyChanges | undefined {
    const body = this.models.get(model)?.bodies.get(name);
    if (!body) {
      return undefined;
    }
    return {
      model,
      body: name,
      whole: true,
      points: body.points,
      faces: [...body.faces.values()],
      removedFaces: [],
      edges: [...body.edges.values()],
      removedEdges: [],
      bounds: body.bounds,
      closed: body.closed,
      warnings: [],
    };
  }
}

const sessions = new Map<string, Session>();
const sessionKeys = new WeakMap<Session, string>();

/** The page's session for a kernel mode and kernel directory, started when first used. */
export function sessionFor(mode: 'worker' | 'page', assets?: { kernelBaseUrl: string }): Session {
  const base = kernelDir(assets?.kernelBaseUrl);
  const key = `${mode}:${base}`;
  let session = sessions.get(key);
  if (!session) {
    session =
      mode === 'worker'
        ? new Session(() => workerTransport(base), 'worker')
        : new Session(async (s) => {
            s.host = createKernel(await pageGolf(base), 'page', blobModuleLoader);
            return directTransport(s.host);
          }, 'page');
    sessions.set(key, session);
    sessionKeys.set(session, key);
  }
  return session;
}

/** Forgets a session after its last viewer is gone. */
export function endSession(session: Session): void {
  session.users -= 1;
  if (session.users <= 0) {
    session.client.close();
    const key = sessionKeys.get(session);
    if (key && sessions.get(key) === session) sessions.delete(key);
  }
}
