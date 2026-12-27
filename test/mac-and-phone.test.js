const test = require("node:test");
const assert = require("node:assert/strict");
const { WebSocket } = require("ws");
const {
  addUserToolsToPath,
  ensureMicrophoneAccess,
  ensureScreenAccess,
  supportsSystemAudio,
} = require("../src/main-process/shared/mac-support");
const { createMobileCompanion } = require("../src/main-process/features/mobile-server/companion");
const { createSttService } = require("../src/services/stt/service");
const { fromBackup, toBackup } = require("../src/main-process/features/settings/preferences-ipc");
const { sanitizeAppState } = require("../src/services/state/app-state");

test("system audio: Windows and macOS 13+, not macOS 12", () => {
  assert.equal(supportsSystemAudio("win32", "10.0.22631"), true);
  assert.equal(supportsSystemAudio("darwin", "21.6.0"), false);
  assert.equal(supportsSystemAudio("darwin", "22.0.0"), true);
});

test("system transcription says why it cannot start on macOS 12; the microphone still does", () => {
  const started = [];
  const service = createSttService({
    chromeSpeech: {
      isSupported: () => true,
      isActive: () => false,
      start: (source) => started.push(source),
      dispose() {},
    },
    hasSystemAudio: () => false,
    getGeminiService: () => null,
    sendToRenderer: () => {},
  });
  assert.match(service.startStream("system").error, /BlackHole/);
  assert.equal(service.startStream("mic").success, true);
  assert.deepEqual(started, ["mic"]);
  const withDriver = service.startStream("system", { hasAudioDriver: true });
  assert.deepEqual(withDriver, { success: true, useAudioDriver: true });
  assert.deepEqual(started, ["mic", "system"]);
  service.dispose();
});

test("the audio driver is found among the inputs, and never the microphone by mistake", async () => {
  const { findAudioDriver } = await import("../src/windows/assistant/renderer/features/stt/audio-pipeline.js");
  const mic = { kind: "audioinput", deviceId: "m", label: "Internal Microphone (Built-in)" };
  const hole = { kind: "audioinput", deviceId: "b", label: "BlackHole 2ch (Virtual)" };
  const among = (...list) => findAudioDriver({ enumerateDevices: async () => list });
  assert.equal(await among({ ...hole, kind: "audiooutput" }, { ...hole, deviceId: "default" }, mic, hole), hole);
  assert.equal(await among(mic, { ...hole, kind: "audiooutput" }), null);
});

test("an app opened from Finder finds Homebrew and per-user tools, after the system folders", () => {
  const env = { PATH: "/usr/bin:/bin" };
  const options = { platform: "darwin", env, home: "/Users/x", exists: (dir) => dir !== "/opt/homebrew/bin" };
  addUserToolsToPath(options);
  addUserToolsToPath(options);
  assert.equal(env.PATH, "/usr/bin:/bin:/Users/x/.local/bin:/Users/x/.opencode/bin:/usr/local/bin");
  const windows = { PATH: "C:\\x" };
  addUserToolsToPath({ ...options, platform: "win32", env: windows });
  assert.equal(windows.PATH, "C:\\x");
});

test("macOS permissions: a blocked screenshot explains itself, a granted one does not ask again", async () => {
  let asked = 0;
  const desktopCapturer = { getSources: async () => { asked += 1; return []; } };
  const withStatus = (status) => ({
    platform: "darwin",
    desktopCapturer,
    systemPreferences: { getMediaAccessStatus: () => status },
  });
  await assert.rejects(ensureScreenAccess(withStatus("denied")), /Screen Recording/);
  assert.equal(asked, 1);
  await ensureScreenAccess(withStatus("granted"));
  await ensureScreenAccess({ platform: "win32" });
  assert.equal(asked, 1);
  assert.equal(await ensureMicrophoneAccess({ platform: "win32" }), true);
  assert.equal(
    await ensureMicrophoneAccess({ platform: "darwin", systemPreferences: { askForMediaAccess: async () => false } }),
    false,
  );
});

test("phone companion: off by default, a backup cannot switch it on", () => {
  assert.equal(sanitizeAppState({}).phoneCompanion, false);
  assert.equal(sanitizeAppState({ phoneCompanion: true }).phoneCompanion, true);
  assert.equal("phoneCompanion" in toBackup({ phoneCompanion: true }).settings, false);
  const file = JSON.stringify({ kind: "interviewnote-settings", settings: { phoneCompanion: true } });
  assert.deepEqual(fromBackup(file), {});
});

test("phone companion: switching off disconnects phones, switching on again works with a new code", async () => {
  const waitFor = async (check) => {
    for (let i = 0; i < 100; i += 1) {
      if (check()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail("timed out");
  };
  const companion = createMobileCompanion({
    getGeminiRuntime: () => null,
    getScreenshotManager: () => null,
    notifyDesktop: () => {},
    port: 0,
  });
  assert.equal(await companion.getPairing(), null);
  try {
    companion.start({ allowLan: false });
    await waitFor(() => companion.getStatus().listening);
    const first = await companion.getPairing();
    assert.match(first.qr, /^data:image\/png;base64,/);

    const phone = new WebSocket(first.url.replace("http", "ws"));
    phone.on("error", () => {});
    const closed = new Promise((resolve) => phone.on("close", resolve));
    await waitFor(() => companion.getStatus().clientCount === 1);
    companion.close();
    await closed;
    assert.equal(companion.getStatus().listening, false);

    companion.start({ allowLan: false });
    await waitFor(() => companion.getStatus().listening);
    assert.notEqual((await companion.getPairing()).url.split("token=")[1], first.url.split("token=")[1]);
  } finally {
    companion.close();
  }
});

test("on a Mac the app says it is visible in screen sharing", async () => {
  const { checkScreenProtection } = require("../src/services/system/system-readiness");
  const check = await checkScreenProtection("21.6.0", "darwin");
  assert.equal(check.status, "warn");
  assert.match(check.details, /cannot keep this window out/);
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "../src/windows/assistant/renderer.html"), "utf8");
  assert.match(html, /id="mac-share-banner"/);
});

test("on the driver path, it is noticed when the Mac's sound does not go to the driver", async () => {
  const { isSoundRouted } = await import("../src/windows/assistant/renderer/features/stt/audio-pipeline.js");
  const output = (label) => ({
    enumerateDevices: async () => [{ kind: "audiooutput", deviceId: "default", label }],
  });
  assert.equal(await isSoundRouted(output("Default - Built-in Output (Built-in)")), false);
  assert.equal(await isSoundRouted(output("Default - External Headphones (Built-in)")), false);
  assert.equal(await isSoundRouted(output("Default - Speakers + InterviewNote (Virtual)")), true);
  assert.equal(await isSoundRouted(output("Default - Multi-Output Device (Aggregate)")), true);
  // Nothing to judge by: better no warning than a wrong one.
  assert.equal(await isSoundRouted({ enumerateDevices: async () => [] }), true);
});
