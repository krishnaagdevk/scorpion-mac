"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const { ModelPool, classifyFailure } = require("../src/services/ai/model-pool");
const {
  isFreeModel,
  toModelEntries,
} = require("../src/services/ai/opencode-server");
const { AgyAcpClient } = require("../src/services/ai/agy-acp");
const {
  createGeminiRuntime,
} = require("../src/main-process/features/assistant/gemini-runtime");
const { resolveAiProviderOrder } = require("../src/config");

const ag = (model) => ({ provider: "antigravity", model });
const oc = (model) => ({ provider: "opencode", model });
const GOOD = "A hash map stores values by key. ".repeat(10);
const keys = (list) => list.map((e) => e.model);

test("pool admits only models that answer correctly, fastest first, and reuses the saved result", async () => {
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "pool-")),
    "model-pool.json",
  );
  const replies = {
    slow: [GOOD, 900],
    fast: [GOOD, 100],
    wrong: ["banana", 50],
    empty: ["", 50],
  };
  const options = {
    file,
    listModels: async () => Object.keys(replies).map(ag),
    probe: async ({ model }) => ({
      text: replies[model][0],
      ttftMs: replies[model][1],
    }),
  };
  assert.deepEqual(keys(await new ModelPool(options).refresh()), [
    "fast",
    "slow",
  ]);
  const reopened = new ModelPool({
    ...options,
    probe: () => assert.fail("cache must be used"),
  });
  assert.deepEqual(keys(reopened.candidates()), ["fast", "slow"]);
});

test("a bad login is found with one probe and benches only that account", async () => {
  const probed = [];
  const pool = new ModelPool({
    listModels: async () => [
      oc("openrouter/a:free"),
      oc("openrouter/b:free"),
      oc("opencode/c"),
      ag("g-low"),
    ],
    probe: async ({ model }) => {
      probed.push(model);
      if (model.startsWith("openrouter/"))
        throw Object.assign(new Error("Invalid API key"), {
          type: "provider.auth",
        });
      return { text: GOOD, ttftMs: 100 };
    },
  });
  assert.deepEqual(keys(await pool.refresh()).sort(), ["g-low", "opencode/c"]);
  assert.ok(!probed.includes("openrouter/b:free"));
});

test("a benched model returns after its cooldown; reasoning effort is handicapped", () => {
  let clock = 0;
  const pool = new ModelPool({ now: () => clock });
  pool.recordSuccess(ag("g-low"), 2000);
  pool.recordSuccess(ag("g-xhigh"), 1900);
  assert.deepEqual(keys(pool.candidates()), ["g-low", "g-xhigh"]);
  pool.recordFailure(ag("g-low"), new Error("timed out"));
  assert.deepEqual(keys(pool.candidates()), ["g-xhigh"]);
  clock += 31_000;
  assert.deepEqual(keys(pool.candidates()), ["g-low", "g-xhigh"]);
  assert.equal(classifyFailure({ type: "provider.free-limit" }).scope, "model");
  assert.equal(classifyFailure(new Error("HTTP 429")).scope, "model");
});

test("only models known to be free are used automatically", () => {
  const zero = [{ input: 0, output: 0 }];
  assert.equal(
    isFreeModel({ providerID: "opencode", id: "big-pickle", cost: zero }),
    true,
  );
  assert.equal(
    isFreeModel({ providerID: "openrouter", id: "x:free", cost: zero }),
    true,
  );
  assert.equal(
    isFreeModel({ providerID: "agentrouter", id: "claude-opus-5", cost: zero }),
    false,
  );
  assert.equal(
    isFreeModel({
      providerID: "openrouter",
      id: "openrouter/auto",
      cost: zero,
    }),
    false,
  );
  const base = { providerID: "opencode", type: "chat", cost: zero };
  assert.deepEqual(
    toModelEntries([
      { ...base, id: "ok", variants: [{ id: "high" }, { id: "low" }] },
      { ...base, id: "old", status: "deprecated" },
      { ...base, id: "tiny", limit: { context: 4000 } },
    ]).map((m) => [m.id, m.variants]),
    [["opencode/ok", ["high", "low"]]],
  );
});

function autoRuntime(models) {
  const modelPool = new ModelPool({
    listModels: async () => [],
    probe: async () => ({}),
  });
  models.forEach((m, i) => modelPool.recordSuccess(m, 100 * (i + 1)));
  modelPool.refreshIfDue = () => {};
  const no = async () => false;
  const runtime = createGeminiRuntime({
    modelPool,
    isAntigravityInstalled: no,
    isOpenCodeInstalled: no,
    isCliAgentInstalled: no,
    isOllamaReachable: no,
  });
  runtime.setActiveAiProvider("auto");
  return { runtime, modelPool };
}

test("Auto crosses providers on failure or empty reply and still tries the next free model after a limit", async () => {
  const { runtime, modelPool } = autoRuntime([
    oc("opencode/a"),
    oc("opencode/b"),
    ag("g-1"),
    ag("g-2"),
  ]);
  const tried = [];
  const result = await runtime.executeWithKeyFailover(
    async (_service, meta) => {
      tried.push(meta.modelName);
      if (meta.provider === "opencode")
        throw new Error("OpenCode: Free usage limit reached.");
      if (meta.modelName === "g-1") return "  ";
      return "answer";
    },
  );
  assert.equal(result, "answer");
  assert.deepEqual(tried, ["opencode/a", "opencode/b", "g-1", "g-2"]);
  assert.deepEqual(keys(modelPool.candidates()), ["g-2"]);
});

test("cancelling an Auto request stops it without benching or failover", async () => {
  const { runtime, modelPool } = autoRuntime([ag("g-1"), ag("g-2")]);
  let calls = 0;
  await assert.rejects(
    runtime.executeWithKeyFailover(async () => {
      calls += 1;
      throw new Error("AI request cancelled");
    }),
    /cancelled/,
  );
  assert.equal(calls, 1);
  assert.equal(modelPool.candidates().length, 2);
  assert.ok(!resolveAiProviderOrder(["auto"]).includes("auto"));
});

test("agy client streams, refuses tool requests, and gives up when no token arrives", async () => {
  const sent = [];
  const spawnFn = () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill() {},
    });
    const reply = (m) =>
      child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    let sessions = 0;
    let model;
    child.stdin.on("data", (data) =>
      String(data)
        .split("\n")
        .filter(Boolean)
        .map(JSON.parse)
        .forEach((m) => {
          sent.push(m);
          if (m.method === "session/new") {
            reply({
              id: m.id,
              result: {
                sessionId: `s${++sessions}`,
                models: { availableModels: [{ modelId: "g" }] },
              },
            });
          } else if (m.method === "session/prompt") {
            if (model === "hang") return;
            const { sessionId } = m.params;
            reply({
              id: "perm",
              method: "session/request_permission",
              params: { sessionId },
            });
            for (const text of ["he", "llo"]) {
              reply({
                method: "session/update",
                params: {
                  sessionId,
                  update: {
                    sessionUpdate: "agent_message_chunk",
                    content: { text },
                  },
                },
              });
            }
            reply({ id: m.id, result: { stopReason: "end_turn" } });
          } else if (m.id && m.method) {
            if (m.method === "session/set_model") model = m.params.modelId;
            reply({ id: m.id, result: {} });
          }
        }),
    );
    return child;
  };
  const client = new AgyAcpClient({
    command: () => "agy",
    cwd: ".",
    env: () => ({}),
    spawnFn,
  });
  assert.deepEqual(await client.start(), [{ id: "g", name: "g" }]);
  const chunks = [];
  assert.equal(
    await client.runTurn({
      model: "g",
      prompt: "hi",
      onText: (t) => chunks.push(t),
    }),
    "hello",
  );
  assert.deepEqual(chunks, ["he", "llo"]);
  assert.equal(
    sent.find((m) => m.id === "perm").result.outcome.outcome,
    "cancelled",
  );

  await assert.rejects(
    client.runTurn({ model: "hang", prompt: "hi", firstTokenTimeoutMs: 20 }),
    /timed out/,
  );
  assert.ok(sent.some((m) => m.method === "session/cancel"));
  client.dispose();
});

test("follow-up memory keeps recent answered questions, without footers, until it is cleared", async () => {
  const {
    createQaManager,
  } = require("../src/main-process/features/qa-history/qa-manager");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qa-"));
  const qa = createQaManager({ app: { getPath: () => dir } });
  await new Promise((r) => setTimeout(r, 2));
  const id = qa.recordQuestion({ question: "What is a mutex?" });
  assert.equal(
    qa.getRecentContext(),
    "",
    "an unanswered question is not context yet",
  );
  qa.finalizeAnswer(id, "A lock.\n\n---\n*Model: antigravity / g*");
  assert.match(qa.getRecentContext(), /Q: What is a mutex\?\nA: A lock\.$/);
  await new Promise((r) => setTimeout(r, 2));
  qa.startNewContext();
  assert.equal(qa.getRecentContext(), "");
});

test("warm-up sends one throwaway question per provider and benches nothing", async () => {
  const probed = [];
  const modelPool = new ModelPool({});
  modelPool.recordSuccess(oc("opencode/a"), 100);
  modelPool.recordSuccess(ag("g-low"), 200);
  const runtime = createGeminiRuntime({
    modelPool,
    probeModel: async ({ provider }) => {
      probed.push(provider);
      if (provider === "opencode") throw new Error("Free usage limit reached");
      return { ttftMs: 1 };
    },
  });
  runtime.setActiveAiProvider("auto");
  await runtime.warmUp();
  assert.deepEqual(probed.sort(), ["antigravity", "opencode"]);
  assert.equal(modelPool.candidates().length, 2);
});

test("Auto only uses low thinking, even with slower models in the saved pool", async () => {
  const { runtime } = autoRuntime([ag("g-high"), ag("g-medium"), ag("g-low")]);
  const tried = [];
  await runtime.executeWithKeyFailover(async (_service, meta) => {
    tried.push(meta.modelName);
    return "ok";
  });
  assert.deepEqual(tried, ["g-low"]);
});

test("a model that starts fast but finishes slowly loses its place after one real answer", () => {
  const pool = new ModelPool({});
  pool.recordSuccess(oc("google/slow"), 1600);
  pool.recordSuccess(ag("g-low"), 1900);
  assert.deepEqual(keys(pool.candidates()), ["google/slow", "g-low"]);
  pool.recordSuccess(oc("google/slow"), 1700, 7000);
  assert.deepEqual(keys(pool.candidates()), ["g-low", "google/slow"]);
  pool.recordSuccess(oc("google/slow"), 1600); // a later test question does not erase that
  assert.deepEqual(keys(pool.candidates()), ["g-low", "google/slow"]);
});

test("restarting soon after does not spend quota on models that just answered", async () => {
  let clock = 1_000_000;
  const probed = [];
  const pool = new ModelPool({
    now: () => clock,
    listModels: async () => [oc("opencode/a"), oc("opencode/b")],
    probe: async ({ model }) => {
      probed.push(model);
      if (model === "opencode/b") throw new Error("Free usage limit reached");
      return { text: GOOD, ttftMs: 100 };
    },
  });
  await pool.refresh({ force: true });
  await pool.refresh({ force: true });
  assert.deepEqual(probed, ["opencode/a", "opencode/b", "opencode/b"]);
  clock += 11 * 60_000;
  await pool.refresh({ force: true });
  assert.deepEqual(probed.slice(3), ["opencode/a", "opencode/b"]);
});
