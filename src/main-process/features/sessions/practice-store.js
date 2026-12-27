"use strict";

// The question bank with spaced repetition (Leitner boxes), kept in one encrypted file.
const fs = require("fs");
const { readEncrypted, writeEncrypted } = require("../../../services/state/encrypted-file");

const DAY = 24 * 60 * 60 * 1000;
const BOX_DAYS = [0, 1, 3, 7, 14, 30];
const STEPS = { again: -Infinity, hard: 0, good: 1, easy: 2 };
const MAX_CARDS = 500;

const STARTERS = [
  "Tell me about yourself.",
  "Why do you want to work here?",
  "Describe a conflict with a colleague and how you handled it.",
  "Tell me about a project that failed. What did you learn?",
  "How would you find the first non-repeating character in a string?",
  "What happens when you type a URL into the browser?",
  "Design a URL shortener.",
  "When would you choose a SQL database over a NoSQL one?",
];

const STOP = new Set("that this with from your have they them then than were will would could should into about which their there these those when what while also been because more some such only very just over each most other between using used does".split(" "));

const keyWords = (text) => [
  ...new Set(
    (String(text).replace(/\n+---\n\*Model:[^\n]*\*\s*$/, "").toLowerCase().match(/[\p{L}\p{N}+#]{4,}/gu) || []).filter((w) => !STOP.has(w)),
  ),
];

// Which of the ideal answer's key words were said. Word endings are ignored: "caches" covers "caching".
function compareAnswers(mine, ideal) {
  const stem = (word) => word.replace(/(?:ing|ed|es|s|e)$/, "");
  const said = new Set(keyWords(mine).map(stem));
  const wanted = keyWords(ideal).slice(0, 40);
  const covered = wanted.filter((word) => said.has(stem(word)));
  return {
    covered,
    missed: wanted.filter((word) => !said.has(stem(word))),
    percent: wanted.length ? Math.round((100 * covered.length) / wanted.length) : null,
  };
}

function createPracticeStore({ file, safeStorage, now = Date.now }) {
  let cards = null;

  function load() {
    if (cards) return cards;
    if (!fs.existsSync(file)) {
      cards = STARTERS.map((question, i) => ({ id: `starter${i}`, question, ideal: "", box: 0, dueAt: 0 }));
      return cards;
    }
    const saved = readEncrypted(file, safeStorage); // unreadable: throws, so the file is never overwritten
    cards = Array.isArray(saved) ? saved : [];
    return cards;
  }
  const save = () => writeEncrypted(file, cards, safeStorage);
  const find = (id) => {
    const card = load().find((c) => c.id === id);
    if (!card) throw new Error("This question is no longer in the list.");
    return card;
  };
  const clip = (text, max) => String(text ?? "").trim().slice(0, max);

  return {
    list: () => load().slice().sort((a, b) => a.dueAt - b.dueAt).map((c) => ({ ...c, due: c.dueAt <= now() })),
    add({ question, ideal }) {
      const text = clip(question, 1000);
      if (!text) throw new Error("Write a question first.");
      const same = load().find((c) => c.question.toLowerCase() === text.toLowerCase());
      if (same) {
        if (ideal) same.ideal = clip(ideal, 8000);
      } else {
        if (cards.length >= MAX_CARDS) throw new Error(`The list is full (${MAX_CARDS} questions).`);
        cards.push({ id: now().toString(36) + Math.random().toString(36).slice(2, 6), question: text, ideal: clip(ideal, 8000), box: 0, dueAt: 0 });
      }
      save();
    },
    setIdeal(id, ideal) {
      find(id).ideal = clip(ideal, 8000);
      save();
    },
    grade(id, grade) {
      if (!Object.hasOwn(STEPS, grade)) throw new Error("Unknown grade.");
      const card = find(id);
      card.box = Math.min(BOX_DAYS.length - 1, Math.max(0, card.box + STEPS[grade]));
      card.dueAt = now() + BOX_DAYS[card.box] * DAY;
      save();
      return card;
    },
    remove(id) {
      cards = load().filter((c) => c.id !== id);
      save();
    },
    wipe() {
      cards = null;
      fs.rmSync(file, { force: true });
    },
  };
}

module.exports = { createPracticeStore, compareAnswers };
