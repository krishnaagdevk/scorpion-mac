"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { setDiscoveredOpenCodeModels } = require("../src/config");
const {
  createGeminiRuntime,
} = require("../src/main-process/features/assistant/gemini-runtime");

test("a used-up OpenCode model is answered by the next OpenCode model, keeping the chosen one", async () => {
  setDiscoveredOpenCodeModels([
    { id: "opencode/big-pickle", isFree: true },
    { id: "opencode/other-free", isFree: true },
    { id: "google/gemma-4-26b-a4b-it", isFree: true },
    { id: "agentrouter/claude-opus-5", isFree: false },
  ]);
  const runtime = createGeminiRuntime();
  runtime.setActiveAiProvider("opencode");
  runtime.setActiveOpenCodeModel("opencode/big-pickle");
  const tried = [];
  const ask = () =>
    runtime.executeWithKeyFailover(async (_service, meta) => {
      tried.push(meta.modelName);
      if (meta.modelName === "opencode/big-pickle")
        throw new Error("OpenCode: Free usage limit reached.");
      return "ok";
    });
  assert.equal(await ask(), "ok");
  assert.equal(await ask(), "ok");
  assert.deepEqual(tried, [
    "opencode/big-pickle",
    "opencode/other-free",
    "opencode/other-free",
  ]);
  assert.equal(runtime.getActiveOpenCodeModel(), "opencode/big-pickle");
});
