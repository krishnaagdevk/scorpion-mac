"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { setDiscoveredOpenCodeModels } = require("../src/config");
const { OpenCodeServer, toModelEntries } = require("../src/services/ai/opencode-server");
const { AgyAcpClient } = require("../src/services/ai/agy-acp");
const OpenCodeService = require("../src/services/ai/opencode-service");
const AntigravityService = require("../src/services/ai/antigravity-service");
const { ModelPool } = require("../src/services/ai/model-pool");
const { createGeminiRuntime } = require("../src/main-process/features/assistant/gemini-runtime");
const { buildAskAiSessionPrompt, buildScreenshotAnalysisPrompt } = require("../src/services/ai/prompts");

const IMAGES = [{ inlineData: { mimeType: "image/jpeg", data: "QUJD" } }];

for (const [name, Service] of [["OpenCode", OpenCodeService], ["Antigravity", AntigravityService]]) {
  test(`${name}: both capture actions hand the image to the CLI client`, async () => {
    const turns = [];
    const service = new Service({ modelName: "opencode/a" });
    service.client = { start: async () => {}, runTurn: async (turn) => { turns.push(turn); return "answer"; } };
    await service.askAiWithSessionContextAndScreenshots(IMAGES, {});
    await service.analyzeScreenshots(IMAGES, "");
    await service.askAiWithSessionContext({});
    assert.deepEqual(turns.map((t) => t.images), [IMAGES, IMAGES, undefined]);
  });
}

test("OpenCode server: the image goes out as a file, but never to a text-only model", async () => {
  const server = new OpenCodeServer({ command: () => "opencode", cwd: "work", env: () => ({}) });
  server.start = async () => {};
  const prompts = [];
  server._request = async (_method, path, body) => {
    if (path === "/api/model") {
      return ["image", "audio"].map((kind) => ({
        providerID: "opencode", id: kind, type: "chat", capabilities: { input: ["text", kind], output: ["text"] },
      }));
    }
    if (path === "/api/session") return { id: "ses_1" };
    if (path.endsWith("/prompt")) {
      prompts.push(body);
      setImmediate(() => server.turns.get("ses_1")({ type: "session.execution.succeeded", data: {} }));
    }
    return {};
  };
  await server.runTurn({ model: "opencode/image", prompt: "q", images: IMAGES });
  await server.runTurn({ model: "opencode/audio", prompt: "q", images: IMAGES });
  assert.deepEqual(prompts[0].files, [{ uri: "data:image/jpeg;base64,QUJD", name: "screen-1" }]);
  assert.equal(prompts[1].files, undefined);
});

test("Antigravity client: the image is sent as an image block", async () => {
  const client = new AgyAcpClient({ command: () => "agy", cwd: "work", env: () => ({}) });
  client.start = async () => {};
  let prompt;
  client._call = async (method, params) => {
    if (method === "session/prompt") prompt = params.prompt;
    return method === "session/new" ? { sessionId: "s" } : { stopReason: "end_turn" };
  };
  await client.runTurn({ prompt: "q", images: IMAGES });
  assert.deepEqual(prompt, [
    { type: "text", text: "q" },
    { type: "image", mimeType: "image/jpeg", data: "QUJD" },
  ]);
});

test("a capture goes to models that can see first; text questions keep the usual order", async () => {
  setDiscoveredOpenCodeModels(toModelEntries([["blind", ["text"]], ["sees", ["text", "image"]]].map(([id, input]) => ({
    providerID: "opencode", id: `${id}-free`, type: "chat", capabilities: { input, output: ["text"] },
  }))));
  const modelPool = new ModelPool({ listModels: async () => [], probe: async () => ({}) });
  modelPool.refreshIfDue = () => {};
  modelPool.recordSuccess({ provider: "opencode", model: "opencode/blind-free" }, 100);
  modelPool.recordSuccess({ provider: "opencode", model: "opencode/sees-free" }, 900);
  const runtime = createGeminiRuntime({ modelPool });
  runtime.setActiveOpenCodeModel("opencode/blind-free");
  const used = (options) => runtime.executeWithKeyFailover(async (_s, meta) => meta.modelName, options);
  for (const provider of ["auto", "opencode"]) {
    runtime.setActiveAiProvider(provider);
    assert.equal(await used({ vision: true }), "opencode/sees-free", provider);
    assert.equal(await used(), "opencode/blind-free", provider);
  }
  setDiscoveredOpenCodeModels([]);
});

test("with a capture the screen is the question, so the small-talk reply is ruled out", () => {
  const rule = /=== SCREEN CAPTURE ===/;
  assert.match(buildAskAiSessionPrompt({ screenshotCount: 1 }), rule);
  assert.match(buildScreenshotAnalysisPrompt({ screenshotCount: 1 }), rule);
  assert.doesNotMatch(buildAskAiSessionPrompt({ screenshotCount: 0 }), rule);
});
