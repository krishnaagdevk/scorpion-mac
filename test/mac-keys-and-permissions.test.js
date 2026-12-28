const test = require("node:test");
const assert = require("node:assert/strict");
const { optionKeyText } = require("../src/windows/assistant/mac-keys");
const { ensureMicrophoneAccess, ensureScreenAccess, hostAudioStreams } = require("../src/main-process/shared/mac-support");

test("Alt is called Option in shortcut labels", () => {
  assert.equal(optionKeyText("Alt+Shift+M"), "Option+Shift+M");
  assert.equal(optionKeyText("Hide (Alt+⇧+V) or Alt + Shift + K"), "Hide (Option+⇧+V) or Option + Shift + K");
  assert.equal(optionKeyText("Alt"), "Option"); // a key cap on its own
  assert.equal(optionKeyText("Alternative altitude"), "Alternative altitude");
});

test("the normal pointer comes back before macOS asks for a permission", async () => {
  const run = async (status) => {
    let prompts = 0;
    const onPrompt = () => prompts++;
    const systemPreferences = { getMediaAccessStatus: () => status, askForMediaAccess: async () => true };
    const desktopCapturer = { getSources: async () => [] };
    await ensureScreenAccess({ systemPreferences, desktopCapturer, platform: "darwin", onPrompt }).catch(() => {});
    await ensureMicrophoneAccess({ systemPreferences, platform: "darwin", onPrompt });
    return prompts;
  };
  assert.equal(await run("not-determined"), 2);
  assert.equal(await run("granted"), 0);
});

test("Host audio does not touch the screen where macOS allows sound on its own", async () => {
  let listed = 0;
  const desktopCapturer = { getSources: async () => { listed += 1; return [{ id: "screen:0" }]; } };
  const frame = { page: true };
  const streams = (platform, release) => hostAudioStreams({ frame, desktopCapturer, platform, release });
  for (const release of ["23.2.0", "24.0.0", "25.1.0"]) {
    assert.deepEqual(await streams("darwin", release), { video: frame, audio: "loopback" });
  }
  assert.equal(listed, 0);
  for (const [platform, release] of [["darwin", "22.6.0"], ["darwin", "23.1.0"], ["win32", "10.0.26300"]]) {
    assert.deepEqual(await streams(platform, release), { video: { id: "screen:0" }, audio: "loopback" });
  }
  assert.equal(listed, 3);
});

test("a second press without Screen Recording does not bring up the macOS prompt again", async () => {
  let prompts = 0;
  const options = {
    platform: "darwin",
    systemPreferences: { getMediaAccessStatus: () => "denied" },
    desktopCapturer: { getSources: async () => { prompts += 1; return []; } },
  };
  await assert.rejects(ensureScreenAccess(options));
  await assert.rejects(ensureScreenAccess({ ...options, ask: false }), /Screen Recording/);
  assert.equal(prompts, 1);
});
