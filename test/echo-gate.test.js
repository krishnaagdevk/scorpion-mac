const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../src/windows/assistant/renderer/features/stt/echo-gate.js");
const frame = (level) => new Float32Array(1600).fill(level);
const loudness = (f) => Math.abs(f[0]);

// Feeds the host and the mic side by side, 100 ms at a time, and returns what the mic sends on.
async function run(pairs) {
  const { createEchoGate } = await load();
  const gate = createEchoGate();
  const sent = [];
  for (const [host, mic] of pairs) {
    gate.hear(frame(host));
    sent.push(...gate.filter(frame(mic)));
  }
  sent.push(...gate.flush());
  return sent.map(loudness);
}
const times = (count, pair) => Array.from({ length: count }, () => pair);
const heard = (levels) => levels.filter((level) => level > 0).length;

test("the speakers picked up by the mic are silenced", async () => {
  const sent = await run(times(50, [0.15, 0.015]));
  assert.equal(sent.length, 50);
  assert.equal(heard(sent), 0);
});

test("the user passes while the host is quiet", async () => {
  assert.equal(heard(await run(times(30, [0, 0.03]))), 30);
});

test("the user talking over the host still passes, once louder than the echo", async () => {
  const sent = await run([...times(40, [0.15, 0.015]), ...times(10, [0.15, 0.08])]);
  assert.equal(heard(sent.slice(0, 40)), 0);
  assert.equal(heard(sent.slice(40)), 10);
});

test("with headphones there is no echo, so the user is not silenced", async () => {
  const sent = await run([...times(40, [0.15, 0.0003]), ...times(10, [0.15, 0.02])]);
  assert.equal(heard(sent.slice(40)), 10);
});

test("an echo that arrives a little after the host has stopped is silenced too", async () => {
  const sent = await run([...times(30, [0.15, 0.015]), ...times(3, [0, 0.012])]);
  assert.equal(heard(sent), 0);
});

test("the mic's audio is never shortened or reordered", async () => {
  const levels = [0.01, 0.02, 0.03, 0.04, 0.05];
  assert.deepEqual(
    (await run(levels.map((mic) => [0, mic]))).map((v) => Number(v.toFixed(2))),
    levels,
  );
});

test("the pipeline gates the mic only while the echo gate is on", async () => {
  const { createAudioPipeline } = await import("../src/windows/assistant/renderer/features/stt/audio-pipeline.js");
  const sent = [];
  const pipeline = createAudioPipeline({
    sendAudioChunk: (source, buffer) => sent.push([source, new Int16Array(buffer)[0] !== 0]),
    addMonitorLog: () => {},
  });
  // What the worklet callback does with each 100 ms of 16 kHz sound.
  const feed = (source, value) => pipeline.pushSamples(source, frame(value));
  const micHeard = () => sent.filter(([source, loud]) => source === "mic" && loud).length;

  for (let i = 0; i < 10; i += 1) (feed("system", 0.15), feed("mic", 0.015));
  assert.equal(micHeard(), 10, "off: the mic is untouched");

  sent.length = 0;
  pipeline.startEchoGate();
  for (let i = 0; i < 10; i += 1) (feed("system", 0.15), feed("mic", 0.015));
  assert.equal(micHeard(), 0);
  assert.equal(sent.filter(([source]) => source === "system").length, 10, "the host is never gated");

  // The host is switched off while the mic goes on: what was held is sent, and the gate is gone.
  pipeline.resetSourceSampleQueue("system");
  assert.equal(sent.filter(([source]) => source === "mic").length, 10);
  sent.length = 0;
  feed("mic", 0.015);
  assert.equal(micHeard(), 1);
});
