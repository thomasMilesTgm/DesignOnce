// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { CubeActions, Hit } from '../api/port.ts';
import type { Camera } from '../core/camera.ts';
import type { Shape } from '../core/shapes.ts';
import type { InspectReport } from '../kernel/inspect.ts';
import { CUBE_HOME_ICON, cubeRollArrow } from './cube-icons.ts';
import {
  AXIS_COLOURS,
  formatMeasurement,
  type MeasuredFace,
  type MeasurementRow,
  measurementRows,
  measurementShapes,
  preferredRow,
} from './measurement-data.ts';
import { applyUiTheme, installUiStyles, uiToken } from './theme.ts';

type Inspector = (
  faces: Array<{ model: string; path: string; faceId: string }>,
  options: { maximum?: boolean },
) => Promise<unknown>;
type Theme = 'light' | 'dark';

/** The view cube's square at the top right, in pixels. */
const CUBE_SIZE = 208;
/** The buttons and measurement panel sit over the canvas; the drawing layer draws only the cube body. */
export class OverlayControls {
  readonly element = document.createElement('div');
  readonly measure = document.createElement('button');
  readonly reference = document.createElement('button');
  private readonly panel = document.createElement('section');
  private readonly content = document.createElement('div');
  private readonly status = document.createElement('div');
  private readonly themeButton = document.createElement('button');
  private readonly abort = new AbortController();
  private readonly picks: MeasuredFace[] = [];
  private actions?: CubeActions;
  private inspector?: Inspector;
  private active = false;
  onActiveChange?: (active: boolean) => void;
  onMeasureRequest?: (on: boolean) => void;
  get measuring(): boolean {
    return this.active;
  }
  setActive(on: boolean): void {
    this.enable(on);
  }
  private allowed = true;
  private visible = false;
  private version = 0;
  private theme: Theme = 'light';
  private readonly holder: HTMLElement;
  private readonly pick: (x: number, y: number) => Hit | undefined;
  private readonly draw: (shapes: Shape[] | null, picks: readonly MeasuredFace[]) => void;
  private readonly requestTheme: (theme: Theme) => void;

  constructor(
    holder: HTMLElement,
    _canvas: HTMLCanvasElement,
    pick: (x: number, y: number) => Hit | undefined,
    draw: (shapes: Shape[] | null, picks: readonly MeasuredFace[]) => void,
    requestTheme: (theme: Theme) => void,
  ) {
    this.holder = holder;
    this.pick = pick;
    this.draw = draw;
    this.requestTheme = requestTheme;
    holder.classList.add('golf-viewer-ui');
    installUiStyles(holder);
    applyUiTheme(holder, this.theme, false);
    this.element.className = 'golf-view-cube';
    this.element.style.cssText = `position:absolute;right:8px;top:8px;width:${CUBE_SIZE}px;height:${CUBE_SIZE}px;pointer-events:none;touch-action:none`;
    const home = document.createElement('button');
    home.type = 'button';
    home.className = 'golf-ui-button golf-cube-action golf-cube-home';
    home.innerHTML = CUBE_HOME_ICON;
    const homeLabel = () => {
      const text =
        this.actions?.homeStep() === 'orientation'
          ? 'Reset Orientation'
          : this.actions?.homeStep() === 'position'
            ? 'Reset Position'
            : 'Reset Zoom';
      home.title = text;
      home.setAttribute('aria-label', text);
    };
    home.addEventListener(
      'click',
      () => {
        this.actions?.home();
        homeLabel();
      },
      { signal: this.abort.signal },
    );
    for (const type of ['pointerenter', 'focus'])
      home.addEventListener(type, homeLabel, { signal: this.abort.signal });
    homeLabel();
    const roll = (clockwise: boolean) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `golf-ui-button golf-cube-action golf-cube-roll golf-cube-roll-${clockwise ? 'right' : 'left'}`;
      button.setAttribute('aria-label', `Roll ${clockwise ? 'clockwise' : 'counterclockwise'} 45°`);
      button.innerHTML = cubeRollArrow(clockwise);
      button.addEventListener(
        'click',
        () => {
          this.actions?.roll(clockwise ? 45 : -45);
        },
        { signal: this.abort.signal },
      );
      return button;
    };
    this.themeButton.type = 'button';
    this.themeButton.className = 'golf-ui-button golf-cube-tool';
    this.themeButton.dataset.control = 'theme';
    this.themeButton.addEventListener(
      'click',
      () => this.requestTheme(this.theme === 'dark' ? 'light' : 'dark'),
      { signal: this.abort.signal },
    );
    this.measure.type = 'button';
    this.measure.className = 'golf-ruler golf-ui-button golf-cube-tool';
    this.measure.setAttribute('aria-label', 'Measure surfaces');
    this.measure.title = 'Inspect one or two surfaces';
    this.measure.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 15 15 3l6 6L9 21Z M7 11l3 3 M10 8l2 2 M13 5l3 3 M4 14l2 2"/></svg>';
    this.measure.addEventListener('click', () => this.onMeasureRequest?.(!this.active), {
      signal: this.abort.signal,
    });
    this.reference.type = 'button';
    this.reference.className = 'golf-ui-button golf-cube-tool';
    this.reference.setAttribute('aria-label', 'References');
    this.reference.title = 'References';
    this.reference.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 15 13 10l9 4-11 5Z M12 3v14"/><circle cx="12" cy="10.5" r="2" fill="currentColor" stroke="none"/></svg>';
    const toolbar = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    toolbar.classList.add('golf-cube-toolbar');
    toolbar.setAttribute('viewBox', '0 0 208 208');
    const polar = (r: number, angle: number) => [
      104 + r * Math.cos((angle * Math.PI) / 180),
      104 + r * Math.sin((angle * Math.PI) / 180),
    ];
    for (const [i, tool] of ['theme', 'hidden-edges', 'measurement', 'references'].entries()) {
      const a = polar(98, 152 - i * 28),
        b = polar(98, 180 - i * 28),
        c = polar(70, 180 - i * 28),
        d = polar(70, 152 - i * 28);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.dataset.tool = tool;
      path.setAttribute('d', `M${a} A98 98 0 0 1 ${b} L${c} A70 70 0 0 0 ${d} Z`);
      if (tool === 'hidden-edges') path.style.display = 'none';
      else
        path.addEventListener(
          'click',
          () =>
            (tool === 'theme'
              ? this.themeButton
              : tool === 'measurement'
                ? this.measure
                : this.reference
            ).click(),
          { signal: this.abort.signal },
        );
      toolbar.append(path);
    }
    const place = (button: HTMLButtonElement, index: number) => {
      const angle = ((166 - index * 28) * Math.PI) / 180;
      button.style.left = `${104 + 84 * Math.cos(angle) - 13}px`;
      button.style.top = `${104 + 84 * Math.sin(angle) - 13}px`;
    };
    place(this.themeButton, 0);
    place(this.measure, 2);
    place(this.reference, 3);
    this.element.append(
      toolbar,
      home,
      roll(false),
      roll(true),
      this.themeButton,
      this.measure,
      this.reference,
    );
    holder.append(this.element);
    this.panel.className = 'golf-inspection';
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-label', 'Surface inspection');
    const header = document.createElement('div');
    header.className = 'golf-inspection-header';
    const title = document.createElement('strong');
    title.className = 'golf-inspection-title';
    title.textContent = 'Surface inspection';
    const reset = document.createElement('button');
    reset.className = 'golf-ui-button';
    reset.textContent = 'Reset';
    reset.addEventListener('click', () => this.clear(), { signal: this.abort.signal });
    const close = document.createElement('button');
    close.className = 'golf-ui-button golf-inspection-icon';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close surface inspection');
    close.addEventListener('click', () => this.onMeasureRequest?.(false), {
      signal: this.abort.signal,
    });
    header.append(title, reset, close);
    this.content.className = 'golf-inspection-content';
    this.panel.append(header, this.content);
    this.panel.style.display = 'none';
    this.dragByHeader(header);
    this.status.className = 'golf-measurement-status';
    this.status.setAttribute('role', 'status');
    this.status.style.display = 'none';
    holder.append(this.panel, this.status);
    for (const type of ['pointerdown', 'pointerup', 'click', 'dblclick', 'wheel']) {
      this.element.addEventListener(type, (event) => event.stopPropagation(), {
        signal: this.abort.signal,
      });
      this.panel.addEventListener(type, (event) => event.stopPropagation(), {
        signal: this.abort.signal,
      });
    }
    // Canvas Escape uses the router; focused panel controls use the same cancellation method.
    this.panel.addEventListener(
      'keydown',
      (event) => {
        if (
          event.key !== 'Escape' ||
          (typeof HTMLElement !== 'undefined' &&
            event.target instanceof HTMLElement &&
            (event.target.isContentEditable || event.target.closest('input, textarea, select')))
        )
          return;
        if (this.cancelMeasure()) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      { signal: this.abort.signal },
    );
    this.show(false);
    this.setMeasure(true);
    this.setTheme('light');
  }

  show(on: boolean, _camera?: Camera, actions?: CubeActions): void {
    this.visible = on;
    if (actions) this.actions = actions;
    this.element.style.display = on ? '' : 'none';
    if (!on) this.enable(false);
  }
  setMeasure(on: boolean): void {
    this.allowed = on;
    this.measure.style.display = on ? '' : 'none';
    const tool = this.element.querySelector<SVGPathElement>('[data-tool=measurement]');
    if (tool) tool.style.display = on ? '' : 'none';
    if (!on) this.enable(false);
  }
  /** Discard results and pending measurements of an assembly that moved. */
  placementsChanged(model: string): void {
    if (this.picks.some((pick) => pick.model === model)) {
      this.clear();
      this.say('Assembly moved. Select surfaces to measure again.');
    }
  }

  setInspector(inspector: Inspector): void {
    this.inspector = inspector;
  }
  setTheme(theme: Theme): void {
    this.theme = theme;
    applyUiTheme(this.holder, theme, false);
    this.themeButton.setAttribute('aria-label', 'Dark mode');
    this.themeButton.setAttribute('aria-pressed', String(theme === 'dark'));
    this.themeButton.title = `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`;
    const paths =
      theme === 'light'
        ? '<circle cx="12" cy="12" r="4"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3M4 4l2 2M18 18l2 2M4 20l2-2M18 6l2-2"/>'
        : '<path d="M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z"/>';
    this.themeButton.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${paths}</svg>`;
  }
  private enable(on: boolean): void {
    const active = on && this.allowed && this.visible;
    if (this.active === active) return;
    this.active = active;
    this.holder.classList.toggle('golf-measuring', active);
    this.clear();
    this.measure.setAttribute('aria-pressed', String(this.active));
    this.panel.style.display = this.active ? 'flex' : 'none';
    this.status.style.display = this.active ? '' : 'none';
    this.onActiveChange?.(this.active);
    if (this.active && !this.panel.dataset.dragged) this.placeBelowCube();
  }
  /**
   * Just below the view cube that holds the ruler, where the user is looking when they press it;
   * the cube can be this overlay's or the renderer's, and scaled down in a small viewer.
   */
  private placeBelowCube(): void {
    const cube = (this.measure.closest('.golf-view-cube') as HTMLElement | null) ?? this.element;
    const box = cube.getBoundingClientRect();
    const holder = this.holder.getBoundingClientRect();
    const top = box.height ? box.bottom - holder.top + 8 : CUBE_SIZE + 16;
    const right = box.width ? holder.right - box.right : 8;
    Object.assign(this.panel.style, { left: 'auto', right: `${right}px`, top: `${top}px` });
  }
  measureAt(at: readonly [number, number]): void {
    if (!this.active) return;
    const hit = this.pick(at[0], at[1]);
    if (hit?.kind === 'face') void this.select(hit);
    else this.say('No visible CAD surface here.');
  }
  cancelMeasure(): boolean {
    if (!this.active) return false;
    this.enable(false);
    return true;
  }
  clearMeasure(): void {
    this.clear();
  }
  private clear(): void {
    this.version++;
    if (this.picks.length || this.active) this.draw(null, []);
    this.picks.length = 0;
    this.content.replaceChildren();
    this.say('');
  }
  private async select(hit: Hit): Promise<void> {
    if (
      this.picks.some(
        (p) => p.model === hit.model && p.path === hit.instance && p.faceId === hit.id,
      )
    )
      return;
    if (this.picks.length === 2) this.clear();
    this.picks.push({ model: hit.model, path: hit.instance, faceId: hit.id, point: hit.point });
    this.draw([], this.picks);
    const version = ++this.version;
    this.say('Inspecting selected surfaces…');
    try {
      if (!this.inspector) throw new Error('This viewer has no kernel to measure with.');
      const report = (await this.inspector(
        this.picks.map(({ model, path, faceId }) => ({ model, path, faceId })),
        {},
      )) as InspectReport;
      if (version !== this.version || !this.active) return;
      this.content.replaceChildren();
      const color = uiToken(this.holder, 'annotation') || '#d35436';
      const rows = measurementRows(report, this.picks.length);
      const preferred = preferredRow(rows);
      const buttons: HTMLButtonElement[] = [];
      let preferredButton: HTMLButtonElement | undefined;
      const choose = (row: MeasurementRow, button: HTMLButtonElement) => {
        for (const b of buttons) b.setAttribute('aria-pressed', String(b === button));
        this.draw(measurementShapes(row.measurement, report, this.picks, color).shapes, this.picks);
      };
      let section = '';
      for (const row of rows) {
        if (row.section !== section) {
          section = row.section;
          const heading = document.createElement('h3');
          heading.className = 'golf-inspection-section';
          heading.textContent = section;
          this.content.append(heading);
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'golf-inspection-row';
        button.dataset.field = row.measurement.field;
        button.disabled = row.measurement.value === undefined;
        const name = document.createElement('span');
        name.textContent = row.title;
        const value = document.createElement('strong');
        value.className = 'golf-inspection-value';
        value.textContent = formatMeasurement(row.measurement);
        button.append(name, value);
        button.title = `${row.title}: ${value.textContent} (${row.measurement.status})`;
        button.addEventListener('click', () => choose(row, button), { signal: this.abort.signal });
        buttons.push(button);
        if (row.components.length === 3) {
          const entry = document.createElement('div');
          entry.className = 'golf-inspection-entry';
          const parts = document.createElement('span');
          parts.className = 'golf-inspection-components';
          parts.setAttribute('aria-label', `${row.title} along X, Y and Z`);
          parts.append('[');
          row.components.forEach((c, i) => {
            if (i) parts.append(', ');
            const axis = document.createElement('span');
            axis.style.color = AXIS_COLOURS[i];
            axis.textContent = c.value === undefined ? '–' : c.value.toFixed(2);
            parts.append(axis);
          });
          parts.append(']');
          entry.append(button, parts);
          this.content.append(entry);
        } else this.content.append(button);
        if (row === preferred) preferredButton = button;
      }
      // Once every row is listed, so each gets its pressed state.
      if (preferred && preferredButton) choose(preferred, preferredButton);
      for (const diagnostic of report.diagnostics) {
        const note = document.createElement('div');
        note.className = 'golf-inspection-note';
        note.textContent = diagnostic.message;
        this.content.append(note);
      }
      // With two surfaces measured the panel says all there is, so the status goes.
      this.say('');
    } catch (error) {
      if (version === this.version) this.say(`Could not inspect: ${(error as Error).message}`);
    }
  }
  /** Shows `text` in the status box, or hides the box for none. */
  private say(text: string): void {
    this.status.textContent = text;
    this.status.hidden = !text;
  }
  /** Moves the panel with its header, inside the viewer; it stays where it is left. */
  private dragByHeader(header: HTMLElement): void {
    let drag: { id: number; x: number; y: number; left: number; top: number } | undefined;
    const signal = this.abort.signal;
    header.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0 || (event.target as Element).closest('button')) return;
        drag = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          left: this.panel.offsetLeft,
          top: this.panel.offsetTop,
        };
        try {
          header.setPointerCapture(event.pointerId);
        } catch {
          // A pointer the browser no longer tracks; the header's own events still move the panel.
        }
      },
      { signal },
    );
    header.addEventListener(
      'pointermove',
      (event) => {
        if (drag?.id !== event.pointerId) return;
        const clamp = (v: number, most: number) => Math.min(Math.max(0, v), Math.max(0, most));
        this.panel.style.left = `${clamp(drag.left + event.clientX - drag.x, this.holder.clientWidth - this.panel.offsetWidth)}px`;
        this.panel.style.top = `${clamp(drag.top + event.clientY - drag.y, this.holder.clientHeight - 40)}px`;
        this.panel.style.right = 'auto';
        this.panel.dataset.dragged = 'true';
      },
      { signal },
    );
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
      header.addEventListener(type, () => (drag = undefined), { signal });
  }
  dispose(): void {
    this.enable(false);
    this.abort.abort();
    this.element.remove();
    this.panel.remove();
    this.status.remove();
  }
}
