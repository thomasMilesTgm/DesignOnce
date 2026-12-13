// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// What the viewer needs from the drawing layer. The browser's is `render/port.ts`; the Node tests
// use `fake-renderer.ts`.

import type { InputBinding } from '../core/binding-types.ts';
import type { Camera, CameraState } from '../core/camera.ts';
import type { HomeStep } from '../core/home.ts';
import type { InputEvent, PointerInput } from '../core/input.ts';
import type { Shape } from '../core/shapes.ts';
import type { Vec3 } from '../core/vec3.ts';
import type { BodyChanges } from '../kernel/mesh.ts';
import type { BoxFace, Hit, PickInstance, ScreenBox } from '../render/pick.ts';
import type { SectionDraw } from '../render/sections.ts';
import type { FaceStyle } from '../render/style-texture.ts';
import type { HandleClaim } from '../render/transform-input.ts';
import type { RenderStyle } from '../render/variants.ts';
import type { Hint, HintOptions } from '../ui/controls-hint.ts';
import type { DisplayRow } from './display-layer.ts';
import type { GroupColour } from './groups.ts';
import type { ReferenceStore } from './reference-store.ts';
import type { ReferenceTool } from './reference-tool.ts';

export type { Hit } from '../render/pick.ts';
export type { SectionDraw } from '../render/sections.ts';

export type InputResult = { consumed: boolean };
export type InputHandler = (input: PortInput) => InputResult;

/** The controls the drawing layer draws itself: the ruler and the ground grid. */
export type ViewerControls = {
  ruler: boolean;
  rulerUnit: 'mm' | 'cm' | 'm' | 'in';
  grid: boolean;
  upAxis: 'z' | 'y';
  selectOnClick: boolean;
  controls: boolean;
  bindings?: readonly InputBinding[];
};

/** An instance's edge style. */
export type EdgeStyle = {
  strokeWidth?: number;
  opacity?: number;
  color?: string;
  visible?: boolean;
  showThrough?: boolean;
};

/** The resolved appearance of a face's contour and CAD boundaries. */
export type CurveStyle = {
  color: string;
  width: number;
  shape: 'line' | 'tube';
  radius?: number;
};

/** Real CAD edges drawn in their own style; tubes use model millimetres, lines CSS pixels. */
export type EdgeGroup = {
  ids: string[];
  color: string;
  width: number;
  shape?: 'line' | 'tube';
  radius?: number;
  opacity?: number;
};

/** A move from where the model places an instance. */
export type Offset = { position: [number, number, number]; rotation: [number, number, number] };

/**
 * One instance of a body with its styles resolved: the style table's result for the instance and
 * for each of its faces that has a style of its own.
 */
export type InstanceStyle = PickInstance & {
  face: FaceStyle;
  edge: EdgeStyle;
  offset: Offset;
  /** The ms a change of `offset` is animated over; 0 moves it at once. */
  duration: number;
  /** The faces with a style of their own, by face id. */
  faces: Array<{ id: string; style: FaceStyle }>;
  /** Contours belong to host faces, never synthetic CAD edge IDs. */
  contours: Array<{ id: string; style: CurveStyle }>;
  /** The edges with a colour or width of their own, a group for each colour and width. */
  edges: EdgeGroup[];
  /** How the surface is drawn: blend mode, depth mode, sides, computed look. */
  render: RenderStyle;
  /** Face selection takes priority over a temporary display layer's outline. */
  selectedOutline?: boolean;
};

/**
 * What the view cube asks of the viewer: moves to a view, animated as `motionSmoothing` says (a
 * roll more quickly), and the home button's steps (`viewer.home()`).
 */
export type CubeActions = {
  move(view: CameraState, kind: 'view' | 'roll'): void;
  roll(degrees: number): void;
  home(): void;
  homeStep(): HomeStep;
};

/** Input from the canvas: the controls' input, and clicks, which pick. */
export type PortInput =
  | InputEvent
  | { type: 'pointerleave' }
  | {
      type: 'click';
      x: number;
      y: number;
      clientX: number;
      clientY: number;
      id: number;
      device: 'mouse' | 'pen' | 'touch';
      button: number;
      buttons: number;
      /** Whether Shift was held: a click then adds to the selection or takes from it. */
      shiftKey: boolean;
      ctrlKey: boolean;
      altKey: boolean;
      metaKey: boolean;
    };

export interface RenderPort {
  applyChanges(changes: BodyChanges): void;
  /**
   * Places a body's instances and styles them, in the order the tree gives them; each row's
   * `duration` animates its offset.
   */
  setStyles(model: string, body: string, instances: InstanceStyle[]): void;
  /** Change occurrence matrices without resolving or uploading appearance. */
  setPlacements(
    model: string,
    body: string,
    rows: readonly { index: number; matrix: number[] }[],
  ): void;
  /** Replaces or clears a named temporary appearance without changing authored styles. */
  setDisplayLayer(name: string, rows: readonly DisplayRow[] | null, capture: boolean): void;
  /** Forgets temporary rows before a model name may be reused. */
  dropDisplayLayerRows(model: string): void;
  removeBody(model: string, body: string): void;
  /** Whether every body's edges behind surfaces are drawn too, fainter. */
  setHiddenEdges?(on: boolean): void;
  setCamera(state: CameraState): void;
  setBackground(color: string): void;
  /** Shows or hides the ruler, in its unit, and the ground grid, on the plane across `upAxis`. */
  setViewerControls?(options: ViewerControls): void;
  /** Connects the reference toolbar and group UI to the viewer's state. */
  setReferenceUi?(state: {
    tool: ReferenceTool;
    references: ReferenceStore;
    group(): GroupColour;
    choose(colour: GroupColour): void;
    hasSelection(): boolean;
  }): void;
  refreshReferenceUi?(): void;
  addHint?(options: HintOptions): Hint;
  /** Shows or hides the view cube, which turns `camera` through `actions`. */
  setViewCube(on: boolean, camera: Camera, actions: CubeActions): void;
  /** Shows or hides the measure tool on the view cube's arc. */
  setMeasure(on: boolean): void;
  /** Turns inspection on or off; selection remains stored while inspection is on. */
  setMeasureActive?(on: boolean): void;
  onMeasureActive?(handler: (on: boolean) => void): void;
  onToolRequest?(handler: (tool: 'measure' | 'reference', on: boolean) => void): void;
  isMeasureActive?(): boolean;
  measureAt?(at: readonly [number, number]): void;
  cancelMeasure?(): boolean;
  clearMeasure?(): void;
  /** Shows the viewer's assembly tree without owning its state. */
  setAssemblyTree?(
    on: boolean,
    tree: import('./assembly-tree.ts').AssemblyTree,
    preview: (target: import('./assembly-tree.ts').TreeTarget | null) => void,
  ): void;
  refreshAssemblyTree?(): void;
  /** Cuts the view at a plane `[nx, ny, nz, d]`, keeping where `n·p >= d`; `null` shows it whole. */
  setSection(plane: readonly number[] | null): void;
  /**
   * Cuts the models at these sections, each with its own plane, models, cap and drawn plane,
   * replacing those set before. A drawing layer without it takes `setSection` alone.
   */
  setSections?(sections: readonly SectionDraw[]): void;
  /** Receives the moves of section drag handles: the section's index in `setSections`, its plane. */
  onSectionMove?(handler: (index: number, plane: number[]) => void): void;
  /** Whether a reference handle is hovered or being dragged. */
  referenceGizmoBusy?(): boolean;
  /** Called when a reference handle's hover or drag state changes. */
  onReferenceGizmoBusyChange?(handler: () => void): void;
  setReferenceGizmos?(
    gizmos: ReadonlyArray<{ name: string; kind: 'axis' | 'plane'; origin: Vec3; normal: Vec3 }>,
  ): void;
  setReferenceCandidates?(
    gizmos: ReadonlyArray<{ name: string; kind: 'axis' | 'plane'; origin: Vec3; normal: Vec3 }>,
  ): void;
  onReferenceMove?(
    handler: (name: string, origin: Vec3, normal: Vec3, mode?: 'rotate' | 'translate') => void,
  ): void;
  /** Preview the datum drawing without notifying reference-store subscribers. */
  onReferencePreview?(
    handler: (name: string, origin: Vec3, normal: Vec3) => void,
    clear: () => void,
  ): void;
  pickReference(state: CameraState, clientX: number, clientY: number): string | null;
  /** Hears when the drawing context is lost (`true`) and when it is back and drawn again. */
  onContext?(handler: (lost: boolean) => void): void;
  /** Reports completion or failure of a canvas frame. */
  onDraw?(handler: (error: unknown | null) => void): void;
  /** Replaces one named group of shapes; null removes it. */
  setOverlay(name: string, shapes: readonly Shape[] | null): void;
  /** The colours of the controls drawn over the canvas. */
  setTheme(theme: 'light' | 'dark'): void;
  /** Receives a theme the controls ask for, such as the view cube's dark mode button. */
  onThemeRequest(handler: (theme: 'light' | 'dark') => void): void;
  /** How the measurement tool asks the kernel for golf's inspection report of picked faces. */
  setInspector(
    inspect: (
      faces: Array<{ model: string; path: string; faceId: string }>,
      options: { maximum?: boolean },
    ) => Promise<unknown>,
  ): void;
  /** Draws Cinema's orbit rings about a point, or removes them (`null`). */
  setOrbitRings(point: [number, number, number] | null): void;
  /** The canvas's size and place on the page, in CSS pixels. */
  rect(): { left: number; top: number; width: number; height: number };
  pickAt(state: CameraState, clientX: number, clientY: number): Hit[];
  pickSurface(
    state: CameraState,
    clientX: number,
    clientY: number,
  ): { model: string; instance: string; id: string; point: Vec3; normal: Vec3 } | null;
  snapAt(
    state: CameraState,
    clientX: number,
    clientY: number,
    radius: number,
  ): { point: Vec3; kind: 'vertex' | 'edge'; id: string; model: string; instance: string } | null;
  pickRay(origin: [number, number, number], direction: [number, number, number]): Hit[];
  /** The faces fully inside a box on the canvas, hidden ones included, as `facesInBox` finds. */
  facesInBox(state: CameraState, box: ScreenBox): BoxFace[];
  /** Drawn faces whose projected triangles touch a box, including occluded faces. */
  facesTouchingBox(state: CameraState, box: ScreenBox): BoxFace[];
  /** The faces in `faces` with at least one visible pixel in `box`. */
  visibleFaces(state: CameraState, box: ScreenBox, faces: readonly BoxFace[]): BoxFace[];
  /** Draws the face under the pointer in the named hover overlay, or removes it. */
  setHover(
    face: { model: string; path: string; faceId: string } | null,
    color: string,
    style?: CurveStyle,
  ): void;
  /** Draws the edges of faces a box drag will select, or removes them (`null`). */
  setBoxPreview(
    faces: readonly BoxFace[] | null,
    color: string,
    styles?: readonly CurveStyle[],
  ): void;
  /** Draws the box a selection drag spans, or removes it (`null`). */
  setSelectionBox(box: ScreenBox | null): void;
  capture(options: {
    camera?: Camera;
    width?: number;
    height?: number;
    dpr?: number;
    background?: string;
    /** A transparent background; a drawing layer that cannot draw one ignores it. */
    alpha?: boolean;
  }): Promise<Blob>;
  three(): Record<string, unknown>;
  onInput(handler: InputHandler): void;
  /** Probe visible controls at press, then send only the owning pointer to that control. */
  probeHandle?(at: readonly [number, number]): readonly HandleClaim[];
  beginHandle?(claim: HandleClaim, input: PointerInput): void;
  updateHandle?(input: PointerInput): void;
  endHandle?(input: PointerInput, cancel: boolean): void;
  cancelHandle?(): boolean;
  /** Called when the port cancels a handle because its visible owner changed. */
  onHandleCancelled?(handler: () => void): void;
  /** Runs `step` each frame until it returns false. */
  animate(step: (now: number) => boolean): void;
  redraw(): void;
  dispose(): void;
}
