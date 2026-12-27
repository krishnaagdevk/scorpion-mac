const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createSessionStore } = require("../src/main-process/features/sessions/session-store");
const { createPracticeStore, compareAnswers } = require("../src/main-process/features/sessions/practice-store");

const DAY = 86400000;
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s).map((b) => b ^ 90),
  decryptString: (b) => Buffer.from(b.map((x) => x ^ 90)).toString(),
};
const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sessions-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

function setup(t, { days = 30 } = {}) {
  const state = { now: Date.parse("2026-01-01T10:00:00Z"), days, incognito: false, qa: [] };
  const dir = path.join(tempDir(t), "sessions");
  const make = () => createSessionStore({
    dir, safeStorage,
    getQaHistory: () => state.qa,
    getRetentionDays: () => state.days,
    isIncognito: () => state.incognito,
    now: () => state.now,
  });
  const say = (store, source, text, seconds) => {
    store.onPartial(source);
    state.now += seconds * 1000;
    store.onFinal(source, text);
  };
  return { state, dir, make, say };
}

test("the report counts words, pace, fillers and pauses", (t) => {
  const { state, make, say } = setup(t);
  const store = make();
  say(store, "system", "Tell me about caching please", 5);
  state.now += 12000;
  say(store, "mic", `um so ${"word ".repeat(56)}um basically`, 30);
  const { report } = store.get();
  assert.equal(report.wordsPerMinute, 120);
  assert.equal(report.talkShare, 92);
  assert.equal(report.longestPauseMs, 12000);
  assert.deepEqual(report.fillers, { um: 2, basically: 1 });
});

test("sessions are encrypted on disk, without what was said in incognito", (t) => {
  const { state, dir, make, say } = setup(t);
  const store = make();
  say(store, "mic", "keep this line", 2);
  state.incognito = true;
  say(store, "mic", "forget this line", 2);
  state.qa.push({ id: "q", question: "secret?", answer: "x", timestamp: new Date(state.now).toISOString(), incognito: true });
  store.saveNow();
  const [file] = fs.readdirSync(dir);
  assert.match(fs.readFileSync(path.join(dir, file), "utf8"), /^enc:v1:/);
  state.now += DAY;
  const later = make();
  const [saved] = later.list();
  const session = later.get(saved.id);
  assert.deepEqual(session.transcript.map((l) => l.text), ["keep this line"]);
  assert.equal(session.qa.length, 0);
  assert.throws(() => later.get("../../app-state"), /Unknown session/);
});

test("nothing is kept by default, and old sessions go", (t) => {
  const { state, dir, make, say } = setup(t, { days: 0 });
  const store = make();
  say(store, "mic", "hello there", 1);
  store.saveNow();
  assert.equal(fs.existsSync(dir), false);
  state.days = 7;
  store.saveNow();
  state.now = Date.now() + 6 * DAY;
  store.applyRetention();
  assert.equal(fs.readdirSync(dir).length, 1);
  state.now = Date.now() + 8 * DAY;
  store.applyRetention();
  assert.equal(fs.readdirSync(dir).length, 0);
});

test("a correction finds a line that was heard in pieces", (t) => {
  const { make, say } = setup(t);
  const store = make();
  say(store, "system", "what is", 1);
  say(store, "mic", "hm", 1);
  say(store, "system", "cube nettys", 1);
  assert.equal(store.correct({ source: "system", text: "what is cube nettys", newSource: "mic", newText: "What is Kubernetes" }), true);
  assert.deepEqual(store.get().transcript.map((l) => [l.source, l.text, l.ms]), [["mic", "hm", 1000], ["mic", "What is Kubernetes", 2000]]);
  assert.equal(store.correct({ source: "mic", text: "nope", newSource: "mic", newText: "x" }), false);
});

test("practice cards come back later the better they are known", (t) => {
  let now = 1000 * DAY;
  const file = path.join(tempDir(t), "practice.json");
  const make = () => createPracticeStore({ file, safeStorage, now: () => now });
  const store = make();
  assert.ok(store.list().length > 3); // starters
  store.add({ question: "What is a mutex?", ideal: "A lock that one thread holds" });
  store.add({ question: "what is a MUTEX?" }); // the same one
  const card = store.list().filter((c) => /mutex/i.test(c.question));
  assert.equal(card.length, 1);
  assert.equal(store.grade(card[0].id, "good").dueAt, now + DAY);
  assert.equal(store.grade(card[0].id, "easy").dueAt, now + 7 * DAY);
  assert.equal(store.grade(card[0].id, "again").dueAt, now);
  assert.throws(() => store.grade(card[0].id, "constructor"));
  assert.equal(make().list().length, store.list().length);
});

test("comparing ignores word endings", () => {
  const { covered, missed, percent } = compareAnswers("I cached results and used indexes", "Caching results, index lookups");
  assert.deepEqual([covered, missed, percent], [["caching", "results", "index"], ["lookups"], 75]);
});
