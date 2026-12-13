// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import type {
  GroupColour,
  Instance,
  Model,
  Node,
  Selection,
  SelectionChangeEvent,
  SelectionGroup,
  StyleOptions,
  Viewer,
  ViewerEventMap,
  ViewerHit,
} from '../../src/index.ts';

declare const viewer: Viewer;
declare const hit: ViewerHit;
declare const colour: GroupColour;
declare const model: Model;
declare const node: Node;
declare const instance: Instance;
declare const face: Selection;
const curveStyle: StyleOptions = face.style() as StyleOptions;
face.borderCurves = true;
face.curveShape = 'tube';
face.tubeRadius = 0.5;
instance.borderCurves = true;
node.curveShape = 'line';
model.tubeRadius = 1;
face.style({ borderCurves: true, curveShape: 'tube', tubeRadius: 0.5 });
void curveStyle;
// @ts-expect-error curve shapes have only two values
face.curveShape = 'round';
// @ts-expect-error the radius is a number in millimetres
instance.tubeRadius = 'wide';
const groups: readonly SelectionGroup[] = viewer.selectionGroups;
const selected: GroupColour | undefined = viewer.selectionGroupOf(hit);
viewer.select(hit, { group: colour, add: true });
viewer.on('hover', (event) => {
  const first: ViewerHit | undefined = event.hits[0];
  void first;
});
viewer.on('selectionchange', (event) => {
  const change: SelectionChangeEvent = event;
  const group: GroupColour = event.groups[0].colour;
  void [change, group];
});
const event: ViewerEventMap['pick'] = { type: 'pick', target: viewer, hits: [hit] };
void [groups, selected, event];
// @ts-expect-error groups are not the selection-group API
viewer.groups;
// @ts-expect-error colours are checked
viewer.select(hit, { group: 'purple' });

model.setPlacements([instance.path], new Float64Array(16));
model.setPlacements([instance.path], new Float32Array(16));
// @ts-expect-error placements require packed floating point arrays
model.setPlacements([instance.path], [1, 0, 0]);
