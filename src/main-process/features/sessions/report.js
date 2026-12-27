"use strict";

// Speaking numbers for one session, worked out on this computer from the transcript. No AI.

const FILLERS = ["um", "uh", "you know", "i mean", "basically", "actually", "literally", "sort of", "kind of"];

const countWords = (text) => (String(text).match(/[\p{L}\p{N}'’]+/gu) || []).length;

function countFillers(text) {
  const counts = {};
  for (const filler of FILLERS) {
    const found = String(text).toLowerCase().match(new RegExp(`\\b${filler}\\b`, "g"));
    if (found) counts[filler] = found.length;
  }
  return counts;
}

function buildReport({ startedAt, endedAt, transcript = [], qa = [] }) {
  const mine = transcript.filter((line) => line.source === "mic");
  const theirs = transcript.filter((line) => line.source === "system");
  const words = (lines) => lines.reduce((sum, line) => sum + countWords(line.text), 0);
  const myWords = words(mine);
  const theirWords = words(theirs);

  // Lines whose start was not heard have no length and are left out of the pace.
  const timed = mine.filter((line) => line.ms > 0);
  const myMinutes = timed.reduce((sum, line) => sum + line.ms, 0) / 60000;

  let longestPauseMs = 0;
  let lastEnd = null;
  for (const line of [...transcript].sort((a, b) => a.at - b.at)) {
    const begin = line.at - (line.ms || 0);
    if (lastEnd !== null) longestPauseMs = Math.max(longestPauseMs, begin - lastEnd);
    lastEnd = Math.max(lastEnd ?? 0, line.at);
  }

  const answered = qa.filter((item) => item.totalMs > 0);
  return {
    durationMs: Math.max(0, (endedAt || startedAt) - startedAt),
    myWords,
    theirWords,
    talkShare: myWords + theirWords ? Math.round((100 * myWords) / (myWords + theirWords)) : null,
    wordsPerMinute: myMinutes >= 0.25 ? Math.round(words(timed) / myMinutes) : null,
    longestPauseMs,
    fillers: countFillers(mine.map((line) => line.text).join("\n")),
    questions: qa.length,
    averageAnswerMs: answered.length
      ? Math.round(answered.reduce((sum, item) => sum + item.totalMs, 0) / answered.length)
      : null,
  };
}

module.exports = { buildReport, countFillers, countWords };
