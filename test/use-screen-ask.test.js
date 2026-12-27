'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createUseScreenAsk } = require('../src/windows/assistant/use-screen-ask');

function setup(overrides = {}) {
  const calls = { askAi: 0, fallback: [], notify: 0 };
  const state = { busy: false, clears: 0, polls: [] };
  const helper = createUseScreenAsk({
    capture: async () => 'C:/x.png',
    askAi: async () => {
      assert.equal(state.busy, false, 'askAi ran while busy');
      calls.askAi += 1;
    },
    isAskAiBusy: () => state.busy,
    waitForAskAiIdle: () => new Promise((resolve) => state.polls.push(resolve)),
    answerWithoutScreen: async (text) => { calls.fallback.push(text); },
    notify: () => { calls.notify += 1; },
    getClearCount: () => state.clears,
    ...overrides
  });
  return { helper, calls, state };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const releasePolls = async (state) => {
  state.polls.splice(0).forEach((resolve) => resolve());
  await tick();
};

test('idle: captured screenshot runs Ask AI once, no fallback', async () => {
  const { helper, calls } = setup();
  await helper.ask('q');
  assert.equal(calls.askAi, 1);
  assert.deepEqual(calls.fallback, []);
  assert.equal(calls.notify, 0);
});

test('busy: Ask AI runs once, only after the current run finishes', async () => {
  const { helper, calls, state } = setup();
  state.busy = true;
  const pending = helper.ask('q');
  await tick();
  await releasePolls(state);
  await releasePolls(state);
  assert.equal(calls.askAi, 0);
  state.busy = false;
  await releasePolls(state);
  await pending;
  assert.equal(calls.askAi, 1);
});

for (const [name, capture] of [
  ['null', async () => null],
  ['{ error }', async () => ({ error: 'nope' })],
  ['throw', async () => { throw new Error('nope'); }]
]) {
  test(`capture ${name}: answers from text only`, async () => {
    const { helper, calls } = setup({ capture });
    await helper.ask('q');
    assert.deepEqual(calls.fallback, ['q']);
    assert.equal(calls.notify, 1);
    assert.equal(calls.askAi, 0);
    assert.equal(helper.isCapturing(), false);
  });
}

test('two questions while busy share one Ask AI run', async () => {
  const { helper, calls, state } = setup();
  state.busy = true;
  const pending = [helper.ask('a'), helper.ask('b')];
  await tick();
  state.busy = false;
  await releasePolls(state);
  await Promise.all(pending);
  assert.equal(calls.askAi, 1);
});

test('Clear Chat while waiting drops the question', async () => {
  const { helper, calls, state } = setup();
  state.busy = true;
  const pending = helper.ask('q');
  await tick();
  state.clears += 1;
  state.busy = false;
  await releasePolls(state);
  await pending;
  assert.equal(calls.askAi, 0);
});

test('isCapturing is true only during capture', async () => {
  let during = null;
  const { helper } = setup({ capture: async () => { during = helper.isCapturing(); return 'C:/x.png'; } });
  await helper.ask('q');
  assert.equal(during, true);
  assert.equal(helper.isCapturing(), false);
});
