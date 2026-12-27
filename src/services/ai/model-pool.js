"use strict";

// The verified model pool behind the "Auto" provider. A model gets in only after it has really
// answered a question on this machine; it is ranked by measured time to first token, and benched
// when it fails. Saved to disk, so the next launch can route before re-checking.

const fs = require("fs");
const path = require("path");

const STALE_MS = 12 * 60 * 60_000;
const RECHECK_INTERVAL_MS = 60_000;
const RECENT_MS = 10 * 60_000;
const PROBE_PARALLEL = 6;
// Long enough to show how fast a model writes, easy enough to see that the answer is a real one.
const PROBE_PROMPT = "In about 120 words, explain what a hash map is.";
const isValidProbeReply = (text) =>
  String(text || "").length >= 200 && /\bkeys?\b/i.test(text);

// `account` problems hit every model behind the same login, so one failure benches them all.
function classifyFailure(error) {
  const text = `${error?.type || ""} ${error?.status || ""} ${error?.message || error || ""}`;
  // OpenCode counts free use per model: one can be used up while the next still answers.
  if (/free.?(usage.?)?limit/i.test(text))
    return { scope: "model", cooldownMs: 30 * 60_000, limited: true };
  if (/usage limit|quota|resource.?exhausted/i.test(text))
    return { scope: "account", cooldownMs: 30 * 60_000, limited: true };
  if (
    /provider\.auth|\b401\b|api key|unauthori[sz]ed|auth_required|authentication|not logged in|log ?in required/i.test(
      text,
    )
  ) {
    return { scope: "account", cooldownMs: 60 * 60_000 };
  }
  if (/rate.?limit|\b429\b|overloaded/i.test(text))
    return { scope: "model", cooldownMs: 60_000 };
  if (/unavailable|not found|not supported|invalid-request/i.test(text))
    return { scope: "model", cooldownMs: 60 * 60_000 };
  return { scope: "model", cooldownMs: 30_000 };
}

const accountOf = (provider, model) =>
  provider === "opencode" ? `opencode:${model.split("/")[0]}` : provider;

// The test question is too easy to show what extra reasoning costs on a real one (measured: 2.9 s in
// the test, 10 s in use), so slower effort levels start with a handicap.
const EFFORT_HANDICAP_MS = { medium: 500, high: 2500, xhigh: 6000 };
// Real answers count in full: a model can start fast and still finish slowly (measured: first word 1.7 s, done 12 s).
const rank = ({ model, ttftMs, answerMs }) =>
  (answerMs ?? ttftMs) +
  (EFFORT_HANDICAP_MS[/-(medium|high|xhigh)$/.exec(model)?.[1]] || 0);

class ModelPool {
  // listModels(): Promise<[{ provider, model }]>   probe(entry, prompt): Promise<{ text, ttftMs }>
  constructor({ listModels, probe, file = null, now = Date.now }) {
    Object.assign(this, { listModels, probe, now });
    this.entries = new Map();
    this.refreshing = null;
    this.lastRefreshAt = -Infinity;
    if (file) this.load(file);
  }

  load(file) {
    this.file = file;
    try {
      for (const entry of JSON.parse(fs.readFileSync(file, "utf8"))) {
        if (entry?.provider && entry?.model)
          this.entries.set(`${entry.provider}:${entry.model}`, entry);
      }
    } catch (_) {
      /* first run or damaged cache: everything is checked again */
    }
  }

  _save() {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify([...this.entries.values()]));
    } catch (err) {
      console.warn("[ModelPool] Could not save:", err.message);
    }
  }

  // Verified models that are not benched, fastest first.
  candidates() {
    return [...this.entries.values()]
      .filter((e) => e.ok && !(e.cooldownUntil > this.now()))
      .sort((a, b) => rank(a) - rank(b));
  }

  isAccountBlocked({ provider, model }) {
    const account = accountOf(provider, model);
    return [...this.entries.values()].some(
      (e) =>
        e.accountBlocked &&
        e.cooldownUntil > this.now() &&
        accountOf(e.provider, e.model) === account,
    );
  }

  isBenched({ provider, model }) {
    return this.entries.get(`${provider}:${model}`)?.cooldownUntil > this.now();
  }

  snapshot() {
    return [...this.entries.values()].map((e) => ({
      ...e,
      active: Boolean(e.ok) && !(e.cooldownUntil > this.now()),
    }));
  }

  // answerMs: time for an answer of normal length; unknown after a test question.
  recordSuccess({ provider, model }, ttftMs, answerMs) {
    const entry = this.entries.get(`${provider}:${model}`) || {
      provider,
      model,
    };
    const measured = Number.isFinite(ttftMs) ? ttftMs : (entry.ttftMs ?? 5000);
    this.entries.set(`${provider}:${model}`, {
      provider,
      model,
      ok: true,
      status: "ok",
      ttftMs: Math.round(
        entry.ok ? entry.ttftMs * 0.6 + measured * 0.4 : measured,
      ),
      answerMs: Number.isFinite(answerMs)
        ? Math.round(
            entry.answerMs ? entry.answerMs * 0.6 + answerMs * 0.4 : answerMs,
          )
        : entry.answerMs,
      checkedAt: this.now(),
      failures: 0,
      cooldownUntil: 0,
    });
    this._save();
  }

  recordFailure({ provider, model }, error) {
    const { scope, cooldownMs, limited } = classifyFailure(error);
    const account = accountOf(provider, model);
    const key = `${provider}:${model}`;
    if (!this.entries.has(key))
      this.entries.set(key, { provider, model, ok: false });
    for (const entry of this.entries.values()) {
      const self = entry.provider === provider && entry.model === model;
      if (
        !self &&
        !(
          scope === "account" &&
          accountOf(entry.provider, entry.model) === account
        )
      )
        continue;
      entry.failures = self ? (entry.failures || 0) + 1 : entry.failures || 0;
      entry.cooldownUntil =
        this.now() +
        Math.min(
          cooldownMs * (entry.failures || 1),
          Math.max(cooldownMs, 5 * 60_000),
        );
      entry.accountBlocked = scope === "account";
      entry.checkedAt = this.now();
      entry.status = limited ? "limit" : "failed";
      entry.error = String(error?.message || error).slice(0, 200);
      // One timeout is a bad moment; repeated failures or a bad login must be verified again.
      if (scope === "account" || limited || entry.failures >= 3)
        entry.ok = false;
    }
    this._save();
    return scope;
  }

  answeredRecently(entry) {
    return (
      entry.status === "ok" &&
      entry.ok &&
      this.now() - entry.checkedAt < RECENT_MS
    );
  }

  _isDue(entry) {
    if (entry.cooldownUntil > this.now()) return false;
    return !entry.ok || this.now() - entry.checkedAt > STALE_MS;
  }

  // Cheap to call after every request: only does work when something needs checking.
  refreshIfDue() {
    if (this.now() - this.lastRefreshAt < RECHECK_INTERVAL_MS) return;
    if (
      this.entries.size > 0 &&
      ![...this.entries.values()].some((e) => this._isDue(e))
    )
      return;
    this.refresh().catch(() => {});
  }

  refresh({ force = false } = {}) {
    if (!this.refreshing) {
      this.refreshing = this._refresh(force).finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  async _refresh(force) {
    this.lastRefreshAt = this.now();
    const listed = await this.listModels();
    // Forget models that are gone, but only for a provider whose listing worked.
    const providers = new Set(listed.map((m) => m.provider));
    const keys = new Set(listed.map((m) => `${m.provider}:${m.model}`));
    for (const [key, entry] of this.entries) {
      if (providers.has(entry.provider) && !keys.has(key))
        this.entries.delete(key);
    }
    const accounts = new Map();
    for (const { provider, model } of listed) {
      const key = `${provider}:${model}`;
      if (!this.entries.has(key))
        this.entries.set(key, {
          provider,
          model,
          ok: false,
          checkedAt: 0,
          failures: 0,
          cooldownUntil: 0,
        });
      const entry = this.entries.get(key);
      // Each check spends free quota, so restarting the app does not ask again what was just answered.
      if (force ? this.answeredRecently(entry) : !this._isDue(entry)) continue;
      const account = accountOf(provider, model);
      accounts.set(account, [...(accounts.get(account) || []), entry]);
    }
    await Promise.all(
      [...accounts.values()].map((queue) => this._verifyAccount(queue)),
    );
    this._save();
    return this.candidates();
  }

  // All at once. Only for a login the user added to OpenCode does one model go first: if the key is bad,
  // the others are not worth asking.
  async _verifyAccount(queue) {
    let blocked = false;
    const verifyNext = async () => {
      const entry = queue.shift();
      const { provider, model } = entry;
      try {
        const { text, ttftMs, answerMs } = await this.probe(
          entry,
          PROBE_PROMPT,
        );
        if (!isValidProbeReply(text))
          throw new Error("gave a wrong or empty test reply");
        this.recordSuccess(entry, ttftMs, answerMs);
      } catch (err) {
        if (this.recordFailure(entry, err) === "account") blocked = true;
        console.log(
          `[ModelPool] ${provider}:${model} is not usable: ${String(err.message).slice(0, 120)}`,
        );
      }
    };
    const account = queue.length
      ? accountOf(queue[0].provider, queue[0].model)
      : "";
    if (account.startsWith("opencode:") && account !== "opencode:opencode")
      await verifyNext();
    await Promise.all(
      Array.from({ length: PROBE_PARALLEL }, async () => {
        while (queue.length && !blocked) await verifyNext();
      }),
    );
  }
}

module.exports = { ModelPool, classifyFailure, isValidProbeReply };
