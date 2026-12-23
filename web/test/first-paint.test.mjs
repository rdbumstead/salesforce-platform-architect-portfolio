import test from 'node:test';
import assert from 'node:assert/strict';
import { afterFirstPaint, useLateFonts, FIRST_PAINT_WAIT_MS } from '../src/shims/first-paint.js';

/** A window whose clock, frames and paint entries move only when the test says so. */
function fakeWindow({ paint = true, frames = true } = {}) {
  const timers = new Map();
  let nextId = 1;
  const state = { frames: [], observers: [], disconnected: 0, timers };
  const scope = {
    setTimeout: (run, ms) => { timers.set(nextId, { run, ms }); return nextId++; },
    clearTimeout: (id) => timers.delete(id)
  };
  if (frames) scope.requestAnimationFrame = (run) => state.frames.push(run);
  if (paint !== null) {
    scope.PerformanceObserver = class {
      static supportedEntryTypes = paint ? ['paint', 'resource'] : ['resource'];
      constructor(run) { this.run = run; state.observers.push(this); }
      observe(options) { this.options = options; }
      disconnect() { state.disconnected += 1; }
    };
  }
  state.report = (name) => state.observers.forEach((observer) => observer.run({ getEntriesByName: (wanted) => (wanted === name ? [{ name }] : []) }));
  state.runTimers = () => [...timers.entries()].forEach(([id, timer]) => { timers.delete(id); timer.run(); });
  return { scope, state };
}

async function settled(promise) {
  let done = false;
  promise.then(() => { done = true; });
  await new Promise((resolve) => setImmediate(resolve));
  return done;
}

test('it waits for the first contentful paint, not for a frame or a plain first paint', async () => {
  const { scope, state } = fakeWindow();
  const wait = afterFirstPaint(scope);
  assert.deepEqual(state.observers[0].options, { type: 'paint', buffered: true }, 'a paint that already happened counts');
  assert.equal(state.frames.length, 0);
  state.report('first-paint');
  assert.equal(await settled(wait), false);
  state.report('first-contentful-paint');
  assert.equal(await settled(wait), true);
  assert.equal(state.disconnected, 1);
  assert.equal(state.timers.size, 0, 'the time limit is cleared');
});

test('a tab that never paints still loads the rest after the time limit', async () => {
  const { scope, state } = fakeWindow();
  const wait = afterFirstPaint(scope);
  assert.deepEqual([...state.timers.values()].map((timer) => timer.ms), [FIRST_PAINT_WAIT_MS]);
  assert.equal(await settled(wait), false);
  state.runTimers();
  assert.equal(await settled(wait), true);
  assert.equal(state.disconnected, 1);
});

test('a browser that does not report paints gets the frame callback, and one with neither goes on', async () => {
  for (const paint of [false, null]) {
    const { scope, state } = fakeWindow({ paint });
    const wait = afterFirstPaint(scope);
    assert.equal(state.observers.length, 0);
    state.frames.forEach((run) => run());
    state.runTimers();
    assert.equal(await settled(wait), true);
  }
  const bare = fakeWindow({ paint: null, frames: false });
  const wait = afterFirstPaint(bare.scope);
  bare.state.runTimers();
  assert.equal(await settled(wait), true);
});

test('the held font faces are turned on', () => {
  const style = { media: 'not all' };
  useLateFonts({ querySelectorAll: (wanted) => (wanted === 'style[data-late-fonts]' ? [style] : []) });
  assert.equal(style.media, 'all');
});
