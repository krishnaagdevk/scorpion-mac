"use strict";

const { parseAnswers } = require("./profile-entries");

// The user's own questions with answers they know are right ("Q: ... A: ..." text from Settings).
// They go into the prompt, and the model decides whether the question asked means the same.

// Fast prompts keep the last 8000 characters of the context; this leaves half for the conversation.
const MAX_CHARS = 4000;

const parseSavedAnswers = (text) =>
  parseAnswers(text)
    .filter((entry) => entry.title && entry.text)
    .map((entry) => ({ question: entry.title, answer: entry.text }));

const words = (text) =>
  new Set(
    (String(text).toLowerCase().match(/[\p{L}\p{N}+#]+/gu) || []).filter(
      (word) => word.length > 2 || /[+#\d]/.test(word),
    ),
  );

// A short list is sent whole, so the model can also match a question asked in other words.
// ponytail: longer lists are narrowed by shared words; use embeddings if rephrased questions get missed.
function selectSavedAnswers(text, asked) {
  const pairs = parseSavedAnswers(text);
  const format = (p) => `Q: ${p.question}\nA: ${p.answer}`;
  const askedWords = words(asked);
  const ranked = pairs
    .map((pair) => {
      const own = [...words(pair.question)];
      const shared = own.filter((word) => askedWords.has(word)).length;
      return { text: format(pair), score: shared / (own.length || 1) };
    })
    .sort((a, b) => b.score - a.score);

  const fits = ranked.reduce((sum, p) => sum + p.text.length, 0) <= MAX_CHARS;
  const selected = [];
  let room = MAX_CHARS;
  for (const { text: entry, score } of ranked) {
    if (!fits && score === 0) break;
    if (entry.length > room && selected.length) continue;
    selected.push(entry.slice(0, room));
    room -= entry.length;
  }
  return selected.reverse(); // best match last: that end is never trimmed
}

function buildSavedAnswersBlock(text, asked) {
  const selected = selectSavedAnswers(text, asked);
  if (!selected.length) return "";
  return `=== VERIFIED ANSWERS (saved by the user, known to be correct) ===
If the newest question asks the same thing as one of these, even in other words, answer with that saved answer. Keep its facts, numbers, names, option and code exactly, also where you would answer differently, and only arrange it in the required format. If none of them fits the question, ignore them. Never mention that an answer was saved.

${selected.join("\n\n")}`;
}

const FILLER = new Set(["the", "you", "your", "our", "what", "are", "does", "for", "can", "could", "would", "will", "please", "tell", "okay", "and"]);
const contentWords = (text) => new Set([...words(text)].filter((word) => !FILLER.has(word)));

// The saved answer to use as it is, without asking an AI: only when nearly every word of the question is
// the same. Anything looser goes to the model, which also gets the saved answers.
function findSavedAnswer(text, asked) {
  const askedWords = contentWords(asked);
  if (askedWords.size < 2) return null;
  for (const pair of parseSavedAnswers(text)) {
    const own = contentWords(pair.question);
    const shared = [...own].filter((word) => askedWords.has(word)).length;
    if (own.size >= 2 && shared / (own.size + askedWords.size - shared) >= 0.85) return pair.answer;
  }
  return null;
}

module.exports = { findSavedAnswer, buildSavedAnswersBlock, parseSavedAnswers, words };
