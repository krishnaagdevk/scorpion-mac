const test = require("node:test");
const assert = require("node:assert/strict");
const { createSttService, NO_BROWSER, OFFLINE } = require("../src/services/stt/service");

function setup({ supported = true, online = true } = {}) {
  const sent = [];
  const callbacks = new Map();
  const chromeSpeech = {
    isSupported: () => supported,
    isActive: (source) => callbacks.has(source),
    start: (source, cb) => callbacks.set(source, cb),
    stop: (source) => callbacks.delete(source),
    feed() {},
    dispose() {},
  };
  const service = createSttService({
    chromeSpeech,
    desktopCapturer: {},
    isOnline: () => online,
    hasSystemAudio: () => true, // whatever computer runs the test
    getGeminiService: () => null,
    sendToRenderer: (channel, data) => sent.push([channel, data]),
  });
  return { service, sent, callbacks };
}

test("a missing Chrome or no internet is reported instead of starting", () => {
  for (const [options, error] of [
    [{ supported: false }, NO_BROWSER],
    [{ online: false }, OFFLINE],
  ]) {
    const { service, callbacks } = setup(options);
    assert.deepEqual(service.startStream("mic"), { success: false, error });
    assert.equal(callbacks.size, 0);
  }
});

test("host and mic run side by side and each transcript keeps its source", () => {
  const { service, sent, callbacks } = setup();
  service.startStream("mic");
  service.startStream("system");
  callbacks.get("mic").onFinal("hello");
  callbacks.get("system").onFinal("नमस्ते");
  assert.deepEqual(
    sent.filter(([c]) => c === "vosk-final").map(([, d]) => [d.source, d.text]),
    [["mic", "hello"], ["system", "नमस्ते"]],
  );
  service.stopVoiceRecognition({ source: "all" });
  assert.equal(callbacks.size, 0);
});

test("an engine error stops that source only", () => {
  const { service, sent, callbacks } = setup();
  service.startStream("mic");
  service.startStream("system");
  callbacks.get("mic").onError("No internet connection.");
  assert.deepEqual([...callbacks.keys()], ["system"]);
  assert.ok(sent.some(([c, d]) => c === "vosk-error" && d.source === "mic"));
});

test("short replies are not swallowed by longer words, repeats still are", () => {
  const { createSttHistoryManager } = require("../src/services/stt/history");
  const run = (...parts) => {
    const added = [];
    const history = createSttHistoryManager({
      getGeminiService: () => ({ addToHistory: (_role, text) => added.push(text) }),
      emitSttDebug: () => {},
    });
    for (const part of parts) history.queueSttHistorySegment("mic", part);
    history.flushAllSttHistoryBuffers("test");
    return added[0];
  };
  assert.equal(run("I know the answer", "no"), "[Candidate]: I know the answer no");
  assert.equal(run("tell me about your project", "about your project"), "[Candidate]: tell me about your project");
});
