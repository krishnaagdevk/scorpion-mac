"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const AntigravityService = require("../src/services/ai/antigravity-service");
const OpenCodeService = require("../src/services/ai/opencode-service");
const { ModelPool } = require("../src/services/ai/model-pool");
const { createGeminiRuntime } = require("../src/main-process/features/assistant/gemini-runtime");
const { registerAssistantIpc } = require("../src/main-process/features/assistant/ipc");

const FIRST = { provider: "antigravity", model: "g-low" };
const SECOND = { provider: "opencode", model: "opencode/b" };

// Answers after `ms`, and stops when it is cancelled, as the real services do.
const speakAfter = (ms, text, log) =>
  function (_prompt, { onChunk, signal }) {
    log.push(`${text} asked`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        onChunk({ text, index: 1 });
        resolve(text);
      }, ms);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        log.push(`${text} stopped`);
        reject(new Error("AI request cancelled"));
      });
    });
  };

function setup(t, firstMs, secondMs) {
  const log = [];
  t.mock.method(AntigravityService.prototype, "generateText", speakAfter(firstMs, "first", log));
  t.mock.method(OpenCodeService.prototype, "generateText", speakAfter(secondMs, "second", log));
  const modelPool = new ModelPool({ listModels: async () => [], probe: async () => ({}) });
  modelPool.recordSuccess(FIRST, 100);
  modelPool.recordSuccess(SECOND, 200);
  modelPool.refreshIfDue = () => {};
  const no = async () => false;
  const runtime = createGeminiRuntime({
    modelPool, isAntigravityInstalled: no, isOpenCodeInstalled: no, isCliAgentInstalled: no, isOllamaReachable: no,
  });
  runtime.setActiveAiProvider("auto");
  const ask = async (options) => {
    const shown = [];
    const answer = await runtime.executeWithKeyFailover(
      (service) => service.generateText("q", { onChunk: ({ text }) => shown.push(text) }), options);
    return { answer, shown };
  };
  return { ask, log, modelPool, runtime };
}

test("a silent model gets a backup, only one answer is shown, and the slow one loses its place", async (t) => {
  const { ask, log, modelPool } = setup(t, 60_000, 20);
  const startedAt = Date.now();
  assert.deepEqual(await ask(), { answer: "second", shown: ["second"] });
  assert.ok(Date.now() - startedAt < 4000);
  assert.deepEqual(log, ["first asked", "second asked", "first stopped"]);
  assert.equal(modelPool.candidates()[0].model, SECOND.model);
});

test("a model that answers in time is not doubled", async (t) => {
  const { ask, log } = setup(t, 20, 20);
  assert.deepEqual(await ask(), { answer: "first", shown: ["first"] });
  assert.deepEqual(log, ["first asked"]);
});

test("a newer question replaces one without an answer yet, on the same card, but not a visible answer", async (t) => {
  const { runtime, log } = setup(t, 300, 300);
  const handlers = {};
  const cards = [];
  registerAssistantIpc({
    ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
    screenshotManager: { hasScreenshots: () => false },
    sttService: { flushAllSttHistoryBuffers() {} },
    geminiRuntime: runtime,
    sendToRenderer() {},
    qaManager: {
      recordQuestion: ({ question }) => cards.push(question) && "card",
      replaceQuestion: (_id, question) => { cards[0] = question; return true; },
      appendChunk() {}, finalizeAnswer() {},
    },
  });
  const ask = (latestQuestion) =>
    handlers["ask-ai-with-session-context"](null, { transcriptContext: latestQuestion, latestQuestion });

  assert.deepEqual(await handlers["supersede-ask-ai"](), { success: false });
  const greeting = ask("Good morning");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await handlers["supersede-ask-ai"](), { success: true });
  assert.equal((await greeting).superseded, true);
  const answer = await ask("Introduce yourself");
  assert.equal(answer.success, true);
  assert.deepEqual(cards, ["Introduce yourself"]);
  assert.deepEqual(log, ["first asked", "first stopped", "first asked"]);
});
