// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import type { AssemblyTree, TreeRow, TreeTarget } from '../api/assembly-tree.ts';
import { treeKey } from '../api/assembly-tree.ts';

/** The built-in assembly control; its state lives in the viewer, not this DOM. */
export class AssemblyTreePanel {
  readonly element = document.createElement('aside');
  private readonly list = document.createElement('div');
  private readonly collapsed = new Set<string>();
  private readonly tree: AssemblyTree;
  private readonly preview: (target: TreeTarget | null) => void;
  private folded = false;
  private focusKey: string | null = null;

  constructor(
    holder: HTMLElement,
    tree: AssemblyTree,
    preview: (target: TreeTarget | null) => void,
  ) {
    this.tree = tree;
    this.preview = preview;
    this.element.className = 'golf-assembly-tree';
    this.element.setAttribute('aria-label', 'Assembly');
    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'golf-assembly-header';
    header.textContent = 'Assembly';
    header.setAttribute('aria-expanded', 'true');
    header.addEventListener('click', () => {
      this.folded = !this.folded;
      header.setAttribute('aria-expanded', String(!this.folded));
      this.list.hidden = this.folded;
    });
    this.list.setAttribute('role', 'tree');
    this.list.setAttribute('aria-label', 'Assembly');
    this.list.tabIndex = 0;
    this.list.className = 'golf-assembly-list';
    this.list.addEventListener('keydown', (event) => this.keydown(event));
    for (const type of ['pointerdown', 'pointerup', 'click', 'dblclick', 'wheel']) {
      this.element.addEventListener(type, (event) => event.stopPropagation());
    }
    this.element.addEventListener('pointerleave', () => this.preview(null));
    this.element.append(header, this.list);
    holder.append(this.element);
    this.refresh();
  }

  show(on: boolean): void {
    this.element.hidden = !on;
    if (!on) this.preview(null);
  }

  refresh(): void {
    const current = this.focusKey;
    const hadFocus = this.list.contains(document.activeElement);
    this.list.replaceChildren();
    const selected = treeKey(this.tree.state.selected ?? { model: '' });
    for (const row of this.tree.rows) this.add(row, this.list, 1, selected);
    const focused = current && this.items().find((item) => item.dataset.key === current);
    if (focused) {
      focused.tabIndex = 0;
      if (hadFocus) focused.focus();
    } else if (this.items()[0]) this.items()[0].tabIndex = 0;
  }

  private items(): HTMLElement[] {
    return [...this.list.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter(
      (el) => el.offsetParent !== null,
    );
  }

  private add(row: TreeRow, parent: HTMLElement, level: number, selected: string): void {
    const heading = !row.target.model;
    const key = treeKey(row.target);
    const open = !this.collapsed.has(key);
    const item = document.createElement('div');
    item.className = 'golf-assembly-row';
    item.setAttribute('role', 'treeitem');
    item.setAttribute('aria-level', String(level));
    item.dataset.key = key;
    if (!heading) {
      item.dataset.model = row.target.model;
      if (row.target.path !== undefined) item.dataset.path = row.target.path;
    }
    item.style.paddingLeft = `${4 + (level - 1) * 12}px`;
    item.tabIndex = this.focusKey === key ? 0 : -1;
    if (row.children.length) item.setAttribute('aria-expanded', String(open));
    if (!heading) {
      item.setAttribute('aria-selected', String(selected === key));
      item.setAttribute('aria-disabled', String(row.effectiveHidden));
      item.addEventListener('pointerenter', () => this.preview(row.target));
    }
    const arrow = document.createElement('button');
    arrow.type = 'button';
    arrow.className = 'golf-assembly-chevron';
    arrow.textContent = row.children.length ? (open ? '▾' : '▸') : '';
    arrow.setAttribute('aria-label', `${open ? 'Collapse' : 'Expand'} ${row.name}`);
    arrow.disabled = !row.children.length;
    arrow.addEventListener('click', () => this.toggle(key));
    const name = document.createElement('span');
    name.className = 'golf-assembly-name';
    name.textContent = row.name;
    item.title = row.effectiveHidden && !row.hidden ? 'Hidden by parent or style' : row.name;
    const count = document.createElement('span');
    count.className = 'golf-assembly-count';
    count.textContent = row.count > 1 ? String(row.count) : '';
    item.append(arrow, name, count);
    if (!heading) {
      name.addEventListener('click', () => {
        this.focusKey = key;
        this.tree.select(
          treeKey(this.tree.state.selected ?? { model: '' }) === key ? null : row.target,
        );
        this.items()
          .find((candidate) => candidate.dataset.key === key)
          ?.focus();
      });
      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'golf-assembly-eye';
      eye.innerHTML =
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>' +
        (row.hidden ? '<path d="M3 21 21 3"/>' : '') +
        '</svg>';
      eye.setAttribute('aria-label', `${row.hidden ? 'Show' : 'Hide'} ${row.name}`);
      eye.setAttribute('aria-pressed', String(row.hidden));
      eye.addEventListener('click', () => {
        this.tree.hide(row.target, !row.hidden);
      });
      item.append(eye);
    } else name.addEventListener('click', () => this.toggle(key));
    item.addEventListener('focusin', () => {
      if (this.focusKey !== key) {
        this.items()
          .find((candidate) => candidate.dataset.key === this.focusKey)
          ?.setAttribute('tabindex', '-1');
      }
      this.focusKey = key;
      item.tabIndex = 0;
    });
    parent.append(item);
    if (row.children.length) {
      const children = document.createElement('div');
      children.setAttribute('role', 'group');
      children.hidden = !open;
      for (const child of row.children) this.add(child, children, level + 1, selected);
      parent.append(children);
    }
  }

  private toggle(key: string): void {
    this.focusKey = key;
    if (this.collapsed.has(key)) this.collapsed.delete(key);
    else this.collapsed.add(key);
    this.refresh();
    this.items()
      .find((item) => item.dataset.key === key)
      ?.focus();
  }

  private keydown(event: KeyboardEvent): void {
    const items = this.items();
    const active = document.activeElement as HTMLElement;
    const item = active.closest<HTMLElement>('[role="treeitem"]');
    const index = item ? items.indexOf(item) : -1;
    if (!item || index < 0) return;
    const key = item.dataset.key ?? '';
    this.focusKey = key;
    const row = this.find(this.tree.rows, key);
    if (!row) return;
    const move = (next: HTMLElement | undefined) => {
      if (!next) return;
      item.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    };
    switch (event.key) {
      case 'ArrowDown':
        move(items[index + 1]);
        break;
      case 'ArrowUp':
        move(items[index - 1]);
        break;
      case 'ArrowRight':
        if (row.children.length && this.collapsed.has(key)) this.toggle(key);
        else move(items[index + 1]);
        break;
      case 'ArrowLeft':
        if (row.children.length && !this.collapsed.has(key)) this.toggle(key);
        else
          move(
            items
              .slice(0, index)
              .reverse()
              .find(
                (candidate) =>
                  candidate.getAttribute('aria-level') ===
                  String(Number(item.getAttribute('aria-level')) - 1),
              ),
          );
        break;
      case 'Enter':
        if (row.target.model) this.tree.select(row.target);
        else this.toggle(key);
        break;
      case ' ':
      case 'h':
      case 'H':
        if (row.target.model) {
          this.tree.hide(row.target, !row.hidden);
        }
        break;
      case 'Escape':
        this.tree.select(null);
        this.preview(null);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  private find(rows: readonly TreeRow[], key: string): TreeRow | undefined {
    for (const row of rows) {
      if (treeKey(row.target) === key) return row;
      const child = this.find(row.children, key);
      if (child) return child;
    }
    return undefined;
  }

  dispose(): void {
    this.preview(null);
    this.element.remove();
  }
}
