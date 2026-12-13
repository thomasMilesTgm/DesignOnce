// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import { Vector3 } from 'three';
import type { Annotation } from '../api/annotation.ts';
import type { Instance, Model, Styled } from '../api/model.ts';
import { applyRender } from '../api/render-request.ts';
import type { Viewer } from '../api/viewer.ts';
import { look } from '../core/look.ts';
import type { Point3, Shape } from '../core/shapes.ts';
import type { ViewName } from '../core/views.ts';
import { formatMeasurementValue, measurementLabel, selectMeasurement } from './measurement.ts';

/** The view of a saved model version. */
export interface Presentation {
  artifact?: string;
  fingerprint?: string;
  parts?: string[];
  faces?: string[];
  view?: string;
  section?: [number, number, number, number] | [number, number, number, number][] | null;
  section_ghost?: boolean;
  frame?: string[];
  frame_box?: number[];
  highlights?: Record<string, string[]>;
  resolved_view?: string;
  annotation?: string;
  version?: number;
  compare_version?: number;
  /** A saved analysis result whose extra parts are drawn over the model, by its folder's name. */
  extras?: string;
  measurement?: { surfaces: { part: string; face: string }[]; field?: string };
}

export interface PresenterOptions {
  /** The model of a version, as the page gets it: a URL, bytes or a Blob. */
  model(version: number): string | Uint8Array | Blob | Promise<Uint8Array | Blob>;
  /** The model of an analysis result's extra parts, by the result's folder name. */
  extras?(result: string): string | Uint8Array | Blob | Promise<Uint8Array | Blob>;
  accent?: string;
  /** Hatch cut stock in saved inspection views. */
  hatchSections?: boolean;
  /** The page can keep measured values beside the view while the dimension stays on the model. */
  measurementReadout?: HTMLElement;
  /** False stops a present() whose result is no longer wanted. */
  isCurrent?(): boolean;
  /**
   * The most versions kept loaded, the shown one included: 3 by default. A version kept loaded is
   * hidden while another is shown, and shows again with no new load. Past the limit, the version
   * shown longest ago is removed.
   */
  keep?: number;
}

export interface Presenter {
  present(
    p: Presentation,
    version: number | null | undefined,
    o?: { skipFaces?: boolean; skipCamera?: boolean; faceColor?: string; title?: string },
  ): Promise<void>;
  reset(): void;
  /** Retire this presenter and remove all models it loaded. */
  dispose(): void;
  readonly version: number | undefined;
  readonly model: Model | undefined;
}

/** A fit target over the displayed instances. */
function boxOf(list: Instance[]) {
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
      return min[0] <= max[0] ? { min, max } : { min: [0, 0, 0] as const, max: [0, 0, 0] as const };
    },
  };
}

/** Apply a saved presentation to one version of a model. */
export function createPresenter(
  viewer: Viewer,
  options: PresenterOptions,
  displayed?: Model,
): Presenter {
  let model: Model | undefined = displayed;
  let version: number | undefined;
  let comparison: Model | undefined;
  let extras: Model | undefined;
  let annotation: Annotation | undefined;
  let dimensionDrawn = false;
  let styled: Styled[] = [];
  let sectioned: ReturnType<typeof applyRender> | undefined;
  let disposed = false;
  const instances = (of = model): Instance[] => {
    const result: Instance[] = [];
    of?.traverse((node) => {
      if (typeof (node as Instance).faces === 'function') result.push(node as Instance);
    });
    return result;
  };
  const style = (target: Styled, value: Record<string, unknown>) => {
    target.style(value);
    styled.push(target);
  };
  const current = () => !disposed && options.isCurrent?.() !== false;
  const keep = options.keep ?? 3;
  if (!Number.isInteger(keep) || keep < 1)
    throw new Error('keep needs a whole number of at least 1');
  /** The versions loaded, the one shown longest ago first. */
  const loaded = new Map<number, Model>();
  /** Keeps a loaded version, the newest in the order, and removes the oldest past `keep`. */
  const remember = async (number: number, kept: Model) => {
    loaded.delete(number);
    loaded.set(number, kept);
    for (const [old, drawn] of loaded) {
      if (loaded.size <= keep) break;
      if (drawn === model) continue;
      loaded.delete(old);
      await drawn.remove();
    }
  };
  /** Takes out a model only this presentation drew: hidden at once, so it goes even if remove fails. */
  const drop = (drawn: Model | undefined) => {
    if (!drawn) return;
    drawn.hidden = true;
    drawn.remove().catch((error: Error) => console.warn(`golf: ${error.message}`));
  };

  const reset = () => {
    if (dimensionDrawn) viewer.setOverlay('presentation-dimension', null);
    dimensionDrawn = false;
    if (options.measurementReadout) options.measurementReadout.hidden = true;
    annotation?.dispose();
    annotation = undefined;
    sectioned?.clear();
    sectioned = undefined;
    for (const target of styled) target.style(null);
    styled = [];
    drop(comparison);
    drop(extras);
    comparison = undefined;
    extras = undefined;
  };

  const measure = async (
    measurement: NonNullable<Presentation['measurement']>,
    number: number | null | undefined,
  ) => {
    const surfaces = measurement.surfaces;
    if (surfaces.length < 1 || surfaces.length > 2) throw new Error('Select one or two surfaces');
    const picked = surfaces.map(({ part, face }) => {
      const instance = instances().find((i) => i.name === part);
      if (!instance) throw new Error(`Part ${part} is unavailable in version ${number}`);
      if (!instance.faceIds.includes(face))
        throw new Error(`Surface ${face} is unavailable in ${part}`);
      return { instance, face };
    });
    const { report } = await viewer.inspect(
      picked[0].instance.faces(picked[0].face),
      picked[1]?.instance.faces(picked[1].face),
    );
    if (!current()) return;
    const measured = selectMeasurement(report, surfaces.length as 1 | 2, measurement.field);
    for (const { instance, face } of picked) style(instance.faces(face), { color: '#50a987' });
    const content = document.createElement('div');
    const label = document.createElement('span');
    label.textContent = `${measurementLabel(measured.field)}: `;
    const value = document.createElement('span');
    value.textContent = `${formatMeasurementValue(measured.value)} ${measured.unit}`;
    value.className = 'measurement-value';
    content.append(label, value);
    const details = [
      measured.status !== 'ClosedForm' ? measured.status : '',
      measured.error === undefined
        ? ''
        : `error ${formatMeasurementValue(measured.error)} ${measured.unit}`,
    ].filter(Boolean);
    if (details.length) {
      const detail = document.createElement('span');
      detail.textContent = ` (${details.join(', ')})`;
      content.append(detail);
    }
    let anchor = picked[0].instance.centre(picked[0].face) ?? [0, 0, 0];
    let ends: Point3[] = [];
    if (measured.field === 'MinimumDistance' || measured.field === 'PlaneSeparation') {
      ends = measured.witnesses.slice(0, 2).map(({ point }) => [point[0], point[1], point[2]]);
    } else if (measured.field === 'Diameter') {
      const surface = report.items[0];
      if (surface?.kind === 'Cylinder' && surface.direction && surface.position) {
        const axis = new Vector3().fromArray(surface.direction).normalize();
        const centre = new Vector3().fromArray(surface.position);
        centre.addScaledVector(axis, new Vector3().fromArray(anchor).sub(centre).dot(axis));
        const radial = new Vector3(
          0,
          Math.abs(axis.z) > 0.9 ? 1 : 0,
          Math.abs(axis.z) > 0.9 ? 0 : 1,
        )
          .cross(axis)
          .normalize()
          .multiplyScalar(measured.value / 2);
        ends = [centre.clone().sub(radial).toArray(), centre.add(radial).toArray()];
      }
    }
    if (ends.length === 2) {
      const shapes: Shape[] = [];
      const ink = '#16694f';
      if (measured.field === 'PlaneSeparation') {
        const normal = new Vector3()
          .fromArray(ends[1])
          .sub(new Vector3().fromArray(ends[0]))
          .normalize();
        const side = normal
          .cross(new Vector3().fromArray(viewer.camera.direction))
          .normalize()
          .negate();
        const box = picked[0].instance.bounds();
        if (box && side.lengthSq() > 0) {
          const corner = new Vector3(...box.max);
          if (side.x < 0) corner.x = box.min[0];
          if (side.y < 0) corner.y = box.min[1];
          if (side.z < 0) corner.z = box.min[2];
          const shift =
            corner.sub(new Vector3().fromArray(ends[0])).dot(side) + measured.value * 0.12;
          ends = ends.map((end) => {
            const offset = new Vector3().fromArray(end).addScaledVector(side, shift).toArray();
            shapes.push({
              type: 'line',
              points: [end, offset],
              style: { color: ink, width: 1.5, depth: 'front' },
            });
            return offset;
          });
        }
      }
      shapes.push({
        type: 'line',
        points: ends,
        arrows: 'both',
        style: { color: ink, width: 3, depth: 'front', halo: { color: '#ffffff', width: 1 } },
      });
      viewer.setOverlay('presentation-dimension', shapes);
      dimensionDrawn = true;
      anchor = ends[1];
    }
    if (options.measurementReadout) {
      options.measurementReadout.replaceChildren(content);
      options.measurementReadout.hidden = false;
      return;
    }
    annotation = viewer.annotate({
      point: anchor,
      title: 'Measurement',
      content,
      color: '#50a987',
    });
  };

  return {
    get version() {
      return version;
    },
    get model() {
      return model;
    },
    reset,
    dispose() {
      if (disposed) return;
      disposed = true;
      reset();
      for (const drawn of loaded.values()) drop(drawn);
      loaded.clear();
      model = undefined;
      version = undefined;
    },
    async present(p, number, o = {}) {
      if (disposed) return;
      number = p.version ?? number;
      if (displayed && number != null)
        throw new Error('A named model presentation cannot select a version');
      if (number != null && number !== version) {
        let next = loaded.get(number);
        if (!next) {
          const source = await options.model(number);
          if (!current()) return;
          next = await viewer.load(source);
          // Kept hidden until it is shown, so a load that is no longer wanted draws nothing.
          next.hidden = true;
          if (disposed) {
            drop(next);
            return;
          }
          await remember(number, next);
          if (!current()) return;
        }
        reset();
        if (model) model.hidden = true;
        next.hidden = false;
        model = next;
        version = number;
        await remember(number, next);
      }
      if (!current()) return;
      reset();
      const planes = p.section ?? [];
      if (model && (planes.length || p.frame_box || p.frame?.length || p.highlights)) {
        sectioned = applyRender(
          viewer,
          model,
          {
            section:
              !planes.length || Array.isArray(planes[0])
                ? (planes as number[][])
                : [planes as number[]],
            section_ghost: p.section_ghost === true,
            section_hatch: options.hatchSections,
            frame_box: p.frame_box,
            frame: p.frame,
          },
          Object.entries(p.highlights || {}).map(([name, highlight]) => ({ name, highlight })),
        );
      }
      const all = instances();
      const wanted = p.parts || [];
      const selected = wanted.length ? all.filter((i) => wanted.includes(i.name)) : all;
      for (const name of wanted)
        if (!selected.some((i) => i.name === name))
          throw new Error(`Part ${name} is unavailable in version ${number}`);
      for (const instance of all)
        if (!selected.includes(instance)) style(instance, { opacity: look.faintOpacity });
      const faces = o.skipFaces ? [] : [...new Set(p.faces || [])];
      if (faces.length && selected.length !== 1)
        throw new Error('Face IDs need exactly one displayed part');
      if (faces.length) {
        const instance = selected[0];
        for (const face of faces)
          if (!instance.faceIds.includes(face))
            throw new Error(`Face ${face} is unavailable in ${instance.name}`);
        if (!sectioned?.clipped.includes(instance)) style(instance, { opacity: look.faintOpacity });
        style(instance.faces(faces), {
          color: o.faceColor ?? options.accent ?? '#a86bd9',
          opacity: 1,
          side: 'double',
        });
      }
      if (p.compare_version != null) {
        const source = await options.model(p.compare_version);
        if (!current()) return;
        const ghost = await viewer.load(source);
        if (!current()) {
          await ghost.remove();
          return;
        }
        comparison = ghost;
        for (const instance of instances(ghost))
          instance.style({ color: '#ba9cff', opacity: look.faintOpacity, pickable: false });
      }
      if (p.extras != null && options.extras) {
        const source = await options.extras(p.extras);
        if (!current()) return;
        const drawn = await viewer.load(source);
        if (!current()) {
          await drawn.remove();
          return;
        }
        extras = drawn;
        for (const instance of instances(drawn))
          instance.style({ color: options.accent ?? '#a86bd9', pickable: false });
      }
      if ((p as Presentation & { dimensions?: unknown[] }).dimensions?.length)
        throw new Error(
          'This saved dimension guide uses the old API. Ask the agent for measurement.surfaces with CAD face IDs.',
        );
      if (!o.skipCamera && selected.length) {
        if (p.resolved_view && sectioned)
          viewer.camera.copy(sectioned.camera(p.resolved_view as ViewName));
        else if (p.view && sectioned && (p.frame_box || p.frame?.length))
          viewer.camera.copy(sectioned.camera(p.view as ViewName));
        else if (p.view) viewer.camera.setView(p.view as ViewName, { fit: boxOf(selected) });
        else viewer.camera.fit(boxOf(selected));
      }
      if (p.measurement) await measure(p.measurement, number);
      if (!current()) return;
      if (p.annotation && selected.length) {
        const instance = selected[0];
        annotation?.dispose();
        annotation = viewer.annotate({
          point: (faces.length ? instance.centre(faces[0]) : instance.centre()) ?? [0, 0, 0],
          content: p.annotation,
          title: o.title ?? 'Agent note',
          color: options.accent ?? '#a86bd9',
        });
      }
    },
  };
}
