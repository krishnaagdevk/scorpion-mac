// Live transcription for both sources ("mic" and "system") through Chrome's speech recognizer.
const { createSttHistoryManager, normalizeSttSource } = require("./history");

const {
  SYSTEM_AUDIO_UNSUPPORTED,
  supportsSystemAudio,
} = require("../../main-process/shared/mac-support");

const NO_BROWSER =
  "Google Chrome is needed for live transcription. Install Chrome, or add a backup speech-to-text key in Settings.";
const OFFLINE =
  "No internet connection. Live transcription needs the internet; reconnect and try again.";

function createSttService({
  chromeSpeech,
  desktopCapturer,
  isOnline = () => true,
  getBlockedReason = () => null, // why speech may not start right now, or null
  correctText = (text) => text,
  hasSystemAudio = () => process.platform !== "darwin" || supportsSystemAudio(),
  getGeminiService,
  sendToRenderer,
}) {
  function emitSttDebug({
    source = null,
    level = "info",
    event = "event",
    message = "",
    meta = null,
  } = {}) {
    sendToRenderer("stt-debug", {
      ts: new Date().toISOString(),
      source: source === "mic" || source === "system" ? source : null,
      level,
      event,
      message,
      meta,
    });
  }

  const history = createSttHistoryManager({
    getGeminiService,
    emitSttDebug,
    mergeWindowMs: 3500,
  });

  const status = (source, state, message) =>
    sendToRenderer("vosk-status", { source, status: state, message });

  // hasAudioDriver: a virtual audio device brings the computer's sound in where the system cannot.
  function startStream(source, { hasAudioDriver = false } = {}) {
    const src = normalizeSttSource(source);
    const useAudioDriver = src === "system" && !hasSystemAudio();
    const error =
      (useAudioDriver && !hasAudioDriver ? SYSTEM_AUDIO_UNSUPPORTED : null) ||
      getBlockedReason() ||
      (!chromeSpeech.isSupported() ? NO_BROWSER : !isOnline() ? OFFLINE : null);
    if (error) {
      emitSttDebug({ source: src, level: "error", event: "start-failed", message: error });
      return { success: false, error };
    }
    if (chromeSpeech.isActive(src)) return { success: true, useAudioDriver };

    history.resetSttHistoryBuffer(src);
    status(src, "loading", "Starting Chrome speech...");
    chromeSpeech.start(src, {
      onReady: () => status(src, "listening", "Listening"),
      onPartial: (text) => {
        // A late partial after Stop would leave a stuck "typing" bubble.
        if (chromeSpeech.isActive(src)) {
          sendToRenderer("vosk-partial", { source: src, text });
        }
      },
      onFinal: (heard) => {
        const text = correctText(heard);
        history.queueSttHistorySegment(src, text);
        sendToRenderer("vosk-final", { source: src, text });
      },
      onError: (message) => {
        // Privacy: the message is a browser error code, never spoken content.
        console.error(`[STT] Chrome speech [${src}]: ${message}`);
        if (!chromeSpeech.isActive(src)) return;
        chromeSpeech.stop(src);
        history.flushSttHistoryBuffer(src, "error");
        sendToRenderer("vosk-error", { source: src, error: message });
      },
    });
    return { success: true, useAudioDriver };
  }

  function handleAudioChunk({ source, data }) {
    chromeSpeech.feed(normalizeSttSource(source), data);
  }

  function stopVoiceRecognition({ source } = {}) {
    const sources = source === "all" ? ["mic", "system"] : [normalizeSttSource(source)];
    for (const src of sources) {
      chromeSpeech.stop(src);
      history.flushSttHistoryBuffer(src, "stop-request");
      status(src, "stopped", "Stopped");
    }
    return { success: true };
  }

  // Only for the older capture path, which has no computer audio on a Mac. There, listing the screens
  // would do nothing but bring up the Screen Recording prompt again.
  async function getDesktopSources() {
    if (process.platform === "darwin") return [];
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen"] });
      return sources.map((source) => ({ id: source.id, name: source.name }));
    } catch (error) {
      console.error("Error getting desktop sources:", error.message);
      return [];
    }
  }

  function resetSttHistoryBuffers() {
    history.resetSttHistoryBuffer("mic");
    history.resetSttHistoryBuffer("system");
  }

  function dispose() {
    chromeSpeech.dispose();
    history.flushAllSttHistoryBuffers("cleanup");
    history.dispose();
  }

  return {
    dispose,
    emitSttDebug,
    flushAllSttHistoryBuffers: history.flushAllSttHistoryBuffers,
    getDesktopSources,
    handleAudioChunk,
    resetSttHistoryBuffers,
    startStream,
    stopVoiceRecognition,
  };
}

module.exports = { createSttService, NO_BROWSER, OFFLINE };
