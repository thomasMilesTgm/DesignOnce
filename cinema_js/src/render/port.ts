// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// The browser's drawing layer for a viewer: a canvas in the element, the scene, picking data, the
// view cube and the canvas's input.

import * as THREE from 'three';
import { listenToCanvas } from '../api/canvas-input.ts';
import { type DisplayRow, displayStyles } from '../api/display-layer.ts';
import type { CurveStyle, InputHandler, InstanceStyle, RenderPort } from '../api/port.ts';
import type { CameraState } from '../core/camera.ts';
import { look } from '../core/look.ts';
import { moved } from '../core/move.ts';
import { overlayLabels } from '../core/overlay-labels.ts';
import { AssemblyTreePanel } from '../ui/assembly-tree.ts';
import { OverlayControls } from '../ui/controls.ts';
import { ControlsHint } from '../ui/controls-hint.ts';
import { GroupDots } from '../ui/group-dots.ts';
import { ReferenceBadges } from '../ui/reference-badges.ts';
import { Ruler } from '../ui/ruler.ts';
import { capture } from './capture.ts';
import { SceneCubeHost } from './cube-host.ts';
import { FaceIdPass } from './face-ids.ts';
import { OrbitRings } from './orbit-rings.ts';
import { drawShapes, fitToPixels } from './overlay-shapes.ts';
import {
  faceEdgeLines,
  faceHighlights,
  facesInBox,
  facesTouchingBox,
  PickScene,
  pickAt,
  pickRay,
  pickSurface,
  snapAt,
} from './pick.ts';
import { pickReference, type ReferenceGizmo, ReferenceGizmos } from './reference-gizmos.ts';
import { Scene } from './scene.ts';
import { TransformInput } from './transform-input.ts';
import { ViewCube } from './view-cube.ts';

/** A drawing layer in an element. */
export function createRenderPort(element: HTMLElement): RenderPort {
  const holder = document.createElement('div');
  holder.style.cssText =
    'position:relative;width:100%;height:100%;overflow:hidden;container-type:inline-size';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none';
  canvas.tabIndex = 0;
  holder.append(canvas);
  element.append(holder);
  const scene = new Scene(canvas);
  const picks = new PickScene();
  const faceIds = new FaceIdPass(scene.renderer);
  scene.beforeDraw.push(() => {
    if (scene.isAnimating) faceIds.invalidate();
  });
  // The hits a section has cut away are not hits, nor those on a model a slice-only section hides.
  const kept = <T extends { model: string; point: readonly number[] }>(hits: T[]): T[] =>
    hits.filter(
      (hit) => !scene.sections.hides(hit.model) && scene.sections.keeps(hit.model, hit.point),
    );
  const overlays = new THREE.Group();
  scene.three.add(overlays);
  const namedOverlays = new Map<string, THREE.Group>();
  scene.beforeDraw.push((camera, state, width, height) =>
    fitToPixels(overlays, { width, height }, camera, state),
  );
  const labels = overlayLabels(holder);
  const ruler = new Ruler(holder);
  const rings = new OrbitRings(() => scene.redraw());
  const transforms = new TransformInput();
  scene.sections.handles?.setInput(transforms);
  const references = new ReferenceGizmos(
    () => scene.camera,
    canvas,
    () => scene.redraw(),
  );
  transforms.add(
    { id: 'reference-gizmo', kind: 'reference-gizmo', index: 0 },
    references.handleControl(),
  );
  let referenceCandidates: readonly ReferenceGizmo[] = [];
  let activeGizmo: Pick<ReferenceGizmo, 'name' | 'kind'> | undefined;
  let handleCancelled: () => void = () => {};
  scene.overlays.push(() => references.draw(scene.renderer));
  // The rings first, so the view cube draws over them.
  scene.overlays.unshift(() => rings.draw(scene.renderer, scene.camera, scene.size.height));
  let cube: ViewCube | undefined;
  let host: SceneCubeHost | undefined;
  const controls = new OverlayControls(
    holder,
    canvas,
    (x, y) =>
      scene.cameraState
        ? port
            .pickAt(scene.cameraState, x, y)
            .find((hit) => hit.kind === 'face' && picks.isDrawn(hit.model, hit.instance))
        : undefined,
    (shapes, selected) =>
      port.setOverlay(
        'measure',
        shapes === null ? null : [...faceHighlights(picks, selected, '#d35436'), ...shapes],
      ),
    (next) => themeRequest(next),
  );
  let assembly: AssemblyTreePanel | undefined;
  let selectionBox: HTMLDivElement | undefined;
  /** What the box preview draws: its body version, colour and faces; null when it draws nothing. */
  let boxPreviewKey: string | null = null;
  let dots: GroupDots | undefined;
  let badges: ReferenceBadges | undefined;
  let tool: import('../api/reference-tool.ts').ReferenceTool | undefined;
  let referenceBusyChange: () => void = () => {};
  references.onBusyChange = () => {
    if (tool?.on) tool.refreshPreview();
    referenceBusyChange();
  };
  const hint = new ControlsHint(holder);
  let effectiveBindings: readonly import('../core/binding-types.ts').InputBinding[] | null = null;
  let controlsEnabled = true;
  let sectionHandle = false;
  let referenceHandle = false;
  const updateTouchAction = () => {
    canvas.style.touchAction =
      controlsEnabled ||
      selectOnClick ||
      controls.measuring ||
      tool?.on ||
      sectionHandle ||
      referenceHandle
        ? 'none'
        : 'auto';
  };
  let stopDotReferences: (() => void) | undefined;
  let toolRequest: (tool: 'measure' | 'reference', on: boolean) => void = () => {};
  controls.reference.addEventListener('click', () =>
    toolRequest('reference', !(tool?.on ?? false)),
  );
  controls.onMeasureRequest = (on) => toolRequest('measure', on);
  let selectOnClick = true;
  let measureActiveHandler: (on: boolean) => void = () => {};
  controls.onActiveChange = (on) => {
    badges?.element.toggleAttribute('hidden', on);
    controls.reference.setAttribute('aria-pressed', String(tool?.on ?? false));
    hint.update(
      tool?.on ?? false,
      selectOnClick,
      on,
      controlsEnabled,
      undefined,
      effectiveBindings,
    );
    updateTouchAction();
    measureActiveHandler(on);
    scene.redraw();
  };
  hint.update(false, selectOnClick, false, controlsEnabled, undefined, effectiveBindings);
  let measuring = true;
  let theme: 'light' | 'dark' = 'light';
  let themeRequest: (theme: 'light' | 'dark') => void = () => {};
  let handler: InputHandler = () => ({ consumed: false });
  const input = listenToCanvas(holder, canvas, (event) => {
    if (event.type === 'pointerleave') {
      references.clearHover();
      scene.sections.handles?.clearHover();
    }
    return handler(event);
  });

  const temporaryEdges = (
    name: string,
    faces: readonly { model: string; instance: string; id: string }[],
    styles: readonly CurveStyle[],
  ) => {
    const rows: Array<{
      model: string;
      body: string;
      instance: number;
      group: { ids: string[]; color: string; width: number; shape: 'tube'; radius: number };
    }> = [];
    faces.forEach((face, index) => {
      const style = styles[index];
      if (style?.shape !== 'tube' || !style.radius) return;
      for (const [key, body] of picks.bodies) {
        if (body.model !== face.model) continue;
        const instance = body.instances.findIndex((i) => i.path === face.instance);
        if (instance < 0) continue;
        const ids = body.faces.get(face.id)?.edges?.filter((id) => body.edges.has(id)) ?? [];
        if (ids.length)
          rows.push({
            model: face.model,
            body: key.slice(key.indexOf('\u0000') + 1),
            instance,
            group: {
              ids,
              color: style.color,
              width: style.width,
              shape: 'tube',
              radius: style.radius,
            },
          });
      }
    });
    scene.setTemporaryEdges(name, rows);
  };

  const temporaryContours = (
    name: string,
    faces: readonly { model: string; instance: string; id: string }[],
    color: string,
  ) => {
    const rows: Array<{
      model: string;
      body: string;
      instance: number;
      face: string;
      style: CurveStyle;
    }> = [];
    faces.forEach((face) => {
      for (const [key, body] of picks.bodies) {
        if (body.model !== face.model || !body.faces.has(face.id)) continue;
        const instance = body.instances.findIndex((item) => item.path === face.instance);
        if (instance < 0) continue;
        rows.push({
          model: face.model,
          body: key.slice(key.indexOf('\u0000') + 1),
          instance,
          face: face.id,
          style: { color, width: look.highlightWidth, shape: 'line' },
        });
      }
    });
    scene.setTemporaryContours(name, rows);
  };

  const layers = new Map<string, { rows: readonly DisplayRow[]; capture: boolean }>();
  let capturing = false;
  const authored = new Map<string, { model: string; body: string; rows: InstanceStyle[] }>();
  const applyStyles = (model: string, body: string, instances: InstanceStyle[]) => {
    const rows = displayStyles(
      model,
      instances,
      [...layers.values()]
        .filter((layer) => !capturing || layer.capture)
        .map((layer) => layer.rows),
    );
    faceIds.invalidate();
    scene.setInstances(
      model,
      body,
      rows.map((i) => i.matrix),
      rows.map((i) => i.bodyToPart),
    );
    picks.setInstances(
      model,
      body,
      rows.map((i) => ({
        ...i,
        drawn: i.face.visible && (i.face.opacity ?? 1) > 0 && i.face.surface !== 'wireframe',
        excludedFaces: i.faces
          .filter(
            ({ style }) =>
              style.visible === false || style.opacity === 0 || style.surface === 'wireframe',
          )
          .map(({ id }) => id),
      })),
    );
    scene.styleInstances(model, body, rows);
  };

  scene.setCaptureLayerMode((on) => {
    capturing = on;
    for (const { model, body, rows } of authored.values()) applyStyles(model, body, rows);
  });

  const port: RenderPort = {
    applyChanges(changes) {
      faceIds.invalidate();
      scene.applyChanges(changes);
      picks.updateBody(changes);
    },
    setStyles(model, body, instances) {
      authored.set(JSON.stringify([model, body]), {
        model,
        body,
        rows: instances.map((row) => ({ ...row, duration: 0 })),
      });
      applyStyles(model, body, instances);
    },
    setPlacements(model, body, updates) {
      const rows = authored.get(JSON.stringify([model, body]))?.rows;
      if (!rows) return;
      const placed = updates.map(({ index, matrix }) => {
        const row = rows[index];
        row.matrix = matrix;
        return {
          index,
          matrix: [...moved(matrix, row.offset.position, row.offset.rotation, row.bodyToPart)],
        };
      });
      faceIds.invalidate();
      scene.setPlacements(model, body, updates);
      picks.setPlacements(model, body, placed);
      controls.placementsChanged(model);
    },
    setDisplayLayer(name, rows, capture) {
      if (rows)
        layers.set(name, {
          rows: rows.map((row) => ({ ...row, style: { ...row.style } })),
          capture,
        });
      else layers.delete(name);
      for (const { model, body, rows: instances } of authored.values())
        applyStyles(model, body, instances);
    },
    dropDisplayLayerRows(model) {
      for (const [name, layer] of layers)
        layers.set(name, { ...layer, rows: layer.rows.filter((row) => row.model !== model) });
    },
    removeBody(model, body) {
      authored.delete(JSON.stringify([model, body]));
      faceIds.invalidate();
      scene.removeBody(model, body);
      picks.removeBody(model, body);
    },
    setViewerControls(options) {
      ruler.set(options.ruler, options.rulerUnit);
      scene.setGrid(options.grid, options.upAxis);
      effectiveBindings = options.bindings ?? null;
      selectOnClick = options.selectOnClick;
      controlsEnabled = options.controls;
      updateTouchAction();
      hint.update(
        tool?.on ?? false,
        selectOnClick,
        controls.measuring,
        controlsEnabled,
        undefined,
        effectiveBindings,
      );
    },
    setReferenceUi(state) {
      stopDotReferences?.();
      dots?.dispose();
      badges?.dispose();
      tool = state.tool;
      updateTouchAction();
      const store = state.references;
      dots = new GroupDots(
        holder,
        state.group,
        state.choose,
        () => state.hasSelection() || store.list().length > 0,
      );
      badges = new ReferenceBadges(holder, store);
      badges.element.toggleAttribute('hidden', controls.measuring);
      stopDotReferences = store.onChange(() => dots?.update());
      port.refreshReferenceUi?.();
    },
    refreshReferenceUi() {
      dots?.update();
      updateTouchAction();
      controls.reference.setAttribute('aria-pressed', String(tool?.on ?? false));
      hint.update(
        tool?.on ?? false,
        selectOnClick,
        controls.measuring,
        controlsEnabled,
        undefined,
        effectiveBindings,
      );
    },
    addHint(options) {
      return hint.add(options);
    },
    setHiddenEdges(on) {
      scene.showHiddenEdges = on;
    },
    setCamera(state: CameraState) {
      faceIds.invalidate();
      scene.setCamera(state);
      labels.setCamera(state);
      // A single mm-per-pixel ruler is not valid across different perspective depths.
      ruler.setCameraHeight(state.projection === 'perspective' ? 0 : state.height);
    },
    setBackground(color) {
      scene.background = color;
      scene.redraw();
    },
    setTheme(next) {
      theme = next;
      scene.setTheme(next);
      host?.applyTheme(next);
      cube?.setTheme(next);
      controls.setTheme(next);
    },
    onThemeRequest(handler) {
      themeRequest = handler;
      if (host) {
        host.requestTheme = handler;
      }
    },
    setOrbitRings(point) {
      if (point !== null || rings.shown) {
        rings.set(point);
        scene.redraw();
      }
    },
    setOverlay(name, shapes) {
      const old = namedOverlays.get(name);
      const group = shapes ? drawShapes(shapes, old) : undefined;
      const retained = new Set<THREE.Material>(group?.userData.materials?.values());
      const disposed = new Set<THREE.Material>();
      if (old) {
        overlays.remove(old);
        old.traverse((object) => {
          if (
            object instanceof THREE.Mesh ||
            object instanceof THREE.Line ||
            object instanceof THREE.Points
          ) {
            object.geometry.dispose();
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            for (const material of materials) {
              if (!retained.has(material) && !disposed.has(material)) {
                material.dispose();
                disposed.add(material);
              }
            }
          }
        });
        namedOverlays.delete(name);
      }
      if (group) {
        group.name = name;
        namedOverlays.set(name, group);
        overlays.add(group);
      }
      labels.set(name, shapes);
      scene.redraw();
    },
    setSection(plane) {
      faceIds.invalidate();
      sectionHandle = false;
      updateTouchAction();
      scene.setSections(
        plane
          ? [{ plane, models: null, cap: null, keepEdges: false, show: false, outline: null }]
          : [],
      );
    },
    setSections(list) {
      faceIds.invalidate();
      sectionHandle = list.some((section) => section.handle);
      updateTouchAction();
      scene.setSections(list);
    },
    onContext(handler) {
      scene.onContext = (lost) => {
        faceIds.invalidate();
        handler(lost);
      };
    },
    onDraw(handler) {
      scene.onDraw = handler;
    },
    onSectionMove(move) {
      if (scene.sections.handles)
        scene.sections.handles.onMove = (index, plane) => {
          faceIds.invalidate();
          move(index, plane);
        };
    },
    referenceGizmoBusy: () => references.busy(),
    onReferenceGizmoBusyChange(callback) {
      referenceBusyChange = callback;
    },
    setReferenceGizmos(gizmos) {
      const next = gizmos[0];
      if (
        transforms.activeClaim?.kind === 'reference-gizmo' &&
        (activeGizmo?.name !== next?.name || activeGizmo?.kind !== next?.kind) &&
        transforms.cancel()
      )
        handleCancelled();
      references.set(gizmos);
      referenceHandle = gizmos.length > 0;
      updateTouchAction();
      activeGizmo = next && { name: next.name, kind: next.kind };
    },
    setReferenceCandidates(gizmos) {
      referenceCandidates = gizmos;
    },
    onReferenceMove(handler) {
      references.onMove = handler;
    },
    onReferencePreview(handler, clear) {
      references.onPreview = handler;
      references.onClearPreview = clear;
    },
    pickReference(state, x, y) {
      return pickReference(referenceCandidates, state, x, y, port.rect());
    },
    setMeasure(on) {
      measuring = on;
      controls.setMeasure(on);
      scene.redraw();
    },
    setMeasureActive(on) {
      controls.setActive(on);
    },
    onMeasureActive(handler) {
      measureActiveHandler = handler;
    },
    onToolRequest(handler) {
      toolRequest = handler;
    },
    measureAt(at) {
      controls.measureAt(at);
    },
    cancelMeasure() {
      return controls.cancelMeasure();
    },
    clearMeasure() {
      controls.clearMeasure();
    },
    isMeasureActive() {
      return controls.measuring;
    },
    setInspector(inspect) {
      controls.setInspector(inspect);
    },
    setAssemblyTree(on, tree, preview) {
      assembly ??= new AssemblyTreePanel(holder, tree, preview);
      assembly.show(on);
      assembly.refresh();
    },
    refreshAssemblyTree() {
      assembly?.refresh();
    },
    setViewCube(on, camera, actions) {
      if (on && !cube) {
        if (!host) {
          host = new SceneCubeHost(holder, scene, camera, actions);
          host.requestTheme = themeRequest;
          host.applyTheme(theme);
        }
        cube = new ViewCube(host);
        cube.mountMeasurement(controls.measure);
        cube.mountReferences(controls.reference);
        controls.show(true, camera, actions);
        controls.element.style.display = 'none';
        controls.setMeasure(measuring);
      } else if (!on && cube) {
        controls.show(false);
        cube.dispose();
        controls.element.append(controls.measure, controls.reference);
        controls.element.style.display = '';
        cube = undefined;
      }
      scene.redraw();
    },
    rect() {
      const r = canvas.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    },
    pickAt: (state, x, y) => {
      const hits = kept(pickAt(picks, state, x, y, port.rect()));
      if (hits.some((hit) => hit.kind === 'face')) return hits;
      // The scene checks the visible line against all drawn surfaces, including unpickable ones.
      const contour = scene.contourHit(x, y, port.rect());
      if (!contour) return hits;
      const instance = picks.bodies.get(`${contour.model}\u0000${contour.body}`)?.instances[
        contour.instance
      ];
      if (!instance?.pickable || !instance.drawn) return hits;
      const depth =
        state.projection === 'perspective'
          ? Math.hypot(...contour.point.map((v, i) => v - scene.camera.position.getComponent(i)))
          : contour.point.reduce(
              (sum, v, i) => sum + (v - state.target[i]) * state.direction[i],
              0,
            );
      return [
        {
          model: contour.model,
          instance: instance.path,
          kind: 'face',
          id: contour.face,
          point: contour.point,
          depth,
        },
        ...hits,
      ];
    },
    pickSurface: (state, x, y) => {
      return pickSurface(
        picks,
        state,
        x,
        y,
        port.rect(),
        (model, point) => !scene.sections.hides(model) && scene.sections.keeps(model, point),
      );
    },
    snapAt: (state, x, y, radius) =>
      snapAt(
        picks,
        state,
        x,
        y,
        radius,
        port.rect(),
        (model, point) => !scene.sections.hides(model) && scene.sections.keeps(model, point),
      ),
    pickRay: (origin, direction) => kept(pickRay(picks, origin, direction)),
    facesInBox: (state, box) =>
      facesInBox(
        picks,
        state,
        box,
        port.rect(),
        (model, point) => !scene.sections.hides(model) && scene.sections.keeps(model, point),
      ),
    facesTouchingBox: (state, box) =>
      facesTouchingBox(
        picks,
        state,
        box,
        port.rect(),
        (model, point) => !scene.sections.hides(model) && scene.sections.keeps(model, point),
      ),
    visibleFaces(_state, box, faces) {
      if (!faces.length) return [];
      scene.fitDepth(scene.camera, _state);
      const draws = scene.idDraws();
      const ids = faceIds.read(
        draws,
        scene.camera,
        box,
        port.rect(),
        scene.renderer.getPixelRatio(),
        scene.sections.idOccluders(),
      );
      const visible = new Set<string>();
      for (const id of ids) {
        // The draws' ids are in ascending runs: find the last draw starting below the id.
        let low = 0,
          high = draws.length - 1;
        while (low < high) {
          const mid = (low + high + 1) >> 1;
          if (draws[mid].base < id) low = mid;
          else high = mid - 1;
        }
        const draw = draws[low];
        if (!draw || id <= draw.base || id > draw.base + draw.faceCount * draw.matrices.length)
          continue;
        const index = id - draw.base - 1;
        const instance = Math.floor(index / draw.faceCount);
        const face = draw.faceIds[index % draw.faceCount];
        const path = picks.bodies.get(`${draw.model}\u0000${draw.body}`)?.instances[instance]?.path;
        if (face && path) visible.add(`${draw.model}\u0000${path}\u0000${face}`);
      }
      return faces.filter((f) => visible.has(`${f.model}\u0000${f.instance}\u0000${f.id}`));
    },
    setHover(face, color, style) {
      temporaryContours(
        'hover',
        face ? [{ model: face.model, instance: face.path, id: face.faceId }] : [],
        color,
      );
      temporaryEdges(
        'hover',
        face ? [{ model: face.model, instance: face.path, id: face.faceId }] : [],
        style ? [style] : [],
      );
      port.setOverlay(
        'hover',
        face
          ? [
              ...faceHighlights(picks, [face], color).map((shape) => ({
                ...shape,
                style: { ...shape.style, opacity: 0.5, depth: 'offset' as const },
              })),
              ...(style?.shape === 'tube'
                ? []
                : faceEdgeLines(
                    picks,
                    [{ model: face.model, instance: face.path, id: face.faceId }],
                    color,
                  ).map((shape) => ({ ...shape, style: { ...shape.style, onTop: true } }))),
            ]
          : null,
      );
    },
    setBoxPreview(faces, color, styles = []) {
      // A move that changes neither the faces, their colour, their curve styles nor the bodies
      // draws the same lines and tubes.
      const key = faces?.length
        ? [
            picks.version,
            color,
            JSON.stringify(styles),
            ...faces.map((f) => `${f.model}\u0000${f.instance}\u0000${f.id}`),
          ].join('\u0001')
        : null;
      if (key === boxPreviewKey) return;
      boxPreviewKey = key;
      temporaryContours('box', faces ?? [], color);
      temporaryEdges('box', faces ?? [], styles);
      if (!faces?.length) {
        port.setOverlay('box-preview', null);
        return;
      }
      const shapes = faceEdgeLines(
        picks,
        faces.filter((_, i) => styles[i]?.shape !== 'tube'),
        color,
      );
      port.setOverlay('box-preview', shapes.length ? shapes : null);
    },
    setSelectionBox(box) {
      hint.setBoxDrag(box !== null);
      if (!box) {
        faceIds.end();
        selectionBox?.remove();
        selectionBox = undefined;
        return;
      }
      if (!selectionBox) {
        faceIds.begin();
        selectionBox = document.createElement('div');
        selectionBox.className = 'golf-selection-box';
        selectionBox.style.cssText =
          'position:absolute;pointer-events:none;box-sizing:border-box;' +
          'border:1px solid #2f7bd9;background:rgba(47,123,217,0.12)';
        holder.append(selectionBox);
      }
      Object.assign(selectionBox.style, {
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.right - box.left}px`,
        height: `${box.bottom - box.top}px`,
      });
    },
    capture: (options) => capture(scene, options),
    three: () => ({ THREE, scene: scene.three, camera: scene.camera, renderer: scene.renderer }),
    onInput(next) {
      handler = next;
    },
    probeHandle(at) {
      return transforms.probe(at);
    },
    beginHandle(claim, event) {
      transforms.begin(claim, event);
    },
    updateHandle(event) {
      transforms.update(event);
    },
    endHandle(event, cancel) {
      transforms.end(event, cancel);
    },
    cancelHandle() {
      return transforms.cancel();
    },
    onHandleCancelled(callback) {
      handleCancelled = callback;
    },
    animate(step) {
      const frame = (now: number) => {
        if (step(now)) {
          requestAnimationFrame(frame);
        }
      };
      requestAnimationFrame(frame);
    },
    redraw: () => scene.redraw(),
    dispose() {
      stopDotReferences?.();
      dots?.dispose();
      badges?.dispose();
      hint.dispose();
      ruler.dispose();
      cube?.dispose();
      assembly?.dispose();
      controls.dispose();
      host?.dispose();
      input.detach();
      rings.dispose();
      transforms.dispose();
      references.dispose();
      labels.dispose();
      for (const name of [...namedOverlays.keys()]) port.setOverlay(name, null);
      faceIds.dispose();
      scene.dispose();
      holder.remove();
    },
  };
  return port;
}
