"use strict";

// The transcript and answers of this run, and the saved sessions of earlier ones. Nothing is written
// unless the user chose to keep sessions, and never what was said or answered in incognito.
const fs = require("fs");
const path = require("path");
const { readEncrypted, writeEncrypted } = require("../../../services/state/encrypted-file");
const { buildReport } = require("./report");

const DAY = 24 * 60 * 60 * 1000;
const SAVE_DELAY_MS = 5000; // also what a crash can lose
const MAX_LINES = 5000;
const ID = /^[a-z0-9]{6,20}$/;

function createSessionStore({ dir, safeStorage, getQaHistory, getRetentionDays, isIncognito = () => false, now = Date.now }) {
  const speechStart = {}; // source -> when the sentence being spoken began
  let current;
  let saveTimer = null;

  function startNew() {
    current = { id: now().toString(36), startedAt: now(), transcript: [] };
  }
  startNew();

  const fileOf = (id) => {
    if (!ID.test(String(id))) throw new Error("Unknown session.");
    return path.join(dir, `${id}.json`);
  };

  function snapshot({ forDisk = false } = {}) {
    const keep = (entry) => !forDisk || !entry.incognito;
    const transcript = current.transcript.filter(keep);
    const qa = getQaHistory()
      .filter((item) => Date.parse(item.timestamp) >= current.startedAt && keep(item))
      .map(({ id, question, identifiedQuestion, answer, source, timestamp, totalMs }) => ({
        id, question: identifiedQuestion || question, answer, source, at: Date.parse(timestamp), totalMs,
      }));
    const last = Math.max(current.startedAt, ...transcript.map((l) => l.at), ...qa.map((q) => q.at + (q.totalMs || 0)));
    return { id: current.id, startedAt: current.startedAt, endedAt: last, transcript, qa };
  }

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!getRetentionDays()) return;
    const session = snapshot({ forDisk: true });
    if (!session.transcript.length && !session.qa.length) return;
    try {
      writeEncrypted(fileOf(session.id), session, safeStorage);
    } catch (error) {
      console.error("Saving the session failed:", error.message);
    }
  }

  function changed() {
    if (saveTimer || !getRetentionDays()) return;
    saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
    saveTimer.unref?.();
  }

  function onPartial(source) {
    speechStart[source] ??= now();
  }

  function onFinal(source, text) {
    const begun = speechStart[source];
    delete speechStart[source];
    current.transcript.push({
      at: now(), source, text, ms: begun ? now() - begun : 0, ...(isIncognito() && { incognito: true }),
    });
    if (current.transcript.length > MAX_LINES) current.transcript.shift();
    changed();
  }

  function correct({ source, text, newSource, newText }) {
    // One line on the screen can be several here: the page joins what is said in one breath.
    const plain = (value) => String(value).replace(/\s+/g, " ").trim();
    const lines = current.transcript;
    for (let last = lines.length - 1; last >= 0; last -= 1) {
      const run = [];
      for (let i = last; i >= 0; i -= 1) {
        if (lines[i].source !== source) continue;
        run.unshift(lines[i]);
        const joined = plain(run.map((l) => l.text).join(" "));
        if (joined.length > plain(text).length) break;
        if (joined !== plain(text)) continue;
        Object.assign(run.at(-1), { text: newText, source: newSource, ms: run.reduce((sum, l) => sum + l.ms, 0) });
        current.transcript = lines.filter((l) => l === run.at(-1) || !run.includes(l));
        changed();
        return true;
      }
    }
    return false;
  }

  const savedIds = () => {
    try {
      return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((id) => ID.test(id));
    } catch (_) {
      return [];
    }
  };

  function get(id) {
    const session = !id || id === current.id ? snapshot() : readEncrypted(fileOf(id), safeStorage);
    return { ...session, report: buildReport(session) };
  }

  function list() {
    return savedIds()
      .filter((id) => id !== current.id)
      .flatMap((id) => {
        try {
          const { startedAt, endedAt, qa } = readEncrypted(fileOf(id), safeStorage);
          return [{ id, startedAt, endedAt, questions: qa.length }];
        } catch (error) {
          console.error("Unreadable session skipped:", error.message);
          return [];
        }
      })
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  // Days 0 means "do not keep sessions", which also removes the ones kept before.
  function applyRetention() {
    const oldest = now() - getRetentionDays() * DAY;
    for (const id of savedIds()) {
      if (fs.statSync(fileOf(id)).mtimeMs <= oldest) fs.rmSync(fileOf(id), { force: true });
    }
  }

  function wipe() {
    clearTimeout(saveTimer);
    saveTimer = null;
    fs.rmSync(dir, { recursive: true, force: true });
    startNew();
  }

  return {
    onPartial, onFinal, correct, changed, saveNow, get, list, applyRetention, wipe,
    remove: (id) => fs.rmSync(fileOf(id), { force: true }),
  };
}

module.exports = { createSessionStore };
