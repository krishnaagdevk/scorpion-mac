const test = require("node:test");
const assert = require("node:assert/strict");

test("the transcript button never drops to off while a source is starting", async () => {
  const { createTranscriptionManager } = await import(
    "../src/windows/assistant/renderer/features/transcription/transcription-manager.js"
  );
  const { createTranscriptionSourceState, normalizeSource, sourceLabel } = await import(
    "../src/windows/assistant/renderer/features/stt/source-state.js"
  );
  const on = new Set();
  const seen = [];
  const button = {
    classList: {
      toggle(name, force) {
        if (force) on.add(name);
        else on.delete(name);
        // "connecting" is set last, so the button's state is complete here.
        if (name === "connecting") seen.push(on.has("active") || on.has("connecting"));
      },
    },
  };
  const startedSources = [];
  let manager;
  global.window = {
    electronAPI: {
      startVoiceRecognition: async (source) => {
        startedSources.push(source);
        return { success: true };
      },
      stopVoiceRecognition: async () => {},
      getDesktopSources: async () => [{ id: "screen:0", name: "Entire Screen" }],
    },
  };
  Object.defineProperty(global, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        // the offline engine reports ready while the microphone is still opening
        getUserMedia: async () => {
          manager.handleVoskStatus({ source: "mic", status: "listening" });
          return { getTracks: () => [] };
        },
      },
    },
  });
  global.document = { getElementById: () => null };
  global.AudioContext = class {
    async resume() {}
    async close() {}
  };
  const state = createTranscriptionSourceState();
  state.selectedSources.mic = true; // off by default; here both sources are started
  manager = createTranscriptionManager({
    transcriptionToggle: button,
    normalizeSourceRule: normalizeSource,
    sourceLabelRule: sourceLabel,
    transcriptionSourceState: state,
    audioPipeline: {
      resetSourceSampleQueue() {},
      buildAudioProcessor: async () => ({}),
      getSystemAudioStream: async () => ({
        getVideoTracks: () => [],
        getAudioTracks: () => [],
      }),
      isLikelyCameraTrack: () => false,
      stopAudioResources() {},
    },
    transcriptBufferManager: { resetFinalTranscriptBuffer() {} },
    addChatMessage() {},
    showFeedback() {},
  });

  await manager.toggleMasterTranscription();

  assert.deepEqual(startedSources, ["system", "mic"]);
  assert.ok(on.has("active"));
  assert.deepEqual(seen.filter((lit) => !lit), []);
});

test("stopping while a source is still connecting leaves it off", async () => {
  const { createTranscriptionManager } = await import(
    "../src/windows/assistant/renderer/features/transcription/transcription-manager.js"
  );
  const { createTranscriptionSourceState, normalizeSource, sourceLabel } = await import(
    "../src/windows/assistant/renderer/features/stt/source-state.js"
  );
  let manager;
  const released = [];
  global.window = {
    electronAPI: {
      startVoiceRecognition: async () => ({ success: true }),
      stopVoiceRecognition: async () => {},
      getDesktopSources: async () => [{ id: "screen:0" }],
    },
  };
  const stopWhileOpening = async (source) => {
    await manager.toggleMasterTranscription(); // the second press, while capture is still opening
    return { source, getTracks: () => [], getVideoTracks: () => [], getAudioTracks: () => [] };
  };
  Object.defineProperty(global, "navigator", {
    configurable: true,
    value: { mediaDevices: { getUserMedia: () => stopWhileOpening("mic") } },
  });
  global.document = { getElementById: () => null };
  global.AudioContext = class {
    async resume() {}
    async close() {}
  };
  for (const source of ["mic", "system"]) {
    const state = createTranscriptionSourceState();
    state.selectedSources.mic = source === "mic";
    state.selectedSources.system = source === "system";
    manager = createTranscriptionManager({
      normalizeSourceRule: normalizeSource,
      sourceLabelRule: sourceLabel,
      transcriptionSourceState: state,
      audioPipeline: {
        resetSourceSampleQueue() {},
        drainSourceSampleQueue() {},
        resetChunkCounter() {},
        buildAudioProcessor: async () => ({}),
        getSystemAudioStream: () => stopWhileOpening("system"),
        isLikelyCameraTrack: () => false,
        stopAudioResources: (_context, stream) => stream && released.push(stream.source),
      },
      transcriptBufferManager: { resetFinalTranscriptBuffer() {}, flushFinalTranscript() {} },
      addChatMessage() {},
      showFeedback() {},
    });
    await manager.toggleMasterTranscription();
    assert.equal(state.isSourceActive(source), false, source);
    assert.equal(state.getSourceStatus(source), "off", source);
  }
  assert.deepEqual(released, ["mic", "system"]);
});

test("only Them is on at the start; Me stays off until the user switches it on", async () => {
  const { createTranscriptionSourceState } = await import(
    "../src/windows/assistant/renderer/features/stt/source-state.js"
  );
  assert.deepEqual(createTranscriptionSourceState().getSelectedSources(), { system: true, mic: false });
  const html = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../src/windows/assistant/renderer.html"),
    "utf8",
  );
  assert.match(html, /class="source-toggle source-mic"/);
});
