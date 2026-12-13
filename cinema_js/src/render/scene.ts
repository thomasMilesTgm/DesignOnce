// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// The three.js scene (DESIGN.md §7.4): one geometry per body, drawn once per instance; a body with
// two or more instances is one InstancedMesh. Each body has its edges, drawn by one mesh per
// instance, and a style texture. Drawing happens on demand, at most once a frame.

import {
  BackSide,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  FrontSide,
  HemisphereLight,
  type InstancedBufferGeometry,
  InstancedMesh,
  type Material,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  type ShaderMaterial,
  Scene as ThreeScene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import type { CurveStyle, EdgeGroup } from '../api/port.ts';
import type { CameraState } from '../core/camera.ts';
import { look } from '../core/look.ts';
import { depthRange as perspectiveDepthRange } from '../core/projection.ts';
import type { Box } from '../core/views.ts';
import type { BodyChanges } from '../kernel/mesh.ts';
import { type ApplyResult, BodyBuffers } from './body-buffers.ts';
import { contourSegments } from './contours.ts';
import { depthRange, type PlacedBox, shownDepthRange } from './depth-range.ts';
import { EDGE_COLOR, EdgeLayer, edgeDepthOffset } from './edges.ts';
import { FaceIdPass, type IdDraw } from './face-ids.ts';
import { Grid } from './grid.ts';
import { type OutlineDraw, type OutlineGroups, Outlines } from './outlines.ts';
import { SectionHandles } from './section-handles.ts';
import { type SectionBody, type SectionDraw, Sections } from './sections.ts';
import { type FaceStyle, StyleTexture } from './style-texture.ts';
import { depthShader, depthSurface, ThicknessTargets } from './thickness.ts';
import {
  DEFAULT_RENDER,
  DEPTH_CLEAR_ORDER,
  disposeSurface,
  type RenderStyle,
  renderKey,
  renderOrder,
  seeThroughOf,
  solidOf,
  surfaceMaterial,
  type ThicknessLook,
} from './variants.ts';

/** The colour of a part that has none of its own. */
export const DEFAULT_PART_COLOR = '#a3b9c8';

type EdgeMesh = Mesh<InstancedBufferGeometry, ShaderMaterial>;

/** A move from where the model places an instance: a position in mm and turns in degrees. */
export type Offset = { position: [number, number, number]; rotation: [number, number, number] };

/** How an instance's edges are drawn. */
export type EdgeStyle = {
  opacity?: number;
  strokeWidth?: number;
  color?: string;
  visible?: boolean;
  showThrough?: boolean;
};

type Instance = {
  bodyToPart?: Matrix4;
  base: Matrix4;
  offset: Offset;
  edges: EdgeMesh;
  hiddenEdges: EdgeMesh;
  edgeStyle: Required<EdgeStyle>;
  /** The unhighlighted edges, only allocated while this instance has highlights. */
  plainEdges?: EdgeLayer;
  /** Edges styled on their own, a mesh for each colour and width. */
  highlights: EdgeHighlight[];
  /** How its surface is drawn: blend and depth modes, sides, a computed look. */
  render: RenderStyle;
  /** The surface mode set on the whole instance: `edges` and `wireframe` change its edges. */
  surface: FaceStyle['surface'];
  /** The face styles `styleInstances` last wrote for it, so it skips the same styles again. */
  written?: string;
  /** The instance's and its faces' styles as last written, for a transition to start from. */
  faceStyles?: { face: FaceStyle; faces: Map<string, FaceStyle> };
  /** Per-host-face contour styles, keyed by the body's face index for line extraction. */
  contours: Map<number, CurveStyle>;
  contourDraws: Array<{
    key: string;
    faces: string[];
    segmentFaces: string[];
    layer: EdgeLayer;
    mesh: EdgeMesh;
    hidden: EdgeMesh;
    preview: boolean;
    style: CurveStyle;
  }>;
  contourKey?: string;
  /** Real CAD curve styles for the edge pass. */
  curveEdges: EdgeGroup[];
  /** The colour and opacity transition running, which a newer one replaces. */
  fade?: object;
  /** Which of its faces are drawn, as last written: a change cuts the section outlines again. */
  shown?: string;
};

type EdgeHighlight = {
  ids: Set<string>;
  color: string;
  width: number;
  opacity: number;
  layer: EdgeLayer;
  mesh: EdgeMesh | Mesh<BufferGeometry, MeshBasicMaterial>;
  shape?: 'line' | 'tube';
  radius?: number;
};

type Body = {
  thicknessId: number;
  model: string;
  name: string;
  /** Whether golf checked the body closed: only a closed body gets a section cap. */
  closed: boolean;
  /** golf's box round the body, in its own frame. The geometry's own box is not used: the buffers keep unused vertices at the origin. */
  bounds: Box3;
  buffers: BodyBuffers;
  styles: StyleTexture;
  /** The standard surface material, for instances drawn the default way. */
  material: MeshStandardMaterial;
  /** The material `object` draws with: `material`, or one for the most common `render` key. */
  base: Material;
  baseRender: RenderStyle;
  object: Mesh | InstancedMesh;
  /**
   * For an instanced body whose instances draw in more than one way: a mesh for each other way,
   * of every instance, with the instances it does not draw at zero size; `object` does the same
   * for the instances these draw. Instance numbers, and so the style texture's rows, stay as they
   * are.
   */
  variants: Array<{ render: RenderStyle; object: InstancedMesh; members: Set<number> }>;
  edges: EdgeLayer;
  instances: Instance[];
  /** Whether the instances must be placed again (their bounds too) though none has moved. */
  unplaced?: boolean;
  /** Each instance's matrix as last placed, kept for the depth range each frame. */
  placed?: number[][];
  contourRevision: number;
};

const SIDES = { front: FrontSide, back: BackSide, double: DoubleSide } as const;

const NO_OFFSET: Offset = { position: [0, 0, 0], rotation: [0, 0, 0] };

export class Scene {
  readonly renderer: WebGLRenderer;
  readonly three = new ThreeScene();
  camera: OrthographicCamera | PerspectiveCamera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);
  background: string;
  private defaultEdgeColor: string = EDGE_COLOR;
  private readonly bodies = new Map<string, Body>();
  private readonly temporaryEdges = new Map<
    string,
    Array<{
      model: string;
      body: string;
      instance: number;
      group: EdgeGroup;
    }>
  >();
  private readonly temporaryContours = new Map<
    string,
    Array<{ model: string; body: string; instance: number; face: string; style: CurveStyle }>
  >();
  /** World bounds only change when a body's box or one of its placements changes. */
  private perspectiveBounds: Box | null = null;
  private perspectiveBoundsStale = true;
  private thicknessNextId = 1;
  private readonly thicknessTargets = new ThicknessTargets();
  private readonly thicknessMaterials = new Map<
    Mesh,
    {
      front: MeshStandardMaterial;
      back: MeshStandardMaterial;
      entry: { value: WebGLRenderTarget['texture'] | null };
      perspective: boolean;
    }
  >();
  private readonly thicknessCaps = new Map<
    Mesh,
    {
      front: MeshStandardMaterial;
      back: MeshStandardMaterial;
      entry: { value: WebGLRenderTarget['texture'] | null };
      perspective: boolean;
    }
  >();
  private readonly contourIds: FaceIdPass;
  private frame = 0;
  private width = 1;
  private height = 1;
  private state: CameraState | undefined;
  private observer: ResizeObserver | undefined;
  private animations = new Set<(now: number) => boolean>();
  private readonly animationTime: (frameTime: number) => number;
  private hiddenEdges = false;
  /** Drawn after the scene, into the same canvas; never in a capture. */
  readonly overlays: Array<() => void> = [];
  /** The section planes, their caps and drawn planes. */
  readonly sections: Sections;
  /** Clears the depth before overlays draw; there only while an instance is an overlay. */
  private depthClear: Mesh | undefined;
  /** Outlines round what shows of the instances that have one (`outlines.ts`). */
  private readonly outlines: Outlines;
  /** The ground grid, drawn in the live view only (`grid.ts`). */
  private readonly grid = new Grid();
  /** Run before each draw and capture, with the camera and CSS viewport of that picture. */
  readonly beforeDraw: Array<
    (
      camera: OrthographicCamera | PerspectiveCamera,
      state: CameraState,
      width: number,
      height: number,
    ) => void
  > = [];

  /** `animationTime` maps frame timestamps to animation time; tests can supply a clock they advance. */
  constructor(
    canvas: HTMLCanvasElement,
    background: string = look.background,
    animationTime: (frameTime: number) => number = (now) => now,
  ) {
    this.animationTime = animationTime;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      stencil: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(globalThis.devicePixelRatio ?? 1);
    this.contourIds = new FaceIdPass(this.renderer, true);
    this.background = background;
    this.sections = new Sections(
      this.three,
      this.renderer,
      () => this.background,
      new SectionHandles(
        () => this.camera,
        canvas,
        () => this.redraw(),
      ),
    );
    // The section handles draw over the picture, before the view cube.
    this.overlays.push(() => this.sections.handles?.draw(this.renderer));
    this.outlines = new Outlines(this.renderer, this.three);
    this.three.background = new Color(background);
    // Fixed internal lights, fixed in the world: one from the sky and ground, two from the sides.
    this.three.add(new HemisphereLight(0xe6f5ff, 0x293d48, 2));
    for (const [x, y, z, power] of [
      [-80, -110, 160, 2.8],
      [100, 50, 30, 1.1],
    ]) {
      const light = new DirectionalLight(0xffffff, power);
      light.position.set(x, y, z);
      this.three.add(light);
    }
    this.three.add(this.camera);
    this.three.add(this.grid.mesh);
    // When the browser takes the WebGL context away, Three.js keeps every geometry, texture and
    // material, and sends them to the GPU again once the context is back; the scene draws then,
    // as nothing else would ask it to.
    canvas.addEventListener('webglcontextlost', () => this.onContext(true));
    canvas.addEventListener('webglcontextrestored', () => {
      this.contourIds.invalidate();
      this.onContext(false);
      this.redraw();
    });
    this.resize(canvas.clientWidth || canvas.width, canvas.clientHeight || canvas.height);
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(([entry]) => {
        this.resize(entry.contentRect.width, entry.contentRect.height);
      });
      this.observer.observe(canvas);
    }
  }

  /** Called when the WebGL context is lost (`true`) and when it is back (`false`). */
  onContext: (lost: boolean) => void = () => {};
  onDraw: (error: unknown | null) => void = () => {};

  /** Keep unstyled edges visible against a dark model and a dark background. */
  setTheme(theme: 'light' | 'dark'): void {
    const next = theme === 'dark' ? '#d5dce5' : EDGE_COLOR;
    for (const body of this.bodies.values()) {
      for (const instance of body.instances) {
        if (instance.edgeStyle.color === this.defaultEdgeColor) instance.edgeStyle.color = next;
      }
    }
    this.defaultEdgeColor = next;
    this.redraw();
  }

  /** Runs `step` each frame, drawing after it, until it returns false. */
  animate(step: (now: number) => boolean): void {
    this.animations.add(step);
    this.redraw();
  }

  get isAnimating(): boolean {
    return this.animations.size > 0;
  }

  /** Draws on the next frame; several calls before it draw once. */
  redraw(): void {
    if (this.frame) {
      return;
    }
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      try {
        const time = this.animationTime(now);
        for (const step of this.animations) {
          if (!step(time)) this.animations.delete(step);
        }
        this.draw();
        this.onDraw(null);
      } catch (error) {
        this.onDraw(error);
      }
      if (this.animations.size > 0) {
        this.redraw();
      }
    });
  }

  /** Draws now, then the overlays (the view cube). */
  draw(): void {
    if (this.state) {
      this.fitDepth(this.camera, this.state);
    }
    // The sections first: a section outline made again needs the edge resolution below, or its
    // first frame draws its lines over the whole view.
    this.prepareSections();
    this.updateLookRanges(this.camera);
    const bufferSize = this.renderer.getDrawingBufferSize(new Vector2());
    this.updateThickness(this.camera, bufferSize.x, bufferSize.y);
    const ratio = this.renderer.getPixelRatio();
    this.updateContours(this.camera);
    this.setEdgeResolution(this.width * ratio, this.height * ratio, ratio, this.camera);
    (this.three.background as Color).set(this.background);
    if (this.state) {
      this.grid.update(this.camera, this.state, this.width, this.height, ratio);
      for (const before of this.beforeDraw)
        before(this.camera, this.state, this.width, this.height);
    }
    this.prepareContourDepth(this.camera, bufferSize.x, bufferSize.y);
    const outlines = this.outlineDraw();
    if (outlines.groups.size > 0) {
      const size = this.renderer.getDrawingBufferSize(new Vector2());
      this.outlines.drawToScreen(this.camera, outlines, size.x, size.y);
    } else {
      this.outlines.release();
      this.renderer.render(this.three, this.camera);
    }
    for (const overlay of this.overlays) {
      overlay();
    }
  }

  /**
   * Sets a camera's depth range to cover everything shown, from the depth of each box corner along
   * the view (`depth-range.ts`), as Cinema does.
   */
  fitDepth(camera: OrthographicCamera | PerspectiveCamera, state: CameraState): void {
    // Each body's own box at each instance's placement and style move: an instance a variant
    // draws (an outline, x-ray or other side) has a zero matrix in the body's own mesh.
    const perspective = camera instanceof PerspectiveCamera;
    const boxes: PlacedBox[] = [];
    if (!perspective || this.perspectiveBoundsStale)
      for (const body of this.bodies.values()) {
        if (body.bounds.isEmpty() || body.instances.length === 0) continue;
        boxes.push({
          min: body.bounds.min.toArray(),
          max: body.bounds.max.toArray(),
          matrices:
            !body.unplaced && body.placed?.length === body.instances.length
              ? body.placed
              : body.instances.map((i) => placed(i).elements),
        });
      }
    if (perspective && this.perspectiveBoundsStale) {
      const all = new Box3();
      const placedBox = new Box3();
      const transformed = new Box3();
      const matrix = new Matrix4();
      for (const box of boxes) {
        placedBox.set(new Vector3(...box.min), new Vector3(...box.max));
        for (const placement of box.matrices)
          all.union(transformed.copy(placedBox).applyMatrix4(matrix.fromArray(placement)));
      }
      this.perspectiveBounds = all.isEmpty()
        ? null
        : {
            min: [all.min.x, all.min.y, all.min.z],
            max: [all.max.x, all.max.y, all.max.z],
          };
      this.perspectiveBoundsStale = false;
    }
    const { near, far } =
      camera instanceof PerspectiveCamera
        ? perspectiveDepthRange(state, this.perspectiveBounds)
        : depthRange(boxes, state.target, state.direction, state.height);
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  }

  /** Normalize computed looks against the shown bounds. */
  private updateLookRanges(camera: OrthographicCamera | PerspectiveCamera): void {
    const boxes: PlacedBox[] = [];
    for (const body of this.bodies.values()) {
      if (body.bounds.isEmpty() || this.sections.hides(body.model)) continue;
      const matrices = body.instances.map((i) => placed(i));
      if (!matrices.length) continue;
      boxes.push({
        min: body.bounds.min.toArray(),
        max: body.bounds.max.toArray(),
        matrices: matrices.map((m) => m.elements),
      });
    }
    const direction = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const { near, far } = shownDepthRange(boxes, camera.position.toArray(), direction.toArray());
    for (const body of this.bodies.values()) {
      for (const material of [body.base, ...body.variants.map((v) => solidOf(v.object))]) {
        const depth = material.userData.depthRange as { value: Vector2 } | undefined;
        depth?.value.set(near, far);
        const look = material.userData.thickness as ThicknessLook | undefined;
        if (look) {
          look.uniforms.thicknessAuto.value = look.range === null;
          look.uniforms.thicknessRange.value.set(look.range?.min ?? 0, look.range?.max ?? 1);
        }
      }
    }
  }

  /** Draw the front face and depth once for the normal visible contour pass. */
  private prepareContourDepth(
    camera: OrthographicCamera | PerspectiveCamera,
    width: number,
    height: number,
  ): void {
    const active = [...this.bodies.values()].some((body) =>
      body.instances.some((instance) =>
        instance.contourDraws.some(
          (draw) =>
            draw.mesh.visible &&
            draw.mesh.material.defines?.CONTOUR_DEPTH &&
            draw.layer.geometry.instanceCount > 0,
        ),
      ),
    );
    if (!active) {
      this.contourIds.release();
      return;
    }
    const gl = this.renderer.getContext();
    const limit = Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number,
    );
    const fits = width <= limit && height <= limit;
    if (!fits) this.contourIds.release();
    const draws = this.idDraws();
    const textures = fits
      ? this.contourIds.contourTextures(draws, camera, width, height, this.sections.idOccluders())
      : undefined;
    const bases = new Map(draws.map((draw) => [`${draw.model}\u0000${draw.body}`, draw]));
    for (const body of this.bodies.values()) {
      const id = bases.get(`${body.model}\u0000${body.name}`);
      if (!id) continue;
      body.instances.forEach((instance, index) => {
        for (const draw of instance.contourDraws) {
          if (!draw.mesh.material.defines?.CONTOUR_DEPTH) continue;
          const u = draw.mesh.material.uniforms;
          const base = id.base + 1 + index * id.faceCount;
          u.faceBase.value.set(base % 65536, Math.floor(base / 65536));
          // Too large a view uses only the CAD edge depth bias, not the own-face lift.
          u.sceneDepthOn.value = textures ? 1 : 0;
          draw.mesh.material.depthTest = !textures;
          u.sceneIds.value = textures?.ids ?? null;
          u.sceneDepth.value = textures?.depth ?? null;
          u.contourProjection.value.copy(camera.projectionMatrix);
        }
      });
    }
  }

  /** Tells the edge shaders the size of what they draw into, in device pixels. */
  setEdgeResolution(
    width: number,
    height: number,
    ratio: number,
    camera: OrthographicCamera | PerspectiveCamera,
  ): void {
    const depthOffset = edgeDepthOffset(camera, height);
    for (const body of this.bodies.values()) {
      for (const instance of body.instances) {
        for (const mesh of [instance.edges, instance.hiddenEdges]) {
          if (!mesh.visible) continue;
          const u = mesh.material.uniforms;
          u.resolution.value.set(width, height);
          u.width.value = instance.edgeStyle.strokeWidth * ratio;
          u.depthOffset.value = depthOffset;
          if (mesh.userData.edgeColor !== instance.edgeStyle.color) {
            u.color.value.set(instance.edgeStyle.color);
            mesh.userData.edgeColor = instance.edgeStyle.color;
          }
        }
        for (const draw of instance.contourDraws) {
          for (const mesh of [draw.mesh, draw.hidden]) {
            const u = mesh.material.uniforms;
            u.resolution.value.set(width, height);
            u.width.value = draw.style.width * ratio;
            u.depthOffset.value = depthOffset;
            u.color.value.set(draw.style.color);
          }
        }
        for (const h of instance.highlights) {
          if (!h.mesh.visible) continue;
          if (h.mesh.material instanceof MeshBasicMaterial) continue;
          const u = h.mesh.material.uniforms;
          u.resolution.value.set(width, height);
          u.width.value = h.width * ratio;
          u.depthOffset.value = depthOffset;
          u.color.value.set(h.color);
        }
      }
    }
    for (const { mesh, width: px } of this.sections.outlineMeshes()) {
      const u = mesh.material.uniforms;
      u.resolution.value.set(width, height);
      u.width.value = px * ratio;
      u.depthOffset.value = depthOffset;
    }
  }

  /** Shows or hides the ground grid, on the plane through zero across `upAxis`. */
  setGrid(on: boolean, upAxis: 'z' | 'y'): void {
    if (on === this.grid.on && upAxis === this.grid.axis) return;
    this.grid.on = on;
    this.grid.setUpAxis(upAxis);
    if (!on) this.grid.mesh.visible = false;
    this.redraw();
  }

  /** The camera state last set. */
  get cameraState(): CameraState | undefined {
    return this.state;
  }

  /** The canvas's size in CSS pixels. */
  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  /** Puts the camera where the state says, for the canvas's aspect. */
  setCamera(state: CameraState): void {
    if ((state.projection === 'perspective') !== this.camera instanceof PerspectiveCamera) {
      this.three.remove(this.camera);
      this.camera =
        state.projection === 'perspective' ? new PerspectiveCamera() : new OrthographicCamera();
      this.three.add(this.camera);
    }
    this.state = state;
    placeCamera(this.camera, state, this.width / this.height);
    // The section handles find the arrow under a press with this view, even before the next draw.
    this.sections.handles?.sync();
    this.redraw();
  }

  /** The canvas's size in CSS pixels. */
  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    if (this.state) {
      this.setCamera(this.state);
    }
    this.redraw();
  }

  /** Writes a body's change. A new body has one instance where it was made. */
  applyChanges(changes: BodyChanges): ApplyResult {
    const key = bodyKey(changes.model, changes.body);
    let body = this.bodies.get(key);
    if (!body) {
      const buffers = new BodyBuffers();
      const gl = this.renderer.getContext();
      const styles = new StyleTexture(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
      const material = surfaceMaterial(
        DEFAULT_RENDER,
        () => styles,
        () => this.background,
        DEFAULT_PART_COLOR,
      ) as MeshStandardMaterial;
      const made: Body = {
        thicknessId: this.thicknessNextId++,
        model: changes.model,
        closed: changes.closed,
        bounds: new Box3(),
        buffers,
        styles,
        material,
        base: material,
        baseRender: { ...DEFAULT_RENDER },
        object: new Mesh(buffers.geometry, material),
        variants: [],
        edges: new EdgeLayer(),
        name: changes.body,
        instances: [],
        contourRevision: 0,
      };
      body = made;
      this.bodies.set(key, body);
      this.three.add(body.object);
      this.setInstances(changes.model, changes.body, [new Matrix4().elements]);
    }
    const result = body.buffers.apply(changes);
    // Face buffers can change in place, without changing the geometry object in the ID cache.
    this.contourIds.invalidate();
    if (changes.whole || changes.faces.length || changes.removedFaces.length)
      body.contourRevision++;
    body.unplaced = true;
    body.bounds.set(new Vector3(...changes.bounds.min), new Vector3(...changes.bounds.max));
    this.perspectiveBoundsStale = true;
    if (body.closed !== changes.closed) {
      body.closed = changes.closed;
      this.rebuildSections();
    }
    body.edges.apply(changes);
    // Highlighted and unhighlighted subsets must both follow changes to the body's lines.
    body.instances.forEach((instance, i) => {
      if (instance.highlights.length > 0) {
        const groups = instance.highlights.map((h) => ({
          ids: [...h.ids],
          color: h.color,
          width: h.width,
          shape: h.shape,
          radius: h.radius,
          opacity: h.opacity,
        }));
        this.setEdgeHighlight(changes.model, changes.body, i, groups);
      }
    });
    body.styles.fit(body.buffers.faceCount, body.instances.length);
    // The faces changed, so the styles must be written again for them: the restyle that follows
    // an edit must not be skipped as already written.
    for (const instance of body.instances) instance.written = undefined;
    this.redraw();
    return result;
  }

  /** Update only transforms, placing each affected body once. */
  setPlacements(
    model: string,
    name: string,
    rows: readonly { index: number; matrix: number[] }[],
  ): void {
    const body = this.bodies.get(bodyKey(model, name));
    if (!body) return;
    for (const row of rows) body.instances[row.index]?.base.fromArray(row.matrix);
    this.placeInstances(body);
    this.redraw();
  }

  /** Places a body's instances; two or more are drawn by one InstancedMesh. */
  setInstances(
    model: string,
    name: string,
    matrices: number[][],
    bodyToPart?: (number[] | undefined)[],
  ): void {
    const body = this.bodies.get(bodyKey(model, name));
    if (!body) {
      return;
    }
    // Placing every instance is skipped when no matrix or instance count has changed.
    let moved = body.unplaced || body.instances.length !== matrices.length;
    // New edge meshes need the sections' planes, and a new body mesh new caps.
    let rebuild = body.instances.length !== matrices.length;
    while (body.instances.length > matrices.length) {
      const gone = body.instances.pop();
      if (gone) {
        this.clearHighlights(gone, body.edges);
        this.clearContours(gone);
        this.three.remove(gone.edges, gone.hiddenEdges);
        gone.edges.material.dispose();
        gone.hiddenEdges.material.dispose();
      }
    }
    while (body.instances.length < matrices.length) {
      const instance: Instance = {
        base: new Matrix4(),
        offset: NO_OFFSET,
        edges: body.edges.mesh(),
        hiddenEdges: body.edges.mesh(true),
        edgeStyle: {
          strokeWidth: 1,
          opacity: 1,
          color: this.defaultEdgeColor,
          visible: true,
          showThrough: false,
        },
        highlights: [],
        contours: new Map(),
        contourDraws: [],
        curveEdges: [],
        render: { ...DEFAULT_RENDER },
        surface: 'shaded',
      };
      body.instances.push(instance);
      this.three.add(instance.edges, instance.hiddenEdges);
    }
    matrices.forEach((m, i) => {
      const base = body.instances[i].base;
      if (!moved && base.elements.some((v, k) => v !== m[k])) {
        moved = true;
      }
      base.fromArray(m);
      const local = bodyToPart?.[i];
      const previous = body.instances[i].bodyToPart;
      if (local) {
        if (!previous || local.some((v, k) => v !== previous.elements[k])) moved = true;
        body.instances[i].bodyToPart = (previous ?? new Matrix4()).fromArray(local);
      } else if (previous) {
        body.instances[i].bodyToPart = undefined;
        moved = true;
      }
    });
    const wanted = matrices.length >= 2 ? 'instanced' : 'single';
    const current = body.object instanceof InstancedMesh ? 'instanced' : 'single';
    if (wanted !== current || (wanted === 'instanced' && body.object.count !== matrices.length)) {
      const pair = this.thicknessMaterials.get(body.object);
      pair?.front.dispose();
      pair?.back.dispose();
      this.thicknessMaterials.delete(body.object);
      this.three.remove(body.object);
      if (body.object instanceof InstancedMesh) {
        body.object.dispose();
      }
      body.object =
        wanted === 'instanced'
          ? new InstancedMesh(body.buffers.geometry, body.base, matrices.length)
          : new Mesh(body.buffers.geometry, body.base);
      body.object.frustumCulled = false;
      this.three.add(body.object);
      moved = true;
      rebuild = true;
    }
    body.styles.fit(body.buffers.faceCount, matrices.length);
    if (moved) {
      this.placeInstances(body);
    }
    if (rebuild) {
      this.updateVariants(body);
    }
  }

  /** Styles faces: of every instance, or of one; every face, or one face by id. */
  setFaceStyle(
    model: string,
    name: string,
    where: { instance?: number; face?: string },
    style: FaceStyle,
  ): void {
    const body = this.bodies.get(bodyKey(model, name));
    if (!body) {
      return;
    }
    const faceIndex = where.face === undefined ? -1 : body.buffers.faceIndexOf(where.face);
    for (const instance of where.instance === undefined
      ? body.instances
      : [body.instances[where.instance]]) {
      if (instance) instance.written = undefined;
    }
    if (where.instance === undefined) {
      if (faceIndex < 0) {
        body.instances.forEach((_, i) => {
          body.styles.setInstance(i, -1, style);
        });
      } else {
        body.styles.setFace(faceIndex, style);
      }
    } else {
      body.styles.setInstance(where.instance, faceIndex, style);
    }
    if (faceIndex < 0 && style.surface) {
      const targets =
        where.instance === undefined ? body.instances : [body.instances[where.instance]];
      for (const instance of targets) {
        instance.surface = style.surface;
      }
    }
    this.updateTransparency(body);
    this.syncContours(body);
    this.updateEdges(body);
    this.redraw();
  }

  /**
   * Draws an instance's edges with these ids in their own colour and width (CSS pixels), instead
   * of its black edges. Empty `groups` restores all the black edges.
   */
  setEdgeHighlight(model: string, name: string, instance: number, groups: EdgeGroup[]): void {
    const body = this.bodies.get(bodyKey(model, name));
    const target = body?.instances[instance];
    if (!body || !target) {
      return;
    }
    this.clearHighlights(target, body.edges);
    const coloured = new Set(groups.flatMap((group) => group.ids));
    if (coloured.size > 0) {
      target.plainEdges = body.edges.excluding(coloured);
      target.edges.geometry = target.plainEdges.geometry;
      target.hiddenEdges.geometry = target.plainEdges.geometry;
    }
    for (const group of groups.filter((g) => g.ids.length > 0)) {
      const ids = new Set(group.ids);
      const layer = body.edges.subset(ids);
      const tube =
        group.shape === 'tube' && group.radius ? body.edges.tube(ids, group.radius) : null;
      const mesh = tube ?? layer.mesh();
      if (tube) tube.material.color.set(group.color);
      mesh.renderOrder = 3;
      const clip = this.sections.edgeClip(body.model);
      mesh.material.clippingPlanes = clip.planes;
      mesh.material.clipIntersection = clip.union;
      mesh.material.visible = !this.sections.hides(body.model);
      target.highlights.push({
        ids,
        color: group.color,
        width: group.width,
        shape: group.shape,
        radius: group.radius,
        opacity: group.opacity ?? 1,
        layer,
        mesh,
      });
      this.three.add(mesh);
    }
    this.placeInstances(body);
    this.updateEdges(body);
    this.redraw();
  }

  private clearHighlights(instance: Instance, edges: EdgeLayer): void {
    instance.edges.geometry = edges.geometry;
    instance.hiddenEdges.geometry = edges.geometry;
    instance.plainEdges?.dispose();
    instance.plainEdges = undefined;
    for (const h of instance.highlights) {
      this.three.remove(h.mesh);
      h.mesh.material.dispose();
      if (h.mesh.material instanceof MeshBasicMaterial) h.mesh.geometry.dispose();
      h.layer.dispose();
    }
    instance.highlights = [];
  }

  /** Temporary face boundaries use real CAD edge IDs and never change saved styles. */
  setTemporaryEdges(
    name: string,
    rows: Array<{
      model: string;
      body: string;
      instance: number;
      group: EdgeGroup;
    }>,
  ): void {
    this.temporaryEdges.set(name, rows);
    for (const body of this.bodies.values()) {
      body.instances.forEach((_, i) => {
        this.syncEdgeHighlights(body, i);
      });
    }
  }

  /** Preview contours are temporary styles on their host faces, not CAD edge IDs. */
  setTemporaryContours(
    name: string,
    rows: Array<{ model: string; body: string; instance: number; face: string; style: CurveStyle }>,
  ): void {
    this.temporaryContours.set(name, rows);
    for (const body of this.bodies.values()) this.syncContours(body);
    this.redraw();
  }

  private syncContours(body: Body): void {
    const previews = [...this.temporaryContours.values()].flat();
    const faces = body.buffers.faces();
    body.instances.forEach((instance, i) => {
      const row = new Map(instance.contours);
      const previewFaces = new Set<string>();
      for (const preview of previews) {
        if (
          preview.model !== body.model ||
          preview.body !== body.name ||
          preview.instance !== i ||
          !faces.has(preview.face)
        )
          continue;
        row.set(body.buffers.faceIndexOf(preview.face), preview.style);
        previewFaces.add(preview.face);
      }
      const groups: Array<{ faces: string[]; style: CurveStyle; preview: boolean }> = [];
      for (const id of faces.keys()) {
        const index = body.buffers.faceIndexOf(id);
        const style = row.get(index);
        if (style && body.styles.contourShown(i, index))
          groups.push({ faces: [id], style, preview: previewFaces.has(id) });
      }
      const key = JSON.stringify(groups.map((g) => g.faces[0]));
      if (instance.contourKey === key) {
        groups.forEach((group, index) => {
          const draw = instance.contourDraws[index];
          draw.style = group.style;
          draw.preview = group.preview;
        });
        this.updateEdges(body);
        return;
      }
      this.clearContours(instance);
      instance.contourKey = key;
      for (const group of groups) {
        const layer = new EdgeLayer();
        const mesh = layer.mesh();
        const hidden = layer.mesh(true);
        const clip = this.sections.edgeClip(body.model);
        for (const line of [mesh, hidden]) {
          line.material.clippingPlanes = clip.planes;
          line.material.clipIntersection = clip.union;
          this.three.add(line);
        }
        instance.contourDraws.push({
          key: '',
          faces: group.faces,
          segmentFaces: [],
          style: group.style,
          preview: group.preview,
          layer,
          mesh,
          hidden,
        });
      }
      this.updateEdges(body);
    });
  }

  private clearContours(instance: Instance): void {
    for (const draw of instance.contourDraws) {
      this.three.remove(draw.mesh, draw.hidden);
      draw.mesh.material.dispose();
      draw.hidden.material.dispose();
      draw.layer.dispose();
    }
    instance.contourDraws = [];
    instance.contourKey = undefined;
  }

  /** Rebuild only when the view, a placement, the mesh or enabled faces changed. */
  private updateContours(camera: OrthographicCamera | PerspectiveCamera): void {
    const view =
      camera instanceof OrthographicCamera
        ? camera.quaternion.toArray()
        : [...camera.quaternion.toArray(), ...camera.position.toArray()];
    for (const body of this.bodies.values()) {
      body.instances.forEach((instance) => {
        if (
          this.sections.hides(body.model) ||
          !instance.contourDraws.some((draw) => draw.mesh.visible && draw.mesh.material.visible)
        )
          return;
        const matrix = placed(instance);
        const key = JSON.stringify([view, body.contourRevision, ...matrix.elements]);
        for (const draw of instance.contourDraws) {
          if (!draw.mesh.visible || !draw.mesh.material.visible || draw.key === key) continue;
          const starts: number[] = [],
            ends: number[] = [];
          draw.segmentFaces = [];
          for (const id of draw.faces) {
            const face = body.buffers.faceMesh(id);
            if (!face) continue;
            const segments = contourSegments(face, matrix, camera);
            for (let n = 0; n < segments.starts.length / 3; n++) draw.segmentFaces.push(id);
            for (const value of segments.starts) starts.push(value);
            for (const value of segments.ends) ends.push(value);
          }
          const faceIndexes = Float32Array.from(draw.segmentFaces, (id) =>
            body.buffers.faceIndexOf(id),
          );
          draw.layer.setSegments(new Float32Array(starts), new Float32Array(ends), faceIndexes);
          const size = body.bounds.getSize(new Vector3()).length() * 0.5;
          const e = matrix.elements;
          const scale = Math.max(
            Math.hypot(e[0], e[1], e[2]),
            Math.hypot(e[4], e[5], e[6]),
            Math.hypot(e[8], e[9], e[10]),
          );
          for (const mesh of [draw.mesh, draw.hidden])
            mesh.material.uniforms.contourRadius.value = size * scale;
          draw.key = key;
          for (const mesh of [draw.mesh, draw.hidden]) {
            mesh.matrix.copy(matrix);
            mesh.matrixWorldNeedsUpdate = true;
          }
        }
      });
    }
  }

  private syncEdgeHighlights(body: Body, i: number): void {
    const instance = body.instances[i];
    if (!instance) return;
    const persistent = instance.curveEdges;
    const styled = new Set(persistent.flatMap((group) => group.ids));
    const temporary = [...this.temporaryEdges.values()]
      .flat()
      .filter((row) => row.model === body.model && row.body === body.name && row.instance === i)
      .map((row) => ({
        ...row.group,
        ids: row.group.ids.filter((id) => {
          if (styled.has(id)) return false;
          styled.add(id);
          return true;
        }),
      }))
      .filter((group) => group.ids.length > 0);
    const groups = [...persistent, ...temporary];
    const drawn = instance.highlights.map((h) => ({
      ids: [...h.ids],
      color: h.color,
      width: h.width,
      shape: h.shape,
      radius: h.radius,
      ...(h.opacity !== 1 ? { opacity: h.opacity } : {}),
    }));
    if (JSON.stringify(drawn) !== JSON.stringify(groups))
      this.setEdgeHighlight(body.model, body.name, i, groups);
  }

  /** Styles an instance's edges (all instances when `instance` is left out). */
  setEdgeStyle(model: string, name: string, instance: number | undefined, style: EdgeStyle): void {
    const body = this.bodies.get(bodyKey(model, name));
    if (!body) {
      return;
    }
    const targets = instance === undefined ? body.instances : [body.instances[instance]];
    for (const target of targets) {
      Object.assign(target.edgeStyle, style);
    }
    this.updateEdges(body);
    this.redraw();
  }

  /**
   * Moves an instance from where the model places it: its matrix times this move, from the right.
   * `duration` eases from the old move to the new one, in ms.
   */
  setOffset(model: string, name: string, instance: number, offset: Offset, duration = 0): void {
    const body = this.bodies.get(bodyKey(model, name));
    const target = body?.instances[instance];
    if (!body || !target) {
      return;
    }
    const from = target.offset;
    // An instance already where it is asked to be is not placed again, as placing one instance
    // places every instance of the body.
    if (duration <= 0 && !body.unplaced && sameOffset(from, offset)) {
      return;
    }
    if (duration <= 0) {
      target.offset = offset;
      this.placeInstances(body);
      this.redraw();
      return;
    }
    let start: number | undefined;
    this.animations.add((now) => {
      start ??= now;
      const t = Math.min(1, (now - start) / duration);
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const mix = (a: number[], b: number[]) => a.map((v, k) => v + (b[k] - v) * e);
      target.offset = {
        position: mix(from.position, offset.position) as Offset['position'],
        rotation: mix(from.rotation, offset.rotation) as Offset['rotation'],
      };
      this.placeInstances(body);
      return t < 1;
    });
    this.redraw();
  }

  /**
   * Styles and moves every instance of a body, as `setFaceStyle`, `setEdgeStyle` and `setOffset`
   * would for each, then updates the body's transparency, edges and placements once.
   */
  styleInstances(
    model: string,
    name: string,
    rows: Array<{
      face: FaceStyle;
      faces: Array<{ id: string; style: FaceStyle }>;
      contours?: Array<{ id: string; style: CurveStyle }>;
      edge: EdgeStyle;
      /** Edges in their own colour and width; left out, the instance keeps the ones it has. */
      edges?: EdgeGroup[];
      /** How the surface is drawn; left out, the default way. */
      render?: RenderStyle;
      offset: Offset;
      duration: number;
    }>,
  ): void {
    const body = this.bodies.get(bodyKey(model, name));
    if (!body) {
      return;
    }
    let moved = body.unplaced ?? false;
    let drawnAnotherWay = false;
    rows.forEach((row, i) => {
      const instance = body.instances[i];
      if (!instance) {
        return;
      }
      // Writing the styles an instance already has changes nothing, so it is skipped.
      // The instance's side is its faces' side, unless a face sets its own.
      const own = { ...row.face, side: row.face.side ?? (row.render ?? DEFAULT_RENDER).side };
      const written = JSON.stringify([own, row.faces]);
      if (instance.written !== written) {
        const from = instance.faceStyles;
        const to = { face: own, faces: new Map(row.faces.map((f) => [f.id, f.style])) };
        const write = (face: FaceStyle, faces: Map<string, FaceStyle>) => {
          body.styles.setInstance(i, -1, face);
          for (const [id, style] of faces) {
            body.styles.setInstance(i, body.buffers.faceIndexOf(id), style);
          }
        };
        instance.fade = undefined;
        if (row.duration > 0 && from) {
          // Colour and opacity ease from what was drawn to the new styles over the duration
          // (Cinema's `transition`); what cannot ease, as being shown or not, changes at once.
          const fade = {};
          instance.fade = fade;
          let start: number | null = null;
          this.animate((now) => {
            if (instance.fade !== fade || !this.bodies.has(bodyKey(model, name))) return false;
            start ??= now;
            const t = Math.min(1, (now - start) / row.duration);
            const faces = new Map(
              [...to.faces].map(([id, style]) => [
                id,
                mixFace(from.faces.get(id) ?? from.face, style, t),
              ]),
            );
            write(mixFace(from.face, to.face, t), faces);
            this.updateTransparency(body);
            this.redraw();
            return t < 1;
          });
          write(
            from.face,
            new Map([...to.faces].map(([id]) => [id, from.faces.get(id) ?? from.face])),
          );
        } else {
          write(to.face, to.faces);
        }
        instance.faceStyles = to;
        instance.written = written;
        const hidden = (style: FaceStyle) =>
          style.visible === false || style.surface === 'wireframe';
        const shown = JSON.stringify([
          hidden(row.face),
          row.faces.filter((f) => hidden(f.style)).map((f) => f.id),
        ]);
        if (instance.shown !== shown) {
          instance.shown = shown;
          this.sections.moved();
        }
      }
      if (row.face.surface) {
        instance.surface = row.face.surface;
      }
      Object.assign(instance.edgeStyle, row.edge);
      instance.contours = new Map(
        (row.contours ?? []).map(({ id, style }) => [body.buffers.faceIndexOf(id), style]),
      );
      if (row.edges) {
        instance.curveEdges = row.edges;
      }
      if (row.edges) this.syncEdgeHighlights(body, i);
      if (row.duration <= 0 && !sameOffset(instance.offset, row.offset)) {
        instance.offset = row.offset;
        moved = true;
      }
      const render = row.render ?? DEFAULT_RENDER;
      if (renderKey(render) !== renderKey(instance.render)) {
        instance.render = { ...render };
        drawnAnotherWay = true;
      }
    });
    body.styles.fit(body.buffers.faceCount, body.instances.length);
    this.syncContours(body);
    if (drawnAnotherWay) {
      this.updateVariants(body);
    }
    this.updateTransparency(body);
    this.updateEdges(body);
    if (moved) {
      this.placeInstances(body);
    }
    rows.forEach((row, i) => {
      if (row.duration > 0) {
        this.setOffset(model, name, i, row.offset, row.duration);
      }
    });
    this.redraw();
  }

  /** Takes a body out of the scene. */
  removeBody(model: string, name: string): void {
    const key = bodyKey(model, name);
    const body = this.bodies.get(key);
    if (body) {
      this.setInstances(model, name, []);
      this.three.remove(body.object);
      for (const mesh of [body.object, ...body.variants.map((v) => v.object)]) {
        const pair = this.thicknessMaterials.get(mesh);
        pair?.front.dispose();
        pair?.back.dispose();
        this.thicknessMaterials.delete(mesh);
      }
      for (const v of body.variants) {
        this.three.remove(v.object);
        v.object.dispose();
        disposeSurface(solidOf(v.object));
      }
      if (body.base !== body.material) disposeSurface(body.base);
      body.buffers.geometry.dispose();
      body.edges.dispose();
      disposeSurface(body.material);
      body.styles.dispose();
      this.bodies.delete(key);
      this.perspectiveBoundsStale = true;
      this.rebuildSections();
      this.redraw();
    }
  }

  /** Cuts the bodies at these sections, replacing those set before. */
  setSections(list: readonly SectionDraw[]): void {
    const shape = (sections: readonly SectionDraw[]) =>
      JSON.stringify(sections.map((s) => ({ ...s, plane: null })));
    if (shape(list) !== shape(this.sections.sections)) this.clearThicknessCaps();
    this.sections.set(list);
    this.redraw();
  }

  /**
   * Draws the scene into `target` with `camera`, `width` × `height` device pixels, with outlines
   * where instances have them; gives the target that holds the picture.
   */
  /** Display layers marked non-capture are removed while a picture is drawn. */
  private captureLayerMode: (on: boolean) => void = () => {};
  setCaptureLayerMode(change: (on: boolean) => void): void {
    this.captureLayerMode = change;
  }
  beginCapture(): () => void {
    this.captureLayerMode(true);
    return () => this.captureLayerMode(false);
  }

  drawInto(
    target: WebGLRenderTarget,
    camera: OrthographicCamera | PerspectiveCamera,
    width: number,
    height: number,
    ratio = this.renderer.getPixelRatio(),
    state = this.state,
  ): { picture: WebGLRenderTarget; dispose(): void } {
    if (state)
      for (const before of this.beforeDraw) before(camera, state, width / ratio, height / ratio);
    this.prepareSections();
    this.updateLookRanges(camera);
    this.updateThickness(camera, width, height);
    // The grid is a tool of the live view, as the view cube is: not in a picture.
    const grid = this.grid.mesh.visible;
    this.grid.mesh.visible = false;
    this.updateContours(camera);
    this.setEdgeResolution(width, height, ratio, camera);
    this.prepareContourDepth(camera, width, height);
    try {
      const outlines = this.outlineDraw();
      if (outlines.groups.size === 0) {
        this.renderer.setRenderTarget(target);
        this.renderer.clear();
        this.renderer.render(this.three, camera);
        return { picture: target, dispose: () => {} };
      }
      this.outlines.drawToTarget(camera, outlines, target, width, height, ratio);
      return { picture: target, dispose: () => {} };
    } finally {
      this.grid.mesh.visible = grid;
    }
  }

  /** The meshes to outline by colour, and the bodies' surfaces, which alone can hide an outline. */
  private outlineDraw(): OutlineDraw {
    const groups: OutlineGroups = new Map();
    const surfaces = new Set<Object3D>();
    const front = new Set<Object3D>();
    const add = (color: string | null, object: Object3D) => {
      if (!color || !object.visible) return;
      const list = groups.get(color) ?? [];
      list.push(object);
      groups.set(color, list);
    };
    for (const body of this.bodies.values()) {
      surfaces.add(body.object);
      for (const v of body.variants) surfaces.add(v.object);
      // A slice-only section hides the body: no line round it.
      if (body.instances.length === 0 || this.sections.hides(body.model)) continue;
      const base = body.baseRender;
      add(base.outline, body.object);
      if (base.outline && base.outlineDepth === 'front') front.add(body.object);
      for (const v of body.variants) {
        const r = v.render;
        add(r.outline, v.object);
        if (r.outline && r.outlineDepth === 'front') front.add(v.object);
      }
    }
    const keep = new Set<Object3D>(this.depthClear ? [this.depthClear] : []);
    return { groups, surfaces, front, keep };
  }

  /** Makes the section planes and caps ready to draw: before every draw, and before a capture. */
  prepareSections(): void {
    this.sections.prepare(() => this.sectionBodies());
  }

  /** Has the sections give the bodies their planes and make their caps again before the next draw. */
  private rebuildSections(): void {
    this.clearThicknessCaps();
    this.sections.invalidate();
  }

  private sectionBodies(): SectionBody[] {
    return [...this.bodies.values()].map((body) => ({
      model: body.model,
      object: body.object,
      materials: () =>
        [body.base, ...body.variants.map((v) => solidOf(v.object))].flatMap((m) => {
          const seeThrough = seeThroughOf(m);
          return seeThrough ? [m, seeThrough] : [m];
        }),
      styles: () => body.styles,
      closed: body.closed,
      capVisible: () => body.instances.map((i) => (i.faceStyles?.face.opacity ?? 1) >= 1),
      geometry: body.buffers.geometry,
      placements: () => body.instances.map((instance) => placed(instance)),
      bounds: () => {
        const box = new Box3();
        if (body.bounds.isEmpty()) return box;
        for (const instance of body.instances)
          box.union(body.bounds.clone().applyMatrix4(placed(instance)));
        return box;
      },
      surface: body.material,
      looks: () =>
        body.instances.map((i) => {
          const face = i.faceStyles?.face;
          return {
            color: face?.color ?? '',
            shown: face?.visible !== false && face?.surface !== 'wireframe',
          };
        }),
      edgeMeshes: () => body.instances.map((i) => i.edges),
      edgeMaterials: () =>
        body.instances.flatMap((i) => [
          i.edges.material,
          i.hiddenEdges.material,
          ...i.highlights.map((h) => h.mesh.material),
          ...i.contourDraws.flatMap((d) => [d.mesh.material, d.hidden.material]),
        ]),
    }));
  }

  /** The placed bodies, including faces that hide faces behind them in a box selection. */
  idDraws(): IdDraw[] {
    this.prepareSections();
    let base = 0;
    const draws: IdDraw[] = [];
    for (const [key, body] of this.bodies) {
      if (this.sections.hides(body.model) || body.instances.length === 0) continue;
      const faceCount = body.buffers.faceCount;
      const faceIds: (string | undefined)[] = Array(faceCount).fill(undefined);
      for (const id of body.buffers.faces().keys()) faceIds[body.buffers.faceIndexOf(id)] = id;
      const draw: IdDraw = {
        geometry: body.buffers.geometry,
        matrices: body.instances.map((instance) => placed(instance)),
        styles: body.styles,
        planes: body.base.clippingPlanes ?? [],
        clipIntersection: body.base.clipIntersection,
        faceCount,
        base,
        model: body.model,
        body: key.slice(body.model.length + 1),
        faceIds,
      };
      draws.push(draw);
      base += faceCount * body.instances.length;
    }
    return draws;
  }

  /** A hit on the outer half of a contour, where there is no surface triangle to pick. */
  contourHit(
    x: number,
    y: number,
    rect: { left: number; top: number; width: number; height: number },
  ):
    | {
        model: string;
        body: string;
        instance: number;
        face: string;
        point: [number, number, number];
      }
    | undefined {
    this.updateContours(this.camera);
    let best:
      | {
          distance: number;
          depth: number;
          model: string;
          body: string;
          instance: number;
          face: string;
          point: [number, number, number];
        }
      | undefined;
    const ray = new Raycaster();
    ray.setFromCamera(
      new Vector2(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2),
      this.camera,
    );
    // Orthographic cameras sit at the target; visible geometry can be behind that point.
    if (this.camera instanceof OrthographicCamera)
      ray.ray.origin.addScaledVector(ray.ray.direction, -this.camera.far);
    const start = new Vector3(),
      end = new Vector3(),
      a = new Vector3(),
      b = new Vector3(),
      point = new Vector3();
    for (const body of this.bodies.values()) {
      body.instances.forEach((instance, index) => {
        for (const draw of instance.contourDraws) {
          if (!draw.mesh.visible || !draw.mesh.material.visible || this.sections.hides(body.model))
            continue;
          const starts = draw.layer.geometry.getAttribute('instanceStart');
          const ends = draw.layer.geometry.getAttribute('instanceEnd');
          const matrix = draw.mesh.matrix;
          for (let n = 0; n < draw.layer.geometry.instanceCount; n++) {
            start.fromBufferAttribute(starts, n).applyMatrix4(matrix);
            end.fromBufferAttribute(ends, n).applyMatrix4(matrix);
            a.copy(start).project(this.camera);
            b.copy(end).project(this.camera);
            const ax = rect.left + (a.x + 1) * rect.width * 0.5;
            const ay = rect.top + (1 - a.y) * rect.height * 0.5;
            const dx = (b.x - a.x) * rect.width * 0.5;
            const dy = (a.y - b.y) * rect.height * 0.5;
            const length = dx * dx + dy * dy;
            const t = length
              ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length))
              : 0;
            const distance = Math.hypot(ax + t * dx - x, ay + t * dy - y);
            if (distance > draw.style.width * 0.5 + 0.5) continue;
            point.copy(start).lerp(end, t);
            if (!this.sections.keeps(body.model, point.toArray())) continue;
            // Preview, x-ray and show-through lines are deliberately drawn over other faces.
            if (
              !draw.preview &&
              instance.render.depthMode === 'normal' &&
              !instance.edgeStyle.showThrough &&
              !this.contourVisibleOnRay(ray, point, body, index, draw.segmentFaces[n])
            )
              continue;
            const depth = a.z + (b.z - a.z) * t;
            if (
              best &&
              (distance > best.distance + 0.01 ||
                (Math.abs(distance - best.distance) <= 0.01 && depth >= best.depth))
            )
              continue;
            best = {
              distance,
              depth,
              model: body.model,
              body: body.name,
              instance: index,
              face: draw.segmentFaces[n],
              point: point.toArray() as [number, number, number],
            };
          }
        }
      });
    }
    return best;
  }

  /** Test every drawn surface, including unpickable ones, before accepting a contour pick. */
  private contourVisibleOnRay(
    ray: Raycaster,
    point: Vector3,
    host: Body,
    hostInstance: number,
    hostFace: string,
  ): boolean {
    const distance = point.distanceTo(ray.ray.origin);
    for (const body of this.bodies.values()) {
      if (this.sections.hides(body.model)) continue;
      if (!body.buffers.geometry.getAttribute('faceIndex')) continue;
      for (const [index, instance] of body.instances.entries()) {
        const mesh = new Mesh(body.buffers.geometry, new MeshBasicMaterial({ side: DoubleSide }));
        mesh.matrixAutoUpdate = false;
        mesh.matrixWorld.copy(placed(instance));
        const hits = ray.intersectObject(mesh, false);
        mesh.material.dispose();
        for (const hit of hits) {
          if (hit.distance >= distance - 1e-4 || hit.faceIndex == null) continue;
          const face = body.buffers.faceAt(hit.faceIndex);
          if (!face) continue;
          const faceIndex = body.buffers.faceIndexOf(face);
          if (!this.sections.keeps(body.model, hit.point.toArray())) continue;
          const alpha = (body.styles.texture.image.data as Float32Array)[
            (index * body.styles.texture.image.width + faceIndex) * 4 + 3
          ];
          const side = Math.floor(alpha / 6);
          const mode = Math.floor((alpha - 6 * side) / 2);
          if (mode > 1 || (mode === 0 && alpha - 6 * side <= 0)) continue;
          if (!hit.face) continue;
          const normal = hit.face.normal
            .clone()
            .applyMatrix3(new Matrix3().getNormalMatrix(mesh.matrixWorld));
          const front = normal.dot(ray.ray.direction) < 0;
          if ((side === 0 && !front) || (side === 1 && front)) continue;
          // The host surface may lie slightly in front of its line at a curved tangent.
          if (
            body === host &&
            index === hostInstance &&
            face === hostFace &&
            distance - hit.distance < body.bounds.getSize(new Vector3()).length() * 0.01
          )
            continue;
          return false;
        }
      }
    }
    return true;
  }

  /** A body's drawn object, for tests and picking. */
  object(model: string, name: string): Mesh | InstancedMesh | undefined {
    return this.bodies.get(bodyKey(model, name))?.object;
  }

  /** A body's buffers. */
  buffers(model: string, name: string): BodyBuffers | undefined {
    return this.bodies.get(bodyKey(model, name))?.buffers;
  }

  /** Each instance's matrix as drawn: the occurrence placement times its style move times the body placement. */
  instanceMatrices(model: string, name: string): Matrix4[] {
    const body = this.bodies.get(bodyKey(model, name));
    return body ? body.instances.map((i) => placed(i)) : [];
  }

  /** Stops drawing and frees the GPU's memory. */
  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    this.sections.dispose();
    this.contourIds.dispose();
    this.outlines.dispose();
    this.grid.dispose();
    this.thicknessTargets.destroy();
    this.clearThicknessMaterials();
    for (const [key, body] of [...this.bodies]) {
      const [model, name] = key.split('\u0000');
      this.removeBody(model, name);
      body.material.dispose();
    }
    this.renderer.dispose();
    // A browser keeps a few WebGL contexts and drops the oldest when one more is made: release this.
    this.onContext = () => {};
    this.onDraw = () => {};
    this.renderer.forceContextLoss();
  }

  private placeInstances(body: Body): void {
    body.unplaced = false;
    this.perspectiveBoundsStale = true;
    this.sections.moved();
    const matrices = body.instances.map((i) => placed(i));
    body.placed = matrices.map((m) => m.elements);
    if (body.object instanceof InstancedMesh) {
      // Each mesh draws its own instances; the others are at zero size.
      const drawnElsewhere = new Set(body.variants.flatMap((v) => [...v.members]));
      for (const [object, draws] of [
        [body.object, (i: number) => !drawnElsewhere.has(i)] as const,
        ...body.variants.map((v) => [v.object, (i: number) => v.members.has(i)] as const),
      ]) {
        matrices.forEach((m, i) => {
          object.setMatrixAt(i, draws(i) ? m : ZERO_SIZE);
        });
        object.instanceMatrix.needsUpdate = true;
        object.computeBoundingSphere();
        object.computeBoundingBox();
      }
    } else {
      body.object.matrixAutoUpdate = false;
      body.object.matrix.copy(matrices[0] ?? new Matrix4());
      body.object.matrixWorldNeedsUpdate = true;
      body.object.visible = matrices.length > 0;
    }
    body.instances.forEach((instance, i) => {
      for (const mesh of [
        instance.edges,
        instance.hiddenEdges,
        ...instance.highlights.map((h) => h.mesh),
        ...instance.contourDraws.flatMap((d) => [d.mesh, d.hidden]),
      ]) {
        mesh.matrix.copy(matrices[i]);
        mesh.matrixWorldNeedsUpdate = true;
      }
    });
  }

  /** Whether every body's edges behind surfaces are drawn too, fainter. */
  get showHiddenEdges(): boolean {
    return this.hiddenEdges;
  }

  set showHiddenEdges(on: boolean) {
    this.hiddenEdges = on;
    for (const body of this.bodies.values()) {
      this.updateEdges(body);
    }
    this.redraw();
  }

  private updateEdges(body: Body): void {
    for (const instance of body.instances) {
      const style = instance.edgeStyle;
      const alpha = Math.max(0, Math.min(1, style.opacity));
      instance.edges.visible = style.visible && alpha > 0;
      for (const h of instance.highlights) {
        h.mesh.visible = style.visible && alpha * h.opacity > 0 && !this.sections.hides(body.model);
      }
      // `wireframe` draws every edge; `showThrough` adds the hidden ones, fainter.
      instance.hiddenEdges.visible =
        style.visible &&
        alpha > 0 &&
        (style.showThrough || this.hiddenEdges || instance.surface === 'wireframe');
      instance.edges.material.uniforms.opacity.value = alpha;
      instance.hiddenEdges.material.uniforms.opacity.value =
        alpha * (instance.surface === 'wireframe' ? 1 : 0.3);
      // An instance drawn over the rest, or through it, draws its edges so too.
      const depth = instance.render.depthMode;
      const lines: Array<[EdgeMesh | Mesh<BufferGeometry, MeshBasicMaterial>, number]> = [
        [instance.edges, 1],
        [instance.hiddenEdges, 2],
        ...instance.highlights.map((h): [EdgeHighlight['mesh'], number] => [h.mesh, 3]),
      ];
      for (const draw of instance.contourDraws) {
        const visible =
          !this.sections.hides(body.model) &&
          (instance.surface === 'shaded' || instance.surface === 'wireframe') &&
          instance.render.computedMaterial === 'none';
        draw.mesh.visible = visible;
        draw.hidden.visible =
          visible &&
          !draw.preview &&
          (style.showThrough || this.hiddenEdges || instance.surface === 'wireframe');
        draw.hidden.material.uniforms.opacity.value = instance.surface === 'wireframe' ? 1 : 0.3;
        draw.mesh.renderOrder = draw.preview
          ? 7
          : depth === 'normal'
            ? 1
            : renderOrder(instance.render) + 0.1;
        draw.hidden.renderOrder = depth === 'normal' ? 2 : renderOrder(instance.render) + 0.2;
        const manualDepth = visible && !draw.preview && depth === 'normal';
        if (Boolean(draw.mesh.material.defines?.CONTOUR_DEPTH) !== manualDepth) {
          draw.mesh.material.defines = manualDepth ? { CONTOUR_DEPTH: 1 } : {};
          draw.mesh.material.needsUpdate = true;
        }
        draw.mesh.material.depthTest = !draw.preview && depth !== 'xray' && !manualDepth;
        draw.mesh.material.transparent = draw.preview || depth !== 'normal';
        draw.mesh.material.depthWrite = !draw.preview && depth !== 'xray';
        draw.hidden.material.depthTest = true;
      }
      for (const [mesh, order] of lines) {
        const hidden = mesh === instance.hiddenEdges;
        mesh.renderOrder = depth === 'normal' ? order : renderOrder(instance.render) + order / 10;
        const tube = mesh.material instanceof MeshBasicMaterial;
        const highlight = instance.highlights.find((h) => h.mesh === mesh);
        const opacity = alpha * (highlight?.opacity ?? 1);
        if (highlight) {
          if (mesh.material instanceof MeshBasicMaterial) mesh.material.opacity = opacity;
          else mesh.material.uniforms.opacity.value = opacity;
          mesh.visible = style.visible && opacity > 0 && !this.sections.hides(body.model);
        }
        mesh.material.transparent =
          hidden || opacity < 1 || depth !== 'normal' || (tube && style.showThrough);
        mesh.material.depthWrite = !hidden && opacity === 1;
        // Only line edges have a faint hidden pass. Tubes draw once, through other parts when asked.
        mesh.material.depthTest = tube
          ? depth !== 'xray' && !style.showThrough
          : depth !== 'xray' || hidden;
      }
    }
  }

  /** Depth-test the visible entry, then the nearest exit behind it. */
  updateThickness(
    camera: OrthographicCamera | PerspectiveCamera,
    width: number,
    height: number,
  ): void {
    const looks = [...this.bodies.values()].flatMap((body) =>
      [body.base, ...body.variants.map((v) => solidOf(v.object))].flatMap((m) =>
        m.userData.thickness ? [m.userData.thickness as ThicknessLook] : [],
      ),
    );
    if (looks.length === 0) {
      this.thicknessTargets.dispose();
      this.clearThicknessMaterials();
      return;
    }
    this.thicknessTargets.fit(width, height);
    const { front, back } = this.thicknessTargets;
    if (!front || !back) return;
    const savedTarget = this.renderer.getRenderTarget();
    const clearColor = this.renderer.getClearColor(new Color()).clone();
    const clearAlpha = this.renderer.getClearAlpha();
    const sceneBackground = this.three.background;
    this.three.background = null;
    const kept = new Map<Mesh, { visible: boolean; material: Material | Material[] }>();
    const surfaces = new Map<Mesh, { body: Body; identity: number }>();
    for (const body of this.bodies.values()) {
      surfaces.set(body.object, { body, identity: body.thicknessId });
      for (const v of body.variants) surfaces.set(v.object, { body, identity: body.thicknessId });
    }
    const perspective = camera instanceof PerspectiveCamera;
    const occluders = new Set(this.sections.idOccluders());
    for (const [mesh, pair] of this.thicknessMaterials) {
      if (surfaces.has(mesh) && pair.perspective === perspective) continue;
      pair.front.dispose();
      pair.back.dispose();
      this.thicknessMaterials.delete(mesh);
    }
    for (const [mesh, pair] of this.thicknessCaps) {
      if (occluders.has(mesh) && pair.perspective === perspective) continue;
      pair.front.dispose();
      pair.back.dispose();
      this.thicknessCaps.delete(mesh);
    }
    for (const child of this.three.children) {
      if (!(child instanceof Mesh)) continue;
      kept.set(child, { visible: child.visible, material: child.material });
      if (!surfaces.has(child) && !occluders.has(child)) child.visible = false;
    }
    this.renderer.setClearColor(0x000000, 0);
    try {
      for (const [target, side] of [
        [front, FrontSide],
        [back, BackSide],
      ] as const) {
        for (const [mesh, { body, identity }] of surfaces) {
          if (this.sections.hides(body.model)) {
            mesh.visible = false;
            continue;
          }
          mesh.visible = kept.get(mesh)?.visible ?? false;
          let pair = this.thicknessMaterials.get(mesh);
          if (!pair) {
            const entry = { value: front.texture as WebGLRenderTarget['texture'] | null };
            pair = {
              front: depthSurface(
                () => body.styles,
                () => this.background,
                perspective,
                undefined,
                identity,
              ),
              back: depthSurface(
                () => body.styles,
                () => this.background,
                perspective,
                entry,
                identity,
              ),
              entry,
              perspective,
            };
            pair.front.side = FrontSide;
            pair.back.side = BackSide;
            this.thicknessMaterials.set(mesh, pair);
          }
          pair.entry.value = front.texture;
          const material = side === FrontSide ? pair.front : pair.back;
          // Sections have already set each original material's clipping planes.
          const saved = kept.get(mesh)?.material;
          const original = Array.isArray(saved) ? saved[0] : saved;
          material.clippingPlanes = original?.clippingPlanes ?? null;
          material.clipIntersection = original?.clipIntersection ?? false;
          mesh.material = material;
        }
        for (const mesh of occluders) {
          if (mesh.name !== 'section cap') continue; // Stencil meshes keep their counting material.
          // The plane normal points into the retained half-space.
          const entering =
            mesh.getWorldDirection(new Vector3()).dot(camera.getWorldDirection(new Vector3())) > 0;
          mesh.visible = (side === FrontSide) === entering && (kept.get(mesh)?.visible ?? false);
          if (!mesh.visible) continue;
          let pair = this.thicknessCaps.get(mesh);
          if (!pair) {
            const original = kept.get(mesh)?.material as MeshStandardMaterial;
            const identity = surfaces.get(mesh.userData.thicknessBody as Mesh)?.identity ?? 0;
            const entry = { value: front.texture as WebGLRenderTarget['texture'] | null };
            const make = (isBack: boolean) => {
              const material = original.clone();
              material.side = DoubleSide;
              material.onBeforeCompile = (shader) =>
                depthShader(shader, perspective, isBack ? entry : undefined, identity, isBack);
              return material;
            };
            pair = { front: make(false), back: make(true), entry, perspective };
            this.thicknessCaps.set(mesh, pair);
          }
          pair.entry.value = front.texture;
          mesh.material = side === FrontSide ? pair.front : pair.back;
        }
        this.renderer.setRenderTarget(target);
        this.renderer.clear(true, true, true);
        this.renderer.render(this.three, camera);
      }
    } finally {
      for (const [mesh, state] of kept) {
        mesh.visible = state.visible;
        mesh.material = state.material;
      }
      this.renderer.setRenderTarget(savedTarget);
      this.renderer.setClearColor(clearColor, clearAlpha);
      this.three.background = sceneBackground;
    }
    const maximum = this.thicknessTargets.reduce(this.renderer);
    this.renderer.setRenderTarget(savedTarget);
    for (const look of looks) {
      look.uniforms.thicknessFront.value = front.texture;
      look.uniforms.thicknessBack.value = back.texture;
      look.uniforms.thicknessMaximum.value = maximum;
    }
  }

  private clearThicknessCaps(): void {
    for (const pair of this.thicknessCaps.values()) {
      pair.front.dispose();
      pair.back.dispose();
    }
    this.thicknessCaps.clear();
  }

  private clearThicknessMaterials(): void {
    for (const cache of [this.thicknessMaterials, this.thicknessCaps]) {
      for (const pair of cache.values()) {
        pair.front.dispose();
        pair.back.dispose();
      }
      cache.clear();
    }
  }

  private updateVariants(body: Body): void {
    for (const v of body.variants) {
      const pair = this.thicknessMaterials.get(v.object);
      pair?.front.dispose();
      pair?.back.dispose();
      this.thicknessMaterials.delete(v.object);
      this.three.remove(v.object);
      v.object.dispose();
      disposeSurface(solidOf(v.object));
    }
    body.variants = [];
    const keys = body.instances.map((i) => renderKey(i.render));
    const counts = new Map<string, number>();
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
    const plain = renderKey(DEFAULT_RENDER);
    let baseKey = plain;
    for (const [k, n] of counts) {
      if (n > (counts.get(baseKey) ?? 0)) baseKey = k;
    }
    const make = (render: RenderStyle) =>
      surfaceMaterial(
        render,
        () => body.styles,
        () => this.background,
        DEFAULT_PART_COLOR,
      );
    if (body.base !== body.material) disposeSurface(body.base);
    body.baseRender = { ...(body.instances[keys.indexOf(baseKey)]?.render ?? DEFAULT_RENDER) };
    body.base = baseKey === plain ? body.material : make(body.baseRender);
    body.object.material = body.base;
    body.object.renderOrder = renderOrder(body.baseRender);
    if (body.object instanceof InstancedMesh) {
      for (const k of counts.keys()) {
        if (k === baseKey) continue;
        const render = { ...body.instances[keys.indexOf(k)].render };
        const object = new InstancedMesh(
          body.buffers.geometry,
          make(render),
          body.instances.length,
        );
        object.frustumCulled = false;
        object.renderOrder = renderOrder(render);
        const members = new Set(keys.flatMap((x, i) => (x === k ? [i] : [])));
        body.variants.push({ render, object, members });
        this.three.add(object);
      }
    }
    this.updateTransparency(body);
    this.placeInstances(body);
    this.updateEdges(body);
    this.updateDepthClear();
    this.rebuildSections();
    this.redraw();
  }

  /**
   * While a body has see-through faces, each of its meshes draws two groups over the same
   * triangles: its standard surface's faces drawn opaque, in the opaque pass unless its blend or
   * depth mode makes it transparent, then the see-through faces, in the transparent pass without
   * writing depth. Otherwise each draws its surface alone. A standard surface draws the sides its
   * faces draw (`StyleTexture.sides`); the shader leaves out the side each face does not.
   */
  private updateTransparency(body: Body): void {
    const split = body.styles.transparent;
    const side = SIDES[body.styles.sides];
    for (const [object, solid] of [
      [body.object, body.base] as const,
      ...body.variants.map((v) => [v.object, solidOf(v.object)] as const),
    ]) {
      const seeThrough = seeThroughOf(solid);
      object.material =
        split && seeThrough && !solid.userData.thickness ? [solid, seeThrough] : solid;
      if (seeThrough) {
        for (const material of [solid, seeThrough]) {
          // The side is compiled into the program (DOUBLE_SIDED, FLIP_SIDED), so it is made again.
          if (material.side === side) continue;
          material.side = side;
          material.needsUpdate = true;
        }
      }
    }
  }

  /** While any instance is drawn as an overlay, the depth is cleared before overlays draw. */
  private updateDepthClear(): void {
    const wanted = [...this.bodies.values()].some((b) =>
      b.instances.some((i) => i.render.depthMode === 'overlay'),
    );
    if (wanted && !this.depthClear) {
      // A triangle of zero size that draws nothing; drawing it clears the depth.
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      const marker = new Mesh(
        geometry,
        new MeshBasicMaterial({ transparent: true, depthWrite: false, colorWrite: false }),
      );
      marker.renderOrder = DEPTH_CLEAR_ORDER;
      marker.frustumCulled = false;
      marker.onBeforeRender = (renderer) => renderer.clearDepth();
      this.depthClear = marker;
      this.three.add(marker);
    } else if (!wanted && this.depthClear) {
      this.three.remove(this.depthClear);
      this.depthClear.geometry.dispose();
      (this.depthClear.material as Material).dispose();
      this.depthClear = undefined;
    }
  }
}

/**
 * Sets the lens and pose for a camera at the given picture aspect. Orthographic cameras stay on
 * the target; perspective cameras sit at the real eye. Clipping is set separately by fitDepth.
 */
export function placeCamera(
  c: OrthographicCamera | PerspectiveCamera,
  state: CameraState,
  aspect: number,
): void {
  if (c instanceof PerspectiveCamera) {
    c.fov = state.fov ?? 50;
    c.aspect = state.viewOffset ? state.viewOffset.fullWidth / state.viewOffset.fullHeight : aspect;
    c.filmGauge = state.filmGauge ?? 35;
    c.filmOffset = state.filmOffset ?? 0;
    if (state.viewOffset) {
      const v = state.viewOffset;
      c.setViewOffset(v.fullWidth, v.fullHeight, v.x, v.y, v.width, v.height);
    } else c.clearViewOffset();
  } else {
    const half = state.height / 2;
    c.left = -half * aspect;
    c.right = half * aspect;
    c.top = half;
    c.bottom = -half;
  }
  const [tx, ty, tz] = state.target;
  const [dx, dy, dz] = state.direction;
  const distance =
    c instanceof PerspectiveCamera
      ? (state.distance ?? state.height / (2 * Math.tan(((state.fov ?? 50) * Math.PI) / 360)))
      : 0;
  c.position.set(tx - dx * distance, ty - dy * distance, tz - dz * distance);
  c.up.set(state.up[0], state.up[1], state.up[2]);
  c.lookAt(tx + dx, ty + dy, tz + dz);
  c.updateProjectionMatrix();
  c.updateMatrixWorld();
}

/** An instance's matrix: occurrence placement times style move times body placement. */
function placed(instance: Instance): Matrix4 {
  const [x, y, z] = instance.offset.position;
  const [rx, ry, rz] = instance.offset.rotation.map((d) => (d * Math.PI) / 180);
  const move = new Matrix4().makeRotationFromEuler(new Euler(rx, ry, rz, 'XYZ'));
  move.setPosition(x, y, z);
  const parent = instance.base.clone().multiply(move);
  return instance.bodyToPart ? parent.multiply(instance.bodyToPart) : parent;
}

const bodyKey = (model: string, body: string) => `${model}\u0000${body}`;

/**
 * A face style `t` of the way from `a` to `b`: the colour, where both have one, and the opacity
 * eased; the rest is `b`'s.
 */
function mixFace(a: FaceStyle, b: FaceStyle, t: number): FaceStyle {
  const s = t * t * (3 - 2 * t);
  const colour =
    a.color && b.color && a.color !== b.color
      ? `#${new Color(a.color).lerp(new Color(b.color), s).getHexString()}`
      : b.color;
  const opacity =
    a.opacity !== undefined && b.opacity !== undefined
      ? a.opacity + (b.opacity - a.opacity) * s
      : b.opacity;
  return { ...b, color: colour, opacity };
}

/** The matrix of an instance a mesh does not draw. */
const ZERO_SIZE = new Matrix4().makeScale(0, 0, 0);

const sameOffset = (a: Offset, b: Offset) =>
  a.position.every((v, k) => v === b.position[k]) &&
  a.rotation.every((v, k) => v === b.rotation[k]);
