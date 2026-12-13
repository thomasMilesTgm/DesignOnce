// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// `createViewer` and the `Viewer` (DESIGN.md §5). The viewer keeps the page's side of each model it
// shows: styles, the camera and events. The kernel session keeps the trees and meshes; the drawing
// layer, behind `RenderPort`, draws them.

import type { Action, SelectionMode } from '../core/actions.ts';
import type { BindingCommand, BindingOverrides, ViewerBindings } from '../core/binding-types.ts';
import type { BindingSample } from '../core/bindings.ts';
import { matchBinding, resolveHolds } from '../core/bindings.ts';
import { Camera, cameraState, type FitTarget } from '../core/camera.ts';
import { type ColorInput, parseColor } from '../core/color.ts';
import { CSS_COLORS } from '../core/css-colors.ts';
import { invalid, ViewerError } from '../core/errors.ts';
import type { HomeStep } from '../core/home.ts';
import { look } from '../core/look.ts';
import { ModeState } from '../core/modes.ts';
import { moved, product } from '../core/move.ts';
import {
  checkOptions,
  defaultOptions,
  type ViewerConfiguration,
  type ViewerOptions,
} from '../core/options.ts';
import { checkPlacement, inversePlacement } from '../core/placements.ts';
import { project } from '../core/projection.ts';
import type { CameraCommand } from '../core/resolve-camera.ts';
import type { Shape } from '../core/shapes.ts';
import { StyleTable } from '../core/style.ts';
import { toVec3, Vec3, type Vec3Input } from '../core/vec3.ts';
import type { Box, ViewName } from '../core/views.ts';
import {
  type GolfLocation,
  type GolfModule,
  type GolfPart,
  snapshot,
} from '../kernel/golf-types.ts';
import type { InspectReport } from '../kernel/inspect.ts';
import type { LoadResult } from '../kernel/load.ts';
import type { BodyChanges } from '../kernel/mesh.ts';
import type { RequestKind } from '../kernel/protocol.ts';
import { locationMatrix, type TreeNodeData } from '../kernel/tree.ts';
import { kernelDir } from '../kernel/wasm-loader.ts';
import type { BoxFace, ScreenBox } from '../render/pick.ts';
import type { ReferenceGizmo } from '../render/reference-gizmos.ts';
import { DEFAULT_PART_COLOR } from '../render/scene.ts';
import { faceSuccessors, replayOwned } from '../transfer/ownership.ts';
import {
  faceIdentity,
  idText,
  instanceColours,
  isTransfer,
  markLines,
  modelEvents,
  readTransfer,
  type TransferModel,
} from '../transfer/read.ts';
import type { Hint, HintOptions } from '../ui/controls-hint.ts';
import { RevisionControl } from '../ui/revisions.ts';
import { Annotation, type AnnotationOptions } from './annotation.ts';
import { type AssemblyTree, type TreeTarget, treeKey, ViewerTree } from './assembly-tree.ts';
import { createBindings } from './bindings.ts';
import {
  type ArcDatum,
  Datum,
  type DatumOptions,
  type LineDatum,
  type MeshDatum,
  type PlaneDatum,
  type PointDatum,
} from './datum.ts';
import type { DisplayEntry, DisplayRow } from './display-layer.ts';
import {
  Events as EventList,
  type Events,
  type ViewerEventMap,
  type ViewerEventName,
} from './events.ts';
import { pageGolf, usePageGolfBase } from './golf.ts';
import {
  GROUP_COLOURS,
  type GroupColour,
  groupHex,
  type SelectedObject,
  type SelectionGroup,
  type SelectOptions,
} from './groups.ts';
import { InputRouter } from './input-router.ts';
import { checkKeyframes, type Keyframe, sampleKeyframes } from './keyframes.ts';
import { type LinkOptions, link, unlinkViewer } from './link.ts';
import {
  Instance,
  Model,
  type ModelHost,
  Node,
  ownerOf,
  readStyle,
  type Script,
  Selection,
  type Styled,
} from './model.ts';
import type { ModelOwnerToken } from './model-owner.ts';
import { type Navigation, PageNavigation, reducedMotion } from './navigation.ts';
import type {
  CubeActions,
  CurveStyle,
  EdgeGroup,
  Hit,
  InputResult,
  InstanceStyle,
  PortInput,
  RenderPort,
} from './port.ts';
import { referenceSize } from './reference-size.ts';
import { ReferenceStore } from './reference-store.ts';
import { ReferenceTool } from './reference-tool.ts';
import type { AnyReference, Reference, ReferenceOptions } from './reference-types.ts';
import {
  type RevisionController,
  type RevisionObject,
  type RevisionOptions,
  type RevisionRegions,
  type RevisionState,
  revisionFrameEntries,
  revisionState,
} from './revisions.ts';
import { Section, type SectionHost, type SectionOptions } from './section.ts';
import { endSession, type Session, type SessionEvent, sessionFor } from './session.ts';
import { type Feature, fetchSidecars, isObj, readSource } from './sources.ts';
import { SummaryRegion, summarise } from './summary.ts';
import { Tour, type TourOptions, type TourStep } from './tour.ts';

/** The model that `viewer.show` puts the page's own parts in. */
const SHOWN = 'shown';

/** A hit as the API gives it. */
export type ViewerHit = Omit<Hit, 'point'> & { point: Vec3 };

/** What a viewer can be made with besides its options: a session and a drawing layer. */
export type ViewerParts = {
  session?: Session;
  port?: (element: HTMLElement) => RenderPort;
};

let browserPort: ((element: HTMLElement) => RenderPort) | undefined;

/** Reads an OBJ file into the tree and bodies the scene takes; `index.ts` sets it (Three.js). */
type ObjReader = (
  model: string,
  bytes: Uint8Array,
) => { nodes: TreeNodeData[]; bodies: BodyChanges[] };
let objReader: ObjReader | undefined;

/** Sets the OBJ reader; `index.ts` does this, so Node code never loads Three.js's OBJ loader. */
export function useObjReader(read: ObjReader): void {
  objReader = read;
}

/** Sets the browser's drawing layer; `index.ts` does this, so Node code never loads WebGL. */
export function useBrowserPort(make: (element: HTMLElement) => RenderPort): void {
  browserPort = make;
}

/** Makes a viewer in an element. */
export function createViewer(
  element: HTMLElement,
  options: ViewerConfiguration = {},
  parts: ViewerParts = {},
): Viewer {
  return new Viewer(element, options, parts);
}

export interface Viewer extends ViewerOptions {
  /** The model of the page's own parts. */
  readonly shown: Model;
}

// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: the interface gives the types of the option properties, which the loop at the end of this file defines on the prototype.
export class Viewer implements ModelHost, SectionHost {
  readonly camera: Camera;
  private readonly referenceStore: ReferenceStore;
  private removalNotifications: Array<() => void> | null = null;
  private readonly referenceVisibility = new Map<AnyReference, boolean>();
  private visibilityRevision = 0;
  private referenceIsVisible(ref: AnyReference): boolean {
    const data = ref.options;
    if (data.kind === 'line') {
      const points = this.referenceStore.snapshot();
      return [data.from, data.to].every((name) => {
        const point = points.find((candidate) => candidate.name === name);
        return point !== undefined && this.referenceIsVisible(point);
      });
    }
    const path = data.on?.path ?? '';
    if (
      path &&
      !this.nodes(ref.model.name).some((node) => node.path === path && node.kind === 'instance')
    )
      return false;
    return this.styles.resolve({ model: ref.model.name, path }).visible;
  }
  private refreshReferenceVisibility(model: string): boolean {
    let changed = false;
    const handles = this.referenceStore.snapshot();
    for (const ref of handles) {
      if (ref.model.name !== model) continue;
      const visible = this.referenceIsVisible(ref);
      if (this.referenceVisibility.has(ref) && this.referenceVisibility.get(ref) !== visible)
        changed = true;
      this.referenceVisibility.set(ref, visible);
    }
    if (changed) {
      this.referenceTool.refreshDrawing();
      this.refreshReferenceCandidates();
      this.showReferenceGizmo();
    }
    return changed;
  }
  /** Reports a stored visibility change and refreshes any attached references. */
  visibilityChanged(model: string, paths: string[]): void {
    this.refreshReferenceVisibility(model);
    this.events.emit('modelvisibilitychange', {
      model: new Model(this, model),
      paths,
      revision: ++this.visibilityRevision,
    });
  }
  get references(): readonly AnyReference[] {
    return this.referenceStore.snapshot();
  }
  addReference<R extends ReferenceOptions>(options: R): Reference<R['kind']> {
    this.check();
    return this.referenceStore.add(this.resolveOwner(options.model), options);
  }
  readonly referenceTool: ReferenceTool;
  readonly tree: AssemblyTree;
  private readonly treeState: ViewerTree;
  private readonly previewTree = (target: TreeTarget | null) => {
    if (treeKey(this.treeState.preview ?? { model: '' }) === treeKey(target ?? { model: '' }))
      return;
    this.treeState.preview = target;
    this.updateTreeHighlight();
  };
  private updateTreeHighlight(): void {
    const entries: DisplayEntry[] = [];
    const selected = this.tree.state.selected;
    for (const [target, strength] of [
      [this.treeState.preview, 0.28],
      [selected, 0.52],
    ] as const) {
      if (!target || !this.showing.has(target.model)) continue;
      if (
        strength === 0.28 &&
        selected?.model === target.model &&
        (selected.path === undefined ||
          target.path === selected.path ||
          target.path?.startsWith(`${selected.path}/`))
      )
        continue;
      const model = new Model(this, target.model);
      try {
        entries.push({
          target: target.path === undefined ? model : model.node(target.path),
          style: { outline: this.treeOutlineColor(strength) },
        });
      } catch {
        // A removed node has no highlight until the tree resolves its next target.
      }
    }
    this.setDisplayLayer('tree-highlight', entries, { capture: false });
  }
  /** The view-cube inspection tool. */
  get measureTool(): { on: boolean } {
    const port = this.port;
    const check = () => this.check();
    return {
      get on() {
        return port.isMeasureActive?.() ?? false;
      },
      set on(value: boolean) {
        check();
        port.setMeasureActive?.(value);
      },
    };
  }
  private readonly stopReferenceUi: () => void;
  private activeReference: string | null = null;
  private lastPlacedReference: string | null = null;
  private readonly stopReferences: () => void;
  readonly styles = new StyleTable();
  readonly colorNames = CSS_COLORS;
  private options: ViewerOptions;
  private readonly bindingState: ReturnType<typeof createBindings>;
  private bindingTransaction = false;
  get bindings(): ViewerBindings {
    return this.bindingState;
  }
  set bindings(value: BindingOverrides) {
    this.set({ bindings: value });
  }
  private readonly session: Session;
  private readonly port: RenderPort;
  private readonly inputRouter: InputRouter;
  private readonly modes = new ModeState();
  private modifiers = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
  private readonly copyClaims = new Set<() => boolean>();
  private readonly events: Events;
  private readonly showing = new Set<string>();
  private revision: RevisionController | null = null;

  private revisionModels = new Set<string>();
  private revisionQueuePaint: (() => void) | null = null;
  private revisionControl: RevisionControl | null = null;
  private treeRefreshQueued = false;

  private queueTreeRefresh(): void {
    if (this.options.assemblyTree === false || this.treeRefreshQueued) return;
    this.treeRefreshQueued = true;
    queueMicrotask(() => {
      this.treeRefreshQueued = false;
      if (!this.disposed && this.options.assemblyTree !== false) this.port.refreshAssemblyTree?.();
    });
  }
  /** Which kinds of region surfaces the revision slider draws; kept across sliders. */
  private readonly revisionRegions: RevisionRegions = { added: true, removed: true, common: true };
  /** Restyles not sent yet, by model: the bodies to send and each instance's duration. */
  private readonly pendingStyles = new Map<
    string,
    { bodies: Set<string> | 'all'; durations: Map<string, number> }
  >();
  private readonly bodies = new Map<string, Set<string>>();
  private readonly instanceIndices = new WeakMap<
    TreeNodeData[],
    { bodies: Map<string, TreeNodeData[]>; paths: Map<string, TreeNodeData[]> }
  >();
  private readonly partColors = new Map<string, string>();
  private readonly featureLists = new Map<string, Feature[]>();
  private readonly stop: () => void;
  private disposed = false;
  private kernelLost = false;
  private readonly element: HTMLElement;
  /** Follows the system's colour scheme while the theme is `auto`. */
  private readonly onScheme = () => {
    if (this.options.theme === 'auto' && !this.disposed) {
      this.port.setBackground(this.backgroundColor());
      this.port.setTheme(this.themeName());
    }
  };
  private warnedThree = false;
  /** The sections `addSection` made, in order. */
  private readonly sectionList: Section[] = [];
  /** What is selected, in the order it was selected. */
  private selected: SelectionItem[] = [];
  private currentGroup: GroupColour = 'orange';
  private hoveredFace: SelectionItem | null = null;
  private hoveredHit: ViewerHit | null = null;
  private hoverPosition: { x: number; y: number } | null = null;
  private hoverFrame = false;
  private boxFrame = false;
  private readonly pressed = new Set<number>();
  /** The face under the pointer, independent of the face highlight. */
  get hovered(): ViewerHit | null {
    return this.hoveredHit && this.copyHit(this.hoveredHit);
  }

  private showHover(face: SelectionItem | null, force = false): void {
    if (
      !force &&
      face &&
      this.hoveredFace &&
      sameItem(face, this.hoveredFace) &&
      face.group === this.hoveredFace.group
    )
      return;
    if (!force && !face && !this.hoveredFace) return;
    this.hoveredFace = face;
    const style = face?.entity ? this.curveStyleFor(face.model, face.path, face.entity) : undefined;
    if (face?.entity && style?.shape === 'tube')
      this.port.setHover(
        { model: face.model, path: face.path, faceId: face.entity },
        groupHex(this.selectionGroup),
        style,
      );
    else
      this.port.setHover(
        face?.entity ? { model: face.model, path: face.path, faceId: face.entity } : null,
        groupHex(this.selectionGroup),
      );
  }

  private curveStyleFor(model: string, path: string, entity: string): CurveStyle {
    const style = this.styles.resolve({ model, path, entity });
    return {
      color: groupHex(this.selectionGroup),
      width: look.highlightWidth,
      shape: style.curveShape,
      radius: style.tubeRadius,
    };
  }

  private hoverMove(input: Extract<PortInput, { id: number }>): void {
    const active =
      !this.referenceTool.on &&
      !this.measureTool.on &&
      !this.port.referenceGizmoBusy?.() &&
      input.device === 'mouse' &&
      input.button === -1 &&
      !this.pressed.size &&
      !this.boxDrag;
    if (!active) this.showHover(null);
    this.hoverPosition = { x: input.x, y: input.y };
    if (this.hoverFrame) return;
    this.hoverFrame = true;
    this.port.animate(() => {
      this.hoverFrame = false;
      const position = this.hoverPosition;
      this.hoverPosition = null;
      if (!position || this.disposed) return false;
      const rect = this.port.rect();
      const hits = this.pickAt({ clientX: rect.left + position.x, clientY: rect.top + position.y });
      const face = hits.find((hit) => hit.kind === 'face');
      this.hoveredHit = face ? this.copyHit(face) : null;
      if (this.events.has('hover')) this.events.emit('hover', { hits });
      if (
        !this.referenceTool.on &&
        !this.measureTool.on &&
        !this.port.referenceGizmoBusy?.() &&
        !this.pressed.size &&
        !this.boxDrag
      ) {
        const hit = hits.find((h) => h.kind === 'face');
        this.showHover(
          hit
            ? { model: hit.model, path: hit.instance, entity: hit.id, group: this.selectionGroup }
            : null,
        );
      } else this.showHover(null);
      return false;
    });
  }
  /** A left press that may become a selection box: where it started and is now, in CSS pixels. */
  private boxDrag: {
    id: number;
    start: [number, number];
    end: [number, number];
    add: boolean;
    active: boolean;
  } | null = null;
  /** Counts the changes that can move the box of everything shown: see `bounds`. */
  private boundsVersion = 0;
  private boundsKept: { key: string; box: Box | null } | undefined;
  /** The tours added and not removed: removed with the viewer. */
  private readonly tours = new Set<Tour>();
  /** The hidden summary for screen readers. */
  private readonly summaryRegion: SummaryRegion;
  private summaryQueued = false;
  /** The one plane `setSection` sets for every model, with no cap. */
  private viewerPlane: number[] | null = null;
  private warnedSections = false;
  private cameraMoved = false;
  private automaticFit = false;
  private trackingCamera = false;
  private fitBox: Box | undefined;
  private fitAspect: number | undefined;
  private readonly layout: ResizeObserver | undefined;
  /** The controls, the eased moves and the home steps (the `controls` option turns input off). */
  private navigation: Navigation;

  constructor(element: HTMLElement, options: ViewerConfiguration, parts: ViewerParts) {
    this.element = element;
    this.summaryRegion = new SummaryRegion(element);
    this.options = checkOptions(options, defaultOptions, true);
    this.bindingState = createBindings(() => {
      if (!this.port || !this.inputRouter) return;
      this.inputRouter.cancelPending();
      this.endBox(false);
      if (!this.bindingTransaction) this.navigation.stop();
      this.clearModes();
      if (!this.bindingTransaction)
        this.port.setViewerControls?.({
          ...this.options,
          bindings: this.bindingState.effectiveBindings,
        });
    });
    if (options.bindings !== undefined)
      this.bindingState.install(this.bindingState.prepare(options.bindings));
    this.modes.set('xraySelect', this.options.xraySelect, 'toggle');
    this.modes.set('inclusiveSelect', this.options.inclusiveSelect, 'toggle');
    if (this.options.kernel === 'page' && this.options.assets) {
      usePageGolfBase(kernelDir(this.options.assets.kernelBaseUrl));
    }
    this.session = parts.session ?? sessionFor(this.options.kernel, this.options.assets);
    this.session.users += 1;
    this.events = new EventList(this);
    this.referenceStore = new ReferenceStore(
      (owner) => {
        if (![...this.showing].some((name) => this.session.models.get(name)?.owner === owner))
          throw new ViewerError('NotFound', 'reference model is not shown in this viewer');
      },
      (owner) => {
        const name = [...this.showing].find((key) => this.session.models.get(key)?.owner === owner);
        if (!name) throw new ViewerError('NotFound', 'reference model is not shown in this viewer');
        return new Model(this, name);
      },
      (owner, path, id) => {
        const name = [...this.showing].find((key) => this.session.models.get(key)?.owner === owner);
        const file = name && this.session.transfers.get(name)?.file;
        if (file) return faceIdentity(file, path, id);
        const node = name
          ? this.session.models.get(name)?.nodes.find((n) => n.path === path)
          : undefined;
        const part = node?.part;
        if (!name || !part || !this.session.models.get(name)?.bodies.get(part)?.faces.has(id))
          return null;
        return { path, face: id, leaf: node.leaf ?? path, part, body: part };
      },
      (owner) =>
        [...this.session.models.values()].find((state) => state.owner === owner)?.revision ?? 0,
    );
    const make = parts.port ?? browserPort;
    if (!make) {
      endSession(this.session);
      throw new ViewerError(
        'CapabilityMissing',
        'no drawing layer: import the viewer from cinema.js',
      );
    }
    this.port = make(element);
    this.treeState = new ViewerTree(
      () =>
        [...this.showing]
          .filter((name) => this.session.models.has(name))
          .map((name) => new Model(this, name)),
      (model, path) => {
        const style = this.styles.resolve({ model, path });
        return style.visible && style.opacity > 0;
      },
      (_models, stateChanged) => {
        if (stateChanged) this.boundsVersion += 1;
        this.updateTreeHighlight();
        this.queueTreeRefresh();
        if (stateChanged) this.events.emit('treechange', { state: this.tree.state });
      },
      () => this.check(),
    );
    this.tree = this.treeState;
    this.on('change', () => this.queueTreeRefresh());
    this.on('modelvisibilitychange', () => this.queueTreeRefresh());
    this.port.setAssemblyTree?.(this.options.assemblyTree, this.tree, this.previewTree);
    this.port.onSectionMove?.((index, plane) => this.sectionMoved(index, plane));
    this.port.onDraw?.((error) => this.events.emit('draw', { error }));
    this.port.onContext?.((lost) => {
      this.events.emit('contextchange', { lost });
      this.events.emit('warning', {
        message: lost
          ? 'the browser took the WebGL context away; the view is drawn again when it gives it back'
          : 'the WebGL context is back, and the view is drawn again',
      });
    });
    this.camera = new Camera({ view: 'iso', fit: false });
    this.camera.attach({
      bounds: (target) => this.bounds(target),
      aspect: () => {
        const r = this.port.rect();
        return r.width / Math.max(1, r.height);
      },
      upAxis: () => this.options.upAxis,
      changed: () => {
        if (this.trackingCamera && !this.automaticFit) this.cameraMoved = true;
        this.port.setCamera(cameraState(this.camera));
        this.events.emit('camerachange', { camera: this.camera });
      },
    });
    this.port.setCamera(cameraState(this.camera));
    this.referenceTool = new ReferenceTool({
      camera: this.camera,
      port: this.port,
      references: this.referenceStore,
      addReference: (options) => this.addReference(options) as AnyReference,
      addChain: (options, previous) =>
        this.referenceStore.addChain(this.resolveOwner(options.model), options, previous),
      group: () => this.selectionGroup,
      modes: () => this.modes.referenceModes(),
      bounds: () => this.bounds(),
      beforePick: () => this.sendStyles(),
      onChanged: () => {
        this.inputRouter?.cancelPending();
        this.navigation?.stop();
        if (!this.referenceTool.on) this.clearModes();
        this.port.refreshReferenceUi?.();
      },
      visible: (name) => {
        const reference = this.referenceStore.snapshot().find((r) => r.name === name);
        return reference ? (this.referenceVisibility.get(reference) ?? true) : true;
      },
      onEnabled: () => {
        this.port.setMeasureActive?.(false);
        this.endBox(false);
        this.hoverPosition = null;
        this.showHover(null);
      },
    });
    this.stopReferences = this.referenceStore.onChange(() => {
      const handles = this.referenceStore.snapshot();
      for (const ref of [...this.referenceVisibility.keys()])
        if (!handles.includes(ref)) this.referenceVisibility.delete(ref);
      for (const ref of handles) this.referenceVisibility.set(ref, this.referenceIsVisible(ref));
      const list = this.referenceStore.list();
      if (this.activeReference && !list.some((r) => r.name === this.activeReference))
        this.activeReference = null;
      const last = list.at(-1);
      if (last?.name !== this.lastPlacedReference) {
        this.lastPlacedReference = last?.name ?? null;
        if (last?.kind === 'axis' || last?.kind === 'plane') this.activeReference = last.name;
      }
      this.refreshReferenceCandidates();
      this.showReferenceGizmo();
    });
    this.port.onReferenceGizmoBusyChange?.(() => {
      if (this.port.referenceGizmoBusy?.()) {
        this.hoverPosition = null;
        this.showHover(null);
      }
    });
    this.port.onReferencePreview?.(
      (name, origin, normal) => this.referenceTool.previewReference(name, origin, normal),
      () => this.referenceTool.clearReferencePreview(),
    );
    this.port.onReferenceMove?.((name, origin, normal, mode) => {
      const reference = this.referenceStore.list().find((r) => r.name === name);
      if (reference?.kind === 'axis') {
        const axis = this.references.find((r) => r.name === name);
        if (axis?.kind === 'axis') axis.set({ direction: normal });
      } else if (reference?.kind === 'plane') {
        const old = reference.origin;
        const length = Math.hypot(...normal);
        if (!length) return;
        const unit = normal.map((v) => v / length) as Vec3;
        const distance =
          mode === 'rotate' ? 0 : unit.reduce((sum, v, i) => sum + v * (origin[i] - old[i]), 0);
        const plane = this.references.find((r) => r.name === name);
        if (plane?.kind === 'plane')
          plane.set({
            normal: new Vec3(...unit),
            origin: new Vec3(...old.map((v, i) => v + distance * unit[i])),
          });
      }
      // TransformControls still reports dragging during its mouseUp callback. Sync the proxy
      // after the callback returns, without publishing another store revision.
      queueMicrotask(() => this.showReferenceGizmo());
    });
    this.port.setBackground(this.backgroundColor());
    this.port.setTheme(this.themeName());
    this.port.setViewerControls?.({ ...this.options, bindings: this.bindings.effectiveBindings });
    this.port.setReferenceUi?.({
      tool: this.referenceTool,
      references: this.referenceStore,
      group: () => this.selectionGroup,
      choose: (colour) => {
        this.selectionGroup = colour;
      },
      hasSelection: () => this.selected.length > 0,
    });
    this.stopReferenceUi = this.referenceStore.onChange((reference, change) => {
      this.port.refreshReferenceUi?.();
      const notify = () => this.events.emit('referencechange', { reference, change });
      if (this.removalNotifications) this.removalNotifications.push(notify);
      else notify();
    });
    this.port.onThemeRequest((theme) =>
      this.dispatchWidget({ type: 'setTheme', payload: { theme } }),
    );
    this.port.setInspector((faces, options) => this.request('inspectFaces', { faces, options }));
    this.port.setMeasure(this.options.measure);
    this.port.onToolRequest?.((tool, on) =>
      this.dispatchWidget({ type: 'setTool', payload: { tool, on } }),
    );
    this.port.onMeasureActive?.((on) => {
      this.inputRouter?.cancelPending();
      this.navigation?.stop();
      if (on) {
        this.dispatchWidget({ type: 'setTool', payload: { tool: 'reference', on: false } });
        // A datum's gizmo would take clicks meant for measuring.
        this.activeReference = null;
        this.showReferenceGizmo();
      }
      this.endBox(false);
      this.hoverPosition = null;
      this.showHover(null);
      for (const model of new Set(this.selected.map((item) => item.model))) this.restyle(model);
    });
    this.refreshParts();
    globalThis
      .matchMedia?.('(prefers-color-scheme: dark)')
      .addEventListener('change', this.onScheme);
    this.port.setViewCube(this.options.viewCube, this.camera, this.cubeActions());
    this.inputRouter = new InputRouter({
      preparePress: (press) => this.navigation.preparePress(press),
      boxPress: (input) =>
        input.device !== 'touch' &&
        this.boxBinding(input) &&
        (input.type !== 'pointerdown' || !this.cameraDragEligible(input, input.buttons)),
      cameraAction: (action, now) => {
        if (!this.options.controls) return false;
        this.navigation.action(action as CameraCommand, now);
        return true;
      },
      measureActive: () => this.measureTool.on,
      measureAt: (at) => this.port.measureAt?.(at),
      cancelMeasure: () => this.port.cancelMeasure?.() ?? false,
      referenceActive: () => this.referenceTool.on,
      selectionActive: () => this.options.selectOnClick,
      boxActive: () => this.boxDrag?.active ?? false,
      cameraActive: () => this.options.controls,
      bindings: () => this.bindings.effectiveBindings,
      group: () => this.selectionGroup,
      referenceModes: () => this.modes.referenceModes(),
      boxModes: () => this.modes.boxModes(),
      toggledMode: (mode) => this.modes.toggled(mode),
      platform: /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? '')
        ? 'macos'
        : 'other',
      action: (action, input) =>
        this.boundAction(
          action.type === 'setMode'
            ? {
                action: 'setMode',
                mode: action.payload.mode,
                activation: action.payload.source === 'toggle' ? 'toggle' : 'hold',
              }
            : ({ action: action.type, ...action.payload } as BindingCommand),
          input,
          action.type === 'setMode' ? action.payload.on : undefined,
        ),
      canvas: (input) => this.onInput(input),
      handles: {
        probe: (at) => {
          const rect = this.port.rect();
          return this.port.probeHandle?.([at[0] + rect.left, at[1] + rect.top]) ?? [];
        },
        begin: (claim, input) => this.port.beginHandle?.(claim, input),
        update: (input) => this.port.updateHandle?.(input),
        end: (input, cancel) => this.port.endHandle?.(input, cancel),
        cancel: () => this.port.cancelHandle?.() ?? false,
      },
    });
    this.port.onHandleCancelled?.(() => this.inputRouter.handleCancelled());
    this.port.onInput((input) => this.inputRouter.handle(input, performance.now()));
    this.stop = this.session.listen((event) => this.onSession(event));
    this.navigation = this.makeNavigation();
    this.trackingCamera = true;
    if (
      globalThis.ResizeObserver &&
      typeof HTMLElement !== 'undefined' &&
      element instanceof HTMLElement
    ) {
      this.layout = new ResizeObserver(() => this.fitWhileUntouched());
      this.layout.observe(element);
    }
  }

  private refreshReferenceCandidates(): void {
    if (!this.port.setReferenceCandidates) return;
    const size = referenceSize(this.bounds());
    this.port.setReferenceCandidates(
      this.referenceStore.list().flatMap((r): ReferenceGizmo[] => {
        const handle = this.referenceStore.snapshot().find((ref) => ref.name === r.name);
        if (!handle || !this.referenceVisibility.get(handle)) return [];
        return r.kind === 'axis'
          ? [{ name: r.name, kind: r.kind, origin: r.anchor, normal: r.direction, size }]
          : r.kind === 'plane'
            ? [{ name: r.name, kind: r.kind, origin: r.origin, normal: r.normal, size }]
            : [];
      }),
    );
  }

  private showReferenceGizmo(): void {
    const r = this.referenceStore.list().find((ref) => ref.name === this.activeReference);
    const reference = this.referenceStore.snapshot().find((ref) => ref.name === r?.name);
    this.port.setReferenceGizmos?.(
      r && reference && !this.referenceVisibility.get(reference)
        ? []
        : r?.kind === 'axis'
          ? [{ name: r.name, kind: r.kind, origin: r.anchor, normal: r.direction }]
          : r?.kind === 'plane'
            ? [{ name: r.name, kind: r.kind, origin: r.origin, normal: r.normal }]
            : [],
    );
  }

  /** The controls, run in TypeScript from the page's input. */
  private makeNavigation(): Navigation {
    return new PageNavigation({
      camera: this.camera,
      port: this.port,
      options: () => this.options,
      bounds: () => this.bounds(),
      beforePick: () => this.sendStyles(),
    });
  }

  // Options.

  /** Sets options; a bad option changes nothing. */
  set(options: ViewerConfiguration): this {
    this.check();
    const next = checkOptions(options, this.options, false);
    const bindingChange = options.bindings !== undefined;
    const prepared = bindingChange ? this.bindingState.prepare(options.bindings) : null;
    const before = this.options;
    if (
      bindingChange ||
      next.controls !== before.controls ||
      next.selectOnClick !== before.selectOnClick ||
      next.measure !== before.measure
    ) {
      this.inputRouter.cancelPending();
      this.endBox(false);
      this.navigation.stop();
    }
    this.options = next;
    if (prepared) {
      this.bindingTransaction = true;
      try {
        this.bindingState.install(prepared);
      } finally {
        this.bindingTransaction = false;
      }
    }
    this.modes.set('xraySelect', next.xraySelect, 'toggle');
    this.modes.set('inclusiveSelect', next.inclusiveSelect, 'toggle');
    if (next.theme !== before.theme) this.events.emit('themechange', { theme: this.themeName() });
    if (next.background !== before.background || next.theme !== before.theme) {
      this.port.setBackground(this.backgroundColor());
      this.port.setTheme(this.themeName());
    }
    if (next.measure !== before.measure) {
      this.port.setMeasure(next.measure);
    }
    if (next.assemblyTree !== before.assemblyTree)
      this.port.setAssemblyTree?.(next.assemblyTree, this.tree, this.previewTree);
    if (next.modelColours !== before.modelColours || next.theme !== before.theme) {
      for (const model of this.showing) this.restyle(model);
    }
    this.navigation.setControls(next);
    if (next.xraySelect !== before.xraySelect || next.inclusiveSelect !== before.inclusiveSelect) {
      this.port.refreshReferenceUi?.();
      if (this.boxDrag?.active) this.previewBox();
    }
    if (
      bindingChange ||
      next.selectOnClick !== before.selectOnClick ||
      next.controls !== before.controls ||
      next.ruler !== before.ruler ||
      next.rulerUnit !== before.rulerUnit ||
      next.grid !== before.grid ||
      next.upAxis !== before.upAxis
    ) {
      this.port.setViewerControls?.({ ...next, bindings: this.bindings.effectiveBindings });
    }
    if (next.viewCube !== before.viewCube) {
      this.port.setViewCube(next.viewCube, this.camera, this.cubeActions());
    }
    return this;
  }

  /** The options in effect. */
  get settings(): Readonly<ViewerOptions> {
    return this.options;
  }

  /** Adds a control hint. Change or remove it through the returned handle. */
  addHint(options: HintOptions): Hint {
    this.check();
    return this.port.addHint?.(options) ?? { set() {}, remove() {} };
  }

  // Models.

  /** Every model this viewer shows. */
  get models(): Model[] {
    return [...this.showing].map((name) => new Model(this, name));
  }

  /** The model of the page's own parts. */
  get shownModel(): Model {
    return new Model(this, SHOWN);
  }

  /** Shows a part under a name; the same name again replaces it, as a live edit. */
  async show(
    part: unknown,
    name: string,
    options: {
      model?: string;
      color?: ColorInput;
      group?: string;
      at?: Array<GolfLocation | number[]>;
    } = {},
  ): Promise<Model> {
    return this.showPart(part, name, options);
  }

  async replaceModel(
    model: string,
    owner: ModelOwnerToken,
    name: string,
    edited: unknown,
  ): Promise<void> {
    await this.showPart(edited, name, { model }, owner);
  }

  private async showPart(
    part: unknown,
    name: string,
    options: {
      model?: string;
      color?: ColorInput;
      group?: string;
      at?: Array<GolfLocation | number[]>;
    },
    expectedOwner?: ModelOwnerToken,
  ): Promise<Model> {
    this.check();
    if (expectedOwner) this.assertCurrentOwner(options.model ?? SHOWN, expectedOwner);
    if (typeof name !== 'string' || name === '') {
      throw invalid('name', 'needs a non-empty string');
    }
    const model = options.model ?? SHOWN;
    const color =
      options.color === undefined ? undefined : parseColor(options.color, 'color', this.colorNames);
    const saved = part instanceof Uint8Array ? undefined : snapshot(part as GolfPart);
    let sent = saved ?? part;
    try {
      let at: Array<GolfLocation | number[]> | undefined = options.at;
      if (this.session.mode === 'worker') {
        sent = await this.toBytes(sent);
        at = at?.map((l) => (Array.isArray(l) ? l : locationMatrix(l)));
      }
      if (expectedOwner) this.assertCurrentOwner(model, expectedOwner);
      if (color) {
        this.partColors.set(`${model}\u0000${name}`, color);
      }
      this.showing.add(model);
      await this.request(
        'show',
        {
          model,
          name,
          part: sent,
          options: { color, group: options.group, at },
        },
        expectedOwner && { model, owner: expectedOwner },
      );
      if (expectedOwner) this.assertCurrentOwner(model, expectedOwner);
      return new Model(this, model);
    } finally {
      saved?.free();
    }
  }

  /**
   * Shows `a` with `b` taken away, where both are drawn (their placements and their `position`
   * and `rotation` styles), as golf's Boolean `cut`: a part named `options.name` (`a-minus-b` by
   * default) of the model `options.model` (`comparison` by default). `a` and `b` stay as they are;
   * a page can hide them with a style. Needs golf parts: models from golf code, STEP or STL.
   */
  difference(
    a: Instance,
    b: Instance,
    options: { name?: string; model?: string } = {},
  ): Promise<Model> {
    return this.combine(
      'difference',
      a,
      b,
      options.model,
      options.name ?? `${a.name}-minus-${b.name}`,
    );
  }

  /** Shows what `a` and `b` share, where both are drawn, as golf's Boolean `intersect`. */
  intersection(
    a: Instance,
    b: Instance,
    options: { name?: string; model?: string } = {},
  ): Promise<Model> {
    return this.combine(
      'intersection',
      a,
      b,
      options.model,
      options.name ?? `${a.name}-and-${b.name}`,
    );
  }

  private async combine(
    op: 'difference' | 'intersection',
    a: Instance,
    b: Instance,
    model = 'comparison',
    name: string,
  ): Promise<Model> {
    this.check();
    if (!(a instanceof Instance) || !(b instanceof Instance)) {
      throw invalid(op, 'takes two instances');
    }
    const owners = [this.checkedInstance(a), this.checkedInstance(b)];
    const at = (i: Instance) => ({
      model: i.model.name,
      path: i.path,
      matrix: [...this.placement(i.model.name, i.path)],
    });
    // A model the Boolean makes is shown only if it is made.
    const had = this.showing.has(model);
    this.showing.add(model);
    try {
      await this.request('combine', { op, a: at(a), b: at(b), into: { model, name } }, owners);
    } catch (error) {
      if (!had && !this.session.models.has(model)) this.showing.delete(model);
      throw error;
    }
    return new Model(this, model);
  }

  /** Takes a part out of a model. */
  async remove(name: string, options: { model?: string } = {}): Promise<void> {
    this.check();
    await this.request('remove', { model: options.model ?? SHOWN, name });
  }

  /**
   * Loads a STEP, STL, OBJ or transfer file: a URL, bytes, or a `Blob`. A transfer file is drawn from
   * its meshes; by default the kernel then reads it in the background.
   */
  async load(source: string | URL | ArrayBuffer | Uint8Array | Blob): Promise<Model> {
    this.check();
    const { name, bytes } = await readSource(source);
    const stem = name.replace(/\.[^.]*$/, '') || 'model';
    let model = stem;
    for (let n = 2; this.session.models.has(model) || this.showing.has(model); n += 1) {
      model = `${stem}-${n}`;
    }
    if (isTransfer(bytes)) {
      const file = readTransfer(bytes);
      if (file.kind !== 'model') {
        throw invalid('load', `${name} is a change; give it to model.applyChange`);
      }
      this.showing.add(model);
      const { nodes, bodies, instances } = modelEvents(model, file.model);
      this.session.transfers.set(model, {
        name,
        bytes,
        changes: [],
        file: file.model,
        display: file.model.display,
        instances,
        colours: instanceColours(file.model, instances),
      });
      this.session.accept({ v: 1, kind: 'tree', payload: { model, nodes } });
      for (const body of bodies) {
        this.session.accept({ v: 1, kind: 'changes', payload: body });
        for (const message of body.warnings) {
          this.events.emit('warning', { message: `${model}: ${message}` });
        }
      }
      // The kernel reads the file now, in its worker, so the first measurement need not wait.
      if (this.options.preloadKernel)
        void this.sendTransfer(model).catch((error: Error) => {
          if (!this.disposed)
            this.events.emit('warning', {
              message: `${model}: the kernel could not read the file: ${error.message}`,
            });
        });
      return new Model(this, model, file.model.display ?? null);
    }
    if (isObj(name, bytes)) {
      if (!objReader) {
        throw new ViewerError(
          'CapabilityMissing',
          'OBJ files need the Three.js library, cinema.js',
        );
      }
      const { nodes, bodies } = objReader(model, bytes);
      this.showing.add(model);
      this.session.accept({ v: 1, kind: 'tree', payload: { model, nodes } });
      for (const body of bodies) {
        this.session.accept({ v: 1, kind: 'changes', payload: body });
      }
      this.fitWhileUntouched();
      return new Model(this, model);
    }
    this.showing.add(model);
    const result = await this.request<LoadResult>('load', { model, name, bytes });
    for (const message of result.warnings) {
      this.events.emit('warning', { message: `${model}: ${message}` });
    }
    if (typeof source === 'string' || source instanceof URL) {
      const sidecars = await fetchSidecars(String(source));
      this.featureLists.set(model, sidecars.features);
      for (const message of sidecars.warnings) {
        this.events.emit('warning', { message: `${model}: ${message}` });
      }
    }
    return new Model(this, model);
  }

  /** Runs a script (a URL, module text or a function) in the kernel. */
  async run(
    script: string | URL | ((golf: GolfModule, args: unknown) => unknown),
    options: { name?: string; args?: unknown; timeout?: number } = {},
  ): Promise<Script> {
    this.check();
    let text: string | undefined;
    let fn: string | undefined;
    let name = options.name;
    if (typeof script === 'function') {
      fn = script.toString();
      name ??= script.name || 'script';
    } else if (typeof script === 'string' && /\n|\bimport\b|\bexport\b/.test(script)) {
      text = script;
      name ??= 'script';
    } else {
      const url = new URL(String(script), globalThis.location?.href);
      const response = await fetch(url);
      if (!response.ok) {
        throw invalid('script', `${url} answered ${response.status}`);
      }
      text = await response.text();
      name ??= url.pathname.replace(/^.*\//, '').replace(/\.[^.]*$/, '') || 'script';
    }
    this.showing.add(name);
    const { exports } = await this.request<{ exports: string[] }>('run', {
      name,
      text,
      fn,
      args: options.args,
      timeout: options.timeout,
    });
    const model = new Model(this, name);
    const object: Record<string, unknown> = {
      model,
      remove: () => model.remove(),
    };
    for (const exportName of exports) {
      object[exportName] = (...args: unknown[]) => this.request('call', { name, exportName, args });
    }
    return object as Script;
  }

  /** Resolves a shown model's current incarnation once. */
  resolveOwner(model: Model | string): ModelOwnerToken {
    this.check();
    if (typeof model !== 'string' && !(model instanceof Model))
      throw invalid('model', 'needs a model or name');
    const name = typeof model === 'string' ? model : model.name;
    const owner = this.session.models.get(name)?.owner;
    if (!owner || !this.showing.has(name) || (model instanceof Model && ownerOf(model) !== owner))
      throw new ViewerError('NotFound', `model ${name} is not shown in this viewer`);
    return owner;
  }

  /** Shows a model that another viewer on the page shows. */
  add(model: Model): Model {
    this.check();
    if (!(model instanceof Model) || this.session.models.get(model.name)?.owner !== ownerOf(model))
      throw new ViewerError('NotFound', 'model is not in this session');
    this.showing.add(model.name);
    const state = this.session.models.get(model.name);
    for (const body of state?.bodies.keys() ?? []) {
      const change = this.session.wholeChange(model.name, body);
      if (change) {
        this.port.applyChanges(change);
        this.bodiesOf(model.name).add(body);
      }
    }
    this.placeAll(model.name);
    this.restyle(model.name);
    this.refreshParts();
    this.fitWhileUntouched();
    return new Model(this, model.name);
  }

  // Picking and measuring.

  /** Every hit under a pointer event, nearest first. */
  pickAt(event: { clientX: number; clientY: number }): ViewerHit[] {
    this.check();
    this.sendStyles();
    return this.port
      .pickAt(cameraState(this.camera), event.clientX, event.clientY)
      .map((hit) => this.viewerHit(hit));
  }

  private viewerHit(hit: Hit): ViewerHit {
    return {
      ...hit,
      point: new Vec3(...hit.point),
      normal: hit.normal && [...hit.normal],
    };
  }

  private copyHit(hit: ViewerHit): ViewerHit {
    return {
      ...hit,
      point: new Vec3(...hit.point),
      normal: hit.normal && [...hit.normal],
    };
  }

  /** Every hit along a ray, nearest first. */
  pickRay(origin: Vec3Input, direction: Vec3Input): ViewerHit[] {
    this.check();
    const o = toVec3(origin, 'origin').toArray();
    const d = toVec3(direction, 'direction').toArray();
    this.sendStyles();
    return this.port.pickRay(o, d).map((hit) => this.viewerHit(hit));
  }

  /** Where a point is on the page, in CSS pixels from the canvas's corner. */
  screenPosition(point: Vec3Input): { x: number; y: number; visible: boolean } {
    const p = toVec3(point, 'point').toArray();
    const state = cameraState(this.camera);
    const rect = this.port.rect();
    const { x, y, visible } = project(state, rect, p);
    return { x, y, visible };
  }

  /** golf's measurements of one selection or instance, or between two. */
  inspect(
    a: Instance | Selection,
    b?: Instance | Selection,
  ): Promise<{ values: Record<string, number>; report: InspectReport }> {
    this.check();
    const owners = [this.checkedInstance(a), ...(b ? [this.checkedInstance(b)] : [])];
    return this.request('inspect', { a: refOf(a), b: b && refOf(b) }, owners);
  }

  private checkedInstance(value: Instance | Selection): { model: string; owner: ModelOwnerToken } {
    if (!(value instanceof Instance) && !(value instanceof Selection))
      throw invalid('inspect', 'needs an instance or a selection');
    value.assertCurrent();
    const model = value instanceof Selection ? value.instance.model : value.model;
    this.assertCurrentOwner(model.name, model.tokenValue);
    return { model: model.name, owner: model.tokenValue };
  }

  /** Replaces a named overlay with shapes in model millimetres; null removes it. */
  setOverlay(name: string, shapes: readonly Shape[] | null): this {
    this.check();
    this.port.setOverlay(
      name,
      shapes?.map(
        (shape): Shape => ({
          ...shape,
          style: {
            ...shape.style,
            color: parseColor(shape.style.color, 'setOverlay color', CSS_COLORS),
            ...(shape.style.halo
              ? {
                  halo: {
                    ...shape.style.halo,
                    color: parseColor(shape.style.halo.color, 'setOverlay halo', CSS_COLORS),
                  },
                }
              : {}),
          },
        }),
      ) ?? null,
    );
    return this;
  }

  /** Adds a datum point: a dot at `position`, `diameter` CSS px across (8 by default). */
  addPoint(options: Omit<PointDatum, 'kind'>): Datum {
    return this.addDatum({ ...options, kind: 'point' });
  }

  /** Adds a datum line through two or more `points`, `width` CSS px wide, with optional arrows. */
  addLine(options: Omit<LineDatum, 'kind'>): Datum {
    return this.addDatum({ ...options, kind: 'line' });
  }

  /**
   * Adds a datum arc of `radius` about `centre`, turning `angle` degrees (360 by default) about
   * `normal`, from the direction of `start`.
   */
  addArc(options: Omit<ArcDatum, 'kind'>): Datum {
    return this.addDatum({ ...options, kind: 'arc' });
  }

  /** Adds a datum plane: a faint square `size` mm across (50 by default) at `origin`. */
  addPlane(options: Omit<PlaneDatum, 'kind'>): Datum {
    return this.addDatum({ ...options, kind: 'plane' });
  }

  /** Adds a datum mesh of triangles over `positions`. */
  addMesh(options: Omit<MeshDatum, 'kind'>): Datum {
    return this.addDatum({ ...options, kind: 'mesh' });
  }

  private addDatum(options: DatumOptions): Datum {
    this.check();
    return new Datum(
      {
        setOverlay: (name, shapes) => this.setOverlay(name, shapes),
        color: (value, where) => parseColor(value as ColorInput, where, CSS_COLORS),
      },
      options,
    );
  }

  /**
   * Adds a tour: steps, each with a view, a selection, styles, overlay shapes, a title and text.
   * `tour.go(0)` starts it.
   */
  addTour(steps: readonly TourStep[], options: TourOptions = {}): Tour {
    this.check();
    const tour = new Tour(
      {
        element: this.element,
        camera: this.camera,
        select: (targets) => this.select(targets),
        setOverlay: (name, shapes) => this.setOverlay(name, shapes),
        removed: (t) => this.tours.delete(t),
      },
      steps,
      options,
    );
    this.tours.add(tour);
    return tour;
  }

  /**
   * Animates the styles of `target` (an instance, node, model or selection) through `keyframes`,
   * each with `at` from 0 to 1, over `duration` ms, `repeat` times (`Infinity` to loop). Colours
   * must be `#rrggbb` here. Reduced motion shows the last keyframe at once. Gives `stop()`, which
   * leaves the styles where they are.
   */
  animate(
    target: Styled,
    keyframes: readonly Keyframe[],
    options: { duration: number; repeat?: number },
  ): { stop(): void } {
    this.check();
    const frames = checkKeyframes(keyframes);
    const duration = options?.duration;
    if (!(typeof duration === 'number' && duration > 0 && Number.isFinite(duration))) {
      throw invalid('animate.duration', 'needs ms above 0');
    }
    const repeat = options.repeat ?? 1;
    if (!(repeat >= 1)) throw invalid('animate.repeat', 'needs 1 or more, or Infinity');
    target.style({ ...sampleKeyframes(frames, 0), duration: 0 });
    let stopped = false;
    if (reducedMotion()) {
      target.style({ ...sampleKeyframes(frames, 1), duration: 0 });
      return { stop: () => {} };
    }
    let start: number | null = null;
    this.port.animate((now) => {
      if (stopped || this.disposed) return false;
      start ??= now;
      const runs = (now - start) / duration;
      const done = runs >= repeat;
      const t = done ? 1 : runs % 1;
      target.style({ ...sampleKeyframes(frames, t), duration: 0 });
      return !done;
    });
    return {
      stop: () => {
        stopped = true;
      },
    };
  }

  /** A note over the view, joined by a line to a model point, that follows the camera. */
  annotate(options: AnnotationOptions): Annotation {
    this.check();
    if (globalThis.getComputedStyle?.(this.element).position === 'static') {
      this.element.style.position = 'relative';
    }
    return new Annotation(
      {
        element: this.element,
        screenPosition: (point) => this.screenPosition(point as Vec3Input),
        onCamera: (listener) => this.on('camerachange', listener),
      },
      options,
    );
  }

  /** Draws every body's edges behind surfaces too, fainter, or stops. */
  setHiddenEdges(on: boolean): this {
    this.check();
    this.port.setHiddenEdges?.(on);
    return this;
  }

  /**
   * Cuts the view at the plane `[nx, ny, nz, d]`, keeping the side the normal points to, where
   * `n·p >= d`; `null` shows the models whole.
   */
  setSection(plane: readonly number[] | null): this {
    this.check();
    if (plane !== null) {
      const length = Math.hypot(plane[0], plane[1], plane[2]);
      if (plane.length !== 4 || !plane.every(Number.isFinite) || length === 0) {
        throw invalid('setSection', 'needs [nx, ny, nz, d] with a nonzero normal, or null');
      }
      this.viewerPlane = plane.map((v) => v / length);
    } else {
      this.viewerPlane = null;
    }
    this.sectionsChanged();
    return this;
  }

  /**
   * Adds a section: a plane that cuts the models it names (all by default), fills the cut of each
   * closed body with its cap colour, and can draw its plane. `setSection`'s plane cuts as well.
   */
  addSection(options: SectionOptions): Section {
    this.check();
    const section = new Section(this, options);
    this.sectionList.push(section);
    this.sectionsChanged();
    return section;
  }

  /** The sections `addSection` made, in order. */
  get sections(): Section[] {
    return [...this.sectionList];
  }

  /**
   * Selects models or nodes (every instance in them), instances, or faces, edges and vertices: in place
   * of the selection, or added to it with `{ add: true }`. `null` or `[]` clears it. A pick's hits
   * can be given as they are. Selected instances are outlined, and selected faces and edges drawn,
   * in the current group's colour, over their own styles; captures include it.
   */
  select(targets: Selectable | readonly Selectable[] | null, options: SelectOptions = {}): void {
    this.check();
    const list = targets === null ? [] : Array.isArray(targets) ? targets : [targets as Selectable];
    for (const target of list) {
      const wrapper = target instanceof Selection ? target.instance : target;
      const model =
        wrapper instanceof Model ? wrapper : wrapper instanceof Node ? wrapper.model : null;
      if (model) this.resolveOwner(model);
    }
    if (list.length === 0) {
      this.clearSelection();
      return;
    }
    this.selectInGroup(
      list,
      options.group ?? this.selectionGroup,
      options.add ? 'add' : 'replaceGroup',
      true,
    );
  }

  /** The group used by new selections. */
  get selectionGroup(): GroupColour {
    return this.currentGroup;
  }

  set selectionGroup(colour: GroupColour) {
    this.check();
    if (!GROUP_COLOURS.includes(colour)) throw invalid('group', 'must be orange, green or blue');
    if (this.currentGroup === colour) return;
    this.currentGroup = colour;
    if (this.boxDrag?.active) this.previewBox();
    if (this.hoveredFace) this.showHover({ ...this.hoveredFace, group: colour });
    this.events.emit('selectionchange', {
      selection: this.selection,
      groups: this.selectionGroups,
      group: colour,
    });
    this.port.refreshReferenceUi?.();
    this.referenceTool.refreshPreview();
    for (const model of new Set(this.selected.map((item) => item.model))) this.restyle(model);
  }

  /** The most recent group containing the item, preferring the current group. */
  selectionGroupOf(item: Selectable): GroupColour | undefined {
    const wrapper = item instanceof Selection ? item.instance : item;
    const model =
      wrapper instanceof Model ? wrapper : wrapper instanceof Node ? wrapper.model : null;
    if (model) this.resolveOwner(model);
    const items = selectionItems(item);
    const groups = items.map((target) => this.groupFor(target));
    return groups.includes(this.selectionGroup)
      ? this.selectionGroup
      : groups.find((colour) => colour !== undefined);
  }

  /** All groups, in colour order, including empty groups. */
  get selectionGroups(): readonly SelectionGroup[] {
    return GROUP_COLOURS.map((colour) => ({
      colour,
      selection: this.selected
        .filter((item) => item.group === colour)
        .flatMap((item) => this.selectionOf(item)),
    }));
  }

  /** What is selected: instances and nodes, and selections of faces, edges and vertices. */
  get selection(): SelectedObject[] {
    return this.selected.flatMap((item) => this.selectionOf(item));
  }

  private selectionOf(item: SelectionItem): Array<Model | Node | Instance | Selection> {
    if (!this.showing.has(item.model) && !this.session.models.has(item.model)) return [];
    if (item.path === '') return [new Model(this, item.model)];
    try {
      const node = new Model(this, item.model).node(item.path);
      if (!item.entity) return [node];
      if (!(node instanceof Instance)) return [];
      const kind = item.entity.startsWith('Face')
        ? 'faces'
        : item.entity.startsWith('Edge')
          ? 'edges'
          : item.entity.startsWith('Mark')
            ? 'marks'
            : 'vertices';
      return [node[kind](item.entity)];
    } catch {
      return [];
    }
  }

  private groupFor(
    item: Pick<SelectionItem, 'model' | 'path' | 'entity'>,
  ): GroupColour | undefined {
    const matches = this.selected.filter((selected) => sameItem(selected, item));
    return (
      matches.find((selected) => selected.group === this.selectionGroup)?.group ??
      matches.at(-1)?.group
    );
  }

  /** Pointer input replaces only its group; public select replaces every group. */
  private selectInGroup(
    targets: readonly Selectable[],
    group: GroupColour,
    mode: SelectionMode,
    all = false,
  ): void {
    if (!GROUP_COLOURS.includes(group))
      throw invalid('select.group', 'must be orange, green or blue');
    const items = targets.flatMap((target) => selectionItems(target));
    const next =
      mode === 'add' || mode === 'toggle'
        ? [...this.selected]
        : all
          ? []
          : this.selected.filter((item) => item.group !== group);
    for (const item of items) {
      const index = next.findIndex(
        (selected) => selected.group === group && sameItem(selected, item),
      );
      if (mode === 'toggle' && index !== -1) next.splice(index, 1);
      else if (index === -1) next.push({ ...item, group });
    }
    this.setSelection(next);
  }

  /** Clears the selection. */
  clearSelection(): void {
    this.check();
    this.setSelection([]);
  }

  private setSelection(next: SelectionItem[]): void {
    const same =
      next.length === this.selected.length &&
      next.every((i, k) => sameItem(i, this.selected[k]) && i.group === this.selected[k].group);
    if (same) return;
    const models = new Set([...this.selected, ...next].map((i) => i.model));
    this.selected = next;
    this.refreshSummary();
    for (const model of models) {
      if (this.session.models.has(model) || this.showing.has(model)) this.restyle(model);
    }
    const notify = () =>
      this.events.emit('selectionchange', {
        selection: this.selection,
        groups: this.selectionGroups,
        group: this.selectionGroup,
      });
    if (this.removalNotifications) this.removalNotifications.push(notify);
    else notify();
    this.port.refreshReferenceUi?.();
  }

  /** The group of a selected instance or one of its selected parents. */
  private outlineGroup(model: string, path: string): GroupColour | undefined {
    const matches = this.selected.filter(
      (i) =>
        !i.entity &&
        i.model === model &&
        (i.path === '' || i.path === path || path.startsWith(`${i.path}/`)),
    );
    return matches.find((i) => i.group === this.selectionGroup)?.group ?? matches.at(-1)?.group;
  }

  /** The faces or edges of the instance at `path` that are selected. */
  private selectedEntities(
    model: string,
    path: string,
    kind: 'Face' | 'Edge' | 'Vertex' | 'Mark',
  ): string[] {
    return this.selected.flatMap((i) =>
      i.model === model && i.path === path && i.entity?.startsWith(kind) ? [i.entity] : [],
    );
  }

  /** See `SectionHost.sectionsChanged`. */
  sectionsChanged(): void {
    this.refreshSummary();
    if (this.disposed) return;
    const draws = [
      ...(this.viewerPlane
        ? [
            {
              plane: this.viewerPlane,
              models: null,
              cap: null,
              keepEdges: false,
              show: false,
              outline: null,
            },
          ]
        : []),
      ...this.sectionList.map((s) => s.draw()),
    ];
    if (this.port.setSections) {
      this.port.setSections(draws);
      return;
    }
    // A drawing layer with one plane for every model: the first such plane, and a warning for the
    // rest. A lone union section, as a render request with one plane makes, cuts every model there;
    // two or more are not drawn, since one of their planes alone would cut away too much.
    const unions = draws.filter((d) => d.union);
    const whole = draws.find((d) => d.models === null) ?? (unions.length === 1 ? unions[0] : null);
    this.port.setSection(whole ? whole.plane : null);
    const lost =
      draws.length > 1 ||
      draws.some(
        (d) =>
          d.models !== null ||
          d.cap !== null ||
          d.show ||
          d.outline !== null ||
          d.sliceOnly ||
          d.ghost,
      );
    if (lost && !this.warnedSections) {
      this.warnedSections = true;
      this.events.emit('warning', {
        message: 'this drawing layer draws one section plane for every model, with no cap',
      });
    }
  }

  /** A section's handle moved its plane: `index` counts `setSection`'s plane first, if there is one. */
  private sectionMoved(index: number, plane: number[]): void {
    const section = this.sectionList[index - (this.viewerPlane ? 1 : 0)];
    if (!section) return;
    section.set({ plane });
    this.events.emit('sectionchange', { section });
  }

  /** See `SectionHost.dropSection`. */
  dropSection(section: Section): void {
    const index = this.sectionList.indexOf(section);
    if (index >= 0) this.sectionList.splice(index, 1);
    this.sectionsChanged();
  }

  /** A PNG of the view, without the view cube and other tools. */
  capture(options: CaptureOptions = {}): Promise<Blob> {
    this.check();
    const format = options.format ?? 'png';
    if (format !== 'png' && format !== 'webp') {
      throw invalid('capture.format', "needs 'png' or 'webp'");
    }
    if (options.quality !== undefined && !(options.quality >= 0 && options.quality <= 1)) {
      throw invalid('capture.quality', 'needs a number from 0 to 1');
    }
    if (
      options.views !== undefined &&
      (!Array.isArray(options.views) || options.views.length === 0 || options.views.length > 64)
    ) {
      throw invalid('capture.views', 'needs 1 to 64 cameras or view names');
    }
    if (
      options.columns !== undefined &&
      !(Number.isInteger(options.columns) && options.columns >= 1)
    ) {
      throw invalid('capture.columns', 'needs a whole number above 0');
    }
    return this.captureWith(options, format);
  }

  private async captureWith(options: CaptureOptions, format: 'png' | 'webp'): Promise<Blob> {
    // Styles for this picture only: the style table is put back as it was afterwards.
    const snapshot = options.style ? this.styles.snapshot() : null;
    try {
      for (const { target, style } of options.style ?? []) {
        target.style({ ...style, duration: 0 });
      }
      this.sendStyles();
      const base = {
        width: options.width,
        height: options.height,
        dpr: options.dpr,
        background: options.background,
        alpha: options.alpha,
      };
      const rect = this.port.rect();
      const aspect = (options.width ?? rect.width) / Math.max(1, options.height ?? rect.height);
      if (!options.views && format === 'png') {
        return await this.port.capture({
          ...base,
          camera: options.camera && this.captureCamera(options.camera, aspect),
        });
      }
      const cameras = (options.views ?? [options.camera ?? this.camera]).map((view) =>
        typeof view === 'string' ? this.viewCamera(view, aspect) : this.captureCamera(view, aspect),
      );
      const shots: Blob[] = [];
      for (const camera of cameras) {
        shots.push(await this.port.capture({ ...base, camera }));
      }
      return await contactSheet(shots, options.columns, format, options.quality);
    } finally {
      if (snapshot) {
        this.styles.restore(snapshot);
        for (const model of this.bodies.keys()) {
          this.restyle(model);
        }
        this.sendStyles();
      }
    }
  }

  /** Applies a detached camera's requested view and fit at the capture aspect, without changing it. */
  private captureCamera(camera: Camera, aspect: number): Camera {
    return camera.clone().attach({
      bounds: (target) => this.bounds(target),
      aspect: () => aspect,
      upAxis: () => this.options.upAxis,
      changed: () => {},
    });
  }

  /** A camera on a named view, fitted to everything shown for a picture of this aspect. */
  private viewCamera(name: ViewName, aspect: number): Camera {
    return this.camera
      .clone()
      .attach({
        bounds: (target) => this.bounds(target),
        aspect: () => aspect,
        upAxis: () => this.options.upAxis,
        changed: () => {},
      })
      .setView(name);
  }

  /** Links camera channels in both directions; all channels are linked by default. */
  link(other: Viewer, options: LinkOptions = {}): () => void {
    return link([this, other], options);
  }

  // Events.

  on<K extends ViewerEventName>(name: K, listener: (event: ViewerEventMap[K]) => void): () => void {
    this.check();
    return this.events.on(name, listener);
  }

  addEventListener<K extends ViewerEventName>(
    name: K,
    listener: (event: ViewerEventMap[K]) => void,
  ): void {
    this.check();
    this.events.add(name, listener);
  }

  removeEventListener<K extends ViewerEventName>(
    name: K,
    listener: (event: ViewerEventMap[K]) => void,
  ): void {
    this.events.remove(name, listener);
  }

  // Three.js and drawing.

  /**
   * Takes the home button's next step (DESIGN.md §8.1.3): the home orientation, then the model
   * centred, then the fitted zoom, keeping the rest of the view each time. Returns the step taken,
   * or `null` when the view is already home.
   */
  home(): HomeStep | null {
    this.check();
    return this.navigation.home();
  }

  /** The step the next `home()` takes; the cube's home button names it in its tooltip. */
  get homeStep(): HomeStep {
    return this.navigation.homeStep();
  }

  /**
   * The heights in mm the controls zoom within, as `{ min, max, quantization }`: `minHeight` and
   * `maxHeight`, narrowed so the model covers at least `zoomOutLimit` of the view and is never
   * nearer than float32 precision draws cleanly. `null` when nothing is shown.
   */
  get heightLimits(): { min: number; max: number; quantization: number } | null {
    return this.navigation.heightLimits();
  }

  /** Three.js's objects: unsupported and tied to its version. */
  get three(): Record<string, unknown> {
    this.check();
    const three = this.port.three();
    if (!this.warnedThree) {
      this.warnedThree = true;
      this.events.emit('warning', {
        message: 'viewer.three is unsupported and tied to the Three.js version',
      });
    }
    return three;
  }

  redraw(): void {
    this.check();
    this.port.redraw();
  }

  /** Removes the viewer. Later calls fail with `NotFound`. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.revision?.dispose();
    for (const tour of [...this.tours]) tour.remove();
    unlinkViewer(this);
    this.treeState.clear();
    this.disposed = true;
    this.endBox(false);
    this.summaryRegion.dispose();
    this.layout?.disconnect();
    globalThis
      .matchMedia?.('(prefers-color-scheme: dark)')
      .removeEventListener('change', this.onScheme);
    this.stop();
    this.inputRouter.dispose();
    this.bindingState.dispose();
    this.copyClaims.clear();
    this.navigation.dispose();
    this.stopReferences();
    this.referenceTool.dispose();
    this.stopReferenceUi();
    this.events.clear();
    try {
      this.referenceStore.clear();
    } finally {
      this.referenceVisibility.clear();
      this.port.dispose();
      endSession(this.session);
    }
  }

  // ModelHost: what the model objects use.

  boundsOf(target: Model | Node | Selection): Box | null {
    target.assertCurrent();
    return this.bounds(target);
  }

  ownerToken(model: string): ModelOwnerToken {
    return this.session.ownerFor(model);
  }

  assertCurrentOwner(model: string, owner: ModelOwnerToken): void {
    this.check();
    this.session.assertOwner(model, owner);
    if (!this.showing.has(model))
      throw new ViewerError('NotFound', `model ${model} is not shown in this viewer`);
  }

  private readonly placements = new WeakMap<TreeNodeData, number[]>();

  /** Current body-to-world matrix, including authored style offsets. */
  placement(model: string, path: string): readonly number[] {
    const node = this.nodes(model).find((node) => node.path === path);
    if (!node) throw invalid('placement', `unknown instance ${path}`);
    const style = this.styles.resolve({ model, path });
    return moved(
      this.placements.get(node) ?? node.partToWorld ?? node.location ?? IDENTITY,
      style.position,
      style.rotation,
      node.bodyToPart,
    );
  }

  /** Set absolute occurrence placements; called by Model.setPlacements. */
  setPlacements(
    model: string,
    paths: readonly string[],
    matrices: Float32Array | Float64Array,
  ): void {
    this.check();
    if (
      !Array.isArray(paths) ||
      !(matrices instanceof Float32Array || matrices instanceof Float64Array) ||
      matrices.length !== paths.length * 16
    )
      throw invalid('setPlacements', 'needs paths and exactly 16 typed-array values per path');
    const index = this.instanceIndex(model);
    const unique = new Set<string>();
    const nodes: TreeNodeData[] = [];
    for (let i = 0; i < paths.length; i++) {
      const path = paths[i];
      if (typeof path !== 'string')
        throw invalid('setPlacements', `paths[${i}] needs a string instance path`);
      const node = index.paths.get(path)?.find((node) => node.path === path);
      if (!node || unique.has(path))
        throw invalid('setPlacements', `unknown or repeated instance ${path}`);
      unique.add(path);
      checkPlacement(matrices, i * 16);
      nodes.push(node);
    }
    // Validate the whole batch before touching either styles or placements.
    if (!nodes.length) return;
    this.sendStyles();
    const bodies = new Map<string, { index: number; matrix: number[] }[]>();
    nodes.forEach((node, i) => {
      const matrix = Array.from(matrices.subarray(i * 16, i * 16 + 16));
      this.placements.set(node, matrix);
      const body = node.part as string;
      const rows = bodies.get(body) ?? [];
      rows.push({ index: (index.bodies.get(body) ?? []).indexOf(node), matrix });
      bodies.set(body, rows);
    });
    for (const [body, rows] of bodies) this.port.setPlacements(model, body, rows);
    this.boundsVersion++;
    if (this.boxDrag?.active) this.previewBox();
  }

  nodes(model: string): TreeNodeData[] {
    return this.session.models.get(model)?.nodes ?? [];
  }

  part(model: string, name: string): GolfPart | undefined {
    return this.session.host?.model(model)?.forkPart(name);
  }

  definitionName(model: string, part: GolfPart): string {
    const tree = this.session.host?.model(model);
    if (!tree)
      throw new ViewerError(
        'NotFound',
        'No candidate definitions. Pass the definition name as a string.',
      );
    return tree.nameOf(part);
  }

  location(model: string, path: string): GolfLocation | undefined {
    return this.session.host?.model(model)?.partLocation(path);
  }

  async toPage(model: string, name: string): Promise<GolfPart> {
    const bytes = await this.request<Uint8Array>('toStep', { model, name });
    const imported = (await pageGolf(kernelDir(this.options.assets?.kernelBaseUrl))).import_step(
      bytes,
    );
    if (!imported.num_parts()) {
      throw new ViewerError('NotFound', `${name} gave no part`);
    }
    return imported.fork_part(0);
  }

  features(model: string): Feature[] {
    return this.featureLists.get(model) ?? [];
  }

  info(model: string, path: string, ids: string[]): Promise<Record<string, number | string>> {
    return this.request('info', { model, path, ids });
  }

  /**
   * Removes a model from this viewer, and from the kernel when the kernel holds it. A transfer model
   * the kernel never read is only drawn here, so it goes without starting the kernel.
   */
  async removeModel(
    model: string,
    owner: ModelOwnerToken = this.session.ownerFor(model),
  ): Promise<void> {
    this.assertCurrentOwner(model, owner);
    const transfer = this.session.transfers.get(model);
    if (!transfer || transfer.read) await this.request('drop', { model }, { model, owner });
    this.session.remove(model, owner);
  }

  /** Sets several styles of one model and restyles it once. */
  applyStyles(
    model: string,
    entries: Array<{ path: string; entity?: string; options: Record<string, unknown> | null }>,
  ): void {
    for (const { path, entity, options } of entries) {
      this.styles.set(
        { model, path, entity },
        options === null ? null : readStyle(options, 'style', this.colorNames),
      );
    }
    if (entries.length) this.restyle(model);
  }

  /** Resolves a source occurrence's authored, page, file and default colour, not selection colour. */
  effectiveBaseColor(target: { model: string; path: string; entity?: string }): string {
    const node = this.nodes(target.model).find((n) => n.path === target.path);
    if (!this.showing.has(target.model) || !node)
      throw invalid('target', 'needs a shown model and node');
    const body = node.part ?? node.name;
    const file = this.options.modelColours
      ? this.session.transfers.get(target.model)?.colours.get(node.name)
      : undefined;
    const page =
      this.partColors.get(`${target.model}\u0000${node.name}`) ??
      this.partColors.get(`${target.model}\u0000${body}`);
    const own = this.styles.resolve({ model: target.model, path: target.path });
    const face = target.entity ? this.styles.resolve(target) : undefined;
    const fileFace =
      target.entity &&
      (file?.faces.get(target.entity) ??
        this.session.models.get(target.model)?.bodies.get(body)?.faces.get(target.entity)?.color);
    return face?.color || own.color || page || fileFace || file?.base || DEFAULT_PART_COLOR;
  }

  /** Replaces a named temporary appearance; null clears it. Authored styles and visibility remain unchanged. */
  setDisplayLayer(
    name: string,
    entries: readonly DisplayEntry[] | null,
    options: { capture?: boolean } = {},
  ): void {
    this.check();
    if (!name) throw invalid('display layer', 'needs a name');
    if (options.capture !== undefined && typeof options.capture !== 'boolean')
      throw invalid('display layer', 'capture must be a boolean');
    const rows: DisplayRow[] | null =
      entries?.map(({ target, style }) => {
        if (
          !(target instanceof Model || target instanceof Node) ||
          (target instanceof Model ? target.owner : target.model.owner) !== this
        )
          throw invalid('display layer', 'contains a foreign object');
        target.assertCurrent();
        if (
          [style.faceOpacity, style.edgeOpacity].some(
            (opacity) =>
              opacity !== undefined && (!Number.isFinite(opacity) || opacity < 0 || opacity > 1),
          )
        )
          throw invalid('display layer', 'opacity must be between 0 and 1');
        return {
          model: target instanceof Model ? target.name : target.model.name,
          path: target instanceof Node ? target.path : '',
          style: {
            ...style,
            ...(style.outline !== undefined
              ? { outline: parseColor(style.outline, 'display layer outline', this.colorNames) }
              : {}),
          },
        };
      }) ?? null;
    this.port.setDisplayLayer(name, rows, options.capture ?? true);
  }

  /** The region badges' state, retained when the revision control is replaced. */
  get revisionRegionState(): Readonly<RevisionRegions> {
    return { ...this.revisionRegions };
  }

  setRevisionRegion(region: keyof RevisionRegions, on: boolean): void {
    this.check();
    if (!(region in this.revisionRegions) || typeof on !== 'boolean')
      throw invalid('revision region', 'needs a region and a boolean');
    if (this.revisionRegions[region] === on) return;
    this.revisionRegions[region] = on;
    this.revisionControl?.setRegions(this.revisionRegions);
    this.revisionQueuePaint?.();
  }

  /** Replaces the viewer's revision control. `null` removes its masks and control. */
  revisions(options: null): null;
  revisions(options: RevisionOptions): RevisionController;
  revisions(options: RevisionOptions | null): RevisionController | null {
    this.check();
    if (options === null) {
      this.revision?.dispose();
      return null;
    }
    if (
      options.stops.length < 2 ||
      options.pairs.length !== options.stops.length - 1 ||
      !Number.isFinite(options.position ?? 0) ||
      new Set(options.stops.map((s) => s.key)).size !== options.stops.length ||
      options.stops.some((s) => !s.key || !s.label || !s.objects.length) ||
      options.pairs.some((p) => !['exact', 'mesh'].includes(p.method))
    )
      throw invalid('revisions', 'needs distinct stops, adjacent pairs and a finite position');
    const all = [
      ...options.stops.flatMap((s) => s.objects),
      ...options.pairs.flatMap((p) => [...p.common, ...p.removed, ...p.added]),
    ];
    const paths = new Map<RevisionObject, { model: string; path: string }>();
    for (const object of all) {
      if (
        !(object instanceof Model || object instanceof Node) ||
        (object instanceof Model ? object.owner : object.model.owner) !== this ||
        !this.showing.has(object instanceof Model ? object.name : object.model.name) ||
        (object instanceof Node &&
          !this.nodes(object.model.name).some((n) => n.path === object.path))
      )
        throw invalid('revisions', 'contains a foreign or stale object');
      object.assertCurrent();
      paths.set(object, {
        model: object instanceof Model ? object.name : object.model.name,
        path: object instanceof Node ? object.path : '',
      });
    }
    for (const stop of options.stops) {
      this.effectiveBaseColor(stop.base);
      const source = stop.objects.some((object) => {
        const at = paths.get(object);
        return (
          at?.model === stop.base.model &&
          (at.path === '' || stop.base.path === at.path || stop.base.path.startsWith(`${at.path}/`))
        );
      });
      if (!source)
        throw invalid('revisions', 'a stop base must be an occurrence of its source objects');
    }
    this.revision?.dispose();
    const models = new Set([...paths.values()].map((p) => p.model));
    this.revisionModels = models;
    // Fit the union while all original geometry is still visible, before any masks are applied.
    const boxes = options.stops.flatMap((s) =>
      s.objects.map((o) => o.bounds()).filter((b): b is Box => b !== null),
    );
    if (boxes.length)
      this.camera.fit({
        bounds: () => ({
          min: [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i]))) as [
            number,
            number,
            number,
          ],
          max: [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i]))) as [
            number,
            number,
            number,
          ],
        }),
      });
    let position = Math.max(
      0,
      Math.min(options.stops.length - 1, options.position ?? options.stops.length - 1),
    );
    let disposed = false;
    let queued = false;
    const suspended = new Set<string>();
    const controlHost = this.element.querySelector?.<HTMLElement>('.golf-viewer-ui');
    const control = controlHost
      ? new RevisionControl(
          controlHost,
          options,
          (at, commit) => controller.setPosition(at, { commit }),
          this.revisionRegions,
          (region, on) => {
            this.setRevisionRegion(region, on);
          },
        )
      : null;
    const paint = () => {
      if (disposed || this.disposed) return;
      this.setDisplayLayer(
        'revisions',
        revisionFrameEntries(
          options.stops,
          options.pairs,
          position,
          models,
          paths,
          this.revisionRegions,
          suspended.size > 0,
          (model, path) => this.instanceIndex(model).paths.get(path) ?? [],
          (model, path) => (path ? new Model(this, model).node(path) : new Model(this, model)),
          (base) => this.effectiveBaseColor(base),
        ),
      );
    };
    const queuePaint = () => {
      if (queued) return;
      queued = true;
      this.port.animate(() => {
        queued = false;
        paint();
        return false;
      });
    };
    this.revisionQueuePaint = queuePaint;
    this.revisionControl = control;
    const controller: RevisionController = {
      get state(): RevisionState {
        return revisionState(options.stops, position);
      },
      setPosition: (at, settings) => {
        if (disposed || this.disposed || !Number.isFinite(at))
          throw invalid('position', 'needs a finite number on an active slider');
        const next = Math.max(0, Math.min(options.stops.length - 1, at));
        if (next === position && !settings?.commit) return;
        position = next;
        control?.update(controller.state);
        queuePaint();
        this.events.emit('revisionschange', {
          state: controller.state,
          committed: settings?.commit ?? false,
        });
      },
      setSuspended: (reason, on) => {
        if (disposed || this.disposed || (reason !== 'playback' && reason !== 'presentation'))
          throw invalid(
            'suspension',
            'needs an active slider and a playback or presentation reason',
          );
        if (on) suspended.add(reason);
        else suspended.delete(reason);
        queuePaint();
      },
      dispose: () => {
        if (disposed) return;
        disposed = true;
        control?.dispose();
        if (this.revision === controller) {
          this.revisionQueuePaint = null;
          this.revisionControl = null;
        }
        if (!this.disposed) this.setDisplayLayer('revisions', null);
        this.revisionModels = new Set();
        if (this.revision === controller) this.revision = null;
      },
    };
    this.revision = controller;
    control?.update(controller.state);
    paint();
    return controller;
  }

  /**
   * Sends the styles of a model's instances to the drawing layer: of the bodies of the instances
   * at or under `paths`, or of every body. The restyles made in one task are sent together when
   * it ends, each body once, so styling instances one at a time costs as much as styling them
   * together.
   */
  restyle(
    model: string,
    duration = 0,
    paths?: string[],
    skipFit = false,
    refreshTree = true,
  ): void {
    if (this.refreshReferenceVisibility(model)) this.visibilityChanged(model, paths ?? ['']);
    this.boundsVersion += 1;
    if (!skipFit) this.fitWhileUntouched();
    if (refreshTree) this.queueTreeRefresh();
    let pending = this.pendingStyles.get(model);
    if (!pending) {
      pending = { bodies: new Set(), durations: new Map() };
      this.pendingStyles.set(model, pending);
      if (this.pendingStyles.size === 1) {
        queueMicrotask(() => this.sendStyles());
      }
    }
    const all = !paths || paths.includes('');
    if (all) {
      pending.bodies = 'all';
    }
    const index = this.instanceIndex(model);
    const instances = all
      ? (index.paths.get('') ?? [])
      : new Set(paths?.flatMap((path) => index.paths.get(path) ?? []));
    for (const n of instances) {
      if (n.part !== undefined) {
        if (pending.bodies !== 'all') {
          pending.bodies.add(n.part);
        }
        pending.durations.set(n.path, duration);
      }
    }
  }

  /**
   * Sends the restyles made since it last ran: when the task that made them ends, or before
   * anything that reads the drawing layer (picking, capture), so it sees them.
   */
  private sendStyles(): void {
    const pending = [...this.pendingStyles];
    this.pendingStyles.clear();
    if (this.disposed) {
      return;
    }
    for (const [model, { bodies, durations }] of pending) {
      this.sendModelStyles(model, bodies, durations);
    }
    if (pending.some(([model]) => model === this.hoveredFace?.model))
      this.showHover(this.hoveredFace, true);
    if (pending.length && this.boxDrag?.active) this.previewBox();
  }

  private sendModelStyles(
    model: string,
    which: Set<string> | 'all',
    durations: Map<string, number>,
  ): void {
    const bodies = [...this.bodiesOf(model)].filter((b) => which === 'all' || which.has(b));
    for (const body of bodies) {
      const instances = this.instancesOfBody(model, body);
      const rows = instances.map((node): InstanceStyle => {
        const file = this.options.modelColours
          ? this.session.transfers.get(model)?.colours.get(node.name)
          : undefined;
        const pageColor =
          this.partColors.get(`${model}\u0000${node.name}`) ??
          this.partColors.get(`${model}\u0000${body}`);
        const own = pageColor ?? file?.base ?? '';
        const faceColors = new Map(file?.faces);
        if (this.options.modelColours && !file) {
          for (const face of this.session.models.get(model)?.bodies.get(body)?.faces.values() ??
            []) {
            if (face.color) faceColors.set(face.id, face.color);
          }
        }
        const s = this.styles.resolve({ model, path: node.path });
        const selectedFaces = this.measureTool.on
          ? []
          : this.selectedEntities(model, node.path, 'Face');
        const faceIds = new Set([
          ...this.styles
            .entityTargetsAt(model, node.path)
            .filter((t) => t.entity?.startsWith('Face'))
            .map((t) => t.entity as string),
          ...selectedFaces,
          ...faceColors.keys(),
        ]);
        const faces = [...faceIds].map((id) => {
          const e = this.styles.resolve({ model, path: node.path, entity: id });
          return {
            id,
            style: {
              color: selectedFaces.includes(id)
                ? groupHex(this.groupFor({ model, path: node.path, entity: id }) ?? 'orange')
                : e.color || s.color || pageColor || faceColors.get(id) || own,
              opacity: e.opacity,
              visible: e.visible,
              surface: e.surface,
              side: e.side,
            },
          };
        });
        // Face boundaries and contours share a resolved curve style, but not the face fill.
        const groups = new Map<string, EdgeGroup>();
        const state = this.session.models.get(model)?.bodies.get(body);
        const faceEdges = new Map<string, { style: CurveStyle; selected: boolean }>();
        const contours: InstanceStyle['contours'] = [];
        const orderedFaceIds = [
          ...[...(state?.faces.keys() ?? [])].filter((id) => !selectedFaces.includes(id)),
          ...selectedFaces,
        ];
        for (const id of orderedFaceIds) {
          const face = state?.faces.get(id);
          if (!face) continue;
          const e = this.styles.resolve({ model, path: node.path, entity: id });
          const selected = selectedFaces.includes(id);
          if (!e.borderCurves && !selected) continue;
          const group = selected
            ? this.groupFor({ model, path: node.path, entity: id })
            : undefined;
          const style: CurveStyle = {
            color: group ? groupHex(group) : e.color || look.edge,
            width: group ? look.highlightWidth : e.strokeWidth,
            shape: e.curveShape,
            radius: e.tubeRadius,
          };
          contours.push({ id, style });
          for (const edgeId of face.edges ?? []) {
            const prior = faceEdges.get(edgeId);
            if (
              !prior ||
              (selected &&
                (!prior.selected ||
                  group === this.selectionGroup ||
                  prior.style.color !== groupHex(this.selectionGroup)))
            ) {
              faceEdges.set(edgeId, { style, selected });
            }
          }
        }
        const free = new Set([
          ...[...(state?.edges.values() ?? [])].filter((edge) => edge.free).map((edge) => edge.id),
          ...(state?.points ?? []).map((point) => point.id),
        ]);
        const selected = new Set([
          ...(this.measureTool.on ? [] : this.selectedEntities(model, node.path, 'Edge')),
          ...(this.measureTool.on ? [] : this.selectedEntities(model, node.path, 'Mark')),
          ...(this.measureTool.on ? [] : this.selectedEntities(model, node.path, 'Vertex')),
        ]);
        const styled = this.styles.entityTargetsAt(model, node.path).flatMap((t) => t.entity ?? []);
        const mixed = state?.faces.size && (s.color || own) ? free : [];
        for (const id of new Set([...styled, ...selected, ...mixed, ...faceEdges.keys()])) {
          if (!id.startsWith('Edge') && !id.startsWith('Mark') && !free.has(id)) continue;
          const e = this.styles.resolve({ model, path: node.path, entity: id });
          const colour = this.measureTool.on
            ? undefined
            : this.groupFor({ model, path: node.path, entity: id });
          const boundary = faceEdges.get(id)?.style;
          const direct = this.styles.own({ model, path: node.path, entity: id });
          const color = colour
            ? groupHex(colour)
            : direct.color || boundary?.color || e.color || (free.has(id) && own) || look.edge;
          const width = colour
            ? look.highlightWidth
            : (direct.strokeWidth ?? boundary?.width ?? e.strokeWidth);
          const shape = direct.curveShape ?? boundary?.shape ?? e.curveShape;
          const radius = direct.tubeRadius ?? boundary?.radius ?? e.tubeRadius;
          const key = `${color} ${width} ${shape} ${radius ?? ''}`;
          const group = groups.get(key) ?? {
            ids: [],
            color,
            width,
            ...(shape !== 'line' ? { shape } : {}),
            ...(radius !== undefined ? { radius } : {}),
          };
          group.ids.push(id);
          groups.set(key, group);
        }
        return {
          path: node.path,
          matrix: this.placements.get(node) ?? node.partToWorld ?? node.location ?? IDENTITY,
          bodyToPart: node.bodyToPart,
          pickable: s.pickable && s.visible,
          face: {
            color: s.color || own,
            opacity: s.opacity,
            visible: s.visible,
            surface: s.surface,
            side: s.side,
          },
          edge: {
            strokeWidth: s.strokeWidth,
            opacity: s.opacity,
            visible: s.visible,
            showThrough: s.showThrough,
            color:
              state?.faces.size === 0
                ? s.color || own || look.edge
                : s.opacity < 1 && this.themeName() === 'dark'
                  ? '#bdc8d8'
                  : look.edge,
          },
          offset: { position: s.position, rotation: s.rotation },
          duration: durations.get(node.path) ?? 0,
          faces,
          contours,
          edges: [...groups.values()],
          selectedOutline: !this.measureTool.on && !!this.outlineGroup(model, node.path),
          render: {
            blendMode: s.blendMode,
            depthMode: s.depthMode,
            side: s.side,
            computedMaterial: s.computedMaterial,
            outline:
              !this.measureTool.on && this.outlineGroup(model, node.path)
                ? groupHex(this.outlineGroup(model, node.path) as GroupColour)
                : s.outline === 'none'
                  ? null
                  : s.outline,
            outlineDepth: s.outlineDepth,
            thickness: s.thickness,
            thicknessColors: s.computedMaterialColors,
          },
        };
      });
      this.port.setStyles(model, body, rows);
    }
  }

  // The rest is private.

  private treeOutlineColor(strength: number): string {
    const base = this.backgroundColor();
    const primary = this.themeName() === 'dark' ? '#8a91ff' : '#1b1fe6';
    return `#${[1, 3, 5]
      .map((i) =>
        Math.round(
          parseInt(base.slice(i, i + 2), 16) * (1 - strength) +
            parseInt(primary.slice(i, i + 2), 16) * strength,
        )
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  }

  /** The background: the option, or the theme's when the option is empty. */
  private backgroundColor(): string {
    if (this.options.background) {
      return parseColor(this.options.background, 'background', this.colorNames);
    }
    return this.themeName() === 'dark' ? '#181a20' : '#f2efe9';
  }

  /** The theme in effect: the option, or for `auto` the page's colour scheme, then the system's. */
  themeName(): 'light' | 'dark' {
    if (this.options.theme !== 'auto') {
      return this.options.theme;
    }
    const parent = this.element?.parentElement;
    const scheme =
      parent && 'getComputedStyle' in globalThis ? getComputedStyle(parent).colorScheme : '';
    if (scheme === 'light' || scheme === 'dark') {
      return scheme;
    }
    return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches === true
      ? 'dark'
      : 'light';
  }

  /** @internal Rejects a disposed viewer before it joins a link group. */
  assertActive(): void {
    this.check();
  }

  private check(): void {
    if (this.disposed) {
      throw new ViewerError('NotFound', 'the viewer was disposed');
    }
  }

  drawnFaces(model: string, part: string): ReadonlyMap<string, Float32Array> {
    const faces = this.session.models.get(model)?.bodies.get(part)?.faces;
    return new Map([...(faces ?? new Map())].map(([id, face]) => [id, face.positions]));
  }

  /** See `ModelOwner.drawnEdgeIds`. */
  drawnEdgeIds(model: string, part: string): string[] {
    return [...(this.session.models.get(model)?.bodies.get(part)?.edges.keys() ?? [])];
  }

  /** See `Model.applyChange`. */
  async applyChange(
    model: string,
    source: string | URL | ArrayBuffer | Uint8Array | Blob,
    owner: ModelOwnerToken = this.session.ownerFor(model),
  ): Promise<void> {
    this.assertCurrentOwner(model, owner);
    const entry = this.session.transfers.get(model);
    if (!entry) {
      throw invalid('applyChange', `model ${model} was not loaded from a transfer file`);
    }
    const { bytes } = await readSource(source);
    const file = readTransfer(bytes);
    if (file.kind !== 'change') {
      throw invalid('applyChange', 'the file is a whole model, not a change');
    }
    this.assertCurrentOwner(model, owner);
    const before = entry.file;
    const next = replayOwned(before, file.change);
    const update = modelEvents(model, next);
    const previous = new Map(
      entry.instances.map((use, i) => [
        use.leaf ?? String(i),
        {
          name: use.name,
          geometry: this.nodes(model).find((node) => node.path === use.path)?.part,
          body: entry.file.bodies[use.body],
        },
      ]),
    );
    const renames = new Map<string, string>();
    const geometryNames = new Map<string, string>();
    const retained = new Map<string, TransferModel['bodies'][number]>();
    for (const [i, use] of update.instances.entries()) {
      const old = previous.get(use.leaf ?? String(i));
      if (!old) continue;
      renames.set(old.name, use.name);
      const geometry = update.nodes.find((node) => node.path === use.path)?.part;
      if (old.geometry && geometry && !geometryNames.has(old.geometry) && !retained.has(geometry)) {
        geometryNames.set(old.geometry, geometry);
        retained.set(geometry, old.body);
      }
    }
    if (entry.display) {
      for (const style of entry.display.parts) style.name = renames.get(style.name) ?? style.name;
      entry.display.frame = entry.display.frame.map((name) => renames.get(name) ?? name);
    }
    entry.file = next;
    entry.instances = update.instances;
    entry.colours = instanceColours(next, update.instances);
    entry.changes.push(bytes);
    const revision = this.session.models.get(model)?.revision;
    this.session.transferProofs.set(model, {
      successor: faceSuccessors(before, next, file.change),
    });
    let failure: unknown;
    try {
      try {
        this.session.renameInstances(model, geometryNames, update.nodes);
      } catch (error) {
        failure ??= error;
      }
      const bodyRows = new Map(update.instances.map((use) => [use.name, next.bodies[use.body]]));
      for (const event of update.bodies) {
        const old = retained.get(event.body);
        const current = bodyRows.get(event.body);
        if (old && current) {
          const oldFaces = new Map(old.faces?.map((f) => [idText('Face', f.id), f.mesh]));
          const newFaces = new Map(current.faces?.map((f) => [idText('Face', f.id), f.mesh]));
          const lines = (body: TransferModel['bodies'][number]) =>
            new Map<string, unknown>([
              ...(body.edges ?? []).map((e): [string, unknown] => [idText('Edge', e.id), e.line]),
              ...markLines(body.marks ?? [], body.faces ?? []).map((m): [string, unknown] => [
                m.id,
                m.points,
              ]),
            ]);
          const oldEdges = lines(old);
          const newEdges = lines(current);
          event.whole = false;
          event.faces = event.faces.filter((f) => oldFaces.get(f.id) !== newFaces.get(f.id));
          event.edges = event.edges.filter((e) => oldEdges.get(e.id) !== newEdges.get(e.id));
          event.removedFaces = [...oldFaces.keys()].filter((id) => !newFaces.has(id));
          event.removedEdges = [...oldEdges.keys()].filter((id) => !newEdges.has(id));
          if (
            !event.faces.length &&
            !event.edges.length &&
            !event.removedFaces.length &&
            !event.removedEdges.length &&
            old.closed === current.closed &&
            old.vertices?.length === current.vertices?.length &&
            old.vertices?.every((v, j) => {
              const after = current.vertices?.[j];
              return (
                after &&
                v.point === after.point &&
                idText('Vertex', v.id) === idText('Vertex', after.id)
              );
            })
          )
            continue;
        }
        try {
          this.session.accept({ v: 1, kind: 'changes', payload: event });
        } catch (error) {
          failure ??= error;
        }
      }
      if (this.session.models.get(model)?.revision === revision) {
        try {
          this.session.commitTransfer(model);
        } catch (error) {
          failure ??= error;
        }
      }
    } finally {
      this.session.transferProofs.delete(model);
    }
    if (entry.read) void this.sendTransfer(model).catch(() => undefined);
    if (failure) throw failure;
  }

  /** Sends the file and its changes, in order, to the kernel. */
  private sendTransfer(model: string): Promise<void> {
    const entry = this.session.transfers.get(model);
    if (!entry) return Promise.resolve();
    const { name, bytes } = entry;
    const after = entry.read?.catch(() => undefined) ?? Promise.resolve();
    const read = after.then(async () => {
      const done = this.session.expectTransferTree(model);
      try {
        await this.session.client.request<LoadResult>('load', {
          model,
          name,
          bytes,
          changes: [...entry.changes],
        });
      } finally {
        done();
      }
    });
    entry.read = read;
    // A read that failed is sent again at the next request.
    read.catch(() => {
      if (entry.read === read) entry.read = undefined;
    });
    return read;
  }

  private async request<T>(
    kind: RequestKind,
    payload: unknown,
    expected?:
      | { model: string; owner: ModelOwnerToken }
      | readonly { model: string; owner: ModelOwnerToken }[],
  ): Promise<T> {
    this.check();
    // Every transfer file is read before a request, so the request finds its model.
    await Promise.all(
      [...this.session.transfers.keys()].map(
        (m) => this.session.transfers.get(m)?.read ?? this.sendTransfer(m),
      ),
    );
    for (const { model, owner } of expected
      ? Array.isArray(expected)
        ? expected
        : [expected]
      : [])
      this.assertCurrentOwner(model, owner);
    const reference = (ref: { model: string; path: string; matrix?: number[] }) => {
      const file = this.session.transfers.get(ref.model);
      const matrix = ref.matrix ?? [...this.placement(ref.model, ref.path)];
      if (!file) return { ...ref, matrix };
      const index = file.instances.findIndex((use) => use.path === ref.path);
      if (index < 0) throw invalid('instance', `unknown transfer occurrence ${ref.path}`);
      return {
        ...ref,
        path: `/${index}`,
        matrix: product(matrix, inversePlacement(file.instances[index].location)),
      };
    };
    if (kind === 'inspect' || kind === 'combine') {
      const data = payload as {
        a: Parameters<typeof reference>[0];
        b?: Parameters<typeof reference>[0];
      };
      payload = { ...data, a: reference(data.a), ...(data.b ? { b: reference(data.b) } : {}) };
    } else if (kind === 'inspectFaces') {
      const data = payload as { faces: Parameters<typeof reference>[0][] };
      payload = { ...data, faces: data.faces.map(reference) };
    } else if (kind === 'info') {
      payload = reference(payload as Parameters<typeof reference>[0]);
    }
    const result = await this.session.client.request<T>(kind, payload);
    if (this.kernelLost) {
      this.kernelLost = false;
      this.events.emit('kernelchange', { recovered: true });
    }
    return result;
  }

  /** A part as STEP bytes, for a kernel in a worker. */
  private async toBytes(part: unknown): Promise<Uint8Array> {
    if (part instanceof Uint8Array) {
      return part;
    }
    const golf = await pageGolf(kernelDir(this.options.assets?.kernelBaseUrl));
    const list = new golf.PartList();
    list.push(part as GolfPart);
    return golf.export_step(list);
  }

  private bodiesOf(model: string): Set<string> {
    let set = this.bodies.get(model);
    if (!set) {
      set = new Set();
      this.bodies.set(model, set);
    }
    return set;
  }

  private instancesOfBody(model: string, body: string): TreeNodeData[] {
    return this.instanceIndex(model).bodies.get(body) ?? [];
  }

  private instanceIndex(model: string) {
    const nodes = this.nodes(model);
    let index = this.instanceIndices.get(nodes);
    if (!index) {
      index = {
        bodies: new Map<string, TreeNodeData[]>(),
        paths: new Map<string, TreeNodeData[]>(),
      };
      for (const node of nodes) {
        if (node.kind !== 'instance' || node.part === undefined) continue;
        const body = index.bodies.get(node.part) ?? [];
        body.push(node);
        index.bodies.set(node.part, body);
        let path = node.path;
        for (;;) {
          const under = index.paths.get(path) ?? [];
          under.push(node);
          index.paths.set(path, under);
          if (path === '') break;
          path = path.slice(0, Math.max(0, path.lastIndexOf('/')));
        }
      }
      this.instanceIndices.set(nodes, index);
    }
    return index;
  }

  private placeAll(model: string): void {
    const used = new Set(this.nodes(model).map((n) => n.part));
    for (const body of [...this.bodiesOf(model)]) {
      if (!used.has(body)) {
        this.port.removeBody(model, body);
        this.bodiesOf(model).delete(body);
      }
    }
  }

  /** What the viewer shows, in sentences, as its hidden summary for screen readers says it. */
  get summary(): string {
    return summarise(this.summaryInput()).join(' ');
  }

  private summaryInput() {
    return {
      models: [...this.showing].map((model) => ({
        name: model,
        parts: this.nodes(model)
          .filter((node) => node.kind === 'instance')
          .map((node) => node.name),
      })),
      sections: this.sectionList.length + (this.viewerPlane ? 1 : 0),
      selected: this.selection.map((s) =>
        s instanceof Selection ? `${s.ids.length} of ${s.instance.name}` : s.name,
      ),
    };
  }

  /** Writes the summary again when the task that changed what it says ends. */
  private refreshSummary(): void {
    if (this.summaryQueued) return;
    this.summaryQueued = true;
    queueMicrotask(() => {
      this.summaryQueued = false;
      if (!this.disposed) this.summaryRegion.write(summarise(this.summaryInput()));
    });
  }

  private refreshParts(): void {
    this.refreshSummary();
    this.queueTreeRefresh();
  }

  private forget(model: string): void {
    for (const body of this.bodiesOf(model)) {
      this.port.removeBody(model, body);
    }
    this.bodies.delete(model);
    this.port.dropDisplayLayerRows(model);
    this.showing.delete(model);
    this.treeState.remove(model);
    if (this.revisionModels.has(model)) this.revision?.dispose();
    this.setSelection(this.selected.filter((item) => item.model !== model));
    this.fitWhileUntouched();
    this.refreshParts();
    this.styles.drop(model);
    this.featureLists.delete(model);
  }

  private onSession(event: SessionEvent): void {
    this.boundsVersion += 1;
    if (event.kind === 'commit') {
      if (this.showing.has(event.model)) {
        if (event.commit.kind === 'remove' && event.phase === 'reconcile') {
          this.removalNotifications = [];
          try {
            this.referenceStore.removeOwner(event.commit.owner);
          } finally {
            this.forget(event.model);
          }
        } else if (event.commit.kind !== 'remove')
          this.referenceStore.reconcileOwner(
            event.commit.owner,
            this.session.transferProofs.get(event.model),
            event.commit.revision,
          );
      }
      if (event.commit.kind === 'remove' && event.phase === 'notify') {
        const notifications = this.removalNotifications;
        this.removalNotifications = null;
        let failure: unknown;
        for (const notify of notifications ?? []) {
          try {
            notify();
          } catch (error) {
            failure ??= error;
          }
        }
        if (notifications) {
          try {
            this.events.emit('change', { model: new Model(this, event.model) });
          } catch (error) {
            failure ??= error;
          }
        }
        if (failure) throw failure;
      }
      return;
    }
    if (event.kind === 'lost') {
      this.kernelLost = true;
      for (const model of event.models) {
        if (this.showing.has(model) && !this.session.models.has(model)) {
          this.forget(model);
        }
      }
      this.events.emit('error', {
        message: 'the kernel stopped; saved transfer models reload at the next request',
      });
      return;
    }
    if (!this.showing.has(event.model)) {
      return;
    }
    if (event.kind === 'tree') {
      if (event.paths) {
        const paths = event.paths;
        this.styles.remapPaths(event.model, paths);
        this.setSelection(
          this.selected.flatMap((item) => {
            if (item.model !== event.model) return [item];
            return paths(item.path).map((path) => ({ ...item, path }));
          }),
        );
      }
      this.pruneSelection(event.model);
      this.treeState.remap(event.model, event.paths);
      this.placeAll(event.model);
      this.restyle(event.model);
      this.refreshParts();
      this.fitWhileUntouched();
      if (event.existed) {
        this.events.emit('change', { model: new Model(this, event.model) });
      }
      return;
    }
    const { changes, gone } = event;
    this.port.applyChanges(changes);
    this.bodiesOf(event.model).add(changes.body);
    this.dropGoneStyles(event.model, changes.body, gone);
    this.pruneSelection(event.model);
    this.restyle(event.model);
    this.fitWhileUntouched();
  }

  /** Face styles on faces a live edit removed are dropped, each with a warning. */
  private dropGoneStyles(model: string, body: string, gone: string[]): void {
    if (gone.length === 0) {
      return;
    }
    const paths = new Set(this.instancesOfBody(model, body).map((n) => n.path));
    const lost = new Set(gone);
    for (const target of this.styles.entityTargets(model)) {
      if (paths.has(target.path) && target.entity && lost.has(target.entity)) {
        this.styles.set(target, null);
        this.events.emit('warning', {
          message: `${model} ${target.path} ${target.entity}: the face is gone after an edit, so its style was removed`,
        });
      }
    }
  }

  /**
   * Drops from the selection what a change to `model` took away: instances under paths its tree no
   * longer has, and faces and edges their instance no longer draws.
   */
  private pruneSelection(model: string): void {
    const nodes = new Map(this.nodes(model).map((n) => [n.path, n]));
    const kept = this.selected.filter((i) => {
      if (i.model !== model || i.path === '') return true;
      const node = nodes.get(i.path);
      if (!node) return false;
      if (!i.entity || node.part === undefined) return true;
      if (i.entity.startsWith('Face')) return this.drawnFaces(model, node.part).has(i.entity);
      if (i.entity.startsWith('Edge'))
        return this.drawnEdgeIds(model, node.part).includes(i.entity);
      if (i.entity.startsWith('Vertex')) {
        const body = this.session.models.get(model)?.bodies.get(node.part);
        const id = i.entity;
        return Boolean(
          body?.points?.some((point) => point.id === id) ||
            (body && [...body.edges.values()].some((edge) => edge.vertices.includes(id))),
        );
      }
      return true;
    });
    if (kept.length !== this.selected.length) this.setSelection(kept);
  }

  /** True while an automatic fit is being sent to linked viewers. */
  get isAutomaticFit(): boolean {
    return this.automaticFit;
  }

  /** Apply a linked camera without treating another viewer's automatic fit as an explicit move. */
  receiveLinkedCamera(apply: () => void, automatic: boolean): void {
    const previous = this.automaticFit;
    if (automatic) this.automaticFit = true;
    try {
      apply();
    } finally {
      this.automaticFit = previous;
    }
  }

  private fitWhileUntouched(): void {
    if (this.cameraMoved || this.revision) return;
    const box = this.bounds();
    const rect = this.port.rect();
    if (!box || rect.width <= 0 || rect.height <= 0) return;
    const aspect = rect.width / rect.height;
    const kept = this.fitBox;
    if (
      this.fitAspect === aspect &&
      kept &&
      [0, 1, 2].every((i) => kept.min[i] === box.min[i] && kept.max[i] === box.max[i])
    )
      return;
    this.fitBox = box;
    this.fitAspect = aspect;
    this.automaticFit = true;
    try {
      this.camera.fit();
    } finally {
      this.automaticFit = false;
    }
  }

  /** Register a page action; only a handler returning true claims the keyboard event. */
  onAction(name: 'copySelection', handler: () => boolean): () => void {
    this.check();
    if (name !== 'copySelection') throw invalid('action', 'unknown action');
    this.copyClaims.add(handler);
    return () => {
      this.copyClaims.delete(handler);
    };
  }

  /** Route a page-level copy key when focus is outside the canvas. */
  dispatchCopy(input: Extract<PortInput, { type: 'keydown' }>): boolean {
    return this.inputRouter.copy(input).consumed;
  }

  private boundAction(command: BindingCommand, input: PortInput, modeOn?: boolean): InputResult {
    if (command.action === 'pick' && input.type === 'click') {
      this.events.emit('pick', { hits: this.pickAt(input) });
      return { consumed: true };
    }
    if (command.action === 'hoverFace') {
      if (input.type === 'pointerleave') this.showHover(null);
      else if (input.type === 'pointermove') this.hoverMove(input);
      return { consumed: true };
    }
    if (
      input.type === 'click' &&
      (command.action === 'placeReference' || command.action === 'selectFace')
    ) {
      // A reference gizmo takes the click before either placement or face selection.
      const name = this.port.pickReference(cameraState(this.camera), input.clientX, input.clientY);
      if (name) {
        this.activeReference = name;
        this.showReferenceGizmo();
        return { consumed: true };
      }
      this.activeReference = null;
      this.showReferenceGizmo();
      if (command.action === 'placeReference' && this.referenceTool.on) {
        this.updateModes(input);
        return {
          consumed: this.selectionAction({
            type: 'placeReference',
            payload: {
              at: [input.clientX, input.clientY],
              modes: this.modes.referenceModes(),
              group: this.selectionGroup,
            },
          }),
        };
      }
      if (command.action === 'selectFace' && this.options.selectOnClick) {
        return {
          consumed: this.selectionAction({
            type: 'selectFace',
            payload: {
              at: [input.clientX, input.clientY],
              mode: command.mode ?? 'replaceGroup',
              group: this.selectionGroup,
            },
          }),
        };
      }
    }
    if (
      command.action === 'selectBox' &&
      this.boxDrag &&
      !this.boxDrag.active &&
      input.type === 'pointerdown' &&
      input.device === 'touch'
    ) {
      this.boxDrag.active = true;
      this.updateModes(input);
      this.port.setSelectionBox(this.screenBox(this.boxDrag));
      this.previewBox();
      return { consumed: true };
    }
    if (command.action === 'selectBox' && this.boxDrag?.active) {
      this.updateModes(input);
      const box = this.boxDrag;
      const mode = command.mode ?? 'replaceGroup';
      box.add = mode === 'add';
      this.selectionAction({
        type: 'selectBox',
        payload: {
          step: input.type === 'pointerup' ? 'end' : 'update',
          ids: [box.id],
          start: box.start,
          previous: box.start,
          at: box.end,
          mode,
          group: this.selectionGroup,
          modes: this.modes.boxModes(),
        },
      });
      return { consumed: input.type === 'pointerup' };
    }
    if (command.action === 'setMode') {
      if (
        command.activation === 'toggle' &&
        (input.type === 'keydown' ||
          input.type === 'pointerdown' ||
          input.type === 'pointerup' ||
          input.type === 'click')
      ) {
        const on = modeOn ?? !this.modes.toggled(command.mode);
        if (command.mode === 'xraySelect' || command.mode === 'inclusiveSelect')
          this.set({ [command.mode]: on });
        else this.modes.set(command.mode, on, 'toggle');
        this.referenceTool.refreshPreview();
        if (this.boxDrag?.active) this.previewBox();
        return { consumed: true };
      }
      return { consumed: false };
    }
    if (command.action === 'toggleTool') {
      if (input.type !== 'keydown') return { consumed: false };
      if (command.tool === 'reference') this.referenceTool.on = !this.referenceTool.on;
      else this.port.setMeasureActive?.(!this.measureTool.on);
      return { consumed: true };
    }
    if (command.action === 'copySelection') {
      for (const claim of this.copyClaims) if (claim()) return { consumed: true };
      return { consumed: false };
    }
    if (input.type !== 'keydown') return { consumed: false };
    if (command.action === 'setGroup') {
      this.selectionGroup = command.group;
      return { consumed: true };
    }
    if (command.action === 'clearMeasure')
      return { consumed: this.port.cancelMeasure?.() ?? false };
    if (command.action === 'cancel') return this.onInput(input);
    if (!this.options.controls) return { consumed: false };
    const now = performance.now();
    switch (command.action) {
      case 'turn':
        this.navigation.action(
          { type: 'turn', payload: { yaw: command.yaw, pitch: command.pitch } },
          now,
        );
        break;
      case 'panStep':
        this.navigation.action({ type: 'panStep', payload: { x: command.x, y: command.y } }, now);
        break;
      case 'zoomStep':
        this.navigation.action({ type: 'zoomStep', payload: { delta: command.delta } }, now);
        break;
      case 'setView':
        this.navigation.action(
          { type: 'setView', payload: { view: command.view, transition: 'keyboard' } },
          now,
        );
        break;
      case 'fit':
      case 'home':
      case 'toggleSpin':
      case 'stopMotion':
        this.navigation.action({ type: command.action, payload: undefined }, now);
        break;
      default:
        return { consumed: false };
    }
    return { consumed: true };
  }

  private selectionAction(
    action: Extract<Action, { type: 'placeReference' | 'selectFace' | 'selectBox' }>,
  ): boolean {
    switch (action.type) {
      case 'placeReference':
        this.referenceTool.place(action.payload.at, action.payload.modes, action.payload.group);
        this.showHover(null);
        return true;
      case 'selectFace': {
        const hits = this.pickAt({ clientX: action.payload.at[0], clientY: action.payload.at[1] });
        this.events.emit('pick', { hits });
        const hit = hits.find((item) => item.kind === 'face');
        this.selectInGroup(hit ? [hit] : [], action.payload.group, action.payload.mode);
        return true;
      }
      case 'selectBox':
        if (action.payload.step === 'update') {
          this.previewBox();
          return true;
        }
        if (action.payload.step === 'end') {
          this.sendStyles();
          const faces = this.boxFaces(
            cameraState(this.camera),
            this.screenBox({ start: [...action.payload.start], end: [...action.payload.at] }),
            action.payload.modes,
          );
          this.selectInGroup(
            faces.map((face) => ({ ...face, kind: 'face' as const })),
            action.payload.group,
            action.payload.mode,
          );
          return true;
        }
        return false;
    }
  }

  private dispatchWidget(
    action: Extract<Action, { type: 'moveCamera' | 'rollView' | 'home' | 'setTheme' | 'setTool' }>,
  ): void {
    if (action.type === 'setTheme') this.set({ theme: action.payload.theme });
    else if (action.type === 'setTool') {
      if (action.payload.tool === 'measure') this.port.setMeasureActive?.(action.payload.on);
      else this.referenceTool.on = action.payload.on;
    } else this.navigation.action(action, performance.now());
  }

  /** What the view cube asks of the viewer. */
  private cubeActions(): CubeActions {
    return {
      move: (view, kind) =>
        kind === 'roll'
          ? this.navigation.moveTo(view, 'roll')
          : this.dispatchWidget({
              type: 'moveCamera',
              payload: { camera: view, transition: 'widget' },
            }),
      roll: (degrees) =>
        this.dispatchWidget({ type: 'rollView', payload: { degrees, transition: 'widget' } }),
      home: () => {
        this.dispatchWidget({ type: 'home', payload: undefined });
      },
      homeStep: () => this.homeStep,
    };
  }

  /** The bounds of a fit target, or of everything shown, with instances placed and moved by their styles. */
  private bounds(target?: FitTarget): Box | null {
    if (target) return this.measureBounds(target);
    // The box of everything shown is asked for on every frame of a spin, for its pivot: it is kept
    // until a style, the kernel's models or the models shown change.
    const key = `${this.boundsVersion}|${[...this.showing].join('\u0000')}`;
    if (this.boundsKept?.key !== key) this.boundsKept = { key, box: this.measureBounds() };
    const box = this.boundsKept.box;
    return box && { min: [...box.min], max: [...box.max] };
  }

  /** The bounds of a fit target, or of everything shown, measured now. */
  private measureBounds(target?: FitTarget): Box | null {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const wanted = target as unknown;
    const only =
      wanted instanceof Model
        ? wanted.name
        : wanted instanceof Node
          ? wanted.model.name
          : wanted instanceof Selection
            ? wanted.instance.model.name
            : null;
    for (const model of this.showing) {
      if (only !== null && only !== model) {
        continue;
      }
      for (const node of this.nodes(model)) {
        if (node.kind !== 'instance' || !node.part) {
          continue;
        }
        if (wanted instanceof Node || wanted instanceof Selection) {
          // The instance of a selection, or every instance at or under a node: `/0/1` is not under
          // `/0/10`.
          const at = wanted instanceof Selection ? wanted.instance.path : wanted.path;
          const under = (path: string, top: string) => path === top || path.startsWith(`${top}/`);
          if (!(under(at, node.path) || (wanted instanceof Node && under(node.path, at)))) {
            continue;
          }
        }
        const body = this.session.models.get(model)?.bodies.get(node.part);
        if (!body || !Number.isFinite(body.bounds.min[0])) {
          continue;
        }
        const { visible } = this.styles.resolve({ model, path: node.path });
        // The box of everything shown, and of a whole model, holds what is drawn: a hidden model,
        // such as another version kept loaded, does not move the camera's fit or the spin's pivot.
        // A node or a selection keeps its box while hidden, for pages that frame a part first.
        if (!visible && !(wanted instanceof Node || wanted instanceof Selection)) {
          continue;
        }
        const m = this.placement(model, node.path);
        for (let c = 0; c < 8; c += 1) {
          const p = [0, 1, 2].map((k) => ((c >> k) & 1 ? body.bounds.max[k] : body.bounds.min[k]));
          for (let k = 0; k < 3; k += 1) {
            const v = m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k];
            min[k] = Math.min(min[k], v);
            max[k] = Math.max(max[k], v);
          }
        }
      }
    }
    return Number.isFinite(min[0])
      ? { min: min as [number, number, number], max: max as [number, number, number] }
      : null;
  }

  /**
   * A left drag draws a box, and its
   * release selects faces according to the box modes (with Shift, adds them). A press that moves
   * less than a click's 4 pixels stays a click.
   */
  private cameraDragEligible(
    input: Extract<PortInput, { type: 'pointerdown' }>,
    buttons: number,
  ): boolean {
    if (input.device === 'touch') return true; // One finger always orbits when controls are on.
    const sample: BindingSample = {
      device: input.device,
      phase: 'drag',
      buttons,
      pointerCount: 1,
      modifiers: input,
      context: 'canvas',
      platform: /Mac/.test(globalThis.navigator?.platform ?? '') ? 'macos' : 'other',
      repeat: false,
    };
    return matchBinding(this.bindings.effectiveBindings, sample) !== null;
  }

  private boxBinding(input: {
    device: 'mouse' | 'pen' | 'touch';
    buttons: number;
    shiftKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    metaKey: boolean;
  }): boolean {
    if (!this.options.selectOnClick || this.referenceTool.on || this.measureTool.on) return false;
    return (
      matchBinding(this.bindings.effectiveBindings, {
        device: input.device,
        phase: 'drag',
        buttons: input.buttons,
        pointerCount: 0,
        modifiers: input,
        context: 'selection',
        repeat: false,
        platform: /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? '')
          ? 'macos'
          : 'other',
      })?.command.action === 'selectBox'
    );
  }

  private selectionMode(
    phase: 'tap' | 'drag',
    input: {
      device: 'mouse' | 'pen' | 'touch';
      buttons: number;
      shiftKey: boolean;
      ctrlKey: boolean;
      altKey: boolean;
      metaKey: boolean;
    },
  ): SelectionMode {
    const binding = matchBinding(this.bindings.effectiveBindings, {
      device: input.device === 'touch' ? 'mouse' : input.device,
      phase,
      buttons: input.buttons,
      pointerCount: 0,
      modifiers: {
        shiftKey: input.shiftKey === true,
        ctrlKey: input.ctrlKey === true,
        altKey: input.altKey === true,
        metaKey: input.metaKey === true,
      },
      context: 'selection',
      platform: /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? '')
        ? 'macos'
        : 'other',
      repeat: false,
    });
    if (binding?.command.action === 'selectFace' || binding?.command.action === 'selectBox')
      return binding.command.mode ?? 'replaceGroup';
    return 'replaceGroup';
  }

  private boxInput(input: PortInput): void {
    const box = this.boxDrag;
    if (input.type === 'pointerdown') {
      if (box) this.endBox(false);
      if (
        this.options.selectOnClick &&
        input.button === 0 &&
        input.device !== 'touch' &&
        this.boxBinding(input) &&
        !this.cameraDragEligible(input, input.buttons)
      ) {
        this.boxDrag = {
          id: input.id,
          start: [input.x, input.y],
          end: [input.x, input.y],
          add: this.selectionMode('drag', { ...input, buttons: 1 }) === 'add',
          active: false,
        };
      }
      return;
    }
    if (!box) return;
    if (input.type === 'keydown' || input.type === 'keyup') {
      if (input.type === 'keydown' && input.key === 'Escape') {
        this.endBox(false);
        return;
      }
      box.add =
        this.selectionMode('drag', { device: 'mouse', buttons: 1, ...this.modifiers }) === 'add';
      if (box.active) this.previewBox();
      return;
    }
    if (
      input.type !== 'pointermove' &&
      input.type !== 'pointerup' &&
      input.type !== 'pointercancel'
    )
      return;
    if (input.id !== box.id) return;
    box.add = this.selectionMode('drag', { ...input, buttons: 1 }) === 'add';
    if (input.type === 'pointercancel') {
      this.endBox(false);
      return;
    }
    box.end = [input.x, input.y];
    if (!box.active && Math.hypot(input.x - box.start[0], input.y - box.start[1]) >= 4) {
      box.active = true;
      this.updateModes(input);
    }
    if (input.type === 'pointerup') {
      this.endBox(box.active, input);
    } else if (box.active) {
      this.port.setSelectionBox(this.screenBox(box));
      this.previewBox();
    }
  }

  /** Reads the faces once per frame, using the latest box and group. */
  private previewBox(): void {
    if (this.boxFrame) return;
    this.boxFrame = true;
    this.port.animate(() => {
      this.boxFrame = false;
      const box = this.boxDrag;
      if (!box?.active || this.disposed || this.referenceTool.on || this.measureTool.on)
        return false;
      this.sendStyles();
      const state = cameraState(this.camera);
      const screen = this.screenBox(box);
      const faces = this.boxFaces(state, screen);
      const preview = box.add
        ? faces.filter(
            (face) =>
              !this.selected.some(
                (item) =>
                  item.group === this.selectionGroup &&
                  sameItem(item, { model: face.model, path: face.instance, entity: face.id }),
              ),
          )
        : faces;
      const styles = preview.map((face) => this.curveStyleFor(face.model, face.instance, face.id));
      if (styles.some((style) => style.shape === 'tube'))
        this.port.setBoxPreview(preview, groupHex(this.selectionGroup), styles);
      else this.port.setBoxPreview(preview, groupHex(this.selectionGroup));
      return false;
    });
  }

  private boxFaces(
    state: ReturnType<typeof cameraState>,
    screen: ScreenBox,
    modes = this.modes.boxModes(),
  ): BoxFace[] {
    const { inclusive, xray } = modes;
    const candidates = inclusive
      ? this.port.facesTouchingBox(state, screen)
      : this.port.facesInBox(state, screen);
    return xray ? candidates : this.port.visibleFaces(state, screen, candidates);
  }

  private screenBox(box: { start: [number, number]; end: [number, number] }) {
    return {
      left: Math.min(box.start[0], box.end[0]),
      top: Math.min(box.start[1], box.end[1]),
      right: Math.max(box.start[0], box.end[0]),
      bottom: Math.max(box.start[1], box.end[1]),
    };
  }

  /** Ends the selection box, selecting the faces inside it when `select` is true. */
  private endBox(select: boolean, input?: PortInput): void {
    const box = this.boxDrag;
    if (!box?.active) {
      this.boxDrag = null;
      return;
    }
    if (select && input && !this.referenceTool.on && !this.measureTool.on)
      this.boundAction({ action: 'selectBox', mode: box.add ? 'add' : 'replaceGroup' }, input);
    this.boxDrag = null;
    this.port.setSelectionBox(null);
    this.port.setBoxPreview(null, groupHex(this.selectionGroup));
  }

  private clearModes(): void {
    this.modifiers = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
    this.modes.clearHeld();
    this.referenceTool.setModes(this.modes.referenceModes(), 'cancel');
    if (this.boxDrag?.active) this.previewBox();
  }

  private updateModes(input: PortInput): void {
    if (input.type === 'blur' || input.type === 'pointercancel') {
      this.clearModes();
      return;
    }
    if (input.type === 'pointerleave' || input.type === 'touchpair') return;
    const keyboard = input.type === 'keydown' || input.type === 'keyup';
    this.modifiers = {
      shiftKey:
        input.shiftKey === undefined && keyboard
          ? this.modifiers.shiftKey
          : input.shiftKey === true,
      ctrlKey:
        input.ctrlKey === undefined && keyboard ? this.modifiers.ctrlKey : input.ctrlKey === true,
      altKey:
        input.altKey === undefined && keyboard ? this.modifiers.altKey : input.altKey === true,
      metaKey:
        input.metaKey === undefined && keyboard ? this.modifiers.metaKey : input.metaKey === true,
    };
    if (keyboard) {
      const field = (
        { Shift: 'shiftKey', Control: 'ctrlKey', Alt: 'altKey', Meta: 'metaKey' } as const
      )[input.key as 'Shift' | 'Control' | 'Alt' | 'Meta'];
      if (field) this.modifiers[field] = input.type === 'keydown';
    }
    const bindings = this.bindings.effectiveBindings;
    const platform = /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? '')
      ? 'macos'
      : 'other';
    const held = new Set(resolveHolds(bindings, this.modifiers, 'reference', platform));
    if (this.boxDrag?.active)
      for (const mode of resolveHolds(bindings, this.modifiers, 'boxSelection', platform))
        held.add(mode);
    this.modes.held(held);
    this.referenceTool.setModes(this.modes.referenceModes(), 'input');
    if (this.boxDrag?.active) this.previewBox();
  }

  private onInput(input: PortInput): InputResult {
    if (this.disposed) return { consumed: false };
    const consumed = (on: boolean): InputResult => ({ consumed: on });
    const cancelling = input.type === 'keydown' && input.key === 'Escape';
    let clearedSelection = false;
    if (cancelling && this.boxDrag) {
      this.endBox(false);
      return consumed(true);
    }
    if (cancelling && this.activeReference !== null) {
      this.activeReference = null;
      this.showReferenceGizmo();
      return consumed(true);
    }
    this.updateModes(input);
    if (input.type === 'pointerdown') {
      this.pressed.add(input.button);
    }
    if (input.type === 'pointerup' || input.type === 'pointercancel')
      this.pressed.delete(input.button);
    if (input.type === 'blur' || input.type === 'pointerleave') this.hoveredHit = null;
    if (input.type === 'blur') {
      this.pressed.clear();
      this.endBox(false);
      this.navigation.stop();
    }
    if (input.type === 'pointerleave') {
      if (this.referenceTool.on)
        this.referenceTool.preview(null, this.modes.referenceModes(), this.selectionGroup);
      this.hoverPosition = null;
      this.showHover(null);
      return consumed(false);
    }
    if (input.type === 'pointerdown' || input.type === 'pointercancel' || input.type === 'blur') {
      this.hoverPosition = null;
      this.showHover(null);
    }
    // Lost mouse or pen capture ends any eased camera drag; a remaining touch may continue.
    if (input.type === 'pointercancel' && input.device !== 'touch') this.navigation.stop();
    if (!this.referenceTool.on && !this.measureTool.on) this.boxInput(input);
    else if (this.boxDrag) this.endBox(false);
    if (this.measureTool.on) return consumed(false);
    if (this.referenceTool.on) {
      if (input.type === 'blur') {
        this.referenceTool.preview(null, this.modes.referenceModes(), this.selectionGroup);
        return consumed(true);
      }
      if (input.type === 'keydown' && input.key === 'Escape') {
        this.referenceTool.cancel();
        this.referenceTool.refreshPreview();
        return consumed(true);
      }
      if (input.type === 'pointermove' && (input.device === 'mouse' || input.device === 'pen')) {
        const rect = this.port.rect();
        this.referenceTool.preview(
          [rect.left + input.x, rect.top + input.y],
          this.modes.referenceModes(),
          this.selectionGroup,
        );
      }
    }
    if (
      input.type === 'keydown' &&
      input.key === 'Escape' &&
      this.options.selectOnClick &&
      this.selected.length > 0
    ) {
      this.clearSelection();
      clearedSelection = true;
    } else if (input.type === 'pointermove') {
      this.hoverMove(input);
    }
    if (input.type === 'pointerdown')
      return consumed(
        (input.button === 0 && (this.referenceTool.on || this.options.selectOnClick)) ||
          (this.options.controls && this.cameraDragEligible(input, input.buttons)),
      );
    if (input.type === 'wheel') return consumed(this.options.controls && true);
    if (input.type === 'keydown') return consumed(clearedSelection);
    return consumed(false);
  }
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * One selected thing: a model (path `''`), an instance or node by path, or a face, edge or vertex
 * of an instance.
 */
type SelectionItem = { model: string; path: string; entity?: string; group: GroupColour };

/**
 * What `select` takes: a model, node or instance, a selection of an instance's entities, or a hit.
 */
export type Selectable =
  | Model
  | Node
  | Instance
  | Selection
  | { model: string; instance: string; kind: 'face' | 'edge' | 'vertex' | 'mark'; id: string };

const sameItem = (
  a: Pick<SelectionItem, 'model' | 'path' | 'entity'>,
  b: Pick<SelectionItem, 'model' | 'path' | 'entity'>,
) => a.model === b.model && a.path === b.path && a.entity === b.entity;

/** The items of a selectable thing. */
function selectionItems(t: Selectable): Array<Omit<SelectionItem, 'group'>> {
  if (t instanceof Selection) {
    return t.ids.map((entity) => ({
      model: t.instance.model.name,
      path: t.instance.path,
      entity,
    }));
  }
  if (t instanceof Model) return [{ model: t.name, path: '' }];
  if (t instanceof Node) return [{ model: t.model.name, path: t.path }];
  if (t && typeof t === 'object' && 'instance' in t && 'id' in t) {
    return [{ model: t.model, path: t.instance, entity: t.id }];
  }
  throw invalid('select', 'takes models, nodes, instances, selections or hits');
}

/** The kernel's reference to an instance or a selection. */
function refOf(x: Instance | Selection): { model: string; path: string; ids: string[] } {
  if (x instanceof Selection) {
    return { model: x.instance.model.name, path: x.instance.path, ids: x.ids };
  }
  if (x instanceof Instance) {
    return { model: x.model.name, path: x.path, ids: [] };
  }
  throw invalid('inspect', 'needs an instance or a selection');
}

// Each option is a property of the viewer.
for (const key of Object.keys(defaultOptions) as Array<keyof ViewerOptions>) {
  Object.defineProperty(Viewer.prototype, key, {
    get(this: Viewer) {
      return this.settings[key];
    },
    set(this: Viewer, value: unknown) {
      this.set({ [key]: value } as Partial<ViewerOptions>);
    },
    configurable: true,
  });
}

// `viewer.shown`: the model of the page's own parts.
Object.defineProperty(Viewer.prototype, 'shown', {
  get(this: Viewer) {
    return this.shownModel;
  },
});

/** What `viewer.capture` takes. */
export type CaptureOptions = {
  /** The view; the viewer's own camera by default. */
  camera?: Camera;
  /** Size in CSS pixels; the viewer's by default. */
  width?: number;
  height?: number;
  /** Device pixels for each CSS pixel; 1 by default. */
  dpr?: number;
  /** The background colour; the viewer's by default. */
  background?: string;
  /** A transparent background. */
  alpha?: boolean;
  /** `png` (the default) or `webp`. */
  format?: 'png' | 'webp';
  /** WebP quality, 0 to 1. */
  quality?: number;
  /** Several views in one picture, in a grid: cameras or view names. */
  views?: Array<Camera | ViewName>;
  /** The grid's columns; about the square root of the number of views by default. */
  columns?: number;
  /** Styles for this picture only, put back afterwards: an instance, node, model or selection each. */
  style?: Array<{
    target: { style(options?: Record<string, unknown> | null): unknown };
    style: Record<string, unknown>;
  }>;
};

/** Lays pictures of one size out in a grid, left to right, then down, as one image. */
async function contactSheet(
  shots: Blob[],
  columns: number | undefined,
  format: 'png' | 'webp',
  quality: number | undefined,
): Promise<Blob> {
  const images = await Promise.all(shots.map((s) => createImageBitmap(s)));
  const across = Math.min(images.length, columns ?? Math.ceil(Math.sqrt(images.length)));
  const down = Math.ceil(images.length / across);
  const { width, height } = images[0];
  const canvas = new OffscreenCanvas(width * across, height * down);
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('no 2D canvas for the capture');
  }
  images.forEach((image, i) => {
    context.drawImage(image, (i % across) * width, Math.floor(i / across) * height);
    image.close();
  });
  return canvas.convertToBlob({ type: `image/${format}`, quality });
}
