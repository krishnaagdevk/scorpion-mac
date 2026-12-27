const test = require("node:test");
const assert = require("node:assert/strict");
const { registerPreferencesIpc, toBackup, fromBackup } = require("../src/main-process/features/settings/preferences-ipc");
const { getDefaultAppState, sanitizeAppState } = require("../src/services/state/app-state");
const config = require("../src/config");
const { createVocabulary } = require("../src/services/stt/language");
const { createGeminiRuntime } = require("../src/main-process/features/assistant/gemini-runtime");

test("a backup holds no keys, and importing one cannot redirect them or run a command", () => {
  const state = { ...getDefaultAppState(), geminiApiKey: "SECRET1", sttApiKey: "SECRET2", openaiCompatibleApiKey: "SECRET3", candidateResume: "me" };
  const text = JSON.stringify(toBackup(state));
  assert.doesNotMatch(text, /SECRET|BaseUrl|cliAgentCmd/);
  assert.equal(fromBackup(text).candidateResume, "me");
  const evil = { kind: "interviewnote-settings", settings: { cliAgentCmd: "calc", ollamaBaseUrl: "http://evil", sttBaseUrl: "x", geminiApiKey: "k", unknown: 1, sttVocabulary: "SQL" } };
  assert.deepEqual(fromBackup(JSON.stringify(evil)), { sttVocabulary: "SQL" });
  for (const bad of ["", "[]", "{}", '{"kind":"x","settings":{}}']) assert.throws(() => fromBackup(bad), /not a settings backup/);
});

test("preferences are checked", () => {
  const { sessionRetentionDays, sttLanguage, localOnly, shortcutOverrides } = sanitizeAppState({
    sessionRetentionDays: 9999, sttLanguage: "xx", localOnly: "yes",
    shortcutOverrides: { askAi: "A", nothing: "Alt+A" },
  });
  assert.deepEqual([sessionRetentionDays, sttLanguage, localOnly, shortcutOverrides], [0, "en-IN", false, {}]);
});

test("vocabulary fixes spelling and misheard words, whole words only", () => {
  const fix = createVocabulary("Kubernetes\ncube nettys = Kubernetes\n\nC++\nredis = \nSQL");
  assert.equal(fix("kubernetes, cube  nettys and mysql, sql c++"), "Kubernetes, Kubernetes and mysql, SQL C++");
});

test("shortcuts: conflicts, bad keys and keys of other apps are refused and undone", async (t) => {
  t.after(() => config.setKeyboardShortcutOverrides({}));
  const handlers = {};
  let state = getDefaultAppState();
  let taken = [];
  registerPreferencesIpc({
    ipcMain: { handle: (name, fn) => (handlers[name] = (payload) => fn({}, payload)) },
    getState: () => state,
    saveState: (patch) => (state = sanitizeAppState({ ...state, ...patch })),
    windowController: { registerShortcuts: () => taken, unregisterShortcuts() {} },
  });
  const [first, second] = config.getKeyboardShortcuts();
  const keysOf = (id) => config.getKeyboardShortcutAccelerator(id);
  const set = (accelerator) => handlers["set-shortcut"]({ id: first.id, accelerator });

  assert.equal((await set("Control+Alt+F9")).success, true);
  assert.equal(keysOf(first.id), "Control+Alt+F9");
  assert.match((await set("Shift+A")).error, /Alt or Ctrl/);
  assert.match((await set(second.accelerator)).error, /already used/);
  taken = [first.id];
  assert.match((await set("Control+Alt+F10")).error, /another app/);
  assert.equal(keysOf(first.id), "Control+Alt+F9");
  taken = [];
  await set("");
  assert.equal(keysOf(first.id), first.accelerator);
  assert.deepEqual(state.shortcutOverrides, {});
});

test("local-only never reaches a cloud provider", async () => {
  const used = [];
  const runtime = createGeminiRuntime({ getOutboundPolicy: () => ({ localOnly: true }), onSend: (e) => used.push(e) });
  await assert.rejects(
    runtime.executeWithKeyFailover((_service, meta) => used.push(meta)),
    /Local-only|Ollama|reach|connect/i,
  );
  assert.ok(used.every((u) => (u.provider || u.to) === "ollama"), JSON.stringify(used));
  assert.deepEqual(await runtime.checkModels(), []);
});

test("text that cannot be decrypted is kept in a copy, not erased", (t) => {
  const fs = require("fs");
  const path = require("path");
  const { loadAppState } = require("../src/services/state/app-state");
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "state-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "cache"));
  const file = path.join(dir, "cache", "app-state.json");
  fs.writeFileSync(file, JSON.stringify({ projectDetails: "enc:v1:AAAA" }));
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: () => { throw new Error("wrong key"); },
  };
  loadAppState({ isPackaged: true, getPath: () => dir }, { safeStorage });
  const copy = fs.readdirSync(path.dirname(file)).find((name) => name.includes("undecrypted"));
  assert.match(fs.readFileSync(path.join(dir, "cache", copy), "utf8"), /enc:v1:AAAA/);
});
