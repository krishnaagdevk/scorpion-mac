// Backup speech-to-text through a cloud API, used when Chrome speech cannot work.
// Same interface as chrome-speech-stt.js; audio is 16 kHz mono 16-bit PCM.
const { validateBaseUrl } = require("../ai/url-policy");

const SAMPLE_RATE = 16000;
const MAX_BACKLOG_CHUNKS = 200; // about 20 s, kept while the connection opens
const DRAIN_MS = 2500; // how long the last words may still arrive after Stop

// Batch (OpenAI-style) tuning. A quiet mic needs a lower threshold.
const VOICE_RMS = 350;
const SILENCE_BYTES = SAMPLE_RATE * 2 * 0.7; // a 0.7 s pause ends the sentence
const MAX_SEGMENT_BYTES = SAMPLE_RATE * 2 * 12;
const MIN_VOICED_BYTES = SAMPLE_RATE * 2 * 0.3;

const json = JSON.stringify;

// "hi-IN" -> "hi". Deepgram knows the English and Portuguese regions; the others take two letters.
// AssemblyAI and Gladia find out the language themselves.
const shortLanguage = (language) => language.split("-")[0];
const deepgramLanguage = (language) => (/^(en|pt)-/.test(language) ? language : shortLanguage(language));

// Each streaming provider: where to connect and how to read its messages.
// parse() returns {text, final}, {error}, {ready: true} or nothing.
const PROVIDERS = {
  assemblyai: {
    baseUrl: "wss://streaming.assemblyai.com/v3/ws",
    model: "assemblyai-stt-3-7-realtime",
    minChunkBytes: 1600, // shorter than 50 ms is rejected
    connect: ({ url, key, model }) => ({
      url: `${url}?${new URLSearchParams({ speech_model: model, encoding: "pcm_s16le", sample_rate: SAMPLE_RATE })}`,
      headers: { Authorization: key },
    }),
    parse(msg) {
      if (msg.error) return { error: msg.error };
      if (msg.type === "Begin") return { ready: true };
      if (msg.type !== "Turn" || !msg.transcript) return null;
      // Older models send each turn twice: raw, then punctuated. Only the second is final.
      return { text: msg.transcript, final: Boolean(msg.end_of_turn) && msg.turn_is_formatted !== false };
    },
    stop: () => json({ type: "Terminate" }),
  },

  deepgram: {
    baseUrl: "wss://api.deepgram.com/v1/listen",
    model: "nova-3",
    connect: ({ url, key, model, language }) => ({
      url: `${url}?${new URLSearchParams({
        model,
        language: deepgramLanguage(language),
        encoding: "linear16",
        sample_rate: SAMPLE_RATE,
        channels: 1,
        interim_results: true,
        smart_format: true,
        endpointing: 300,
      })}`,
      headers: { Authorization: `Token ${key}` },
      readyOnOpen: true,
    }),
    parse(msg) {
      if (msg.type === "Error") return { error: msg.description || "Deepgram error" };
      if (msg.type !== "Results") return null;
      const text = msg.channel?.alternatives?.[0]?.transcript;
      return text ? { text, final: Boolean(msg.is_final) } : null;
    },
    stop: () => json({ type: "CloseStream" }),
  },

  gladia: {
    baseUrl: "https://api.gladia.io/v2/live",
    model: "solaria-1",
    // Gladia hands out a one-time WebSocket address first.
    async connect({ url, key, model, fetch }) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "x-gladia-key": key, "Content-Type": "application/json" },
        body: json({
          encoding: "wav/pcm",
          sample_rate: SAMPLE_RATE,
          bit_depth: 16,
          channels: 1,
          model,
          messages_config: { receive_partial_transcripts: true },
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { url: (await res.json()).url, headers: {}, readyOnOpen: true };
    },
    parse(msg) {
      if (msg.type !== "transcript") return null;
      const text = msg.data?.utterance?.text;
      return text ? { text, final: Boolean(msg.data.is_final) } : null;
    },
    stop: () => json({ type: "stop_recording" }),
  },

  speechmatics: {
    baseUrl: "wss://eu.rt.speechmatics.com/v2",
    model: "standard",
    connect: ({ url, key, model, language }) => ({
      url,
      headers: { Authorization: `Bearer ${key}` },
      hello: json({
        message: "StartRecognition",
        audio_format: { type: "raw", encoding: "pcm_s16le", sample_rate: SAMPLE_RATE },
        transcription_config: { language: shortLanguage(language), model, enable_partials: true, max_delay: 2 },
      }),
    }),
    parse(msg) {
      if (msg.message === "Error") return { error: msg.reason || msg.type };
      if (msg.message === "RecognitionStarted") return { ready: true };
      const final = msg.message === "AddTranscript";
      if (!final && msg.message !== "AddPartialTranscript") return null;
      const text = msg.metadata?.transcript;
      return text ? { text, final } : null;
    },
    stop: (sentChunks) => json({ message: "EndOfStream", last_seq_no: sentChunks }),
  },

  // Groq, OpenAI or any server with POST {base}/audio/transcriptions. One request per sentence.
  openai: {
    baseUrl: "https://api.groq.com/openai/v1",
    model: "whisper-large-v3-turbo",
    batch: true,
  },
};

function resolveEndpoint(provider, baseUrl) {
  const preset = PROVIDERS[provider];
  const raw = String(baseUrl || "").trim() || preset.baseUrl;
  // The URL policy speaks http(s); ws(s) follows the same rules.
  const checked = validateBaseUrl(raw.replace(/^ws/i, "http"), "Speech base URL");
  const wantsSocket = preset.baseUrl.startsWith("ws");
  return wantsSocket ? checked.replace(/^http/, "ws") : checked;
}

function toWav(pcm) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function rms(pcm) {
  const count = Math.floor(pcm.length / 2);
  let sum = 0;
  for (let i = 0; i < count; i += 1) sum += pcm.readInt16LE(i * 2) ** 2;
  return count ? Math.sqrt(sum / count) : 0;
}

function toBuffer(samples) {
  if (Buffer.isBuffer(samples)) return samples;
  if (ArrayBuffer.isView(samples)) {
    return Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  }
  return Buffer.from(samples);
}

function createStreamSession({ preset, config, callbacks, WebSocket, fetch, isCurrent }) {
  let socket = null;
  let open = false; // true once the provider accepts audio
  let stopped = false;
  let sent = 0;
  const backlog = [];

  const fail = (message) => {
    if (stopped || !isCurrent()) return;
    stopped = true;
    socket?.terminate?.();
    callbacks.onError?.(`Backup speech service: ${message}`);
  };

  const send = (chunk) => {
    socket.send(chunk);
    sent += 1;
  };

  const ready = () => {
    if (open || stopped) return;
    open = true;
    for (const chunk of backlog.splice(0)) send(chunk);
    callbacks.onReady?.();
  };

  (async () => {
    const target = await preset.connect({ ...config, fetch });
    if (stopped) return;
    socket = new WebSocket(target.url, { headers: target.headers });
    socket.on("open", () => {
      if (stopped) return socket.close();
      if (target.hello) socket.send(target.hello);
      if (target.readyOnOpen) ready();
    });
    socket.on("message", (raw, isBinary) => {
      if (isBinary) return;
      let result;
      try {
        result = preset.parse(JSON.parse(raw.toString("utf8")));
      } catch (_) {
        return;
      }
      if (!result) return;
      if (result.error) fail(result.error);
      else if (result.ready) ready();
      else if (result.final) callbacks.onFinal?.(result.text.trim());
      else if (!stopped) callbacks.onPartial?.(result.text.trim());
    });
    socket.on("error", (error) => fail(error.message));
    socket.on("close", (code) => fail(`connection closed (${code})`));
  })().catch((error) => fail(error.message));

  return {
    feed(chunk) {
      if (stopped || chunk.length < (preset.minChunkBytes || 2)) return;
      if (open && socket.readyState === 1) return send(chunk);
      backlog.push(chunk);
      if (backlog.length > MAX_BACKLOG_CHUNKS) backlog.shift();
    },
    stop() {
      stopped = true;
      if (!socket) return;
      if (socket.readyState !== 1) return socket.terminate?.();
      socket.send(preset.stop(sent));
      setTimeout(() => socket.close(), DRAIN_MS).unref();
    },
  };
}

function createBatchSession({ config, callbacks, fetch, isCurrent }) {
  let chunks = [];
  let size = 0;
  let voiced = 0;
  let silence = 0;
  let failures = 0;
  let stopped = false;
  let queue = Promise.resolve(); // keeps sentences in the order they were spoken

  const reset = () => {
    chunks = [];
    size = voiced = silence = 0;
  };

  async function transcribe(pcm) {
    const form = new FormData();
    form.append("file", new Blob([toWav(pcm)], { type: "audio/wav" }), "speech.wav");
    form.append("model", config.model);
    form.append("language", shortLanguage(config.language));
    const res = await fetch(`${config.url}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.key}` },
      body: form,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const error = new Error(`HTTP ${res.status}`);
      error.fatal = [401, 403, 404].includes(res.status);
      throw error;
    }
    return String((await res.json()).text || "").trim();
  }

  function flush() {
    const pcm = voiced >= MIN_VOICED_BYTES ? Buffer.concat(chunks) : null;
    reset();
    if (!pcm) return;
    queue = queue.then(async () => {
      try {
        const text = await transcribe(pcm);
        failures = 0;
        if (text) callbacks.onFinal?.(text);
      } catch (error) {
        failures += 1;
        // One dropped request is not worth switching the source off.
        if ((error.fatal || failures >= 3) && !stopped && isCurrent()) {
          stopped = true;
          callbacks.onError?.(`Backup speech service: ${error.message}`);
        }
      }
    });
  }

  // Asynchronous so the caller sees the source as started first.
  queueMicrotask(() => !stopped && callbacks.onReady?.());

  return {
    feed(chunk) {
      if (stopped || chunk.length < 2) return;
      const loud = rms(chunk) >= VOICE_RMS;
      if (!loud && !voiced) {
        // Keep a little lead-in so the first word is not clipped.
        chunks = chunks.slice(-2);
        chunks.push(chunk);
        size = chunks.reduce((n, c) => n + c.length, 0);
        return;
      }
      chunks.push(chunk);
      size += chunk.length;
      if (loud) {
        voiced += chunk.length;
        silence = 0;
      } else {
        silence += chunk.length;
      }
      if (silence >= SILENCE_BYTES || size >= MAX_SEGMENT_BYTES) flush();
    },
    stop() {
      flush();
      stopped = true;
    },
  };
}

// getConfig() returns {provider, apiKey, baseUrl, model, language}; it is read on every start,
// so a change in Settings applies without a restart.
function createCloudStt({ WebSocket, getConfig, fetch = globalThis.fetch }) {
  const sessions = new Map(); // source -> session

  const current = () => {
    const { provider, apiKey, baseUrl, model, language = "en-IN" } = getConfig() || {};
    const preset = PROVIDERS[provider];
    const key = String(apiKey || "").trim();
    return preset && key
      ? { preset, provider, key, baseUrl, language, model: String(model || "").trim() || preset.model }
      : null;
  };

  function stop(source) {
    for (const name of source ? [source] : [...sessions.keys()]) {
      const session = sessions.get(name);
      sessions.delete(name);
      session?.stop();
    }
  }

  return {
    isSupported: () => Boolean(current()),
    isActive: (source) => (source ? sessions.has(source) : sessions.size > 0),
    start(source, callbacks = {}) {
      stop(source);
      const config = current();
      if (!config) return callbacks.onError?.("Backup speech service is not set up.");
      try {
        config.url = resolveEndpoint(config.provider, config.baseUrl);
      } catch (error) {
        return callbacks.onError?.(error.message);
      }
      let session = null;
      const create = config.preset.batch ? createBatchSession : createStreamSession;
      session = create({
        preset: config.preset,
        config,
        callbacks,
        WebSocket,
        fetch,
        // A session that was stopped or replaced must not report errors.
        isCurrent: () => sessions.get(source) === session,
      });
      sessions.set(source, session);
    },
    feed(source, samples) {
      if (samples) sessions.get(source)?.feed(toBuffer(samples));
    },
    stop,
    dispose: () => stop(),
  };
}

module.exports = { createCloudStt, PROVIDERS, resolveEndpoint };
