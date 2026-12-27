'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ModelPool } = require('../src/services/ai/model-pool');
const { setDiscoveredOpenCodeModels } = require('../src/config');
const OpenCodeService = require('../src/services/ai/opencode-service');
const AntigravityService = require('../src/services/ai/antigravity-service');
const { createGeminiRuntime } = require('../src/main-process/features/assistant/gemini-runtime');

const yes = async () => true;
const no = async () => false;

function openCodeRuntime(t, openCodeReply) {
  const asked = [];
  t.mock.method(OpenCodeService.prototype, 'generateText', async function (text, options) {
    asked.push([this.modelName, text]);
    return openCodeReply(this.modelName, options);
  });
  t.mock.method(AntigravityService.prototype, 'generateText', async (text) => { asked.push(['antigravity', text]); return 'Hi'; });
  setDiscoveredOpenCodeModels([{ id: 'opencode/a', isFree: true }, { id: 'google/gemma', isFree: true }]);
  let clock = 1_000_000;
  const runtime = createGeminiRuntime({
    now: () => clock, isAntigravityInstalled: yes, isOpenCodeInstalled: yes, isCliAgentInstalled: no, isOllamaReachable: no
  });
  runtime.setActiveAiProvider('opencode');
  runtime.setActiveOpenCodeModel('opencode/a');
  return { runtime, asked, tick: (ms) => { clock += ms; } };
}
const ask = async (runtime) => {
  const tried = [];
  await runtime.executeWithKeyFailover(async (service, meta) => { tried.push(meta.provider); return service.generateText('real'); });
  return tried;
};

test('the hidden hello finds a used-up limit and a stuck stand-in, so the first real question skips both', async (t) => {
  const { runtime, asked } = openCodeRuntime(t, (model) => {
    throw new Error(model === 'opencode/a' ? 'OpenCode: Free usage limit reached.' : 'sent nothing (timed out)');
  });
  assert.deepEqual(await runtime.warmUp(), ['antigravity']);
  assert.deepEqual(asked.map(([model]) => model), ['opencode/a', 'google/gemma', 'antigravity']);
  assert.ok(asked.every(([, text]) => text === 'Hello, how are you?'));
  assert.deepEqual(await ask(runtime), ['antigravity']);
});

test('a real question cancels the hidden one instead of waiting behind it', async (t) => {
  let onAsked;
  const { runtime } = openCodeRuntime(t, (_model, options) => (options?.signal
    ? new Promise((_, reject) => {
      onAsked?.();
      const cancel = () => reject(new Error('AI request cancelled'));
      if (options.signal.aborted) cancel(); else options.signal.addEventListener('abort', cancel);
    })
    : 'answer'));
  for (const alreadyRunning of [false, true]) {
    const asked = new Promise((resolve) => { onAsked = resolve; });
    const warming = runtime.warmUp();
    if (alreadyRunning) await asked;
    assert.deepEqual(await ask(runtime), ['opencode']);
    assert.deepEqual(await warming, []);
  }
});

test('warms again after a pause, but not when just used or left alone for long', async (t) => {
  const { runtime, asked, tick } = openCodeRuntime(t, () => 'Hi');
  await ask(runtime);
  await runtime.keepWarm();
  assert.equal(asked.length, 1);
  tick(11 * 60_000);
  await runtime.keepWarm();
  await runtime.keepWarm();
  assert.equal(asked.length, 2);
  tick(61 * 60_000);
  await runtime.keepWarm();
  assert.equal(asked.length, 2);
});

test('the launch check asks every model at once, notes speed and quota, and routing follows it', async () => {
  const GOOD = 'A hash map stores values by key. '.repeat(10);
  const models = ['opencode/limited', 'opencode/iceman', 'opencode/slow'].map((model) => ({ provider: 'opencode', model }))
    .concat({ provider: 'antigravity', model: 'g-low' }, { provider: 'antigravity', model: 'g-high' });
  const speed = { 'opencode/iceman': 3000, 'opencode/slow': 9000, 'g-low': 4000, 'g-high': 2000 };
  let running = 0;
  let most = 0;
  const modelPool = new ModelPool({
    listModels: async () => models,
    probe: async ({ model }) => {
      most = Math.max(most, ++running);
      await new Promise((r) => setImmediate(r));
      running -= 1;
      if (!speed[model]) throw new Error('OpenCode: Free usage limit reached.');
      return { text: GOOD, ttftMs: 1000, answerMs: speed[model] };
    }
  });
  setDiscoveredOpenCodeModels(models.filter((m) => m.provider === 'opencode').map((m) => ({ id: m.model, isFree: true })));
  const runtime = createGeminiRuntime({ modelPool, probeModel: async () => ({ ttftMs: 1 }), isAntigravityInstalled: no, isOpenCodeInstalled: no, isCliAgentInstalled: no, isOllamaReachable: no });
  runtime.setActiveAiProvider('auto');
  const status = Object.fromEntries((await runtime.checkModels()).map((e) => [e.model, e.status]));
  assert.equal(most, 5, 'all at the same time');
  most = 0;
  await runtime.checkModels();
  assert.equal(most, 0, 'the next launch uses the saved timings');
  assert.deepEqual(status, { 'opencode/limited': 'limit', 'opencode/iceman': 'ok', 'opencode/slow': 'ok', 'g-low': 'ok', 'g-high': 'ok' });

  const used = async () => {
    let name;
    await runtime.executeWithKeyFailover(async (_service, meta) => { name = meta.modelName; return 'ok'; });
    return name;
  };
  assert.equal(await used(), 'opencode/iceman', 'Auto: fastest with low thinking');
  runtime.setActiveAiProvider('opencode');
  runtime.setActiveOpenCodeModel('opencode/limited');
  assert.equal(await used(), 'opencode/iceman', 'OpenCode: skips the used-up choice');
  assert.equal(runtime.getActiveOpenCodeModel(), 'opencode/limited');
});

test('OpenCode: the server names the session and every tool request is refused', async () => {
  const { OpenCodeServer } = require('../src/services/ai/opencode-server');
  const server = new OpenCodeServer({ command: () => 'opencode', cwd: 'work', env: () => ({}) });
  const sent = [];
  server.start = async () => {};
  server.variants.set('opencode/a', []);
  server._request = async (method, path, body) => {
    sent.push([method, path, body]);
    const emit = (type, data) => setImmediate(() => server.turns.get('ses_real')?.({ type, data }));
    if (path === '/api/session') return { id: 'ses_real' };
    if (path.endsWith('/prompt')) emit('permission.asked', { id: 'per_1', action: 'shell' });
    if (path.endsWith('/reply')) { emit('session.text.delta', { delta: 'plain answer' }); emit('session.execution.succeeded', {}); }
    return {};
  };
  assert.equal(await server.runTurn({ model: 'opencode/a', prompt: 'run something' }), 'plain answer');
  const created = sent[0][2];
  assert.equal(created.id, undefined);
  assert.ok(created.permissions.every((p) => p.effect !== 'allow') && created.permissions[0].effect === 'ask');
  const reply = sent.find(([, path]) => path.endsWith('/reply'));
  assert.equal(reply[1], '/api/session/ses_real/permission/per_1/reply');
  assert.equal(reply[2].decision, 'reject');
  assert.equal(server.turns.size, 0);
});

test('OpenCode: a silent retry is reported at once instead of waiting for it', async () => {
  const { OpenCodeServer } = require('../src/services/ai/opencode-server');
  const server = new OpenCodeServer({ command: () => 'opencode', cwd: 'work', env: () => ({}) });
  server.start = async () => {};
  server.variants.set('google/a', []);
  server._request = async (_method, path) => {
    if (path === '/api/session') return { id: 'ses_1' };
    if (path.endsWith('/prompt')) {
      setImmediate(() => server.turns.get('ses_1')({ type: 'session.retry.scheduled', data: { error: { message: 'high demand', status: 503 } } }));
    }
    return {};
  };
  await assert.rejects(server.runTurn({ model: 'google/a', prompt: 'hi' }), /high demand/);
});
