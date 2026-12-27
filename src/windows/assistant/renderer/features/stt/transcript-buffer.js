import { normalizeSource } from "./source-state.js";

function normalizeTranscriptForMerge(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mergeTranscriptText(existingText, incomingText) {
  const current = String(existingText || "").trim();
  const incoming = String(incomingText || "").trim();

  if (!current) return incoming;
  if (!incoming) return current;

  const currentNorm = normalizeTranscriptForMerge(current);
  const incomingNorm = normalizeTranscriptForMerge(incoming);

  if (!incomingNorm) return current;
  if (!currentNorm) return incoming;

  if (currentNorm === incomingNorm) {
    return incoming.length >= current.length ? incoming : current;
  }

  // A repeat of earlier words is matched whole and only from three words up, so a short reply such as
  // "no" is not swallowed by "I know".
  const repeats = (longer, shorter) =>
    shorter.split(" ").length >= 3 && ` ${longer} `.includes(` ${shorter} `);

  if (repeats(incomingNorm, currentNorm)) {
    return incoming;
  }

  if (repeats(currentNorm, incomingNorm)) {
    return current;
  }

  const currentWords = current.split(/\s+/);
  const incomingWords = incoming.split(/\s+/);
  const maxOverlap = Math.min(12, currentWords.length, incomingWords.length);
  let overlap = 0;

  for (let size = maxOverlap; size > 0; size -= 1) {
    const currentTail = currentWords.slice(-size).join(" ").toLowerCase();
    const incomingHead = incomingWords.slice(0, size).join(" ").toLowerCase();
    if (currentTail === incomingHead) {
      overlap = size;
      break;
    }
  }

  if (overlap > 0) {
    const remainder = incomingWords.slice(overlap).join(" ");
    if (!remainder) return current;
    return `${current} ${remainder}`.replace(/\s+/g, " ").trim();
  }

  return `${current} ${incoming}`.replace(/\s+/g, " ").trim();
}

// The speech service has already waited for the speaker to pause before it sends a final, so only a
// short extra wait is needed; heard() extends it when they carry on talking.
const SENTENCE_END_MS = 300;
const NO_PUNCTUATION_MS = 600; // Chrome never sends punctuation, so this is the usual wait
const UNFORMATTED_MS = 1200; // the punctuated version of the same turn normally arrives well before this

export function createTranscriptBufferManager({
  onFlush,
  onBuffer,
  mergeWindowMs = 2400,
}) {
  const buffers = {
    mic: { text: "", segments: 0, timer: null, rawFlushed: "" },
    system: { text: "", segments: 0, timer: null, rawFlushed: "" },
  };

  function clearFinalTranscriptTimer(source) {
    const resolvedSource = normalizeSource(source);
    const timer = buffers[resolvedSource].timer;

    if (timer) {
      clearTimeout(timer);
      buffers[resolvedSource].timer = null;
    }
  }

  function resetFinalTranscriptBuffer(source) {
    const resolvedSource = normalizeSource(source);
    clearFinalTranscriptTimer(resolvedSource);
    buffers[resolvedSource].text = "";
    buffers[resolvedSource].segments = 0;
    buffers[resolvedSource].rawFlushed = "";
  }

  function flushFinalTranscript(source, reason = "pause-timeout") {
    const resolvedSource = normalizeSource(source);
    const buffer = buffers[resolvedSource];
    const text = String(buffer.text || "").trim();
    const segments = buffer.segments;

    clearFinalTranscriptTimer(resolvedSource);
    buffer.text = "";
    buffer.segments = 0;

    if (!text) {
      return;
    }

    buffer.rawFlushed = buffer.raw ? normalizeTranscriptForMerge(text) : "";
    onFlush({ source: resolvedSource, text, reason, segments });
  }

  function schedule(source, ms) {
    clearFinalTranscriptTimer(source);
    buffers[source].timer = setTimeout(
      () => flushFinalTranscript(source, "pause-timeout"),
      ms,
    );
  }

  // Live words arrived: if a finished sentence is waiting, the speaker is still going, so hold it.
  function heard(source) {
    const resolvedSource = normalizeSource(source);
    if (buffers[resolvedSource].timer) schedule(resolvedSource, mergeWindowMs);
  }

  const pendingText = (source) => buffers[normalizeSource(source)].text;

  function queueFinalTranscript(source, text, { formatted = true } = {}) {
    const resolvedSource = normalizeSource(source);
    const buffer = buffers[resolvedSource];

    // Late punctuated copy of a turn that was already sent.
    const isLateCopy =
      formatted &&
      buffer.rawFlushed &&
      buffer.rawFlushed === normalizeTranscriptForMerge(text);
    buffer.rawFlushed = "";
    if (isLateCopy) return;

    buffer.text = mergeTranscriptText(buffer.text, text);
    buffer.segments += 1;

    if (typeof onBuffer === "function") {
      onBuffer({
        source: resolvedSource,
        text: buffer.text,
        segments: buffer.segments,
      });
    }

    buffer.raw = !formatted;
    const sentenceEnded = /[.?!।]$/.test(buffer.text.trim());
    schedule(
      resolvedSource,
      !formatted
        ? UNFORMATTED_MS
        : sentenceEnded
          ? SENTENCE_END_MS
          : NO_PUNCTUATION_MS,
    );
  }

  function flushAllFinalTranscripts(reason = "flush-all") {
    flushFinalTranscript("mic", reason);
    flushFinalTranscript("system", reason);
  }

  return {
    flushAllFinalTranscripts,
    flushFinalTranscript,
    heard,
    pendingText,
    queueFinalTranscript,
    resetFinalTranscriptBuffer,
  };
}
