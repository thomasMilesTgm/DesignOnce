// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Instance } from '../../src/api/model.ts';
import type { Viewer } from '../../src/api/viewer.ts';
import { createPresenter } from '../../src/present/present.ts';

function fakeViewer(onLoad?: (source: unknown) => void) {
  const calls: unknown[][] = [];
  const part = (name: string) => {
    const instance = Object.create(Instance.prototype) as Instance;
    Object.defineProperties(instance, {
      name: { value: name },
      path: { value: name },
      children: { value: [] },
      faceIds: { value: ['top'] },
      faces: {
        value: (id: string | string[]) => ({
          style: (value: unknown) => calls.push(['face', name, id, value]),
        }),
      },
      style: { value: (value: unknown) => calls.push(['style', name, value]) },
      bounds: { value: () => ({ min: [0, 0, 0], max: [1, 1, 1] }) },
      centre: { value: () => [0, 0, 0] },
    });
    return instance;
  };
  const models = [
    {
      name: 'main',
      children: [part('a'), part('b')],
      remove: async () => calls.push(['remove', 'main']),
    },
    {
      name: 'ghost',
      children: [part('ghost')],
      remove: async () => calls.push(['remove', 'ghost']),
    },
    { name: 'new', children: [part('new')], remove: async () => calls.push(['remove', 'new']) },
    {
      name: 'extra',
      children: [part('extra')],
      remove: async () => calls.push(['remove', 'extra']),
    },
  ];
  for (const model of models)
    Object.assign(model, {
      traverse: (visit: (node: Instance) => void) => model.children.forEach(visit),
    });
  let loads = 0;
  const viewer = {
    load: async (source: unknown) => {
      calls.push(['load', source]);
      onLoad?.(source);
      return models[loads++];
    },
    applyStyles: (model: string, entries: unknown) => calls.push(['applyStyles', model, entries]),
    setHiddenEdges: (value: boolean) => calls.push(['hiddenEdges', value]),
    addSection: (value: { plane: number[] }) => {
      calls.push(['section', value.plane]);
      return { remove: () => calls.push(['section', null]) };
    },
    annotate: (value: unknown) => {
      calls.push(['annotate', value]);
      return { dispose: () => calls.push(['dispose']) };
    },
    camera: {
      fit: (value: unknown) => calls.push(['fit', value]),
      setView: (view: unknown, options: unknown) => calls.push(['view', view, options]),
    },
  } as unknown as Viewer;
  return { viewer, calls, models };
}

test('present sets and clears the section', async () => {
  const { viewer, calls } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  await presenter.present({ section: [0, 0, 1, 2] }, 1);
  assert.deepEqual(calls.filter((c) => c[0] === 'section').at(-1), ['section', [0, 0, 1, 2]]);
  assert.ok(calls.some((c) => c[0] === 'applyStyles' && c[1] === 'main'));
  await presenter.present({}, 1);
  assert.deepEqual(calls.filter((c) => c[0] === 'section').at(-1), ['section', null]);
  assert.equal(presenter.version, 1);
});

test('framing preserves absent, flat and nested sections', async () => {
  const { viewer, calls } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  const plane: [number, number, number, number] = [0, 0, 1, 2];
  for (const section of [undefined, null, [], plane, [plane, plane]] as const) {
    const before = calls.length;
    await presenter.present(
      {
        frame: ['a'],
        section: section == null ? section : ([...section] as typeof plane | (typeof plane)[]),
      },
      1,
    );
    assert.equal(
      calls.slice(before).filter(([key, value]) => key === 'section' && value !== null).length,
      section === plane ? 1 : (section?.length ?? 0),
    );
  }
  await assert.rejects(presenter.present({ section: [0, 0, 0, 0] }, 1), /nonzero normal/);
});

test('versionless presentations keep the model without resolving a version', async () => {
  const { viewer, calls, models } = fakeViewer();
  const resolved: number[] = [];
  const presenter = createPresenter(viewer, {
    model: (v) => {
      resolved.push(v);
      return `model-${v}`;
    },
  });
  await presenter.present({}, null);
  await presenter.present({}, undefined);
  assert.deepEqual(resolved, []);
  assert.equal(presenter.model, undefined);
  assert.equal(presenter.version, undefined);
  await presenter.present({ section: [0, 0, 1, 2] }, 1);
  await presenter.present({ parts: ['a'], faces: ['top'] }, null);
  await presenter.present({}, undefined);
  assert.deepEqual(resolved, [1]);
  assert.equal(presenter.model, models[0]);
  assert.equal(presenter.version, 1);
  assert.ok(!calls.some((c) => c[0] === 'remove'));
  assert.ok(calls.some((c) => c[0] === 'face' && c[3] !== null));
  assert.deepEqual(calls.filter((c) => c[0] === 'section').at(-1), ['section', null]);
});

test('faces with two parts shown is an error', async () => {
  const { viewer } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  await assert.rejects(presenter.present({ faces: ['top'] }, 1), {
    message: 'Face IDs need exactly one displayed part',
  });
});

test('compare_version loads a ghost and styles it', async () => {
  const { viewer, calls } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  await presenter.present({ compare_version: 2 }, 1);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'load'),
    [
      ['load', 'model-1'],
      ['load', 'model-2'],
    ],
  );
  assert.deepEqual(
    calls.find((c) => c[0] === 'style' && c[1] === 'ghost'),
    ['style', 'ghost', { color: '#ba9cff', opacity: 0.3, pickable: false }],
  );
});

test('extras load an analysis result over the model and go with the next presentation', async () => {
  const { viewer, calls, models } = fakeViewer();
  const presenter = createPresenter(viewer, {
    model: (v) => `model-${v}`,
    extras: (name) => `extras-${name}`,
    accent: '#123456',
  });
  await presenter.present({ extras: 'size-1' }, 1);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'load'),
    [
      ['load', 'model-1'],
      ['load', 'extras-size-1'],
    ],
  );
  assert.deepEqual(
    calls.find((c) => c[0] === 'style' && c[1] === 'ghost'),
    ['style', 'ghost', { color: '#123456', pickable: false }],
  );
  assert.equal(calls.filter((c) => c[0] === 'remove').length, 0);
  await presenter.present({}, 1);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'remove'),
    [['remove', 'ghost']],
  );
  // Hidden at once, so it goes from the screen even if its removal fails.
  assert.equal((models[1] as { hidden?: boolean }).hidden, true);
});

test('model follows the new version even when a comparison model was loaded', async () => {
  const { viewer, models } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  assert.equal(presenter.model, undefined);
  await presenter.present({ compare_version: 2 }, 1);
  assert.equal(presenter.model, models[0]);
  await presenter.present({}, 3);
  assert.equal(presenter.version, 3);
  assert.equal(presenter.model, models[2]);
});

test('failed version load keeps the previous model and version', async () => {
  const { viewer, models } = fakeViewer((source) => {
    if (source === 'model-2') throw new Error('load failed');
  });
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  await presenter.present({}, 1);
  await assert.rejects(presenter.present({}, 2), { message: 'load failed' });
  assert.equal(presenter.model, models[0]);
  assert.equal(presenter.version, 1);
});

test('measurements show native units, precision and status', async (t) => {
  const originalDocument = globalThis.document;
  globalThis.document = {
    createElement: () => {
      const children: { textContent: string }[] = [];
      return {
        append: (...nodes: { textContent: string }[]) => children.push(...nodes),
        get textContent() {
          return children.map((node) => node.textContent).join('');
        },
        set textContent(value: string) {
          children.length = 0;
          children.push({ textContent: value });
        },
      };
    },
  } as unknown as Document;
  t.after(() => {
    globalThis.document = originalDocument;
  });
  const { viewer, calls } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  const report = (
    field: string,
    value: number,
    unit: string,
    status = 'ClosedForm',
    error?: number,
  ) => ({
    items: [{ measurements: [{ field, value, unit, status, error }] }],
    pairs: [],
    totals: [],
    diagnostics: [],
  });
  const inspect = (native: ReturnType<typeof report>) => {
    viewer.inspect = async () => ({ values: {}, report: native });
  };
  const measure = (field?: string) =>
    presenter.present({ measurement: { surfaces: [{ part: 'a', face: 'top' }], field } }, 1);
  const content = () => {
    const annotation = calls.filter((c) => c[0] === 'annotate').at(-1)?.[1] as {
      content: HTMLElement;
    };
    return annotation.content.textContent;
  };
  inspect(report('Length', 0.004, 'mm', 'Estimated', 0.0001));
  await measure('length');
  assert.match(content(), /Length: 0\.00400 mm/);
  assert.match(content(), /Estimated/);
  assert.match(content(), /0\.0001/);
  inspect(report('Area', 0, 'mm²'));
  await measure('area');
  assert.equal(content(), 'Area: 0.00 mm²');
  inspect(report('Angle', 12, '°'));
  await measure('angle');
  assert.match(content(), /Angle: 12\.00 °/);
  await assert.rejects(measure('missing'), /Measurement missing is unavailable/);
});

test('reset disposes the annotation and clears styles', async () => {
  const { viewer, calls } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  await presenter.present(
    { parts: ['a'], faces: ['top'], section: [0, 0, 1, 2], annotation: 'Note' },
    1,
  );
  presenter.reset();
  assert.ok(calls.some((c) => c[0] === 'dispose'));
  assert.ok(calls.some((c) => c[0] === 'style' && c[1] === 'b' && c[2] === null));
  assert.ok(calls.some((c) => c[0] === 'face' && c[1] === 'a' && c[3] === null));
  assert.ok(calls.some((c) => c[0] === 'section' && c[1] === null));
});

test('a present that is no longer current stops before styling', async () => {
  let current = true;
  const { viewer, calls, models } = fakeViewer(() => {
    current = false;
  });
  const presenter = createPresenter(viewer, {
    model: (v) => `model-${v}`,
    isCurrent: () => current,
  });
  await presenter.present({ parts: ['a'], faces: ['top'] }, 1);
  assert.ok(!calls.some((c) => c[0] === 'style' || c[0] === 'face'));
  // The load is kept, hidden, for when the version is asked for again.
  assert.equal((models[0] as { hidden?: boolean }).hidden, true);
  assert.equal(presenter.model, undefined);
  assert.ok(!calls.some((c) => c[0] === 'remove'));
});

test('a version shown again is shown without a new load, and the others are hidden', async () => {
  const { viewer, calls, models } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  await presenter.present({}, 1);
  await presenter.present({}, 2);
  assert.equal((models[0] as { hidden?: boolean }).hidden, true);
  assert.equal((models[1] as { hidden?: boolean }).hidden, false);
  await presenter.present({}, 1);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'load'),
    [
      ['load', 'model-1'],
      ['load', 'model-2'],
    ],
  );
  assert.equal(presenter.model, models[0]);
  assert.equal((models[0] as { hidden?: boolean }).hidden, false);
  assert.equal((models[1] as { hidden?: boolean }).hidden, true);
  assert.ok(!calls.some((c) => c[0] === 'remove'));
});

test('dispose hides and removes cached versions, comparison and extras', async () => {
  const { viewer, calls, models } = fakeViewer();
  const presenter = createPresenter(viewer, {
    model: (v) => `model-${v}`,
    extras: (name) => `extras-${name}`,
  });
  await presenter.present({}, 1);
  await presenter.present({ compare_version: 3, extras: 'result' }, 2);
  presenter.dispose();
  assert.deepEqual(
    calls.filter((c) => c[0] === 'remove'),
    [
      ['remove', 'new'],
      ['remove', 'extra'],
      ['remove', 'main'],
      ['remove', 'ghost'],
    ],
  );
  assert.ok(models.every((model) => (model as typeof model & { hidden?: boolean }).hidden));
  assert.equal(presenter.model, undefined);
  presenter.dispose();
  assert.equal(calls.filter((c) => c[0] === 'remove').length, 4);
});

test('a model load finishing after dispose is removed, not cached', async () => {
  const { viewer, calls, models } = fakeViewer();
  let finish!: (model: (typeof models)[number]) => void;
  viewer.load = async () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}` });
  const presenting = presenter.present({}, 1);
  await Promise.resolve();
  presenter.dispose();
  finish(models[0]);
  await presenting;
  assert.equal((models[0] as (typeof models)[0] & { hidden?: boolean }).hidden, true);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'remove'),
    [['remove', 'main']],
  );
  assert.equal(presenter.model, undefined);
  assert.equal(presenter.version, undefined);
});

test('past keep, the version shown longest ago is removed', async () => {
  const { viewer, calls, models } = fakeViewer();
  const presenter = createPresenter(viewer, { model: (v) => `model-${v}`, keep: 2 });
  await presenter.present({}, 1);
  await presenter.present({}, 2);
  await presenter.present({}, 1);
  await presenter.present({}, 3);
  // Version 2 was shown longest ago; version 1 was shown again after it.
  assert.deepEqual(
    calls.filter((c) => c[0] === 'remove'),
    [['remove', 'ghost']],
  );
  assert.equal(presenter.model, models[2]);
  assert.throws(() => createPresenter(viewer, { model: (v) => `model-${v}`, keep: 0 }), /keep/);
});
