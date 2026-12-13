// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// The live page against a fake golf-live in the page: a thread with two questions, a draft kept
// across a reload, Ctrl+Enter, the answer's delivery shown, a refused answer kept, and a render
// captured, with its presentation's section view capped.

const check = (ok, what) => {
  if (!ok) {
    throw new Error(what);
  }
};
const until = async (test, what, ms = 8000) => {
  const start = performance.now();
  while (!test()) {
    if (performance.now() - start > ms) {
      throw new Error(`timed out: ${what}`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
};

// Only the page's timers use this clock; rendering and the test runner still use the browser.
let clockNow = 0;
let timerId = 0;
const timers = new Map();
window.__liveClock = {
  now: () => clockNow,
  setTimeout(callback, ms) {
    const id = ++timerId;
    timers.set(id, { at: clockNow + ms, callback });
    return id;
  },
  clearTimeout(id) {
    timers.delete(id);
  },
  async advance(ms) {
    const end = clockNow + ms;
    while (true) {
      const due = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!due || due[1].at > end) break;
      const [id, timer] = due;
      clockNow = timer.at;
      timers.delete(id);
      await timer.callback();
    }
    clockNow = end;
  },
};

const posted = [];
let oldProject = true;
let oldTransferVersion = 2;
let statePolls = 0;
let progressId = 0;
let streamsFail = false;
let failRuntimeOnce = false;
const streams = [];
const publish = (type, data) => {
  const record = { schema: 1, id: ++progressId, type, data: structuredClone(data) };
  state.progress_id = progressId;
  for (const stream of streams)
    if (stream.readyState === FakeEventSource.OPEN)
      stream.send('progress', { data: JSON.stringify(record) });
};
const publishThread = () => publish('thread_closed', state.threads[0]);
class FakeEventSource {
  static OPEN = 1;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.listeners = new Map();
    streams.push(this);
    setTimeout(() => {
      if (this.readyState !== 0) return;
      if (streamsFail) this.fail();
      else this.open();
    }, 0);
  }
  addEventListener(name, listener) {
    this.listeners.set(name, listener);
  }
  send(name, message = {}) {
    this.listeners.get(name)?.(message);
  }
  open() {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.();
  }
  fail() {
    this.readyState = 0;
    this.onerror?.();
  }
  close() {
    this.readyState = 2;
  }
}
window.EventSource = FakeEventSource;
const state = {
  generation: 'local-test',
  threads: [
    {
      id: 0,
      title: 'Clearances',
      message: 'Checking the gap',
      links: {},
      closing_links: {},
      started: Date.now() / 1000 - 30,
      closed: null,
      version: null,
      presentation: {},
      closing_version: null,
      summary: null,
      questions: [],
      activity: [
        {
          id: 0,
          tool: 'render',
          started: Date.now() / 1000 - 20,
          finished: Date.now() / 1000 - 19,
          version: 1,
          arguments: { views: ['iso'], size: [200, 150], frame_box: [-10, -10, -10, 10, 10, 10] },
          result: {
            resolved_render: {
              views: ['iso'],
              size: [200, 150],
              frame_box: [-10, -10, -10, 10, 10, 10],
              section: [[0, 0, -1, 0]],
              highlight: {},
              section_ghost: false,
            },
          },
          error: false,
          // Keeps z <= 0: the cap at z = 0 crosses the pin at the middle of the view.
          presentation: { section: [[0, 0, -1, 0]] },
        },
        {
          id: 1,
          tool: 'note',
          started: Date.now() / 1000 - 10,
          finished: Date.now() / 1000 - 10,
          version: 1,
          arguments: {
            message: 'Which gap should I measure at the nose?',
            ask_in_chat: true,
            links: {},
          },
          error: false,
          presentation: {},
        },
      ],
    },
  ],
  current_version: 1,
  user_answers: [],
  agent_waiting: false,
  progress_id: 0,
};
const activities = state.threads[0].activity;
state.threads[0].activity = [];
state.current_version = null;
const modelRequests = [];
const extrasRequests = [];
// Versions other than the current one the fake golf-live has recorded.
const recorded = new Set();
// The draft for the second question, as a closed tab left it.
const token = location.pathname.split('/').filter(Boolean)[0] ?? 'local';
localStorage.setItem(`golf-live:${token}:0:1`, 'kept from before');

const fixture = await (await fetch('/assembly.golf-transfer')).arrayBuffer();
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(String(input), location.href);
  const name = url.pathname.split('/').pop();
  if (name === 'state') {
    statePolls++;
    return new Response(JSON.stringify(state), { headers: { 'Content-Type': 'application/json' } });
  }
  if (name === 'event') {
    const body = JSON.parse(init.body);
    posted.push(body);
    if (body.action === 'project_display' && failRuntimeOnce) {
      failRuntimeOnce = false;
      return new Response('temporary outage', { status: 503 });
    }
    if (body.action === 'answer' && body.question === 1) {
      return new Response(JSON.stringify({ error: 'golf-live refused it' }), { status: 400 });
    }
    if (body.action === 'answer') {
      state.threads[0].questions[body.question].answer = body.answer;
      publish('question_answered', { thread: 0, question: body.question, answer: body.answer });
      state.user_answers.push({
        thread: 0,
        question: body.question,
        answer: body.answer,
        delivered: null,
        pushed: false,
      });
    }
    return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
  }
  if (url.pathname.includes('/analyses/')) {
    extrasRequests.push(url.pathname.split('/analyses/')[1]);
    return new Response(fixture);
  }
  if (name.endsWith('.golf-transfer')) {
    modelRequests.push(name);
    if (
      !/^[1-9]\d*\.golf-transfer$/.test(name) ||
      (Number(name.split('.')[0]) !== state.current_version &&
        !recorded.has(Number(name.split('.')[0])))
    )
      return new Response('Version is not recorded', { status: 404 });
    if (oldProject) {
      const bytes = new Uint8Array(fixture.slice(0));
      bytes[8] = oldTransferVersion;
      return new Response(bytes);
    }
    return new Response(fixture);
  }
  return realFetch(input, init);
};

try {
  const html = await (await fetch('/live.html')).text();
  const page = new DOMParser().parseFromString(html, 'text/html');
  page.body.querySelector('script').remove();
  document.body.replaceChildren(...page.body.children);
  await import('/live.js');
  await until(() => posted.some((e) => e.action === 'ready'), 'the page says it is ready');

  check(
    posted.find((e) => e.action === 'ready').hidden === false,
    'the page says whether it is hidden',
  );
  check(
    posted.find((e) => e.action === 'ready').headless === true,
    'the page says a headless, automated browser shows it',
  );
  await until(
    () => posted.some((e) => e.action === 'ack' && e.key === 'thread:0'),
    'the versionless thread is presented before the first run',
  );
  check(
    posted.find((e) => e.action === 'ack' && e.key === 'thread:0').status === 'applied',
    'a versionless presentation succeeds before the first run',
  );
  check(modelRequests.length === 0, 'no model is requested before the first run');
  await until(() => streams.at(-1)?.readyState === FakeEventSource.OPEN, 'event stream opens');
  state.threads[0].title = 'Named after a command';
  publish('thread_updated', state.threads[0]);
  await until(
    () =>
      document.querySelector('.history-thread h3')?.textContent.includes('Named after a command'),
    'the page applies a title change from a progress event',
  );
  publish('activity_started', {
    thread: 0,
    activity: {
      id: 8,
      tool: 'run',
      started: Date.now() / 1000,
      finished: null,
      version: null,
      arguments: { script: 'plate.py', label: 'plate draft' },
      presentation: {},
      error: false,
    },
  });
  await until(
    () =>
      [...document.querySelectorAll('.activity button')].some((button) =>
        button.textContent.includes('run · plate draft'),
      ),
    'a labelled run shows its label',
  );
  const running = {
    id: 9,
    tool: 'analyse',
    started: Date.now() / 1000,
    finished: null,
    version: null,
    arguments: { script: 'tests/phase.py' },
    presentation: {},
    error: false,
  };
  publish('activity_started', { thread: 0, activity: running });
  publish('activity_phase', { thread: 0, activity: 9, phase: 'Checking geometry' });
  await until(
    () =>
      [...document.querySelectorAll('.activity')].some((row) =>
        row.textContent.includes('Running · Checking geometry'),
      ),
    'the unfinished activity shows its phase',
  );
  publish('activity_finished', {
    thread: 0,
    activity: { ...running, finished: Date.now() / 1000, result: { passed: true } },
  });
  await until(
    () =>
      ![...document.querySelectorAll('.activity')].some((row) =>
        row.textContent.includes('Checking geometry'),
      ),
    'the phase clears when the activity finishes',
  );
  state.current_version = 1;
  state.threads[0].activity = activities;
  publishThread();
  await until(
    () => document.querySelector('#model-status')?.textContent.includes('rerun the script'),
    'an older project gives a persistent rerun error',
  );
  await window.live.pending;
  check(window.live.model == null, 'an older file is not loaded as a new model');
  check(statePolls === 1, 'a working stream does not poll state after a load failure');
  oldTransferVersion = 3;
  const requestsBeforeV3 = modelRequests.length;
  document.querySelector('#latest').click();
  await until(
    () =>
      modelRequests.length > requestsBeforeV3 &&
      document.querySelector('#model-status').textContent.includes('rerun the script'),
    'a v3 transfer is also refused with a rerun error',
  );
  await window.live.pending;
  check(
    document.querySelector('#model-status').textContent.includes('rerun the script'),
    'the v3 error remains visible after the retry finishes',
  );
  check(window.live.model == null, 'v3 is not loaded either');
  oldProject = false;
  state.threads[0].activity.forEach((activity) => {
    activity.id += 2;
  });
  publishThread();
  await until(
    () =>
      window.live.model &&
      !document.querySelector('#model-status').textContent.includes('rerun the script'),
    'a valid v4 transfer recovers from the old-project error',
  );
  await until(
    () =>
      document
        .querySelector('.note.chat-question')
        ?.textContent.includes('Which gap should I measure at the nose?'),
    'a chat question shows while its thread is open',
  );

  check(
    document.querySelector('.chat-question small')?.textContent === 'Reply in the main chat.' &&
      !document.querySelector('.chat-question textarea'),
    'the visual prompt directs the answer to the main chat',
  );

  // The open thread's render activity, a close-up, is captured and sent.
  await until(
    () => posted.some((e) => e.action === 'capture' && e.images?.length),
    'the render is captured',
    30000,
  );
  const capture = posted.find((e) => e.action === 'capture' && e.images?.length);
  check(
    capture.images?.[0]?.startsWith('data:image/png'),
    `a PNG is sent: ${JSON.stringify(capture).slice(0, 200)}`,
  );
  const shot = await createImageBitmap(await (await fetch(capture.images[0])).blob());
  const canvas = new OffscreenCanvas(shot.width, shot.height).getContext('2d');
  canvas.drawImage(shot, 0, 0);
  const [r, , b] = canvas.getImageData(100, 75, 1, 1).data;
  // The cap is the look's pale sand (b / r near 0.86, a little more lit); the part's colour is
  // bluer (near 1.23).
  check(r > 100 && b / r > 0.8 && b / r < 0.95, `the section view is capped: ${[r, b]}`);
  // A resolved feature reference uses the saved plane and face ids in the browser capture.
  const block = window.live.model.find('block');
  check(block?.faceIds.length > 0, 'the transferred block has CAD face ids');
  state.threads[0].activity.push({
    id: 4,
    tool: 'render',
    started: Date.now() / 1000 - 2,
    finished: Date.now() / 1000 - 1,
    version: 1,
    arguments: { show_features: [{ part: 'block', id: 'Hole(1v1)' }] },
    result: {
      resolved_render: {
        parts: ['block', 'pin'],
        views: ['iso'],
        size: [200, 150],
        frame_box: [-40, -30, -20, 40, 30, 40],
        section: [[0, 0, -1, 0]],
        highlight: { block: block.faceIds },
        section_ghost: false,
      },
    },
    presentation: {},
    error: false,
  });
  publishThread();
  await until(
    () => posted.filter((e) => e.action === 'capture' && e.images?.length).length === 2,
    'the resolved feature view is captured',
    30000,
  );
  const featureCapture = posted.filter((e) => e.action === 'capture' && e.images?.length)[1];
  const featureShot = await createImageBitmap(await (await fetch(featureCapture.images[0])).blob());
  check(
    featureShot.width === 200 && featureShot.height === 150,
    'the feature capture has its size',
  );
  const featureCanvas = new OffscreenCanvas(200, 150).getContext('2d');
  featureCanvas.drawImage(featureShot, 0, 0);
  const pixels = featureCanvas.getImageData(0, 0, 200, 150).data;
  let orange = 0;
  let sand = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [red, green, blue] = pixels.slice(i, i + 3);
    if (red > 100 && red > green * 1.4 && green > blue * 1.3) orange += 1;
    if (red > 100 && blue / red > 0.8 && blue / red < 0.95) sand += 1;
  }
  check(orange > 10, `the highlighted faces appear in the capture: ${orange}`);
  check(sand > 10, `the feature section cap appears in the capture: ${sand}`);
  // Two renders: Previous steps back and Next returns to the latest.

  check(
    !document.querySelector('#render-previous').disabled &&
      document.querySelector('#render-next').disabled,
    'the latest render has a previous render',
  );
  const viewport = document.querySelector('#viewport');
  viewport.style.width = '390px';
  document.dispatchEvent(new KeyboardEvent('keydown', { key: '[' }));
  await window.live.pending;
  const activeReplay = () => document.querySelector('#replay-steps [aria-current="true"]');
  check(
    document.querySelector('#render-position').textContent === 'View 1 of 2',
    'Previous selects the first render',
  );
  const replayCamera = JSON.stringify(window.live.viewer.camera.toJSON());
  activeReplay().click();
  await Promise.resolve();
  await window.live.pending;
  check(
    JSON.stringify(window.live.viewer.camera.toJSON()) === replayCamera,
    'the phone camera stays put when replaying the same render',
  );

  const requestsBeforeRevisit = modelRequests.length;
  const previousAcks = posted.filter((e) => e.action === 'ack' && e.key === 'thread:0').length;
  [...document.querySelectorAll('button')].find((b) => b.textContent === 'Show view').click();
  await until(
    () => posted.filter((e) => e.action === 'ack' && e.key === 'thread:0').length > previousAcks,
    'the versionless thread is presented after a model is loaded',
  );
  check(
    posted.filter((e) => e.action === 'ack' && e.key === 'thread:0').at(-1).status === 'applied',
    'a versionless presentation succeeds after a model is loaded',
  );
  check(
    modelRequests.length === requestsBeforeRevisit,
    'revisiting the versionless thread does not load another model',
  );

  check(!activeReplay(), 'the thread view clears the selected replay item');
  document.querySelector('#replay-steps button').click();
  await Promise.resolve();
  await window.live.pending;
  check(
    JSON.stringify(window.live.viewer.camera.toJSON()) === replayCamera,
    'a render restores its own camera after a different presentation',
  );
  document.querySelector('#latest').click();
  await until(
    () => document.querySelector('#render-position').textContent === 'View 2 of 2',
    'Latest activity selects the current render',
  );
  await window.live.pending;
  viewport.style.removeProperty('width');

  // An analysis whose check failed, and a suite of two analyses that read versions 1 and 2.
  recorded.add(2);
  const checkFailed = { name: 'gap over 0.5', passed: false };
  state.threads[0].activity.push(
    {
      id: 5,
      tool: 'analyse',
      started: Date.now() / 1000 - 2,
      finished: Date.now() / 1000 - 1,
      version: 1,
      arguments: { script: 'tests/gap.py' },
      result: {
        passed: false,
        checks: [{ name: 'fits', passed: true }, checkFailed],
        output: 'gap 0.3\n',
        warnings: ['v0001 was made from plate.py, which has changed since'],
        result: 'golf_out/analyses/gap-1',
        extras_file: 'golf_out/analyses/gap-1/extras.golf-transfer',
        version: 1,
      },
      presentation: { extras: 'gap-1' },
      error: false,
    },
    {
      id: 6,
      tool: 'test',
      started: Date.now() / 1000 - 1,
      finished: Date.now() / 1000,
      version: 2,
      arguments: {},
      result: {
        passed: false,
        version: 2,
        results: [
          {
            script: 'tests/a.py',
            passed: true,
            checks: [],
            version: 1,
            result: 'golf_out/analyses/a-1',
          },
          {
            script: 'tests/b.py',
            passed: false,
            checks: [checkFailed],
            version: 2,
            result: 'golf_out/analyses/b-1',
            extras_file: 'golf_out/analyses/b-1/extras.golf-transfer',
          },
        ],
        skipped: [],
      },
      presentation: {},
      error: false,
    },
  );
  // An analysis that raised after a print and a check, and a suite member whose extras were not
  // saved.
  state.threads[0].activity.push({
    id: 7,
    tool: 'analyse',
    started: Date.now() / 1000 - 1,
    finished: Date.now() / 1000,
    version: 1,
    arguments: { script: 'tests/raises.py' },
    result: {
      error: { kind: 'script', message: 'ValueError: boom' },
      passed: false,
      checks: [{ name: 'first gap', passed: true }],
      output: 'started\n',
      result: 'golf_out/analyses/raises-1',
      version: 1,
    },
    presentation: {},
    error: true,
  });
  state.threads[0].activity[state.threads[0].activity.length - 2].result.results.push({
    script: 'tests/c.py',
    passed: true,
    checks: [{ name: 'fits', passed: true }],
    version: 1,
    result: 'golf_out/analyses/c-1',
    extras_error: 'the extra parts were not saved: no space',
  });
  publishThread();
  await until(
    () => document.querySelector('.thread')?.textContent.includes('Test 3 analyses'),
    'the analysis and the suite show',
  );
  const raised = [...document.querySelectorAll('.activity')]
    .map((row) => row.textContent)
    .find((text) => text.includes('Analyse tests/raises.py'));
  check(
    raised?.includes('Passed: first gap') && raised.includes('started'),
    `an analysis that raised keeps its checks and output: ${raised}`,
  );
  check(raised.split('ValueError: boom').length === 2, `its error shows once: ${raised}`);
  check(
    [...document.querySelectorAll('.suite-result')].some((row) =>
      row.textContent.includes('the extra parts were not saved: no space'),
    ),
    "a member's extras error shows",
  );
  const rows = [...document.querySelectorAll('.activity')].map((row) => row.textContent);
  const analysed = rows.find((text) => text.includes('Analyse tests/gap.py'));
  check(
    analysed?.includes('Checks failed') && analysed.includes('Failed: gap over 0.5'),
    `the analysis says which check failed: ${analysed}`,
  );
  check(analysed.includes('gap 0.3'), 'the analysis shows what it printed');
  check(
    analysed.includes('v0001 was made from plate.py, which has changed since'),
    `the analysis shows the version warning: ${analysed}`,
  );
  check(
    rows.some(
      (text) =>
        text.includes('tests/a.py') && text.includes('Passed · version 1 · golf_out/analyses/a-1'),
    ),
    `the suite lists its passing analysis with its version and folder: ${rows.join(' | ')}`,
  );
  check(
    rows.some(
      (text) =>
        text.includes('tests/b.py') &&
        text.includes('Checks failed · version 2 · golf_out/analyses/b-1'),
    ),
    'the suite lists its failing analysis with its version and folder',
  );
  await until(
    () => extrasRequests.includes('gap-1/extras.golf-transfer'),
    "the analysis's extras are drawn",
  );
  const failedMember = [...document.querySelectorAll('.suite-result button')].find(
    (b) => b.textContent === 'tests/b.py',
  );
  check(failedMember && !failedMember.disabled, "a failed check's result can be shown");
  failedMember.click();
  await until(
    () =>
      extrasRequests.includes('b-1/extras.golf-transfer') &&
      modelRequests.includes('2.golf-transfer'),
    "a suite member's version and extras are drawn",
  );
  await window.live.pending;
  check(window.live.version === 2, 'the suite member shows its own version');
  [...document.querySelectorAll('.suite-result button')]
    .find((b) => b.textContent === 'tests/a.py')
    .click();
  await until(() => window.live.version === 1, 'the passing member shows version 1');
  await window.live.pending;

  // Constrain the activity panel so the next question must scroll into view.
  const panel = document.querySelector('#live-cards');
  panel.style.maxHeight = '240px';
  // The agent closes the thread with two questions.
  Object.assign(state.threads[0], {
    closed: Date.now() / 1000,
    closing_version: 1,
    summary: 'Two gaps need decisions',
    questions: [
      {
        text: 'Gap?',
        options: ['1 mm', '2 mm'],
        links: {},
        presentation: {
          measurement: { surfaces: [{ part: 'block', face: block.faceIds[0] }], field: 'area' },
        },
      },
      {
        text: 'Height?',
        options: [],
        links: {},
        presentation: {
          measurement: { surfaces: [{ part: 'block', face: block.faceIds[0] }], field: 'diameter' },
        },
      },
    ],
  });
  publishThread();
  await until(() => document.querySelector('#conversation textarea'), 'the first question shows');

  await window.live.pending;
  const measurement = document.querySelector('#measurement-result .measurement-value');
  check(
    measurement?.getBoundingClientRect().width > 0 &&
      Number.parseFloat(measurement.textContent) > 0,
    'a question without an activity caption displays its measured face area',
  );
  check(!activeReplay(), 'auto-follow clears the old replay selection for a question');
  check(
    panel.scrollHeight > panel.clientHeight && panel.scrollTop > 0,
    'new questions follow the overflowing activity panel',
  );

  // Ctrl+Enter sends the first answer.
  const first = document.querySelector('#conversation textarea');
  first.value = '2 mm';
  first.dispatchEvent(new Event('input'));
  first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  await until(
    () => posted.some((e) => e.action === 'answer' && e.answer === '2 mm'),
    'Ctrl+Enter sends',
  );

  // The second question shows its draft from before.
  await until(
    () => document.querySelector('#conversation textarea')?.value === 'kept from before',
    'the draft of the second question comes back',
  );
  await window.live.pending;
  check(
    document.querySelector('#view-caption').hidden &&
      document.querySelector('#measurement-result').hidden,
    'an unavailable diameter hides the earlier face area and legend',
  );
  check(
    document
      .querySelector('#model-status')
      .textContent.includes('Measurement diameter is unavailable'),
    'the viewer explains the unavailable measurement',
  );
  // The first answer's delivery shows; the agent is not waiting.
  state.threads[0].questions[0].answer = '2 mm';
  await until(
    () => [...document.querySelectorAll('.answer-status, blockquote')].length > 0,
    'answered questions show',
  );

  // A refused answer keeps its text and says why.
  const second = document.querySelector('#conversation textarea');
  second.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }),
  );
  await until(() => document.querySelector('.answer-error:not([hidden])'), 'the refusal shows');
  check(
    document.querySelector('.answer-error').textContent.includes('golf-live refused it'),
    'the reason is given',
  );
  check(second.value === 'kept from before', 'the refused text stays');
  check(localStorage.getItem(`golf-live:${token}:0:1`) === 'kept from before', 'the draft stays');
  check(localStorage.getItem(`golf-live:${token}:0:0`) === null, 'a sent answer leaves no draft');
  const previousModel = window.live.model;
  const previousCamera = JSON.stringify(window.live.viewer.camera.toJSON());
  const previousStyle = JSON.stringify(previousModel.children[0].style());
  // The presenter keeps version 2 loaded from the suite above and shows it again without a fetch,
  // so the failed replacement uses version 3, which has not loaded yet.
  oldProject = true;
  oldTransferVersion = 2;
  state.current_version = 3;
  state.threads[0].closing_version = 3;
  state.threads[0].closing_presentation = { version: 3 };
  state.threads[0].questions = [];
  publishThread();
  document.querySelector('#latest').click();
  await until(
    () => document.querySelector('#model-status').textContent.includes('rerun the script'),
    'a failed replacement reports the old transfer',
  );
  await window.live.pending;
  check(window.live.model === previousModel, 'failed replacement keeps the previous good model');
  check(
    posted.filter((event) => event.action === 'project_display').at(-1)?.renderer.status ===
      'failed',
    'a failed new version reports failed health',
  );
  const failedReports = posted.filter((event) => event.action === 'project_display').length;
  window.live.viewer.redraw();
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(
    posted.filter((event) => event.action === 'project_display').length === failedReports,
    'drawing the previous version does not clear a failed new version',
  );
  check(
    JSON.stringify(window.live.viewer.camera.toJSON()) === previousCamera,
    'failed replacement keeps camera',
  );
  check(
    JSON.stringify(previousModel.children[0].style()) === previousStyle,
    'failed replacement keeps styles',
  );
  check(document.querySelector('#model-status').textContent.includes('rerun'), 'error persists');
  oldProject = false;
  const renderer = window.live.viewer.three.renderer;
  const render = renderer.render.bind(renderer);
  let blockFrame = true;
  renderer.render = (...args) => {
    if (blockFrame) throw new Error('New version frame failed');
    return render(...args);
  };
  state.current_version = 3;
  state.threads[0].closing_version = 3;
  state.threads[0].closing_presentation = { version: 3 };
  publishThread();
  document.querySelector('#latest').click();
  await until(() => window.live.version === 3, 'replacement transfer loads');
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(
    posted.filter((event) => event.action === 'project_display').at(-1)?.renderer.status ===
      'failed',
    'loading a version does not report ready before it draws',
  );
  blockFrame = false;
  renderer.render = render;
  window.live.viewer.redraw();
  await until(
    () =>
      posted.filter((event) => event.action === 'project_display').at(-1)?.renderer.status ===
        'ready' && !document.querySelector('#model-status').textContent.includes('rerun'),
    'a successful frame recovers after a failed replacement',
  );
  const readyReports = posted.filter((event) => event.action === 'project_display').length;
  for (let i = 0; i < 10; i++) window.live.viewer.redraw();
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(
    posted.filter((event) => event.action === 'project_display').length === readyReports,
    'identical successful frames do not repeat health POSTs',
  );
  failRuntimeOnce = true;
  renderer.render = () => {
    throw new Error('Temporary draw failure');
  };
  window.live.viewer.redraw();
  await until(
    () =>
      posted.some(
        (event) =>
          event.action === 'project_display' && event.renderer.error === 'Temporary draw failure',
      ),
    'failed health POST attempted',
  );
  await until(
    () =>
      posted.filter(
        (event) =>
          event.action === 'project_display' && event.renderer.error === 'Temporary draw failure',
      ).length >= 2,
    'failed health POST retried',
    4000,
  );
  renderer.render = render;
  window.live.viewer.redraw();
  await until(
    () =>
      posted.filter((event) => event.action === 'project_display').at(-1)?.renderer.status ===
      'ready',
    'health returns to ready after the transient delivery failure',
  );
  // EventSource reconnects after a dropped socket. A missed record forces a state refresh.
  const dropped = streams.at(-1);
  dropped.fail();
  publish('version_changed', { version: 4 });
  dropped.open();
  publish('version_changed', { version: 5 });
  await until(() => statePolls > 1 && streams.at(-1) !== dropped, 'a gap reloads state');
  check(streams.at(-1).url.endsWith(`after=${progressId}`), 'reconnect uses snapshot cursor');
  const beforeReset = statePolls;
  const resetStream = streams.at(-1);
  resetStream.send('reset');
  await until(
    () => statePolls > beforeReset && streams.at(-1) !== resetStream,
    'reset reloads state',
  );
  streamsFail = true;
  const failed = streams.at(-1);
  failed.fail();
  const beforeFallback = statePolls;
  await window.__liveClock.advance(4999);
  check(statePolls === beforeFallback, 'a failed stream waits five seconds before polling');
  await window.__liveClock.advance(1);
  check(statePolls === beforeFallback + 1, 'failed events cause one state poll');
  const replacement = streams.at(-1);
  check(replacement !== failed, 'the poll opens a replacement stream');
  check(replacement.url.endsWith(`after=${progressId}`), 'replacement uses the snapshot cursor');
  streamsFail = false;
  replacement.open();
  await window.__liveClock.advance(10000);
  check(statePolls === beforeFallback + 1, 'an open stream stops fallback polling');
  check(streams.at(-1) === replacement, 'recovery keeps the open stream');
  const inspection = (id, message) => ({
    id,
    tool: 'note',
    started: 1,
    finished: 2,
    version: 3,
    error: false,
    arguments: { message },
    presentation: { view: 'front' },
  });
  const nextThread = {
    id: 1,
    message: 'Checking the side view',
    title: 'Side view',
    started: 1,
    version: 3,
    questions: [],
    activity: [inspection(0, 'Inspect side')],
  };
  recorded.add(1);
  state.threads.push(nextThread);
  publish('thread_opened', nextThread);
  await until(
    () => activeReplay()?.textContent.includes('Inspect side'),
    'new thread follows its first view',
  );
  document.querySelector('#replay-steps button').click();
  await until(
    () => document.querySelector('#conversation')?.dataset.thread === '0',
    'replaying an older view selects its thread',
  );
  await window.live.pending;
  check(window.live.version === 1, 'the older view loads its saved model');
  document.querySelector('#replay-steps button:last-child').click();
  await until(
    () => document.querySelector('#conversation')?.dataset.thread === '1',
    'replaying a current view restores its thread',
  );
  await window.live.pending;
  check(window.live.version === 3, 'the current view restores its saved model');
  const newView = inspection(1, 'Inspect back');
  nextThread.activity.push(newView);
  publish('activity_finished', { thread: 1, activity: newView });
  await until(
    () => activeReplay()?.textContent.includes('Inspect back'),
    'live updates advance the selected replay item',
  );
  await window.live.pending;

  // Two independent page shares: document copy belongs to the focused viewer, not both.
  const { createViewer } = await import('/dist/cinema.js');
  const { shareSelection, record } = await import('/selection.js');
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (line) => {
        copied.push(line);
      },
    },
  });
  const shares = [];
  const originalPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
  try {
    for (const name of ['first', 'second']) {
      Object.defineProperty(navigator, 'platform', {
        configurable: true,
        value: name === 'second' ? 'MacIntel' : 'Linux x86_64',
      });
      const holder = document.createElement('div');
      holder.style.cssText = 'width:320px;height:240px';
      const button = document.createElement('button');
      button.textContent = name;
      const input = document.createElement('input');
      const textarea = document.createElement('textarea');
      const select = document.createElement('select');
      const editable = document.createElement('div');
      editable.contentEditable = 'true';
      const status = document.createElement('span');
      holder.append(button, input, textarea, select, editable, status);
      document.body.append(holder);
      const viewer = createViewer(holder, { preloadKernel: false });
      const model = await viewer.load('/3.golf-transfer');
      const presenter = {
        model,
        version: 3,
        identify: () => ({ artifact: name, fingerprint: 'current' }),
        current: () => 'current',
      };
      const feed = { state: { generation: 'copy-test' }, subscribe: () => () => {} };
      const share = shareSelection({ viewer, feed, presenter, status });
      shares.push({ holder, button, input, textarea, select, editable, viewer, share, name });
      viewer.addReference({ kind: 'point', model, at: [1, 2, 3] });
      const value = record(viewer, feed, presenter);
      check(value?.groups[0]?.references.length === 1, `${name} has a shareable reference`);
      await until(() => status.textContent.includes('1 reference'), `${name} share is ready`);
      const hint = holder.querySelector('.golf-controls-hint');
      check(
        hint?.lastElementChild?.textContent ===
          `${name === 'second' ? 'Cmd' : 'Ctrl'} + C: Copy selection`,
        `${name} uses its platform copy label through the page share`,
      );
    }
    const key = (target, options = {}) => {
      if (options.focus !== false) target.focus();
      const event = new KeyboardEvent('keydown', {
        key: 'c',
        code: 'KeyC',
        ctrlKey: !shares[1].holder.contains(target),
        metaKey: shares[1].holder.contains(target),
        bubbles: true,
        cancelable: true,
        ...options,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    for (const [
      index,
      { holder, button, input, textarea, select, editable, name },
    ] of shares.entries()) {
      check(key(button), `${name} owns external button copy`);
      await until(() => copied.length === 2 * index + 1, `${name} copied once`);
      check(copied.at(-1).includes('point (1,2,3)'), `${name} copied its reference`);
      check(
        JSON.parse(copied.at(-1).split('\n').at(-1)).golf_selection.groups[0].references[0]
          .artifact === name,
        `${name} copied only its own record`,
      );
      for (const field of [input, textarea, select, editable])
        check(!key(field), `${field.tagName} keeps native copy`);
      const canvas = holder.querySelector('canvas');
      check(key(canvas), `${name} canvas claims copy once`);
      await until(() => copied.length === 2 * index + 2, `${name} canvas copied once`);
    }
    check(copied.length === 4, 'editable fields did not copy');
    check(!key(shares[0].button, { repeat: true }), 'copy does not repeat');
    shares[0].button.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(shares[0].button);
    selection.removeAllRanges();
    selection.addRange(range);
    check(!selection.isCollapsed, 'page text is selected before copy');
    check(
      !key(shares[0].button, { focus: false }),
      `selected page text keeps native copy (collapsed: ${selection.isCollapsed})`,
    );
    selection.removeAllRanges();
    check(copied.length === 4, 'repeat and selected text did not copy');
    for (const { holder, viewer, name } of shares) {
      const old = viewer.references[0];
      old.remove();
      const current = record(
        viewer,
        { state: { generation: 'copy-test' } },
        {
          model: old.model,
          version: 3,
          identify: () => ({ artifact: name, fingerprint: 'current' }),
          current: () => 'current',
        },
      );
      check(
        old.removed && viewer.references.length === 0 && current === null,
        `${name} removed reference is absent from the format 2 record`,
      );
      await until(
        () => !holder.querySelector('.golf-controls-hint')?.textContent.includes('Copy selection'),
        'the page removes its copy hint when the record becomes empty',
      );
      check(
        !key(holder.querySelector('canvas')),
        `${name} copy action is no longer claimed after reference removal`,
      );
    }
  } finally {
    for (const { share, viewer, holder } of shares) {
      share.dispose();
      viewer.dispose();
      holder.remove();
    }
    if (originalPlatform) Object.defineProperty(navigator, 'platform', originalPlatform);
    else delete navigator.platform;
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
    else delete navigator.clipboard;
  }
  window.__result = { ok: true };
} catch (error) {
  window.__result = { ok: false, error: String(error?.stack ?? error) };
}
