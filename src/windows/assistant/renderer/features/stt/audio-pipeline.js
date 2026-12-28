import { createEchoGate } from "./echo-gate.js";
import { normalizeSource } from "./source-state.js";

const TARGET_SAMPLE_RATE = 16000;
const TARGET_FRAME_MS = 100;
const MIN_FRAME_MS = 50;
const TARGET_FRAME_SAMPLES = Math.round(
  (TARGET_SAMPLE_RATE * TARGET_FRAME_MS) / 1000,
);
const MIN_FRAME_SAMPLES = Math.round(
  (TARGET_SAMPLE_RATE * MIN_FRAME_MS) / 1000,
);
const WORKLET_MODULE_PATH = "pcm-capture-worklet.js";

// Virtual devices that hand the computer's own sound to apps as if it were a microphone.
const AUDIO_DRIVER = /blackhole|soundflower|loopback audio/i;

export async function findAudioDriver(mediaDevices = navigator.mediaDevices) {
  const devices = await mediaDevices.enumerateDevices();
  return (
    devices.find(
      ({ kind, deviceId, label }) =>
        kind === "audioinput" &&
        !["default", "communications"].includes(deviceId) &&
        AUDIO_DRIVER.test(label),
    ) || null
  );
}

// The driver only hears what the Mac plays into it: through the combined output, or one made by hand.
// With the sound going anywhere else it records pure silence, without any error.
const ROUTED_OUTPUT = /interviewnote|multi-output|aggregate|blackhole/i;

export async function isSoundRouted(mediaDevices = navigator.mediaDevices) {
  const devices = await mediaDevices.enumerateDevices();
  const output = devices.find(
    ({ kind, deviceId }) => kind === "audiooutput" && deviceId === "default",
  );
  return !output?.label || ROUTED_OUTPUT.test(output.label);
}

export function getAudioDriverStream(
  { deviceId },
  mediaDevices = navigator.mediaDevices,
) {
  return mediaDevices.getUserMedia({
    // Already clean sound: the filters meant for microphones would only damage it.
    audio: {
      deviceId: { exact: deviceId },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
}

export function createAudioPipeline({ sendAudioChunk, addMonitorLog }) {
  const workletLoadedContexts = new WeakSet();
  const sourceSampleQueues = {
    mic: { chunks: [], length: 0 },
    system: { chunks: [], length: 0 },
  };
  const audioChunkCounters = { mic: 0, system: 0 };
  let echoGate = null; // on only while the host is heard through the audio driver

  function convertToPCM16(float32Data) {
    const int16Data = new Int16Array(float32Data.length);
    for (let index = 0; index < float32Data.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, float32Data[index]));
      int16Data[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    return int16Data;
  }

  function downsampleFloat32Buffer(
    input,
    inputSampleRate,
    outputSampleRate = TARGET_SAMPLE_RATE,
  ) {
    if (inputSampleRate <= 0 || outputSampleRate <= 0 || input.length === 0) {
      return input;
    }

    if (inputSampleRate === outputSampleRate) {
      return input;
    }

    const sampleRateRatio = inputSampleRate / outputSampleRate;
    const newLength = Math.max(1, Math.round(input.length / sampleRateRatio));
    const result = new Float32Array(newLength);
    let offsetResult = 0;
    let offsetInput = 0;

    while (offsetResult < result.length) {
      const nextOffsetInput = Math.min(
        input.length,
        Math.round((offsetResult + 1) * sampleRateRatio),
      );
      let accum = 0;
      let count = 0;

      for (let index = offsetInput; index < nextOffsetInput; index += 1) {
        accum += input[index];
        count += 1;
      }

      result[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult += 1;
      offsetInput = nextOffsetInput;
    }

    return result;
  }

  async function ensureWorkletModule(context) {
    if (workletLoadedContexts.has(context)) {
      return;
    }

    await context.audioWorklet.addModule(WORKLET_MODULE_PATH);
    workletLoadedContexts.add(context);
  }

  function isLikelyCameraTrack(trackLabel) {
    const label = String(trackLabel || "").toLowerCase();
    return label.includes("camera") || label.includes("webcam");
  }

  async function getSystemAudioStream() {
    // Preferred: main process answers with loopback audio (see window.js).
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: true,
      });
      if (stream.getAudioTracks().length > 0) {
        return stream;
      }
      stream.getTracks().forEach((track) => track.stop());
    } catch (_displayMediaError) {
      addMonitorLog(
        "info",
        "display-media-fallback",
        "getDisplayMedia unavailable; trying legacy desktop capture",
        "system",
      );
    }

    const [source] = (await window.electronAPI.getDesktopSources()) || [];
    if (!source) {
      throw new Error(
        "Computer audio is not available. On a Mac, allow InterviewNote in System Settings > Privacy & Security > Screen & System Audio Recording, then reopen it.",
      );
    }
    const sourceId = source.id;
    const mandatoryConstraints = {
      audio: {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: sourceId,
        },
      },
      video: {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: sourceId,
        },
      },
    };

    const flatConstraints = {
      audio: { chromeMediaSource: "desktop", chromeMediaSourceId: sourceId },
      video: { chromeMediaSource: "desktop", chromeMediaSourceId: sourceId },
    };

    try {
      return await navigator.mediaDevices.getUserMedia(mandatoryConstraints);
    } catch (_mandatoryError) {
      addMonitorLog(
        "info",
        "desktop-constraints-fallback",
        "Mandatory desktop constraints failed; trying flat syntax",
        "system",
      );
      return navigator.mediaDevices.getUserMedia(flatConstraints);
    }
  }

  function resetSourceSampleQueue(source) {
    const resolvedSource = normalizeSource(source);
    if (resolvedSource === "mic") {
      echoGate?.reset();
    } else if (echoGate) {
      // Without the host there is no echo to judge by. The mic may still be on: send what was held.
      const held = echoGate.flush();
      echoGate = null;
      held.forEach((frame) => deliverFrame("mic", frame));
    }
    sourceSampleQueues[resolvedSource] = { chunks: [], length: 0 };
  }

  function appendSourceSamples(source, samples) {
    if (!samples || samples.length === 0) {
      return;
    }

    const resolvedSource = normalizeSource(source);
    sourceSampleQueues[resolvedSource].chunks.push(samples);
    sourceSampleQueues[resolvedSource].length += samples.length;
  }

  function pullSourceSamples(source, count) {
    const resolvedSource = normalizeSource(source);
    const queue = sourceSampleQueues[resolvedSource];
    const output = new Float32Array(count);
    let written = 0;

    while (written < count && queue.chunks.length > 0) {
      const first = queue.chunks[0];
      const take = Math.min(first.length, count - written);
      output.set(first.subarray(0, take), written);
      written += take;

      if (take === first.length) {
        queue.chunks.shift();
      } else {
        queue.chunks[0] = first.subarray(take);
      }

      queue.length -= take;
    }

    if (written === count) {
      return output;
    }

    return output.subarray(0, written);
  }

  function sendPcmFrame(source, floatSamples) {
    if (!floatSamples || floatSamples.length < MIN_FRAME_SAMPLES) {
      return;
    }

    const resolvedSource = normalizeSource(source);
    if (echoGate && resolvedSource === "mic") {
      echoGate.filter(floatSamples).forEach((frame) => deliverFrame("mic", frame));
      return;
    }
    echoGate?.hear(floatSamples);
    deliverFrame(resolvedSource, floatSamples);
  }

  function deliverFrame(resolvedSource, floatSamples) {
    const pcm = convertToPCM16(floatSamples);
    sendAudioChunk(resolvedSource, pcm.buffer);
    audioChunkCounters[resolvedSource] += 1;

    if (audioChunkCounters[resolvedSource] % 50 === 0) {
      addMonitorLog(
        "info",
        "chunk-heartbeat",
        `Chunks sent: ${audioChunkCounters[resolvedSource]}`,
        resolvedSource,
        {
          chunks: audioChunkCounters[resolvedSource],
          frameSamples: floatSamples.length,
        },
      );
    }
  }

  function drainSourceSampleQueue(source, { flushPartial = false } = {}) {
    const resolvedSource = normalizeSource(source);
    const queue = sourceSampleQueues[resolvedSource];

    while (queue.length >= TARGET_FRAME_SAMPLES) {
      const frame = pullSourceSamples(resolvedSource, TARGET_FRAME_SAMPLES);
      sendPcmFrame(resolvedSource, frame);
    }

    if (flushPartial && queue.length >= MIN_FRAME_SAMPLES) {
      const tailFrame = pullSourceSamples(resolvedSource, queue.length);
      sendPcmFrame(resolvedSource, tailFrame);
    }

    if (flushPartial && resolvedSource === "mic") {
      echoGate?.flush().forEach((frame) => deliverFrame("mic", frame));
    }
  }

  function pushSamples(source, samples) {
    appendSourceSamples(source, samples);
    drainSourceSampleQueue(source);
  }

  function startEchoGate() {
    echoGate = createEchoGate();
  }

  async function buildAudioProcessor(context, stream, source, activeCheck) {
    await ensureWorkletModule(context);

    const src = context.createMediaStreamSource(stream);

    // Audio Restoration Node 1: High-pass biquad filter (80Hz cut-off) to strip mechanical rumble, AC hum, and sub-bass vibration
    const highPassFilter = context.createBiquadFilter();
    highPassFilter.type = "highpass";
    highPassFilter.frequency.value = 80;
    highPassFilter.Q.value = 0.707;

    // Audio Restoration Node 2: Dynamic Compressor Node to normalize quiet remote audio and prevent clipping
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -24; // dB
    compressor.knee.value = 12; // dB
    compressor.ratio.value = 4; // 4:1 compression
    compressor.attack.value = 0.003; // 3ms
    compressor.release.value = 0.25; // 250ms

    const node = new AudioWorkletNode(context, "pcm-capture-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });

    const silentGain = context.createGain();
    silentGain.gain.value = 0;

    node.port.onmessage = (event) => {
      if (!activeCheck()) {
        return;
      }

      try {
        const chunk =
          event.data instanceof Float32Array
            ? event.data
            : new Float32Array(event.data || []);
        const normalizedChunk = downsampleFloat32Buffer(
          chunk,
          context.sampleRate,
          TARGET_SAMPLE_RATE,
        );
        pushSamples(source, normalizedChunk);
      } catch (error) {
        addMonitorLog(
          "error",
          "audio-process-failed",
          error.message || "Audio processing failed",
          source,
        );
      }
    };

    // Filter Graph: Source -> HighPassFilter -> DynamicsCompressor -> AudioWorklet -> SilentGain -> Destination
    src.connect(highPassFilter);
    highPassFilter.connect(compressor);
    compressor.connect(node);
    node.connect(silentGain);
    silentGain.connect(context.destination);

    return {
      disconnect: () => {
        try {
          node.port.onmessage = null;
        } catch (_) {
          // no-op
        }
        try {
          src.disconnect();
          highPassFilter.disconnect();
          compressor.disconnect();
          node.disconnect();
          silentGain.disconnect();
        } catch (_) {
          // no-op
        }
      },
    };
  }

  function stopAudioResources(context, stream, processor) {
    try {
      processor?.disconnect();
    } catch (_) {
      // no-op
    }

    try {
      context?.close();
    } catch (_) {
      // no-op
    }

    stream?.getTracks().forEach((track) => track.stop());
  }

  function resetChunkCounter(source) {
    audioChunkCounters[normalizeSource(source)] = 0;
  }

  return {
    buildAudioProcessor,
    drainSourceSampleQueue,
    findAudioDriver,
    getAudioDriverStream,
    getSystemAudioStream,
    isLikelyCameraTrack,
    isSoundRouted,
    pushSamples,
    startEchoGate,
    resetChunkCounter,
    resetSourceSampleQueue,
    stopAudioResources,
  };
}
