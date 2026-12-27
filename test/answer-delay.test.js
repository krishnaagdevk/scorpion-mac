"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createGeminiRuntime,
} = require("../src/main-process/features/assistant/gemini-runtime");
const { setDiscoveredOpenCodeModels } = require("../src/config");

async function makeBuffer(t) {
  const { createTranscriptBufferManager } =
    await import("../src/windows/assistant/renderer/features/stt/transcript-buffer.js");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const flushed = [];
  return {
    flushed,
    buffer: createTranscriptBufferManager({
      onFlush: ({ text }) => flushed.push(text),
    }),
  };
}

test("a finished sentence is sent 300 ms after the speech service ends the turn", async (t) => {
  const { flushed, buffer } = await makeBuffer(t);
  buffer.queueFinalTranscript("system", "what is a hash map", {
    formatted: false,
  });
  t.mock.timers.tick(200);
  buffer.queueFinalTranscript("system", "What is a hash map?", {
    formatted: true,
  });
  t.mock.timers.tick(299);
  assert.deepEqual(flushed, []);
  t.mock.timers.tick(1);
  assert.deepEqual(flushed, ["What is a hash map?"]);
});

test("a speaker who carries on is not cut in half", async (t) => {
  const { flushed, buffer } = await makeBuffer(t);
  buffer.queueFinalTranscript("system", "Can you explain hashing.");
  t.mock.timers.tick(200);
  buffer.heard("system");
  t.mock.timers.tick(1500);
  assert.deepEqual(flushed, []);
  buffer.queueFinalTranscript("system", "And how collisions work?");
  t.mock.timers.tick(300);
  assert.deepEqual(flushed, [
    "Can you explain hashing. And how collisions work?",
  ]);
});

test("a late punctuated copy is not sent a second time", async (t) => {
  const { flushed, buffer } = await makeBuffer(t);
  buffer.queueFinalTranscript("system", "what is a hash map", {
    formatted: false,
  });
  t.mock.timers.tick(1200);
  buffer.queueFinalTranscript("system", "What is a hash map?", {
    formatted: true,
  });
  t.mock.timers.tick(5000);
  assert.deepEqual(flushed, ["what is a hash map"]);
});

test("used-up OpenCode models cost one try each, then are put last for 30 minutes", async () => {
  setDiscoveredOpenCodeModels(
    ["a", "b", "c"].map((m) => ({
      id: `opencode/${m}`,
      name: m,
      provider: "opencode",
      isFree: true,
    })),
  );
  let clock = 1_000_000;
  let checks = 0;
  const runtime = createGeminiRuntime({
    now: () => clock,
    isAntigravityInstalled: async () => {
      checks += 1;
      return true;
    },
    isOpenCodeInstalled: async () => true,
    isCliAgentInstalled: async () => false,
    isOllamaReachable: async () => false,
  });
  runtime.setActiveAiProvider("opencode");
  runtime.setAiProviderOrder(["antigravity", "opencode"]);
  runtime.setActiveOpenCodeModel("opencode/a");

  const ask = async () => {
    const tried = [];
    await runtime.executeWithKeyFailover(async (_service, meta) => {
      tried.push(meta.provider);
      if (meta.provider === "opencode")
        throw new Error("OpenCode: Free usage limit reached.");
      return "ok";
    });
    return tried;
  };

  assert.deepEqual(
    await ask(),
    ["opencode", "opencode", "opencode", "antigravity"],
    "each model has its own limit",
  );
  clock += 10 * 60_000;
  assert.deepEqual(await ask(), ["antigravity"]);
  assert.equal(checks, 1, "the install check is not repeated");
  clock += 21 * 60_000;
  assert.deepEqual(
    await ask(),
    ["opencode", "opencode", "opencode", "antigravity"],
    "tried again later",
  );
});
