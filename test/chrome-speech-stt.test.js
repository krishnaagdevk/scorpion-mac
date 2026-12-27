const test = require("node:test");
const assert = require("node:assert/strict");
const WebSocket = require("ws");
const { createChromeSpeechStt } = require("../src/services/stt/chrome-speech-stt");

function collectMessages(ws, count) {
  return new Promise((resolve, reject) => {
    const out = [];
    const onMsg = (raw, isBinary) => {
      out.push(isBinary ? { binary: true, data: Buffer.from(raw) } : JSON.parse(raw.toString("utf8")));
      if (out.length >= count) {
        ws.off("message", onMsg);
        resolve(out);
      }
    };
    ws.on("message", onMsg);
    ws.once("error", reject);
  });
}

test("chrome-speech-stt: isolates mic and system/host sockets and forwards PCM16 to each", async (t) => {
  const stt = createChromeSpeechStt({
    WebSocketServer: WebSocket.WebSocketServer,
    browserPath: "/fake/chrome",
    launchBrowser: false,
    lang: "en-US",
  });
  t.after(() => stt.dispose());

  assert.equal(stt.isSupported(), true);
  assert.equal(stt.isSupported(), true);

  const micEvents = [];
  const sysEvents = [];
  await stt.start("mic", {
    onReady: () => micEvents.push({ type: "ready" }),
    onPartial: (text) => micEvents.push({ type: "partial", text }),
    onFinal: (text) => micEvents.push({ type: "final", text }),
    onError: (error) => micEvents.push({ type: "error", error }),
  });
  await stt.start("system", {
    onReady: () => sysEvents.push({ type: "ready" }),
    onPartial: (text) => sysEvents.push({ type: "partial", text }),
    onFinal: (text) => sysEvents.push({ type: "final", text }),
    onError: (error) => sysEvents.push({ type: "error", error }),
  });

  const port = stt.getPort();
  assert.ok(Number.isInteger(port) && port > 0);
  assert.equal(stt.isActive("mic"), true);
  assert.equal(stt.isActive("system"), true);

  const pingRes = await fetch(`http://127.0.0.1:${port}/api/ping`);
  assert.equal(pingRes.status, 200);
  assert.equal(await pingRes.text(), "ok");

  const htmlRes = await fetch(`http://127.0.0.1:${port}/?source=system`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes("webkitSpeechRecognition"));
  assert.ok(html.includes("createMediaStreamDestination"));

  // Separate isolated WebSocket per source, matching the two browser windows.
  const micClient = new WebSocket(`ws://127.0.0.1:${port}/ws?source=mic`);
  const sysClient = new WebSocket(`ws://127.0.0.1:${port}/ws?source=system`);
  t.after(() => {
    micClient.close();
    sysClient.close();
  });

  await Promise.all([
    new Promise((resolve, reject) => {
      micClient.once("open", resolve);
      micClient.once("error", reject);
    }),
    new Promise((resolve, reject) => {
      sysClient.once("open", resolve);
      sysClient.once("error", reject);
    }),
  ]);

  const micStartPromise = collectMessages(micClient, 1);
  const sysStartPromise = collectMessages(sysClient, 1);
  micClient.send(JSON.stringify({ type: "ready" }));
  sysClient.send(JSON.stringify({ type: "ready" }));
  const [[micStart], [sysStart]] = await Promise.all([
    micStartPromise,
    sysStartPromise,
  ]);
  assert.deepEqual(micStart, { type: "start", source: "mic", lang: "en-US" });
  assert.deepEqual(sysStart, { type: "start", source: "system", lang: "en-US" });

  const pcmPromise = Promise.all([
    collectMessages(micClient, 1),
    collectMessages(sysClient, 1),
  ]);
  stt.feed("mic", Buffer.from([9, 9, 9, 9]));
  stt.feed("system", Buffer.from([1, 2, 3, 4]));
  const [[micPcm], [sysPcm]] = await pcmPromise;
  assert.deepEqual(micPcm, { binary: true, data: Buffer.from([9, 9, 9, 9]) });
  assert.deepEqual(sysPcm, { binary: true, data: Buffer.from([1, 2, 3, 4]) });

  // Ready means Chrome is really listening, not just that the page loaded.
  assert.equal(micEvents.length + sysEvents.length, 0);
  micClient.send(JSON.stringify({ type: "listening" }));
  sysClient.send(JSON.stringify({ type: "listening" }));

  micClient.send(JSON.stringify({ type: "partial", text: "my" }));
  micClient.send(JSON.stringify({ type: "final", text: "my question" }));
  sysClient.send(JSON.stringify({ type: "partial", text: "host" }));
  sysClient.send(JSON.stringify({ type: "final", text: "host answer" }));

  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.deepEqual(micEvents, [
    { type: "ready" },
    { type: "partial", text: "my" },
    { type: "final", text: "my question" },
  ]);
  assert.deepEqual(sysEvents, [
    { type: "ready" },
    { type: "partial", text: "host" },
    { type: "final", text: "host answer" },
  ]);

  const stopSysPromise = collectMessages(sysClient, 1);
  stt.stop("system");
  const [stopSys] = await stopSysPromise;
  assert.deepEqual(stopSys, { type: "stop", source: "system" });
  assert.equal(stt.isActive("system"), false);
  assert.equal(stt.isActive("mic"), true);
});

test("chrome-speech-stt: keeps words spoken before Chrome is ready and right before Stop", async (t) => {
  const stt = createChromeSpeechStt({
    WebSocketServer: WebSocket.WebSocketServer,
    browserPath: "/fake/chrome",
    launchBrowser: false,
  });
  t.after(() => stt.dispose());

  const heard = [];
  await stt.start("mic", {
    onPartial: (text) => heard.push(`partial:${text}`),
    onFinal: (text) => heard.push(`final:${text}`),
  });
  stt.feed("mic", Buffer.from([1, 1]));
  stt.feed("mic", Buffer.from([2, 2]));

  const client = new WebSocket(`ws://127.0.0.1:${stt.getPort()}/ws?source=mic`);
  t.after(() => client.close());
  await new Promise((resolve) => client.once("open", resolve));
  const early = collectMessages(client, 3);
  client.send(JSON.stringify({ type: "ready" }));
  const [start, first, second] = await early;
  assert.equal(start.type, "start");
  assert.deepEqual([first.data, second.data], [Buffer.from([1, 1]), Buffer.from([2, 2])]);

  const stopped = collectMessages(client, 1);
  stt.stop("mic");
  assert.equal(stt.isActive("mic"), false);
  await stopped;
  client.send(JSON.stringify({ type: "partial", text: "late" }));
  client.send(JSON.stringify({ type: "final", text: "last words" }));
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(heard, ["final:last words"]);
});

test("chrome-speech-stt: spawns two isolated browser profiles with background throttling disabled", async (t) => {
  const spawns = [];
  const fakeSpawn = (exe, args) => {
    spawns.push({ exe, args });
    return { on() {}, kill() {} };
  };
  const stt = createChromeSpeechStt({
    WebSocketServer: WebSocket.WebSocketServer,
    browserPath: "/fake/chrome",
    userDataDir: "/tmp/test-stt-profile",
    spawn: fakeSpawn,
    launchBrowser: true,
  });
  t.after(() => stt.dispose());

  await stt.start("mic", {});
  await stt.start("system", {});

  assert.equal(spawns.length, 2);
  assert.ok(spawns[0].args.some((a) => a.includes("test-stt-profile-mic")));
  assert.ok(spawns[1].args.some((a) => a.includes("test-stt-profile-system")));
  for (const s of spawns) {
    assert.ok(s.args.includes("--disable-background-timer-throttling"));
    assert.ok(s.args.includes("--disable-renderer-backgrounding"));
    assert.ok(s.args.includes("--disable-backgrounding-occluded-windows"));
  }
});

test("Hindi sentences are kept when they follow other text", async () => {
  const { createTranscriptBufferManager } = await import(
    "../src/windows/assistant/renderer/features/stt/transcript-buffer.js"
  );
  const { createSttHistoryManager } = require("../src/services/stt/history");
  const expected = "नमस्ते आप कैसे हैं Tell me more आपने क्या काम किया";
  const parts = ["नमस्ते आप कैसे हैं", "Tell me more", "आपने क्या काम किया"];

  const shown = [];
  const buffer = createTranscriptBufferManager({ onFlush: ({ text }) => shown.push(text) });
  const history = [];
  const manager = createSttHistoryManager({
    getGeminiService: () => ({ addToHistory: (_role, text) => history.push(text) }),
    emitSttDebug: () => {},
  });
  for (const part of parts) {
    buffer.queueFinalTranscript("system", part);
    manager.queueSttHistorySegment("system", part);
  }
  buffer.flushAllFinalTranscripts();
  manager.flushAllSttHistoryBuffers("test");
  assert.deepEqual(shown, [expected]);
  assert.deepEqual(history, [`[Interviewer]: ${expected}`]);
});

test("the helper browser opens no window on macOS, and stays off the screen elsewhere", async () => {
  const os = require("node:os");
  const fs = require("node:fs");
  const path = require("node:path");
  const { EventEmitter } = require("node:events");
  const { WebSocketServer } = require("ws");
  const speech = require("../src/services/stt/chrome-speech-stt");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stt-window-"));
  const flagsOn = async (platform) => {
    let flags = null;
    const stt = speech.createChromeSpeechStt({
      WebSocketServer,
      platform,
      browserPath: "chrome",
      userDataDir: path.join(dir, "profile"),
      spawn: (_exe, given) => {
        flags = given;
        return Object.assign(new EventEmitter(), { kill() {} });
      },
    });
    await stt.start("mic");
    stt.dispose();
    return flags;
  };
  try {
    assert.ok((await flagsOn("darwin")).includes("--headless=new"));
    const windows = await flagsOn("win32");
    assert.ok(!windows.includes("--headless=new"));
    assert.ok(windows.includes("--window-position=-32000,-32000"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
