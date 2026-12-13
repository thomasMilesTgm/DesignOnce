// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// The live page golf-live serves: the agent's threads and questions beside the model, drawn with
// Cinema JS from the transfer file of each version. The thread and card code is experiment-JS's.

import {
  applyModelDisplay,
  applyRender,
  captureRender,
  createPresenter,
  createViewer,
  hasPresentationView,
} from './cinema.js';
import { UnavailableSiteAsset as FeedUnavailableSiteAsset, openFeed } from './golf-feed.js';
import { createRenderCapture, dataUrl, headless, page, readiness } from './render-capture.js';
import {
  boundedRendererReason,
  rendererFailureMessage,
  runtimeAcknowledgement,
  shareSelection,
} from './selection.js';
import { createVersionList } from './version-list.js';

const viewport = document.querySelector('#viewport');
let viewer;
try {
  viewer = createViewer(viewport, { kernel: 'worker', selectOnClick: true });
} catch (error) {
  document.querySelector('#model-status').textContent = `3D view unavailable: ${error.message}`;
  viewport.dataset.renderer = 'failed';
  viewport.dataset.rendererError = error.message;
}
const connection = document.querySelector('#connection');
const status = document.querySelector('#model-status');
const cards = document.querySelector('#threads');
const activeCard = document.querySelector('#active-card');
const expanded = new Map(),
  historyExpanded = new Map();
const seenActivities = new Set();
let versionList;
let systemPlayback;
let systemPlaybackName;
let simulationPosts;
let simulationVisible = false;
let simulationChoice = 0;
let loadingSimulation;
let cadHidden;
let feed;
let sharedSelection;
let projectMode = false;
let findProjectModel;
let deferredProjectFocus;
let setProjectHidden;
let suspendProjectRevision;
let projectPresentation;
let projectLinkStatus = '';
let stopProject;
let state,
  model,
  version,
  signature,
  lastKey,
  generation = 0,
  closed = false;
let pending = Promise.resolve();
let selectedThread,
  activeGeometry,
  renderedThread,
  renderedLatest,
  connected = false;
let presentingTicket = 0;
const isSiteMode = document?.documentElement?.dataset?.liveMode === 'site';
const isArtifactMode = document?.documentElement?.dataset?.liveMode === 'artifact';
const isHosted = isSiteMode || isArtifactMode;
let artifactSignedOut = false;
const presenterOptions = {
  hatchSections: true,
  measurementReadout: document.querySelector('#measurement-result'),
  model: (number) => {
    if (isSiteMode && state?.unavailable_models?.includes(Number(number)))
      throw new Error(
        `Version ${number} has no published native model. Its activity is available in the log.`,
      );
    return feed.model(number);
  },
  extras: (result) => {
    return feed.extras(result);
  },
  isCurrent: () => presentingTicket === generation && !closed,
  accent: '#3b6fd8',
};
let presenterEpoch = 0;
function newPresenter() {
  const epoch = presenterEpoch;
  const options = Object.create(presenterOptions);
  options.isCurrent = () => epoch === presenterEpoch && presenterOptions.isCurrent();
  let saved;
  options.model = async (number) => {
    const data = await presenterOptions.model(number);
    const bytes =
      typeof Blob !== 'undefined' && data instanceof Blob
        ? new Uint8Array(await data.arrayBuffer())
        : data;
    if (bytes instanceof Uint8Array && globalThis.crypto?.subtle) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      saved = {
        version: number,
        generation: feed.state.generation,
        identity: {
          artifact: `models/${number}.golf-transfer`,
          fingerprint: [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
        },
      };
    }
    return bytes;
  };
  const current = createPresenter(viewer, options);
  current.identifyTree = (name) =>
    current.model?.name === name &&
    current.version === saved?.version &&
    saved.generation === feed.state.generation
      ? saved.identity
      : null;
  current.currentTree = (target, source) => {
    const identity = current.identifyTree(target.model);
    if (!identity || JSON.stringify(source) !== JSON.stringify(identity)) return false;
    const contains = (rows) =>
      rows.some(
        (row) =>
          (row.target.model === target.model &&
            row.target.path === target.path &&
            row.target.group === target.group) ||
          contains(row.children ?? []),
      );
    return contains(viewer.tree?.rows ?? []);
  };
  return current;
}
let presenter = newPresenter();
/** The last `render` request applied (`applyRender`), cleared with the other styles. */
let rendered;
/** What the last render shown framed, so stepping to a render of the same keeps the user's view. */
let renderedFrame;
/** An explicitly selected presentation. Otherwise the page follows the latest activity. */
let replayKey;
const historyCards = new Map();
let cardAnimations = [],
  scrollFrame;
const token = location.pathname.split('/').filter(Boolean)[0] ?? 'local';

// Drafts are kept in the browser under the session, thread and question, so closing the tab loses
// nothing; storage that is not there (a private window) is skipped.
const draftKey = (thread, question) => `golf-live:${token}:${thread}:${question}`;
const drafts = {
  get(thread, question) {
    try {
      return localStorage.getItem(draftKey(thread, question)) ?? '';
    } catch {
      return '';
    }
  },
  set(thread, question, text) {
    try {
      localStorage.setItem(draftKey(thread, question), text);
    } catch {}
  },
  delete(thread, question) {
    try {
      localStorage.removeItem(draftKey(thread, question));
    } catch {}
  },
};

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function button(text, action) {
  const element = node('button', text);
  element.type = 'button';
  element.addEventListener('click', () => Promise.resolve().then(action).catch(showError));
  return element;
}
function showError(error) {
  connection.textContent = error.message;
  connection.classList.add('error');
}
let acknowledgeFullRenderer;
let fullRendererFailed = false;
let fullLoadFailure = false;
let fullAwaitingDraw = false;
let fullPresentationReady = false;
let fullKernelLost = false;
let fullContextLost = false;
let fullPending;
let fullDelivered;
let fullInFlight;
let fullSending = false;
let fullRetry;
let fullLocalOutput;
async function deliverFullRenderer() {
  if (closed || fullSending || !fullPending) return;
  fullSending = true;
  const payload = fullPending;
  fullInFlight = payload;
  try {
    const response = await fetch(feed.url(feed.host === 'site' ? 'api/runtime' : 'event'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    fullDelivered = payload;
    if (fullPending === payload) fullPending = null;
  } catch (error) {
    console.warn('Could not report renderer stage', error);
  } finally {
    fullSending = false;
    fullInFlight = null;
    if (!closed && fullPending)
      fullRetry = setTimeout(
        () => {
          fullRetry = null;
          void deliverFullRenderer();
        },
        fullPending === payload ? 1000 : 0,
      );
  }
}
function reportFullRenderer(error) {
  if (closed || projectMode || !feed?.state?.generation) return;
  const reason = error && boundedRendererReason(error);
  fullRendererFailed = Boolean(reason);
  const renderer = { status: reason ? 'failed' : 'ready', error: reason || null };
  const payload = {
    action: 'project_display',
    generation: feed.state.generation,
    page: 'live',
    catalog_id: feed.state.catalog_id ?? null,
    models: {},
    renderer,
  };
  if (feed.host === 'artifact') {
    acknowledgeFullRenderer ??= runtimeAcknowledgement(feed);
    acknowledgeFullRenderer(version, payload.catalog_id, {}, 0, renderer);
  } else if (
    feed.host === 'site' &&
    (feed.siteSaved ||
      feed.status?.kind === 'not-live' ||
      (feed.state.catalog && !feed.cursor && feed.status?.kind !== 'live'))
  ) {
    clearTimeout(fullRetry);
    fullPending = null;
    fullLocalOutput ??= (() => {
      const wrapper = document.createElement('aside');
      const text = document.createElement('pre');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Copy renderer status';
      button.onclick = () => navigator.clipboard.writeText(text.textContent);
      wrapper.append(text, button);
      viewport.after(wrapper);
      return { wrapper, text };
    })();
    fullLocalOutput.text.textContent = JSON.stringify(
      {
        golf_runtime: {
          generation: payload.generation,
          catalog_id: payload.catalog_id,
          models: payload.models,
          renderer,
          ...(renderer.status === 'failed'
            ? { renderer_message: rendererFailureMessage(renderer.error) }
            : {}),
        },
      },
      null,
      2,
    );
  } else if (feed.host === 'local' || feed.host === 'site') {
    fullLocalOutput?.wrapper.remove();
    fullLocalOutput = null;
    const next = JSON.stringify(payload);
    // An older status may still be in flight even when this equals the last delivered one.
    fullPending = next === fullDelivered && (!fullSending || fullInFlight === next) ? null : next;
    if (fullPending && !fullSending && !fullRetry) void deliverFullRenderer();
  }
}
async function event(value) {
  if (isHosted) return;
  const response = await fetch('./event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  if (!response.ok)
    throw new Error((await response.json().catch(() => ({}))).error || `HTTP ${response.status}`);
}
const accentColor = (questionView) =>
  getComputedStyle(document.documentElement)
    .getPropertyValue(questionView ? '--annotation' : '--primary')
    .trim() || '#3b6fd8';

function clearRender() {
  rendered?.clear();
  rendered = undefined;
}
function reset() {
  suspendProjectRevision?.('presentation', false);
  renderedFrame = undefined;
  const caption = document.querySelector('#view-caption');
  if (caption) caption.hidden = true;
  presenter.reset();
  clearRender();
}
/** Load and present a version, keeping the page's ticket and status text here. */
async function load(number, presentation, ticket, options) {
  // Keep a useful load error visible until a new model actually succeeds.
  if (number !== version && number != null && !status.dataset.loadError)
    status.textContent = `Loading version ${number}…`;
  presentingTicket = ticket;
  fullAwaitingDraw = true;
  fullPresentationReady = false;
  const activePresenter = presenter;
  const before = activePresenter.version;
  // Leave the old view up while the next model loads.
  if (number === before) {
    clearRender();
  }
  try {
    await activePresenter.present(presentation, number, options);
  } catch (error) {
    if (ticket === generation && !closed) {
      status.textContent = error.message;
      status.dataset.loadError = 'true';
      fullLoadFailure = true;
      fullAwaitingDraw = false;
      reportFullRenderer(error);
    }
    throw error;
  } finally {
    if (ticket === generation && !closed) {
      if (activePresenter.version !== before) clearRender();
      if (activePresenter.version !== version) {
        version = activePresenter.version;
        model = activePresenter.model;
      }
    }
  }
  if (ticket === generation && !closed && model) {
    // A successful transfer is not proof of a successful frame.
    fullPresentationReady = true;
    viewer?.redraw?.();
    const countParts = (nodes) =>
      nodes.reduce(
        (count, item) =>
          count + (typeof item.faces === 'function' ? 1 : 0) + countParts(item.children ?? []),
        0,
      );
    const count = countParts(model.children);
    status.textContent = `Version ${version} · ${count} part${count === 1 ? '' : 's'}`;
  }
}
async function present(number, presentation = {}, activity, ticket, questionView) {
  number = presentation.version ?? number;
  if (ticket !== generation || closed) return;
  if (activity?.tool !== 'render') renderedFrame = undefined;
  presenterOptions.accent = accentColor(questionView);
  await load(number, presentation, ticket, {
    skipFaces: activity?.tool === 'render',
    skipCamera: activity?.tool === 'render' || !hasPresentationView(presentation),
    faceColor:
      activity?.tool === 'inspect' ? '#50a987' : questionView ? accentColor(true) : '#5650ed',
    title: questionView ? 'Question' : 'Agent note',
  });
  if (ticket !== generation || closed) return;
  const runView =
    activity?.tool === 'run' &&
    !presentation.faces?.length &&
    !presentation.section?.length &&
    !presentation.measurement &&
    presentation.compare_version == null;
  if (activity?.tool !== 'render' && (!hasPresentationView(presentation) || runView) && model) {
    rendered = applyModelDisplay(viewer, model);
    if (!rendered) viewer.camera.fit(model);
  }
  versionList?.render(feed, version);
  // Reserve room for the orientation cube on narrow inspection views after fitting the part.
  if (
    activity?.tool !== 'render' &&
    hasPresentationView(presentation) &&
    viewport.clientWidth > 0 &&
    viewport.clientWidth <= 480
  ) {
    const camera = viewer.camera;
    camera.zoom *= 0.72;
    camera.target = camera.target.map(
      (coordinate, axis) => coordinate + camera.up[axis] * camera.height * 0.12,
    );
  }
  const wanted = presentation.parts || [];
  status.textContent = `Version ${version} · ${wanted.join(', ') || 'All parts visible'}`;
  const caption = document.querySelector('#view-caption');
  if (caption) {
    const text =
      activity?.arguments?.message || (activity?.tool === 'render' ? renderTitle(activity) : '');
    const [title, ...lines] = text.split('\n');
    caption.replaceChildren();
    if (title) caption.append(node('strong', title));
    if (lines.length) caption.append(node('span', lines.join(' ')));
    const legend =
      presentation.measurement?.field === 'diameter'
        ? 'Double arrow · measured diameter'
        : presentation.measurement?.field === 'planeSeparation'
          ? 'Green planes · thickness references'
          : presentation.measurement
            ? 'Green faces · measurement references'
            : presentation.section?.length
              ? 'Hatched faces · cut stock'
              : presentation.faces?.length
                ? 'Highlighted face · selected surface'
                : '';
    if (presentation.measurement && presenterOptions.measurementReadout)
      caption.append(presenterOptions.measurementReadout);
    if (legend) caption.append(node('small', legend, 'view-key'));
    caption.hidden = !caption.childElementCount;
  }
}
let retryTimer;
let retryRegistered;
function showSavedPreview(number) {
  if (!isSiteMode || !Number.isSafeInteger(number) || !state?.previews?.includes(number)) return;
  const link = document.createElement('a');
  link.href = `./previews/${number}.png`;
  link.textContent = `Open saved preview for version ${number}`;
  status.append(' ', link);
}
function cancelHostedPresentation() {
  if (!isHosted && !projectMode) return;
  generation++;
  retryRegistered = undefined;
  if (retryTimer !== undefined) clock.clearTimeout(retryTimer);
  retryTimer = undefined;
}
/**
 * Starts drawing a render of a saved model once, apart from what the page shows, while golf-live
 * waits. The drawing does not change the user's view, so it does not depend on what the page shows.
 */
function captureAwaited(key, activity) {
  if (isHosted || activity?.tool !== 'render') return;
  const draw = renderCapture.next(Number(key.split(':')[1]), activity);
  if (draw) pending = pending.catch(() => {}).then(draw);
}
function enqueue(
  key,
  number,
  presentation,
  activity,
  replay = false,
  questionView = key.startsWith('question:') ||
    Boolean(activity?.arguments?.ask_in_chat) ||
    (key.startsWith('thread:') &&
      state?.threads.some((t) => key === `thread:${t.id}` && t.ask_in_chat)),
  geometryKey,
) {
  const saved = activity?.tool === 'render' && activity.result?.model_fingerprint;
  if (!replay) captureAwaited(key, activity);
  // A page that shows versions does not show saved models.
  if (saved && !projectMode) return;
  if (projectMode) {
    if (!presentation?.artifact || !presentation.fingerprint) return;
    // A render of a model the page does not show leaves the page as it is.
    if (
      saved &&
      findProjectModel &&
      !findProjectModel(presentation.artifact, presentation.fingerprint)
    )
      return;
    if (replay && state) {
      replayKey = key;
      syncRenderButtons();
    }
    if (!findProjectModel) {
      deferredProjectFocus = [
        key,
        number,
        presentation,
        activity,
        replay,
        questionView,
        geometryKey,
      ];
      return;
    }
    cancelHostedPresentation();
    const ticket = generation;
    presentingTicket = ticket;
    activeGeometry = geometryKey;
    syncGeometryButtons();
    const drawn = findProjectModel?.(presentation.artifact, presentation.fingerprint);
    presenter.dispose();
    if (!drawn) {
      projectPresentation = undefined;
      suspendProjectRevision?.('presentation', false);
      activeGeometry = undefined;
      syncGeometryButtons();
      const caption = document.querySelector('#view-caption');
      caption.replaceChildren();
      caption.hidden = true;
      projectLinkStatus = 'This link refers to a model that is no longer displayed.';
      status.textContent = projectLinkStatus;
      return;
    }
    ++simulationChoice;
    loadingSimulation?.hide();
    if (simulationVisible) systemPlayback?.hide();
    projectLinkStatus = '';
    status.textContent = '';
    projectPresentation = presentation;
    suspendProjectRevision?.('presentation', true);
    presenter = createPresenter(viewer, presenterOptions, drawn);
    const active = presenter;
    pending = pending
      .catch(() => {})
      .then(async () => {
        if (ticket !== generation || closed) return;
        await active.present(presentation, null, {
          title: questionView ? 'Question' : 'Agent note',
        });
        if (ticket !== generation || closed) return;
        const caption = document.querySelector('#view-caption');
        if (caption) {
          caption.textContent =
            activity?.arguments?.message ||
            presentation.annotation ||
            (activity?.tool === 'render' ? renderTitle(activity) : presentation.artifact);
          caption.hidden = false;
        }
        await event({ action: 'ack', key, status: 'applied' });
      })
      .catch((error) => {
        if (ticket === generation && !closed) {
          status.textContent = error.message;
          suspendProjectRevision?.('presentation', false);
        }
      });
    return;
  }
  if (replay && state && replayKey !== key) {
    replayKey = key;
    syncRenderButtons();
  }
  ++simulationChoice;
  loadingSimulation?.hide();
  if (simulationVisible) systemPlayback?.hide();
  activeGeometry = geometryKey;
  syncGeometryButtons();
  cancelHostedPresentation();
  const ticket = generation;
  if (!viewer) {
    status.textContent = '3D view unavailable in this browser.';
    showSavedPreview(presentation?.version ?? number);
    if (!isHosted && !replay && activity?.tool === 'render')
      pending = pending.then(() =>
        event({
          action: 'capture',
          page,
          thread: Number(key.split(':')[1]),
          activity: activity.id,
          error: status.textContent,
        }),
      );
    return;
  }
  // golf-live gives the render to another page if this one does not soon say it draws it, so the
  // page says so before it loads the model or waits for the work queued before it.
  if (!isHosted && !replay && activity?.tool === 'render')
    void event({
      action: 'drawing',
      page,
      thread: Number(key.split(':')[1]),
      activity: activity.id,
    }).catch(() => {});
  let retryDelay = 1000;
  let retries = 0;
  const attempt = async () => {
    if (ticket !== generation) return;
    try {
      await present(number, presentation, activity, ticket, questionView);
      if (ticket === generation && activity?.tool === 'render')
        if (!isArtifactMode) await capture(key, activity, ticket, replay || isSiteMode);
      if (ticket === generation) {
        connection.classList.remove('error');
        retryRegistered = undefined;
        if (isHosted) connection.textContent = isSiteMode ? siteStatusText : artifactStatusText;
        await event({ action: 'ack', key, status: 'applied' });
      }
    } catch (error) {
      if (ticket !== generation || closed) return;
      // A failed presentation can leave the previous model and version in the viewer.
      // Do not share its selection while this page reports a load failure or retries.
      sharedSelection?.clear();
      const caption = document.querySelector('#view-caption');
      if (caption) caption.hidden = true;
      if (presenterOptions.measurementReadout) presenterOptions.measurementReadout.hidden = true;
      if (isHosted) {
        retryRegistered = (asset) => {
          if (
            asset !== (presentation?.version ?? number) &&
            asset !== presentation?.compare_version &&
            asset !== presentation?.extras
          )
            return;
          enqueue(key, number, presentation, activity, replay, questionView, geometryKey);
        };
      }
      if (error instanceof FeedUnavailableSiteAsset && retries < 5) {
        retries += 1;
        status.textContent = `${error.message} Retrying…`;
        retryTimer = clock.setTimeout(() => {
          retryTimer = undefined;
          if (!closed && ticket === generation) pending = pending.then(attempt, attempt);
        }, retryDelay);
        retryDelay = Math.min(30000, retryDelay * 2);
      } else if (activeGeometry === geometryKey) {
        activeGeometry = undefined;
        if (isSiteMode && state) showSavedPreview(presentation?.version ?? number);
        syncGeometryButtons();
      }
      showError(error);
      await event({ action: 'ack', key, status: 'failed', error: error.message });
      if (!replay && !isHosted && activity?.tool === 'render')
        await event({
          action: 'capture',
          page,
          thread: Number(key.split(':')[1]),
          activity: activity.id,
          error: error.message,
        });
    }
  };
  pending = pending.then(attempt, attempt);
}
/** The render tool's views, captured here and sent to golf-live as PNGs. */
async function capture(key, activity, ticket, replay) {
  const args = activity.result?.resolved_render ?? activity.arguments;
  if (!replay) renderedFrame = undefined;
  presenter.reset();
  // The request's styles stay until the next presentation, which clears them (`reset`).
  rendered = applyRender(viewer, model, args);
  if (replay) {
    // Another render of the same parts framed the same way keeps the view the user set.
    const view = args.views?.[0] ?? (args.sheet ? 'top' : 'iso');
    const frame = JSON.stringify([
      version,
      args.parts,
      args.hidden,
      args.frame,
      args.frame_box,
      view,
    ]);
    if (frame !== renderedFrame) viewer.camera.copy(rendered.camera(view));
    renderedFrame = frame;
    return;
  }
  const interrupted = () =>
    new Error('Capture interrupted because the viewer closed. Reopen the viewer and retry render.');
  if (ticket !== generation) throw interrupted();
  const thread = Number(key.split(':')[1]);
  const images = await captureRender(viewer, rendered, args);
  if (ticket !== generation) throw interrupted();
  await event({
    action: 'capture',
    page,
    thread,
    activity: activity.id,
    images: await Promise.all(images.map(dataUrl)),
    headless,
  });
}
/** Name the operation a render applies. */
function renderTitle(activity) {
  const request = activity.result?.resolved_render ?? activity.arguments;
  const view = request.views?.[0] ?? activity.presentation.view ?? 'iso';
  if (request.section?.length) return `Section · ${view} view`;
  if (request.faint?.length) return `Ghost ${request.faint.join(', ')}`;
  if (request.hidden?.length) return `Hide ${request.hidden.join(', ')}`;
  return `Render · ${view} view`;
}

/** Replayable model views across threads, in chronological order. */
function replayViews() {
  return (state?.threads || []).flatMap((thread) =>
    thread.activity
      .filter(
        (a) =>
          a.finished &&
          !a.error &&
          (a.tool === 'render' || hasPresentationView(a.presentation || {})),
      )
      .map((activity) => ({ key: `activity:${thread.id}:${activity.id}`, activity })),
  );
}
function replayIndex(items) {
  const key = replayKey ?? latest()?.key;
  return items.findIndex((item) => item.key === key);
}
function stepRender(delta) {
  const items = replayViews();
  if (!items.length) return;
  const at = replayIndex(items);
  const next = at < 0 ? (delta < 0 ? items.length - 1 : 0) : at + delta;
  const item = items[next];
  if (item) focus(item.key, item.activity.version, item.activity.presentation, item.activity);
}
function syncRenderButtons() {
  const items = replayViews();
  const count = items.length;
  const at = replayIndex(items);
  document.querySelector('#latest').hidden = selectedThread == null && replayKey == null;
  const position = document.querySelector('#render-position');
  if (position)
    position.textContent =
      at >= 0
        ? `View ${at + 1} of ${count}`
        : count
          ? `${count} saved ${count === 1 ? 'view' : 'views'}`
          : 'No saved views';
  const list = document.querySelector('#replay-steps');
  if (list) {
    const rows = items.map(({ key, activity }, index) => {
      const text = activity.arguments?.message;
      const [title] = text?.split('\n') ?? [
        activity.tool === 'render' ? renderTitle(activity) : activity.tool,
      ];
      const row = button('', () => focus(key, activity.version, activity.presentation, activity));
      row.append(node('span', String(index + 1)), node('strong', title));
      row.setAttribute('aria-current', String(index === at));
      if (index === at) row.append(node('span', 'Selected', 'step-selected'));
      return row;
    });
    const focused = [...list.children].indexOf(document.activeElement);
    list.replaceChildren(...rows);
    if (focused >= 0) rows[focused]?.focus({ preventScroll: true });
  }
  document.querySelector('#render-previous').disabled = count === 0 || at === 0;
  document.querySelector('#render-next').disabled = count === 0 || at >= count - 1;
}
function focus(key, number, presentation, activity) {
  const id = Number(key.split(':')[1]);
  selectedThread = id === state.threads.at(-1)?.id ? undefined : id;
  signature = undefined;
  renderThreads();
  enqueue(key, number, presentation, activity, true);
}
function focusButton(text, key, number, presentation, activity) {
  return button(text, () => focus(key, number, presentation, activity));
}
/** The name of a saved analysis result's folder, from its path such as golf_out/analyses/size-1. */
const resultName = (path) => path?.split('/').at(-1);
/**
 * The result's checks, error, extras error and output, as lines of its row. The error's message
 * appears only with `withError`, as a failed row already gives it.
 */
function analysisLines(result, withError = true) {
  const lines = (result.warnings ?? []).map((warning) => node('small', `Warning: ${warning}`));
  lines.push(
    ...(result.checks ?? []).map((check) =>
      node(
        'small',
        `${check.passed ? 'Passed' : 'Failed'}: ${check.name}`,
        check.passed ? undefined : 'error',
      ),
    ),
  );
  const message = result.error?.message;
  if (withError && message) lines.push(node('small', message, 'error'));
  if (result.save_error && result.save_error !== message)
    lines.push(node('small', result.save_error, 'error'));
  if (result.extras_error) lines.push(node('small', result.extras_error, 'error'));
  if (result.output) lines.push(node('pre', result.output, 'output'));
  return lines;
}
function duration(start, end = Date.now() / 1000) {
  const seconds = Math.max(0, Math.round(end - start));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
function syncGeometryButtons() {
  for (const link of document.querySelectorAll('.geometry-link'))
    link.setAttribute('aria-pressed', String(link.dataset.geometry === activeGeometry));
}
function toggleGeometry(key, number, presentation, questionView) {
  if (activeGeometry === key) {
    projectPresentation = undefined;
    suspendProjectRevision?.('presentation', false);
    projectLinkStatus = '';
    cancelHostedPresentation();
    activeGeometry = undefined;
    syncGeometryButtons();
    pending = pending
      .catch(() => {})
      .then(() => {
        reset();
      });
  } else enqueue(key, number, presentation, undefined, true, questionView, key);
}
function richText(text, links = {}, number, threadId, questionView = false, scope = 'message') {
  const root = node('div', undefined, 'rich');
  function inline(parent, source) {
    const pattern = /\[([^\]]+)\]\(geometry:([\w-]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g;
    let offset = 0;
    for (const match of source.matchAll(pattern)) {
      parent.append(document.createTextNode(source.slice(offset, match.index)));
      if (match[1] && links[match[2]]) {
        const key = `link:${threadId}:${scope}:${match[2]}`;
        const link = button(match[1], () =>
          toggleGeometry(key, number, links[match[2]], questionView),
        );
        link.className = 'geometry-link';
        link.dataset.geometry = key;
        link.setAttribute('aria-label', match[1]);
        link.setAttribute('aria-pressed', String(activeGeometry === key));
        parent.append(link);
      } else if (match[1]) parent.append(document.createTextNode(match[1]));
      else
        parent.append(
          node(match[3] ? 'strong' : match[4] ? 'em' : 'code', match[3] || match[4] || match[5]),
        );
      offset = match.index + match[0].length;
    }
    parent.append(document.createTextNode(source.slice(offset)));
  }
  let list, paragraph;
  for (const line of text.split('\n')) {
    if (!line.trim()) {
      list = paragraph = undefined;
      continue;
    }
    const item = line.match(/^\s*(?:([-*])|\d+\.)\s+(.+)$/),
      heading = line.match(/^#{1,3}\s+(.+)$/);
    if (item) {
      const tag = item[1] ? 'ul' : 'ol';
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = node(tag);
        root.append(list);
      }
      const li = node('li');
      inline(li, item[2]);
      list.append(li);
      paragraph = undefined;
    } else {
      list = undefined;
      if (heading) {
        const h = node('h3');
        inline(h, heading[1]);
        root.append(h);
        paragraph = undefined;
      } else {
        if (!paragraph) {
          paragraph = node('p');
          root.append(paragraph);
        } else paragraph.append(document.createTextNode(' '));
        inline(paragraph, line);
      }
    }
  }
  return root;
}
function threadTitle(thread) {
  return (
    thread.title ||
    thread.message
      .split('\n')
      .find((line) => line.trim())
      ?.replace(/^#+\s*/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*`]/g, '') ||
    'Work update'
  );
}
function threadBody(thread) {
  const card = node('section', undefined, 'thread');
  card.dataset.thread = thread.id;
  const notes = thread.activity.filter((activity) => activity.tool === 'note');
  const opening = richText(
    thread.message,
    thread.links,
    thread.version,
    thread.id,
    thread.ask_in_chat,
  );
  function markQuestion(text, current) {
    text.classList.add('chat-question');
    text.prepend(node('strong', 'Question'));
    if (current && (isHosted || !thread.closed))
      text.append(node('small', 'Reply in the main chat.'));
  }
  if (thread.ask_in_chat) markQuestion(opening, notes.length === 0);
  card.append(opening);
  if (thread.presentation)
    card.append(
      focusButton('Show view', `thread:${thread.id}`, thread.version, thread.presentation),
    );
  const details = node('details');
  details.open = expanded.get(thread.id) ?? false;
  details.addEventListener('toggle', () => expanded.set(thread.id, details.open));
  const label = node(
    'summary',
    `${thread.closed ? 'Worked for' : 'Working'} ${duration(thread.started, thread.closed ?? undefined)} · ${thread.activity.length} activities`,
  );
  if (!thread.closed) label.dataset.started = thread.started;
  details.append(label);
  const tools = thread.activity.filter((a) => a.tool !== 'note');
  for (const note of notes) {
    if (
      !note.arguments.ask_in_chat &&
      hasPresentationView(note.presentation || {}) &&
      !Object.keys(note.arguments.links || {}).length
    )
      continue;
    const text = richText(
      note.arguments.message,
      note.arguments.links,
      note.version,
      thread.id,
      note.arguments.ask_in_chat,
      `note-${note.id}`,
    );
    if (note.arguments.ask_in_chat) markQuestion(text, note === notes.at(-1));
    text.classList.add('note');
    card.append(text);
    if (Object.keys(note.presentation || {}).length)
      card.append(
        focusButton(
          'Show view',
          `activity:${thread.id}:${note.id}`,
          note.version,
          note.presentation,
          note,
        ),
      );
  }
  for (const activity of tools) {
    const row = node('div', undefined, 'activity'),
      faces = new Set(activity.presentation.faces || []).size;
    const results = activity.result?.results ?? [];
    const title =
      activity.tool === 'inspect'
        ? `Inspect ${faces ? `${faces} surfaces` : activity.arguments.part || 'geometry'}`
        : activity.tool === 'render'
          ? renderTitle(activity)
          : activity.tool === 'analyse'
            ? `Analyse ${activity.arguments.script}`
            : activity.tool === 'test'
              ? `Test ${results.length} ${results.length === 1 ? 'analysis' : 'analyses'}`
              : activity.tool;
    const replay = focusButton(
      activity.tool === 'run' && activity.arguments.label
        ? `${title} · ${activity.arguments.label}`
        : title,
      `activity:${thread.id}:${activity.id}`,
      activity.version,
      activity.presentation,
      activity,
    );
    replay.disabled = !activity.finished || activity.error;
    row.append(replay);
    // A failed check is a result, not an error: the row says it, and its view stays available.
    const checked = activity.tool === 'analyse' || activity.tool === 'test';
    const outcome = activity.error
      ? 'Failed'
      : checked && activity.result?.passed === false
        ? 'Checks failed'
        : checked && activity.result?.passed === true
          ? 'Passed'
          : 'Complete';
    row.append(
      node(
        'small',
        activity.finished
          ? `${duration(activity.started, activity.finished)} · ${outcome}`
          : activity.phase
            ? `Running · ${activity.phase}`
            : 'Running…',
      ),
    );
    if (activity.error)
      row.append(node('small', activity.result?.error?.message || 'Tool failed', 'error'));
    if (activity.tool !== 'analyse' && activity.tool !== 'test')
      for (const warning of activity.result?.warnings ?? [])
        row.append(node('small', `Warning: ${warning}`));
    if (activity.finished && activity.tool === 'analyse' && activity.result)
      row.append(...analysisLines(activity.result, !activity.error));
    if (activity.finished && activity.tool === 'test')
      results.forEach((result, at) => {
        const entry = node('div', undefined, 'activity suite-result');
        const presentation = result.extras_file ? { extras: resultName(result.result) } : {};
        const show = focusButton(
          result.script,
          `activity:${thread.id}:${activity.id}:${at}`,
          result.version,
          presentation,
          activity,
        );
        show.disabled = result.version == null;
        entry.append(show);
        entry.append(
          node(
            'small',
            [
              result.passed ? 'Passed' : result.error ? 'Failed' : 'Checks failed',
              result.version != null ? `version ${result.version}` : undefined,
              result.result,
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        );
        entry.append(...analysisLines(result));
        row.append(entry);
      });
    details.append(row);
  }
  if (!isHosted || tools.length) card.append(details);
  if (thread.summary) {
    const finding = richText(
      thread.summary,
      thread.closing_links,
      thread.closing_version,
      thread.id,
      false,
      'closing',
    );
    finding.classList.add('finding');
    card.append(finding);
  }
  if (thread.closing_presentation)
    card.append(
      focusButton(
        'Show summary view',
        `closed:${thread.id}`,
        thread.closing_version,
        thread.closing_presentation,
      ),
    );
  if (!thread.closed && thread.activity.some((activity) => !activity.finished)) {
    const thinking = node('div', undefined, 'thinking');
    thinking.append(node('span', 'Thinking…'));
    card.append(thinking);
  }
  return card;
}
function renderThreads() {
  const nextSignature = JSON.stringify([state.threads, selectedThread]);
  if (signature === nextSignature) return;
  signature = nextSignature;
  syncRenderButtons();
  for (const animation of cardAnimations) animation.cancel();
  cardAnimations = [];
  cancelAnimationFrame(scrollFrame);
  const latestThread = state.threads.at(-1);
  const questionsComplete =
    !isHosted &&
    latestThread?.closed &&
    latestThread.questions.length > 0 &&
    latestThread.questions.every((q) => q.answer != null);
  const thread =
    state.threads.find((t) => t.id === selectedThread) ||
    (questionsComplete ? undefined : latestThread);
  const history = document.querySelector('#live-cards'),
    latestId = state.threads.at(-1)?.id;
  const newThread = renderedLatest != null && renderedLatest !== latestId;
  const questionIndex =
    !isHosted && selectedThread == null
      ? (thread?.questions.findIndex((q) => q.answer == null) ?? -1)
      : -1;
  const considering = selectedThread == null && questionsComplete;
  const activeKey = thread
    ? questionIndex >= 0
      ? `question:${thread.id}:${questionIndex}`
      : `thread:${thread.id}`
    : considering
      ? 'considering'
      : undefined;
  const activeChanged = renderedThread !== activeKey;
  const previousScroll = history.scrollTop,
    atBottom = history.scrollHeight - history.clientHeight - previousScroll < 2;
  const previous = new Map(
    [...historyCards.values()]
      .filter(({ card }) => card.isConnected)
      .map(({ card }) => [card.dataset.card, card.getBoundingClientRect()]),
  );
  renderedThread = activeKey;
  renderedLatest = latestId;
  document.querySelector('#empty').hidden = state.threads.length > 0;
  const retained = new Set();
  let previousHistoryCard;
  function retain(key, value, create) {
    retained.add(key);
    let record = historyCards.get(key);
    if (!record) {
      record = { card: node('article') };
      record.card.dataset.card = key;
      historyCards.set(key, record);
    }
    const signature = JSON.stringify(value);
    if (record.signature !== signature) {
      record.signature = signature;
      create(record.card);
    }
    if (key === activeKey) {
      if (record.card.parentElement !== activeCard) activeCard.append(record.card);
    } else {
      const next = previousHistoryCard
        ? previousHistoryCard.nextElementSibling
        : cards.firstElementChild;
      if (next !== record.card) cards.insertBefore(record.card, next);
      previousHistoryCard = record.card;
    }
  }
  for (const entry of state.threads) {
    const active = activeKey === `thread:${entry.id}`;
    retain(`thread:${entry.id}`, [entry, active, selectedThread != null], (card) => {
      card.replaceChildren();
      card.className = 'history-thread history-card';
      card.dataset.thread = entry.id;
      card.classList.toggle('active', active);
      card.classList.toggle('working', active && !entry.closed);
      if (active) {
        card.id = 'conversation';
        const toolbar = node('div', undefined, 'card-toolbar');
        toolbar.append(node('span', selectedThread != null ? 'EXPLORING HISTORY' : 'PROGRESS'));
        const body = node('div');
        body.id = 'current';
        body.append(threadBody(entry));
        card.append(toolbar, node('h3', threadTitle(entry)), body);
      } else {
        card.removeAttribute('id');
        card.append(
          node('h3', threadTitle(entry)),
          node(
            'p',
            entry.history_summary || compact(entry.summary || entry.message, 220),
            'history-summary',
          ),
        );
        card.append(
          button('Open thread', () => {
            selectedThread = entry.id;
            signature = undefined;
            renderThreads();
            enqueue(
              `thread:${entry.id}`,
              entry.closed ? entry.closing_version : entry.version,
              entry.closing_presentation || entry.presentation || {},
              undefined,
              true,
            );
          }),
        );
      }
    });
    const pendingIndex = entry.questions.findIndex((q) => q.answer == null);
    if (!isHosted)
      entry.questions.forEach((q, index) => {
        if (q.answer == null && index !== pendingIndex) return;
        const key = `question:${entry.id}:${index}`,
          active = activeKey === key;
        retain(key, [q, entry.closing_version, active, answerStatus(entry.id, index)], (card) => {
          if (active) {
            card.replaceChildren();
            card.className = 'question history-card active';
            card.id = 'conversation';
            card.removeAttribute('role');
            card.removeAttribute('tabindex');
            card.removeAttribute('aria-label');
            card.onclick = null;
            card.onkeydown = null;
            const toolbar = node('div', undefined, 'card-toolbar'),
              label = node('span', 'YOUR INPUT NEEDED');
            label.id = 'questions-label';
            toolbar.append(label);
            const body = node('div');
            body.id = 'question-current';
            body.append(question(entry, index));
            card.append(toolbar, body);
          } else historyQuestion(entry, q, index, card);
        });
      });
  }
  if (considering)
    retain('considering', [latestThread.id], (card) => {
      card.id = 'conversation';
      card.className = 'history-card active working';
      const status = node('div', undefined, 'thinking');
      status.setAttribute('role', 'status');
      status.append(node('span', 'Considering Responses'));
      card.append(status);
    });
  for (const [key, record] of historyCards)
    if (!retained.has(key)) {
      record.card.remove();
      historyCards.delete(key);
    }
  // Keep new live activity visible while leaving a saved replay at its controls.
  const follow =
    !isHosted &&
    selectedThread == null &&
    replayKey == null &&
    ((questionIndex >= 0 && activeChanged) || (previous.size > 0 && (newThread || atBottom)));
  if (follow) history.scrollTop = history.scrollHeight;
  else history.scrollTop = previousScroll;
  syncGeometryButtons();
  if (
    (newThread || activeChanged) &&
    previous.size &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    for (const { card } of historyCards.values()) {
      const before = previous.get(card.dataset.card),
        after = card.getBoundingClientRect();
      const from = {
        height: `${before?.height ?? 0}px`,
        width: `${before?.width ?? after.width}px`,
        opacity: before ? 1 : 0,
        overflow: 'hidden',
      };
      const to = {
        height: `${after.height}px`,
        width: `${after.width}px`,
        opacity: 1,
        overflow: 'hidden',
      };
      cardAnimations.push(
        card.animate([from, to], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' }),
      );
    }
    const animations = cardAnimations;
    const keepPosition = () => {
      if (follow) history.scrollTop = history.scrollHeight;

      if (animations.some((animation) => animation.playState === 'running'))
        scrollFrame = requestAnimationFrame(keepPosition);
    };
    keepPosition();
  }
}
function compact(text, limit = 90) {
  const plain = text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > limit ? `${plain.slice(0, limit - 1)}…` : plain;
}
function historyQuestion(thread, q, index, box = node('article')) {
  const key = `${thread.id}:${index}`;
  box.replaceChildren();
  box.className = 'question history-card';
  box.removeAttribute('id');
  box.classList.toggle('answered', q.answer != null);
  box.tabIndex = 0;
  box.setAttribute('role', 'button');
  const title = q.title || compact(q.text);
  box.setAttribute('aria-label', `Show question in 3D: ${title}`);
  const heading = node('div', undefined, 'history-question-heading');
  heading.append(node('h3', title));
  const full = node('div', undefined, 'history-question-full');
  full.hidden = !(historyExpanded.get(key) ?? false);
  full.append(
    richText(q.text, q.links, thread.closing_version, thread.id, true, `question-${index}`),
  );
  const expand = button(full.hidden ? '+' : '−', () => {
    full.hidden = !full.hidden;
    historyExpanded.set(key, !full.hidden);
    expand.textContent = full.hidden ? '+' : '−';
    expand.setAttribute('aria-expanded', String(!full.hidden));
  });
  expand.setAttribute('aria-label', 'Expand question');
  expand.setAttribute('aria-expanded', String(!full.hidden));
  heading.append(expand);
  box.append(heading, full, node('h4', q.answer == null ? 'Awaiting answer' : 'Answer'));
  if (q.answer != null) {
    box.append(node('blockquote', q.answer));
    const delivery = answerStatus(thread.id, index);
    if (delivery)
      box.append(node('p', delivery.text, `answer-status${delivery.waiting ? ' waiting' : ''}`));
  } else
    box.append(
      node('p', isHosted ? 'Reply in the main chat.' : 'Select this card to answer.', 'state'),
    );
  const show = () => {
    selectedThread = q.answer == null ? undefined : thread.id;
    signature = undefined;
    renderThreads();
    const chosen = q.options.find(
      (option) => typeof option !== 'string' && option.label === q.answer,
    );
    enqueue(
      `question:${key}`,
      thread.closing_version,
      chosen?.presentation || q.presentation || thread.closing_presentation || {},
      undefined,
      true,
      true,
    );
  };
  box.onclick = (event) => {
    if (!event.target.closest('button,a,input,textarea')) show();
  };
  box.onkeydown = (event) => {
    if (event.target === box && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      show();
    }
  };
  return box;
}
function latest() {
  const thread = state.threads.at(-1);
  if (!thread)
    return state.current_version == null
      ? null
      : { key: `version:${state.current_version}`, number: state.current_version, p: {} };
  if (thread.closed) {
    const index = isHosted ? -1 : thread.questions.findIndex((q) => q.answer == null);
    if (index !== -1)
      return {
        key: `question:${thread.id}:${index}`,
        number: thread.closing_version,
        p: thread.questions[index].presentation || thread.closing_presentation || {},
      };
    return {
      key: `closed:${thread.id}`,
      number: thread.closing_version,
      p: thread.closing_presentation || {},
    };
  }
  const activity = thread.activity.findLast((a) => a.finished && !a.error);
  return activity
    ? {
        key: `activity:${thread.id}:${activity.id}`,
        number: activity.version,
        p: activity.presentation,
        activity,
      }
    : { key: `thread:${thread.id}`, number: thread.version, p: thread.presentation || {} };
}

/** Where the agent is, on the page `golf live` serves, which wakes the agent with an event. */
function agentState(agent) {
  if (!agent?.attached)
    return { text: 'No agent session uses this page. Write in the chat to continue.', away: true };
  if (!agent.route)
    return {
      text: 'This page cannot start the agent’s turn. After you answer, write “continue” in the chat.',
      away: true,
    };
  if (agent.route.startsWith('codex'))
    return { text: 'What you send here starts the agent’s next turn.' };
  if (agent.waiting) return { text: 'The agent is waiting: what you send here reaches it now.' };
  return {
    text: 'No agent is waiting for this page now. What you send reaches it when its turn ends; if it does not answer, write in the chat.',
    away: true,
  };
}
/** What became of an event the page sent to the agent `golf live` wakes. */
function eventStatus(sent) {
  if (sent.reply) return undefined;
  if (sent.error)
    return { text: `Not sent to the agent: ${sent.error}. Write in the chat.`, waiting: true };
  if (sent.delivered != null) return { text: 'Sent to the agent', waiting: false };
  const thread = state.threads?.find((t) => t.id === sent.thread);
  if (sent.kind === 'answer' && thread?.questions.some((q) => q.answer == null))
    return {
      text: 'Kept until you answer the other questions, then sent together',
      waiting: false,
    };
  const where = agentState(state.agent);
  return { text: where.text, waiting: Boolean(where.away) };
}
/** What became of an answer: received, sent to the session, or read by the agent. */
function answerStatus(thread, index) {
  if (state.agent) {
    const woken = state.events?.find(
      (e) => e.kind === 'answer' && e.thread === thread && e.question === index,
    );
    return woken && eventStatus(woken);
  }
  return undefined;
}
function question(thread, index) {
  const box = node('section', undefined, 'question');
  const q = thread.questions[index];
  box.classList.toggle('answered', q.answer != null);
  box.append(
    node(
      'h3',
      `${q.answer != null ? 'Answered · ' : ''}Question ${index + 1}/${thread.questions.length}`,
    ),
    richText(q.text, q.links, thread.closing_version, thread.id, true, `question-${index}`),
  );
  if (q.presentation)
    box.append(
      focusButton(
        'Show question in 3D',
        `question:${thread.id}:${index}`,
        thread.closing_version,
        q.presentation,
      ),
    );
  if (q.answer != null) {
    box.append(node('p', `Your answer: ${q.answer}`, 'answer'));
    const delivery = answerStatus(thread.id, index);
    if (delivery)
      box.append(node('p', delivery.text, `answer-status${delivery.waiting ? ' waiting' : ''}`));
    const reply = state.events?.find(
      (e) => e.kind === 'answer' && e.thread === thread.id && e.question === index,
    )?.reply;
    if (reply) box.append(node('p', `Agent: ${reply.text}`, 'agent-reply'));
    return box;
  }
  const input = node('textarea');
  input.maxLength = 4000;
  input.setAttribute('aria-label', 'Your answer');
  input.placeholder = 'Your answer. Ctrl+Enter sends.';
  input.value = drafts.get(thread.id, index);
  input.addEventListener('input', () => drafts.set(thread.id, index, input.value));
  const choices = node('div', undefined, 'choices');
  q.options.forEach((option, optionIndex) => {
    const label = typeof option === 'string' ? option : option.label;
    const choice = button(label, () => {
      input.value = label;
      drafts.set(thread.id, index, label);
      for (const b of choices.children) b.setAttribute('aria-pressed', String(b === choice));
      if (option.presentation)
        enqueue(
          `question-option:${thread.id}:${index}:${optionIndex}`,
          thread.closing_version,
          option.presentation,
          undefined,
          true,
          true,
        );
    });
    if (option.presentation) {
      choice.title = 'Select and preview in 3D';
      const badge = node('span', '3D', 'choice-viz');
      badge.setAttribute('aria-hidden', 'true');
      choice.append(badge);
    }
    choice.setAttribute('aria-pressed', String(input.value === label));
    choices.append(choice);
  });
  box.append(choices, input);
  const footer = node('footer');
  footer.append(node('span', 'Waiting for your answer', 'state'));
  const problem = node('p', undefined, 'answer-error');
  problem.hidden = true;
  const send = async () => {
    if (!input.value.trim()) {
      input.focus();
      return;
    }
    send.button.disabled = true;
    try {
      await event({ action: 'answer', thread: thread.id, question: index, answer: input.value });
      drafts.delete(thread.id, index);
      signature = undefined;
      await poll();
    } catch (error) {
      // A refused answer keeps its text, with why.
      problem.textContent = `Not sent: ${error.message}. Your answer is kept here.`;
      problem.hidden = false;
      send.button.disabled = false;
    }
  };
  send.button = button('Send answer', send);
  send.button.className = 'send-answer';
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      send();
    }
  });
  footer.append(send.button);
  box.append(footer, problem);
  return box;
}
let polling = Promise.resolve();
/**
 * Polls once any poll asked for before has finished, so answers are applied in the order they were
 * asked. With `reset`, it first forgets what was shown, so the latest presentation shows again.
 */
function poll(reset = false) {
  polling = polling.catch(() => {}).then(() => pollOnce(reset));
  return polling;
}
async function pollOnce(reset) {
  if (reset) {
    replayKey = undefined;
    selectedThread = undefined;
    signature = undefined;
    lastKey = undefined;
  }
  let response;
  try {
    response = await fetch('./state');
  } catch {
    response = undefined;
  }
  if (!response?.ok) {
    throw new Error(
      connected
        ? 'golf-live has stopped or restarted. Ask the agent for the new link; your drafts are kept.'
        : `Viewer connection failed${response ? `: HTTP ${response.status}` : ''}`,
    );
  }
  connected = true;
  state = await response.json();
  applyState();
}
function applyState() {
  void renderSimulation().catch(showError);
  if (versionList?.following !== false && latest()?.key !== lastKey) {
    selectedThread = undefined;
    replayKey = undefined;
  }
  if (feed && !projectMode) versionList?.render(feed, version);
  // Answer states change without the threads changing.
  const answers = JSON.stringify([state.events, state.agent]);
  if (answers !== applyState.answers) {
    applyState.answers = answers;
    signature = undefined;
  }
  renderThreads();
  for (const label of document.querySelectorAll('[data-started]'))
    label.textContent = `Working ${duration(Number(label.dataset.started))}`;
  for (const thread of state.threads)
    for (const activity of thread.activity) {
      const key = `activity:${thread.id}:${activity.id}`;
      if (seenActivities.has(key) || !activity.finished) continue;
      seenActivities.add(key);
      // golf-live waits for these renders whatever the page shows.
      captureAwaited(key, activity);
      if (!thread.closed && !activity.error) {
        if (artifactSignedOut || versionList?.following === false) continue;
        enqueue(key, activity.version, activity.presentation, activity);
        lastKey = key;
      }
    }
  const next = latest();
  if (next && next.key !== lastKey && versionList?.following !== false) {
    lastKey = next.key;
    if (!artifactSignedOut) enqueue(next.key, next.number, next.p, next.activity);
  }
  if (!connection.classList.contains('error'))
    connection.textContent = isSiteMode
      ? siteStatusText
      : isArtifactMode
        ? artifactStatusText
        : 'Connected';
}
async function renderSimulation() {
  if (!feed || !viewer) return;
  const posts = [...feed.state.posts.entries()]
    .filter(([, post]) => post.value?.file?.format === 'golf-system-recording')
    .map(([key, post]) => ({ ...post, name: key.split(':')[0] }));
  const section = document.querySelector('#simulation');
  section.hidden = !posts.length;
  if (!posts.length && !systemPlayback) return;
  const { createSystemPlayback } = await import('./system-playback.js');
  const liveControls = document.querySelector('#simulation-controls');
  const makePlayback = (name, previous) => {
    const stagedControls = previous ? document.createElement('div') : liveControls;
    const next = createSystemPlayback({
      feed,
      viewer,
      name,
      container: document.querySelector('#simulation-status'),
      controls: stagedControls,
      onShow() {
        if (previous) {
          previous.hide();
          void previous.dispose();
          liveControls.replaceChildren(...stagedControls.childNodes);
          systemPlayback = next;
          systemPlaybackName = name;
        }
        simulationVisible = true;
        setProjectHidden?.(true);
        cadHidden = {
          model,
          hidden: model?.hidden,
          caption: document.querySelector('#view-caption').hidden,
        };
        if (model) model.hidden = true;
        document.querySelector('#view-caption').hidden = true;
      },
      onHide() {
        simulationVisible = false;
        setProjectHidden?.(false);
        if (cadHidden?.model && cadHidden.model === model) model.hidden = cadHidden.hidden;
        if (cadHidden) {
          document.querySelector('#view-caption').hidden = cadHidden.caption;
        }
        cadHidden = undefined;
      },
    });
    return next;
  };
  if (!systemPlayback) {
    systemPlaybackName = posts[0].name;
    systemPlayback = makePlayback(systemPlaybackName);
  }
  systemPlayback.render();
  if (!posts.length) systemPlayback.hide();
  const signature = JSON.stringify([
    feed.state.generation,
    posts.map((post) => [post.name, post.version, post.value.file.sha256]),
  ]);
  if (signature === simulationPosts) return;
  simulationPosts = signature;
  const list = document.querySelector('#simulation-list');
  list.replaceChildren(
    ...posts.map((post) => {
      const row = button(
        `${post.name}${post.version == null ? '' : ` · version ${post.version}`}`,
        () => {
          const choice = ++simulationChoice;
          loadingSimulation?.hide();
          const select = async () => {
            if (choice !== simulationChoice) return;
            const previous = systemPlayback;
            const next =
              systemPlaybackName === post.name ? previous : makePlayback(post.name, previous);
            loadingSimulation = next;
            try {
              await next.select(post.version);
              if (choice !== simulationChoice) next.hide();
              if (next !== systemPlayback) await next.dispose();
            } finally {
              if (loadingSimulation === next) loadingSimulation = undefined;
            }
          };
          // The same viewer captures CAD renders. Wait for captures before hiding its model.
          pending = pending.catch(() => {}).then(select);
          return pending;
        },
      );
      row.dataset.version = String(post.version ?? '');
      return row;
    }),
  );
}
versionList = createVersionList({
  list: document.querySelector('#version-list'),
  followButton: document.querySelector('#follow-versions'),
  onSelect(number) {
    enqueue(`version:${number}`, number, {}, undefined, true);
  },
  onFollow() {
    replayKey = undefined;
    selectedThread = undefined;
    signature = undefined;
    lastKey = undefined;
    if (state) applyState();
  },
});
// Tests may supply a clock before loading the page; production uses the browser's timers.
const clock = globalThis.__liveClock ?? {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (timer) => clearTimeout(timer),
};
const renderCapture = createRenderCapture({
  event,
  theme: () => document.documentElement.dataset.theme,
  clock,
});
document.querySelector('#latest').addEventListener('click', () => {
  if (versionList?.following === false) versionList.follow();
  if (isHosted) {
    replayKey = undefined;
    selectedThread = undefined;
    signature = undefined;
    lastKey = undefined;
    if (state) applyState();
    return;
  }
  poll(true).catch(showError);
});

const SITE_PAGE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SITE_INLINE_MAX = 4;
let siteStatusText = 'Connecting…';
/** Normalizes and filters `pages.json` entries so only safe relative page links are rendered. */
function validSitePages(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const pages = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') continue;
    if (!SITE_PAGE_ID.test(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    pages.push({
      id: entry.id,
      title: typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : entry.id,
      added: typeof entry.added === 'string' ? entry.added.slice(0, 10) : '',
    });
  }
  return pages;
}

/** Populates the responsive top bar from `pages.json` entries; collapses into a menu when large. */
function renderSitePages(pages) {
  const nav = document.querySelector('#site-pages');
  const links = document.querySelector('#site-pages-links');
  const menu = document.querySelector('#site-pages-menu');
  const toggle = document.querySelector('#site-pages-toggle');
  const list = document.querySelector('#site-pages-list');
  if (!nav || !links || !menu || !toggle || !list) return;
  const valid = validSitePages(pages);
  if (!valid.length) {
    nav.hidden = true;
    document.body?.classList?.remove('has-pages');
    return;
  }
  links.replaceChildren();
  list.replaceChildren();
  for (const page of valid) {
    const href = `./${page.id}/`;
    const anchor = node('a', undefined, 'site-page-link');
    anchor.href = href;
    anchor.title = page.title;
    anchor.append(node('span', page.title, 'site-page-title'));
    if (page.added) anchor.append(node('span', page.added, 'site-page-meta'));
    links.append(anchor);

    const li = node('li');
    const item = node('a');
    item.href = href;
    item.append(node('span', page.title, 'site-page-title'));
    if (page.added) item.append(node('span', page.added, 'site-page-meta'));
    li.append(item);
    list.append(li);
  }
  const collapsed = valid.length > SITE_INLINE_MAX;
  nav.dataset.collapsed = String(collapsed);
  toggle.textContent = `Pages (${valid.length}) ▾`;
  menu.hidden = !collapsed && valid.length === 1;
  list.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
  nav.hidden = false;
  document.body?.classList?.add('has-pages');
}

function wireSitePagesMenu() {
  const toggle = document.querySelector('#site-pages-toggle');
  const list = document.querySelector('#site-pages-list');
  const menu = document.querySelector('#site-pages-menu');
  if (!toggle || !list || !menu) return;
  const close = () => {
    list.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  };
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = list.hidden;
    list.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => {
    if (!list.hidden && !menu.contains(e.target)) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !list.hidden) {
      close();
      toggle.focus();
    }
  });
}

async function fetchJsonIfOk(url) {
  let response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    return null;
  }
  if (!response?.ok) return null;
  const contentType = response.headers?.get?.('content-type') ?? '';
  if (contentType && !contentType.includes('json')) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

const ARTIFACT_MISSING_UPDATES =
  "Some updates are missing; the page will catch up at golf's next full update.";
let artifactStatusText = 'Connecting…';
function resetArtifactGeneration() {
  generation++;
  deferredProjectFocus = undefined;
  projectPresentation = undefined;
  suspendProjectRevision?.('presentation', false);
  projectLinkStatus = '';
  versionList?.reset();
  retryRegistered = undefined;
  if (retryTimer !== undefined) clock.clearTimeout(retryTimer);
  retryTimer = undefined;
  reset();
  presenter.dispose();
  presenterEpoch++;
  presenter = newPresenter();
  if (sharedSelection && !projectMode) {
    sharedSelection.dispose();
    sharedSelection = shareSelection({
      feed,
      viewer,
      presenter,
      status: document.querySelector('#selection-status'),
    });
  }
  state = { threads: [], events: [], current_version: null, progress_id: 0, agent: null };
  model = undefined;
  version = undefined;
  seenActivities.clear();
  renderCapture.reset();
  for (const animation of cardAnimations) animation.cancel();
  cardAnimations = [];
  if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
  scrollFrame = undefined;
  for (const { card } of historyCards.values()) card.remove();
  historyCards.clear();
  historyExpanded.clear();
  expanded.clear();
  selectedThread = undefined;
  replayKey = undefined;
  lastKey = undefined;
  signature = undefined;
  applyState.answers = undefined;
  activeGeometry = undefined;
  renderedThread = undefined;
  renderedLatest = undefined;
}
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('golf-live-theme', theme);
  } catch {}
}
let theme;
try {
  theme = localStorage.getItem('golf-live-theme');
} catch {}
theme =
  theme === 'light' || theme === 'dark'
    ? theme
    : matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
setTheme(theme);
viewer?.on('themechange', (event) => setTheme(event.theme));
viewer?.set({ theme });
document.querySelector('#render-previous').addEventListener('click', () => stepRender(-1));
document.querySelector('#render-next').addEventListener('click', () => stepRender(1));
document.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable]'))
    return;
  if (e.key === '[') stepRender(-1);
  else if (e.key === ']') stepRender(1);
});
// A hidden page draws nothing, so golf-live fails a render at once rather than waiting for it.
document.addEventListener('visibilitychange', () => {
  event(readiness()).catch(() => {});
});
window.addEventListener('pagehide', () => {
  cancelHostedPresentation();
  renderCapture.close();
  void systemPlayback?.dispose();
  suspendProjectRevision?.('presentation', false);
  stopProject?.();
  sharedSelection?.dispose();
  feed?.close();
  closed = true;
  clearTimeout(fullRetry);
  fullLocalOutput?.wrapper.remove();
  acknowledgeFullRenderer?.dispose?.();
  generation++;
  viewer?.dispose();
});
async function displayProject() {
  if (projectMode || !viewer) return;
  projectMode = true;
  sharedSelection?.dispose();
  sharedSelection = undefined;
  presenter.dispose();
  // The version's model is no longer owned by this page once the project takes over.
  model = undefined;
  document.querySelector('#versions').hidden = true;
  const { openProjectViewer } = await import('./components/viewer.js');
  if (closed) return;
  stopProject = openProjectViewer(viewport, feed, {
    viewer,
    suspension(setSuspended) {
      suspendProjectRevision = setSuspended;
      setSuspended('presentation', Boolean(projectPresentation));
    },
    visibility(setHidden) {
      setProjectHidden = setHidden;
      setHidden(simulationVisible);
    },
    acknowledge: runtimeAcknowledgement(feed),
    selection(viewer, identity) {
      document.querySelector('#selection-controls').hidden = false;
      return shareSelection({
        feed,
        viewer,
        presenter: identity,
        status: document.querySelector('#selection-status'),
      });
    },
    presented(catalog, visible, findModel) {
      findProjectModel = findModel;
      if (deferredProjectFocus) {
        const args = deferredProjectFocus;
        deferredProjectFocus = undefined;
        enqueue(...args);
      }
      if (
        projectPresentation &&
        !findModel(projectPresentation.artifact, projectPresentation.fingerprint)
      ) {
        cancelHostedPresentation();
        presenter.dispose();
        projectPresentation = undefined;
        suspendProjectRevision?.('presentation', false);
        activeGeometry = undefined;
        syncGeometryButtons();
        const caption = document.querySelector('#view-caption');
        caption.replaceChildren();
        caption.hidden = true;
        projectLinkStatus = 'This link refers to a model that is no longer displayed.';
      }
      const total = Object.keys(catalog.models).length;
      const loaded = Object.keys(visible).length;
      status.textContent =
        projectLinkStatus ||
        (total === 0
          ? 'Waiting for a model'
          : loaded === total
            ? ''
            : `${loaded} of ${total} models displayed`);
    },
  });
}

// Readiness and capture stay on the page; only records and model bytes come from the feed.
async function loop() {
  if (!isHosted) await event(readiness());
  try {
    feed = await openFeed();
  } catch (error) {
    status.textContent = `Stage feed failed: ${error.message}. Run golf setup diagnose and retry.`;
    throw error;
  }
  if (viewport.dataset.rendererError) reportFullRenderer(viewport.dataset.rendererError);
  viewer?.on('error', (event) => {
    if (String(event.message ?? '').includes('kernel stopped')) fullKernelLost = true;
    reportFullRenderer(event.error ?? event.message ?? 'Renderer error');
  });
  viewer?.on('kernelchange', (event) => {
    if (event.recovered) {
      fullKernelLost = false;
      viewer.redraw();
    }
  });
  viewer?.on('contextchange', (event) => {
    fullContextLost = event.lost;
    if (event.lost) reportFullRenderer('WebGL context lost');
  });
  viewer?.on('draw', (event) => {
    if (projectMode) return;
    if (event.error) {
      reportFullRenderer(event.error);
    } else if (!fullKernelLost && !fullContextLost && fullAwaitingDraw && fullPresentationReady) {
      fullAwaitingDraw = false;
      fullLoadFailure = false;
      delete status.dataset.loadError;
      reportFullRenderer(null);
    } else if (!fullKernelLost && !fullContextLost && !fullAwaitingDraw && !fullLoadFailure) {
      reportFullRenderer(null);
    }
  });
  if (
    feed.state.catalog ||
    document.documentElement.hasAttribute('data-golf-project') ||
    (!isArtifactMode &&
      (await fetchJsonIfOk(new URL('golf/project.json', feed.resourceBase)))?.models)
  ) {
    await displayProject();
  }
  if (viewer && !projectMode) {
    if (!fullRendererFailed) viewer.redraw();
    const controls = document.querySelector('#selection-controls');
    controls.hidden = false;
    sharedSelection = shareSelection({
      feed,
      viewer,
      presenter,
      status: document.querySelector('#selection-status'),
    });
  }
  const update = (source, change) => {
    if (closed) return;
    if (change.type === 'error') {
      showError(change.error);
      return;
    }
    if (change.type === 'generation') {
      resetArtifactGeneration();
      // The feed owns records and assets; this reset only cancels pending presentations.
      generation = Math.max(1, generation);
    }
    state = source.state;
    if (state.catalog) void displayProject().catch(showError);
    artifactSignedOut = source.status.kind === 'signed-out';
    siteStatusText = source.status.missing
      ? 'Missing update · catching up'
      : source.status.kind === 'live'
        ? 'Live · reply in chat'
        : source.status.kind === 'catching-up'
          ? 'Reconnecting…'
          : state?.threads?.length
            ? 'Saved progress'
            : 'Ready · reply in chat';
    artifactStatusText = artifactSignedOut
      ? 'Not live: sign in to claude.ai to see updates.'
      : `Live · reply in chat${source.status.missing ? ` · ${ARTIFACT_MISSING_UPDATES}` : ''}${source.previous ? ' · New run; earlier versions are not available.' : ''}`;
    if (change.type === 'blob_registered')
      retryRegistered?.(change.data.kind === 'model' ? change.data.version : change.data.result);
    if (state?.threads) applyState();
  };
  feed.subscribe(update);
  update(feed, { type: 'snapshot' });
  if (isSiteMode) {
    wireSitePagesMenu();
    fetchJsonIfOk('./pages.json').then((pages) => {
      if (pages) renderSitePages(pages);
    });
  }
  while (!closed && !isHosted) {
    await new Promise((resolve) => clock.setTimeout(resolve, 2000));
    if (!closed) event(readiness()).catch(showError);
  }
}
window.live = {
  viewer,
  get state() {
    return state;
  },
  get version() {
    return version;
  },
  get model() {
    return model;
  },
  get pending() {
    return pending;
  },
  get simulation() {
    return systemPlayback;
  },
};
loop().catch(showError);
