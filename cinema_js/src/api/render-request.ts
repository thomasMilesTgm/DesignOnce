// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// A render request, as golf-live's `render` takes it, applied to a viewer: the parts drawn, faint
// and hidden, the faces and edges highlighted in the look's colour, the edges behind faces, and
// cameras framed as golf_render frames its views. The field names are those of the request. A part
// with highlighted faces is drawn faint, with those faces solid on both sides, so faces inside it
// show, unless the request names it in `opaque` or a section view cuts it.
//
// A section view is purely visual: each plane `[nx, ny, nz, d]` keeps `n·p >= d`, and with two or
// three planes only what is below all of them is cut away. Closed bodies get a cap in the look's
// `sectionFill`, outlined in its `sectionEdge`; `section_ghost` draws what is cut away faintly.

import type { Camera } from '../core/camera.ts';
import { invalid } from '../core/errors.ts';
import { look } from '../core/look.ts';
import type { ViewerOptions } from '../core/options.ts';
import type { Box, ViewName } from '../core/views.ts';
import type { DisplayRecord } from '../transfer/read.ts';
import { Instance, type Model } from './model.ts';
import type { Section } from './section.ts';
import type { Viewer } from './viewer.ts';

export type { DisplayRecord } from '../transfer/read.ts';

/** A highlighted face of a part drawn faint: solid, and seen from either side. */
const FOCUSED_FACE = { color: look.highlight, opacity: 1, side: 'double' } as const;

export type RenderRequest = {
  /** The parts to draw; all when left out. */
  parts?: string[];
  /** Parts not to draw. */
  hidden?: string[];
  /** Parts to draw see-through. */
  faint?: string[];
  /**
   * Face and edge ids to draw in the highlight colour, such as `Face(3v1)` and `Edge(2v1)`: for
   * every part, or by part name.
   */
  highlight?: string[] | Record<string, string[]>;
  /** Parts with highlighted faces to draw solid, not faint. */
  opaque?: string[];
  /** Parts to frame the views on. */
  frame?: string[];
  /** A box to frame the views on, `[x0, y0, z0, x1, y1, z1]` in millimetres. */
  frame_box?: number[];
  /** Width and height of the captured image, for framing its aspect. */
  size?: number[];
  /** Whether the edges behind faces are drawn too. */
  show_hidden_edges?: boolean;
  /**
   * A section view: up to three planes `[nx, ny, nz, d]`, each keeping `n·p >= d`. With two or
   * three, only what is below all of them is cut away.
   */
  section?: number[][];
  /** Whether what the section view cuts away is drawn faint. */
  section_ghost?: boolean;
  /**
   * The parts the section view cuts, as golf-live decided from their meshes. When left out, a
   * part is cut when the section cuts its bounding box.
   */
  cut?: string[];
  /** Hatch the cut stock in interactive inspection views. */
  section_hatch?: boolean;
  /** The views `captureRender` captures: named views or directions to look along. */
  views?: Array<ViewName | number[]>;
  /** Whether `captureRender` tiles its views on one image. */
  sheet?: boolean;
};

/** The most planes a section view has, as golf-live's `render` takes. */
export const MAX_SECTION_PLANES = 3;

export type RenderScene = {
  /** The instances drawn. */
  visible: Instance[];
  /** The instances drawn that the section view cuts. */
  clipped: Instance[];
  /** A camera on `view`, a named view or the direction to look along, framed as the request asks. */
  camera(view: ViewName | readonly number[]): Camera;
  /** Takes the request's styles, hidden edges and section view off again. */
  clear(): void;
};

/** A fit target that always has a box. */
type BoxTarget = { bounds(): Box };

function fitFrameBox(camera: Camera, box: Box, size: number[] | undefined): void {
  // The tight fit below holds for parallel rays only. A perspective camera, which a request's camera
  // takes from the viewer, fits the box's bounding sphere instead, so its near side stays in view.
  if (camera.projection === 'perspective') {
    camera.fit({ bounds: () => box });
    return;
  }
  const direction = camera.direction;
  const up = camera.up.toArray();
  const cross = [
    direction[1] * up[2] - direction[2] * up[1],
    direction[2] * up[0] - direction[0] * up[2],
    direction[0] * up[1] - direction[1] * up[0],
  ];
  const length = Math.hypot(...cross);
  const right = cross.map((v) => v / length);
  const vertical = [
    right[1] * direction[2] - right[2] * direction[1],
    right[2] * direction[0] - right[0] * direction[2],
    right[0] * direction[1] - right[1] * direction[0],
  ];
  const spans = box.max.map((v, i) => v - box.min[i]);
  const width = spans.reduce((sum, span, i) => sum + Math.abs(right[i]) * span, 0);
  const height = spans.reduce((sum, span, i) => sum + Math.abs(vertical[i]) * span, 0);
  const [pixelsWide, pixelsHigh] = size ?? [800, 600];
  camera.target = box.min.map((v, i) => (v + box.max[i]) / 2) as [number, number, number];
  camera.height = Math.max(height, (width * pixelsHigh) / pixelsWide, 1e-9) / 0.9;
}

function boxOf(list: Instance[]): BoxTarget {
  return {
    bounds() {
      const min: [number, number, number] = [Infinity, Infinity, Infinity];
      const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
      for (const instance of list) {
        const b = instance.bounds();
        for (let k = 0; k < 3; k += 1) {
          min[k] = Math.min(min[k], b.min[k]);
          max[k] = Math.max(max[k], b.max[k]);
        }
      }
      const box: Box = min[0] <= max[0] ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] };
      return box;
    },
  };
}

/** Applies a model's transfer display record when it has one. */
export function applyModelDisplay(viewer: Viewer, model: Model): RenderScene | null {
  return model.display ? applyDisplay(viewer, model, model.display) : null;
}

/** Applies a transfer file's display record to `model`. */
export function applyDisplay(viewer: Viewer, model: Model, display: DisplayRecord): RenderScene {
  const scene = applyRender(
    viewer,
    model,
    {
      faint: display.parts.filter((part) => part.faint).map((part) => part.name),
      hidden: display.parts.filter((part) => part.hidden).map((part) => part.name),
      opaque: display.parts.filter((part) => part.opaque).map((part) => part.name),
      frame: display.frame,
      frame_box: display.frame_box ?? undefined,
      show_hidden_edges: display.show_hidden_edges,
      section: display.section,
      section_ghost: display.section_ghost,
    },
    display.parts,
  );
  viewer.camera.copy(scene.camera(display.view ?? viewer.camera.direction));
  return scene;
}

/** Applies `request` to `model`'s instances in `viewer`. */
export function applyRender(
  viewer: Viewer,
  model: Model,
  request: RenderRequest,
  partHighlights: Array<{ name: string; highlight: string[] }> = [],
): RenderScene {
  const all: Instance[] = [];
  model.traverse((node) => {
    if (node instanceof Instance) all.push(node);
  });
  const visible = all.filter(
    (i) => (!request.parts || request.parts.includes(i.name)) && !request.hidden?.includes(i.name),
  );
  const planes = sectionPlanes(request.section);
  const clipped = visible.filter(
    (i) =>
      planes.length > 0 && (request.cut ? request.cut.includes(i.name) : cuts(planes, i.bounds())),
  );
  const styled: Array<{ path: string; entity?: string; options: Record<string, unknown> | null }> =
    [];
  const style = (path: string, options: Record<string, unknown>, entity?: string) => {
    styled.push({ path, entity, options });
  };
  for (const instance of all) {
    if (!visible.includes(instance)) style(instance.path, { visible: false });
    else if (request.faint?.includes(instance.name))
      style(instance.path, {
        opacity: look.faintOpacity,
        ...(clipped.includes(instance) ? { side: 'double' } : {}),
      });
    else if (clipped.includes(instance)) style(instance.path, { side: 'double' });
  }
  const everyPart = Array.isArray(request.highlight) ? request.highlight : [];
  const byPart = Array.isArray(request.highlight)
    ? partHighlights
    : [
        ...partHighlights,
        ...Object.entries(request.highlight ?? {}).map(([name, highlight]) => ({
          name,
          highlight,
        })),
      ];
  for (const owner of visible) {
    const ids = [
      ...everyPart,
      ...byPart.filter((part) => part.name === owner.name).flatMap((part) => part.highlight),
    ];
    const faces = ids.filter((id) => id.startsWith('Face(') && owner.faceIds.includes(id));
    // A part a section view cuts already shows its inside, and faint would hide its cap.
    if (faces.length && !request.opaque?.includes(owner.name) && !clipped.includes(owner)) {
      style(owner.path, { opacity: look.faintOpacity });
      for (const id of faces) style(owner.path, FOCUSED_FACE, id);
    } else {
      for (const id of faces)
        style(
          owner.path,
          {
            color: look.highlight,
            opacity: 1,
            ...(clipped.includes(owner) ? { side: 'double' } : {}),
          },
          id,
        );
    }
    const others = ids.filter((id) => !id.startsWith('Face('));
    const edges = others.length ? owner.edgeIds : [];
    for (const id of others.filter((id) => edges.includes(id))) {
      style(owner.path, { color: look.highlight, strokeWidth: look.highlightWidth }, id);
    }
  }
  viewer.applyStyles(model.name, styled);
  viewer.setHiddenEdges(request.show_hidden_edges === true);
  const sections: Section[] = planes.map((plane) =>
    viewer.addSection({
      plane,
      models: [model.name],
      color: look.sectionFill,
      hatch: request.section_hatch,
      outline: { color: look.sectionEdge, width: look.sectionEdgeWidth },
      union: true,
      ghost: request.section_ghost === true,
    }),
  );
  const framed = all.filter((i) => request.frame?.includes(i.name));
  const box = request.frame_box;
  const target: BoxTarget = box
    ? {
        bounds: () => ({
          min: [box[0], box[1], box[2]],
          max: [box[3], box[4], box[5]],
        }),
      }
    : boxOf(framed.length ? framed : visible.length ? visible : all);
  return {
    visible,
    clipped,
    camera(view) {
      const camera = viewer.camera.clone();
      if (typeof view === 'string') {
        camera.setView(view, { fit: box || framed.length ? false : target });
        if (box || framed.length) fitFrameBox(camera, target.bounds(), request.size);
        return camera;
      }
      const length = Math.hypot(...view) || 1;
      const direction = view.map((v) => v / length);
      // The camera looks along `direction`, so it stands behind the box's middle against it.
      const { min, max } = target.bounds();
      const middle = min.map((v, i) => (v + max[i]) / 2);
      camera.set({
        position: middle.map((v, i) => v - direction[i] * 100) as [number, number, number],
        target: middle as [number, number, number],
        up: Math.abs(direction[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1],
      });
      if (box || framed.length) fitFrameBox(camera, target.bounds(), request.size);
      else camera.fit(target);
      return camera;
    },
    clear() {
      viewer.applyStyles(
        model.name,
        styled.map((target) => ({ ...target, options: null })),
      );
      viewer.setHiddenEdges(false);
      for (const section of sections) section.remove();
    },
  };
}

/**
 * PNGs of `request`'s views of `scene`: one for each view, or with `sheet` one of all of them tiled.
 * The views are the request's, else `iso`, or for a sheet `top`, `front`, `right` and `iso`.
 */
export async function captureRender(
  viewer: Viewer,
  scene: RenderScene,
  request: RenderRequest,
  signal?: AbortSignal,
): Promise<Blob[]> {
  const [width, height] = request.size ?? [800, 600];
  const views = request.views ?? (request.sheet ? ['top', 'front', 'right', 'iso'] : ['iso']);
  if (request.sheet) {
    return [
      await viewer.capture({ views: views.map((view) => scene.camera(view)), width, height }),
    ];
  }
  const images: Blob[] = [];
  for (const view of views) {
    images.push(await viewer.capture({ camera: scene.camera(view), width, height }));
    signal?.throwIfAborted();
  }
  return images;
}

/**
 * Loads a model into `viewer`, captures `request` of it as `captureRender` does, then removes the
 * model and the request's styles again. `theme` is set on the viewer first when given.
 */
export async function drawRender(
  viewer: Viewer,
  source: Parameters<Viewer['load']>[0],
  request: RenderRequest,
  { theme, signal }: { theme?: ViewerOptions['theme']; signal?: AbortSignal } = {},
): Promise<Blob[]> {
  if (theme) viewer.set({ theme });
  const model = await viewer.load(source);
  let scene: RenderScene | undefined;
  try {
    signal?.throwIfAborted();
    scene = applyRender(viewer, model, request);
    return await captureRender(viewer, scene, request, signal);
  } finally {
    try {
      scene?.clear();
    } finally {
      // A viewer that shares its kernel with others leaves the model there otherwise.
      await model.remove().catch(() => {});
    }
  }
}

/** Checks a request's section planes, and gives them with normals of unit length. */
function sectionPlanes(section: readonly (readonly number[])[] | undefined): number[][] {
  if (section === undefined) return [];
  if (!Array.isArray(section) || section.length > MAX_SECTION_PLANES) {
    throw invalid('section', `needs at most ${MAX_SECTION_PLANES} planes`);
  }
  return section.map((plane) => {
    const length = Array.isArray(plane) ? Math.hypot(plane[0], plane[1], plane[2]) : 0;
    if (
      !Array.isArray(plane) ||
      plane.length !== 4 ||
      !plane.every(Number.isFinite) ||
      !(length > 0)
    ) {
      throw invalid('section', 'needs planes [nx, ny, nz, d] with a nonzero normal');
    }
    return plane.map((v) => v / length);
  });
}

/**
 * Whether the planes (unit normals) cut away part of `box`: whether some point of it is below all
 * of them. The points of the box below every plane make a convex region; it is empty unless one of
 * its corners exists, where three of the box's faces and the planes meet.
 */
export function cuts(planes: readonly (readonly number[])[], box: Box): boolean {
  if (!(box.min[0] <= box.max[0])) return false;
  // Each limit as `n·p <= d`: the box's six faces, and the side each plane cuts away.
  const limits: Array<[number[], number]> = [];
  for (let k = 0; k < 3; k += 1) {
    const axis = [0, 0, 0];
    axis[k] = 1;
    limits.push([axis, box.max[k]], [axis.map((v) => -v), -box.min[k]]);
  }
  const size = Math.hypot(...box.max.map((v, k) => v - box.min[k]));
  // A box that only touches a plane is not cut.
  const margin = 1e-6 * Math.max(size, 1);
  for (const p of planes) limits.push([p.slice(0, 3), p[3] - margin]);
  const inside = (p: number[]) =>
    limits.every(([n, d]) => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] <= d + margin * 1e-3);
  for (let a = 0; a < limits.length; a += 1) {
    for (let b = a + 1; b < limits.length; b += 1) {
      for (let c = b + 1; c < limits.length; c += 1) {
        const p = meet(limits[a], limits[b], limits[c]);
        if (p && inside(p)) return true;
      }
    }
  }
  return false;
}

/** The point on three planes `n·p = d`, or `null` when they do not meet in one point. */
function meet(...rows: Array<[number[], number]>): number[] | null {
  const [[a, da], [b, db], [c, dc]] = rows;
  const cross = (u: number[], v: number[]) => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const bc = cross(b, c);
  const det = a[0] * bc[0] + a[1] * bc[1] + a[2] * bc[2];
  if (Math.abs(det) < 1e-12) return null;
  const ca = cross(c, a);
  const ab = cross(a, b);
  return [0, 1, 2].map((k) => (da * bc[k] + db * ca[k] + dc * ab[k]) / det);
}
