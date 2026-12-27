// Keeps the host out of the mic's transcript when the sound plays on speakers. On the audio driver
// path the app has an exact copy of what the speakers play, so mic audio that is no louder than the
// echo of that copy is replaced by silence. The echo's strength is learned, because it changes with
// the volume, and headphones have none.
const HELD_FRAMES = 2; // each mic frame waits 200 ms, so the host audio it echoes has arrived
const REFERENCE_FRAMES = 6; // how much host audio a mic frame can be an echo of
const HOST_SILENT = 0.005;
const HISTORY_FRAMES = 100;
const MIN_HISTORY = 10;
const FIRST_GUESS = 0.2; // echo / host, until enough has been heard
const MAX_ECHO = 0.3; // so that a talkative user cannot raise the bar above their own voice
const MARGIN = 2.5; // the user must be this much louder than the usual echo (8 dB)

function level(samples) {
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    sum += samples[index] * samples[index];
  }
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

export function createEchoGate() {
  const reference = [];
  const history = [];
  let held = [];

  function usualEcho() {
    if (history.length < MIN_HISTORY) return FIRST_GUESS;
    const sorted = [...history].sort((a, b) => a - b);
    return Math.min(MAX_ECHO, sorted[Math.floor(sorted.length / 2)]);
  }

  function judge(samples) {
    const host = Math.max(0, ...reference);
    if (host < HOST_SILENT) return samples;
    const ratio = level(samples) / host;
    history.push(ratio);
    if (history.length > HISTORY_FRAMES) history.shift();
    return ratio > usualEcho() * MARGIN ? samples : new Float32Array(samples.length);
  }

  return {
    hear(samples) {
      reference.push(level(samples));
      if (reference.length > REFERENCE_FRAMES) reference.shift();
    },
    filter(samples) {
      held.push(samples);
      return held.length > HELD_FRAMES ? [judge(held.shift())] : [];
    },
    flush() {
      return held.splice(0).map(judge);
    },
    reset() {
      held = [];
    },
  };
}
