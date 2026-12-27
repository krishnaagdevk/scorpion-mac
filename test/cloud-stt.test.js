const { test } = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const WebSocket = require("ws");
const { createCloudStt } = require("../src/services/stt/cloud-stt");
const { withFallback } = require("../src/services/stt/with-fallback");

const loud = () => {
  const chunk = Buffer.alloc(3200);
  for (let i = 0; i < 1600; i += 1) chunk.writeInt16LE(i % 2 ? 3000 : -3000, i * 2);
  return chunk;
};
const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

// What each provider sends back once it has heard audio.
const REPLIES = {
  assemblyai: { begin: { type: "Begin" }, final: { type: "Turn", transcript: "hello", end_of_turn: true, turn_is_formatted: true } },
  deepgram: { final: { type: "Results", is_final: true, channel: { alternatives: [{ transcript: "hello" }] } } },
  gladia: { final: { type: "transcript", data: { is_final: true, utterance: { text: "hello" } } } },
  speechmatics: { begin: { message: "RecognitionStarted" }, final: { message: "AddTranscript", metadata: { transcript: "hello" } } },
};

for (const [provider, reply] of Object.entries(REPLIES)) {
  test(`${provider} streams audio and returns the transcript through a custom base URL`, async (t) => {
    let port;
    const server = http.createServer((req, res) => {
      res.end(JSON.stringify({ url: `ws://127.0.0.1:${port}/session` })); // Gladia's first call
    });
    const wss = new WebSocket.WebSocketServer({ server });
    wss.on("connection", (socket) => {
      if (reply.begin) socket.send(JSON.stringify(reply.begin));
      socket.on("message", (_data, isBinary) => isBinary && socket.send(JSON.stringify(reply.final)));
    });
    port = await listen(server);
    const stt = createCloudStt({
      WebSocket,
      getConfig: () => ({
        provider,
        apiKey: "k",
        baseUrl: `${provider === "gladia" ? "http" : "ws"}://127.0.0.1:${port}/x`,
      }),
    });
    t.after(() => {
      stt.dispose();
      wss.clients.forEach((c) => c.terminate());
      server.close();
    });

    const text = await new Promise((resolve, reject) => {
      stt.start("mic", { onFinal: resolve, onError: (m) => reject(new Error(m)) });
      stt.feed("mic", loud());
    });
    assert.equal(text, "hello");
  });
}

test("openai-compatible sends one WAV per sentence", async () => {
  const calls = [];
  const stt = createCloudStt({
    getConfig: () => ({ provider: "openai", apiKey: "k" }),
    fetch: async (url, options) => {
      calls.push({ url, model: options.body.get("model") });
      return { ok: true, json: async () => ({ text: " hi there " }) };
    },
  });
  const text = await new Promise((resolve) => {
    stt.start("system", { onFinal: resolve });
    for (let i = 0; i < 5; i += 1) stt.feed("system", loud());
    for (let i = 0; i < 8; i += 1) stt.feed("system", Buffer.alloc(3200));
  });
  assert.equal(text, "hi there");
  assert.deepEqual(calls, [
    { url: "https://api.groq.com/openai/v1/audio/transcriptions", model: "whisper-large-v3-turbo" },
  ]);
});

test("a Chrome failure hands the source to the backup; without a key the error shows", () => {
  const log = [];
  const fake = (name, supported) => ({
    isSupported: () => supported,
    start: (source, callbacks) => {
      fake[name] = callbacks;
      log.push(`${name} start`);
    },
    feed: () => log.push(`${name} feed`),
    stop: () => log.push(`${name} stop`),
    dispose() {},
  });

  const engine = withFallback(fake("chrome", true), fake("backup", true));
  engine.start("mic", {});
  fake.chrome.onError("network");
  engine.feed("mic", loud());
  assert.deepEqual(log, ["chrome start", "chrome stop", "backup start", "backup feed"]);
  assert.equal(engine.isActive("mic"), true);

  let shown = null;
  withFallback(fake("chrome", true), fake("backup", false)).start("mic", {
    onError: (m) => (shown = m),
  });
  fake.chrome.onError("network");
  assert.equal(shown, "network");
});
