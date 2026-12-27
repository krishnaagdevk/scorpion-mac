"use strict";

const { words } = require("./saved-answers");
const { PROJECT } = require("./profile-entries");

const SKIPPED = "\n[... skipped ...]\n";
// Words of nearly every question; they say nothing about which part of a resume is meant.
const COMMON = new Set(
  "the and for are was were you your yours our can could would should will did does have has had how what when where which who why with about from into that this these those there they them then than tell give explain describe walk through some any more most time work worked working interviewer candidate host please okay yes let know think like just example".split(" "),
);
// "caching", "cached" and "cache" are one word here.
const stem = (word) => (word.length > 4 ? word.replace(/(?:ing|ed|es|s|e)$/, "") : word);
const keywords = (text) =>
  new Set([...words(text)].filter((word) => !COMMON.has(word)).map(stem));

// Pieces of whole lines, ending at a blank line where possible so a job stays with its heading.
// A project starts a new piece; `heads` has the heading for its later pieces.
function split(text) {
  const pieces = [];
  const heads = [];
  let piece = "";
  let head = "";
  const close = () => {
    if (piece) {
      pieces.push(piece);
      heads.push(PROJECT.test(piece) ? "" : head);
    }
    piece = "";
  };
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) || []) {
    if (PROJECT.test(line)) {
      close();
      head = `${line.trim().slice(0, 120)}\n`;
    }
    for (const part of line.match(/[^]{1,400}(?=\s|$)|[^]{1,400}/g)) {
      if (piece.length + part.length > 500) close();
      piece += part;
    }
    if (!line.trim() && piece.length > 200) close();
  }
  close();
  return { pieces, heads };
}

/**
 * Text that fits is returned whole. Longer text becomes its start, then the parts that share words with
 * the question, then whatever follows the start while there is room; in the original order.
 * `asked` lists what to match, best first: the next one is only used if nothing matches the one before.
 * ponytail: matches words, not meaning; use embeddings if rephrased questions miss their part.
 */
function excerptForQuestion(value, maxChars, asked = []) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length <= maxChars) return text;

  const { pieces, heads } = split(text);
  const pieceWords = pieces.map((piece, i) => keywords(heads[i] + piece));
  const count = new Map();
  for (const set of pieceWords) for (const word of set) count.set(word, (count.get(word) || 0) + 1);

  let scores = [];
  for (const question of asked) {
    const wanted = [...keywords(question)].filter((word) => count.has(word));
    if (!wanted.length) continue;
    // A word found in few parts points to them; one found everywhere hardly matters.
    scores = pieceWords.map((set) =>
      wanted.reduce((sum, word) => sum + (set.has(word) ? Math.log(1 + pieces.length / count.get(word)) : 0), 0),
    );
    break;
  }

  const chosen = new Set();
  let room = maxChars;
  const take = (index) => {
    const cost = pieces[index].length + heads[index].length + SKIPPED.length;
    if (chosen.has(index) || cost > room) return false;
    chosen.add(index);
    room -= cost;
    return true;
  };
  for (let i = 0; i < pieces.length && maxChars - room < maxChars / 4; i++) if (!take(i)) break;
  pieces
    .map((_, index) => index)
    .filter((index) => scores[index] > 0)
    .sort((a, b) => scores[b] - scores[a])
    .forEach(take);
  for (let i = 0; i < pieces.length; i++) if (!chosen.has(i) && !take(i)) break;
  if (!chosen.size) return text.slice(0, maxChars);

  let result = "";
  let previous = -1;
  for (const index of [...chosen].sort((a, b) => a - b)) {
    if (index !== previous + 1) result = result.trimEnd() + SKIPPED + heads[index];
    result += pieces[index];
    previous = index;
  }
  return result.trim();
}

module.exports = { excerptForQuestion };
