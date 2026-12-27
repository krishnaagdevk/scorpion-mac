const test = require("node:test");
const assert = require("node:assert/strict");

const { createLicenseGate } = require("../src/main-process/license-gate");

function setup() {
  const license = {
    unlocked: true,
    isUnlocked: () => license.unlocked,
    getStatus: () => ({ unlocked: license.unlocked }),
  };
  const sent = [];
  const stopped = [];
  const registered = {};
  const asked = [];
  const gate = createLicenseGate({
    license,
    send: (...args) => sent.push(args),
    channels: new Set(["start-voice-recognition", "audio-chunk"]),
    stopVoice: () => stopped.push("stop"),
    onLocked: () => asked.push("refresh"),
  });
  const ipc = gate.wrap({
    handle: (channel, fn) => {
      registered[channel] = fn;
    },
    on: (channel, fn) => {
      registered[channel] = fn;
    },
  });
  return { license, sent, stopped, asked, registered, gate, ipc };
}

test("licensed channels run only while unlocked; other channels always run", () => {
  const t = setup();
  const calls = [];
  t.ipc.handle("start-voice-recognition", () => {
    calls.push("start");
    return "ok";
  });
  t.ipc.on("audio-chunk", () => calls.push("chunk"));
  t.ipc.handle("get-settings", () => "free");

  assert.equal(t.registered["start-voice-recognition"]({}), "ok");
  t.license.unlocked = false;
  assert.deepEqual(t.registered["start-voice-recognition"]({}), {
    success: false,
    locked: true,
    error: "A pass is required.",
  });
  t.registered["audio-chunk"]({});
  assert.equal(t.registered["get-settings"]({}), "free");
  assert.deepEqual(calls, ["start"]);
});

test("voice recognition is stopped once, when the licence becomes locked", () => {
  const t = setup();
  t.gate.check();
  assert.equal(t.stopped.length, 0);
  t.license.unlocked = false;
  t.gate.check();
  t.gate.check();
  assert.equal(t.stopped.length, 1);
  assert.equal(
    t.asked.length,
    1,
    "the server is asked once, e.g. for free mode",
  );
  assert.equal(t.sent.at(-1)[0], "license-status-changed");
});
