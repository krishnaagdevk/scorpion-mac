"use strict";

// One private `opencode serve` process shared by all OpenCode requests. Replies stream over its event
// feed. It binds to localhost behind a random password, and `--stdio` makes it exit with this app,
// even after a crash. OpenCode talks to the model providers itself, with the user's own logins.

const { spawn } = require("child_process");
const crypto = require("crypto");
const { planSpawn } = require("./safe-spawn");
const { attachTurnControls } = require("./cli-latency-logger");
const { pickThinkingVariant } = require("../../config");

const START_TIMEOUT_MS = 15_000;
const CATALOG_TIMEOUT_MS = 8_000;
// Tool use waits for an approval and is then refused, so text from a meeting or a screenshot cannot make a
// model run anything. Denying every tool outright is not an option: see OPENCODE_WORKSPACE_CONFIG.
const SESSION_PERMISSIONS = [
  { action: "*", resource: "*", effect: "ask" },
  { action: "skill", resource: "*", effect: "deny" },
];
const MIN_CONTEXT_TOKENS = 16_000; // resume + transcript + answer do not fit in less

function unavailable(message) {
  return Object.assign(new Error(message), { code: "PERSISTENT_UNAVAILABLE" });
}

// A zero price alone does not mean free: OpenCode also reports 0 when it does not know the price
// (custom providers, openrouter/auto), and those can bill the user.
function isFreeModel(model) {
  const prices = [].concat(model.cost || []);
  if (/[:-]free$/i.test(model.id)) return true;
  const zero =
    prices.length > 0 && prices.every((p) => p.input === 0 && p.output === 0);
  return (
    zero &&
    (model.providerID === "opencode" ||
      (model.providerID === "google" && /^gemma-/.test(model.id)))
  );
}

function toModelEntries(data) {
  return data
    .filter(
      (m) =>
        m.type === "chat" &&
        m.enabled !== false &&
        m.status !== "deprecated" &&
        (m.capabilities?.input || ["text"]).includes("text") &&
        (m.capabilities?.output || ["text"]).includes("text") &&
        !(m.limit?.context < MIN_CONTEXT_TOKENS),
    )
    .map((m) => ({
      id: `${m.providerID}/${m.id}`,
      name: m.name || m.id,
      provider: m.providerID,
      isFree: isFreeModel(m),
      variants: (m.variants || []).map((v) => v.id),
      ...(m.capabilities?.input && {
        vision: m.capabilities.input.includes("image"),
      }),
    }));
}

class OpenCodeServer {
  constructor({ command, cwd, env, prepare = null, spawnFn = spawn }) {
    Object.assign(this, { command, cwd, env, prepare, spawnFn });
    this.child = null;
    this.ready = null;
    this.turns = new Map();
    this.variants = new Map();
    this.vision = new Map();
  }

  start() {
    if (!this.ready) {
      this.started = false;
      const attempt = this._start().then((result) => {
        this.started = true;
        return result;
      });
      this.ready = attempt;
      attempt.catch(() => {
        if (this.ready === attempt) this.dispose();
      });
    }
    return this.ready;
  }

  async _start() {
    if (this.prepare) await this.prepare();
    const password = crypto.randomBytes(24).toString("hex");
    this.headers = {
      authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
      "content-type": "application/json",
    };
    const plan = planSpawn(
      this.command(),
      ["serve", "--hostname", "127.0.0.1", "--port", "0", "--stdio"],
      null,
    );
    const child = this.spawnFn(plan.command, plan.args, {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: this.cwd,
      shell: plan.shell,
      windowsHide: true,
      env: this.env({
        OPENCODE_PASSWORD: password,
        OPENCODE_SERVER_PASSWORD: password,
      }),
    });
    this.child = child;
    child.stdin.on("error", () => {});
    child.stderr.on("data", () => {});

    this.baseUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(unavailable("opencode serve did not start in time")),
        START_TIMEOUT_MS,
      );
      let output = "";
      child.stdout.on("data", (chunk) => {
        if (output.length > 10_000) return;
        output += chunk;
        const url = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (
          url &&
          /["\s]/.test(
            output.slice(
              url.index + url[0].length,
              url.index + url[0].length + 1,
            ),
          )
        ) {
          clearTimeout(timer);
          resolve(url[0]);
        }
      });
      const onGone = (detail) => {
        clearTimeout(timer);
        const err = this._stopped(detail);
        reject(err);
        if (this.child === child) this._reset(err);
      };
      child.on("error", (err) => onGone(err.message));
      child.on("close", (code) => onGone(`code ${code}`));
    });

    this.events = new AbortController();
    const feed = await fetch(`${this.baseUrl}/api/event`, {
      headers: this.headers,
      signal: this.events.signal,
    }).catch((err) => {
      throw unavailable(err.message);
    });
    if (!feed.ok)
      throw unavailable(`opencode serve has no v2 API (HTTP ${feed.status})`);
    this._readEvents(feed.body, child);
  }

  async _readEvents(body, child) {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of body) {
        buffer += decoder.decode(chunk, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop();
        for (const block of blocks) {
          const json = block
            .split(/\r?\n/)
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5))
            .join("\n");
          if (!json) continue;
          let event;
          try {
            event = JSON.parse(json);
          } catch (_) {
            continue;
          }
          this.turns.get(event.data?.sessionID)?.(event);
        }
      }
    } catch (_) {
      /* handled below */
    }
    // Without the feed no reply can arrive, so start over on the next request.
    if (this.child === child) this.dispose();
  }

  async _request(method, path, body) {
    let res;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: this.headers,
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      throw new Error(`OpenCode: local server request failed (${err.message})`);
    }
    const text = await res.text();
    let json = {};
    try {
      json = JSON.parse(text);
    } catch (_) {}
    if (!res.ok)
      throw new Error(
        `OpenCode: ${json.message || json.error?.message || `HTTP ${res.status}`}`,
      );
    return json.data;
  }

  // Providers appear in the catalog one by one after startup, so wait until the list stops growing.
  async listModels() {
    await this.start();
    const deadline = Date.now() + CATALOG_TIMEOUT_MS;
    let data = [];
    let stable = 0;
    while (stable < 3 && Date.now() < deadline) {
      const next = (await this._request("GET", "/api/model")) || [];
      stable = next.length > 0 && next.length === data.length ? stable + 1 : 0;
      data = next;
      if (stable < 3) await new Promise((r) => setTimeout(r, 400));
    }
    const entries = toModelEntries(data);
    this.variants = new Map(entries.map((m) => [m.id, m.variants]));
    this.vision = new Map(entries.map((m) => [m.id, m.vision]));
    return entries;
  }

  async runTurn({
    model,
    prompt,
    images = [],
    onText,
    signal,
    timeoutMs,
    firstTokenTimeoutMs,
    thinking = "low",
  }) {
    await this.start();
    if (model && !this.variants.has(model)) {
      // Asked before the model list was read: without this the model would think at its slow default.
      const listed = toModelEntries(
        (await this._request("GET", "/api/model").catch(() => null)) || [],
      );
      for (const entry of listed) {
        this.variants.set(entry.id, entry.variants);
        this.vision.set(entry.id, entry.vision);
      }
    }
    if (signal?.aborted) throw new Error("AI request cancelled");
    return new Promise((resolve, reject) => {
      let sessionID = null;
      let text = "";
      let settled = false;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        controls.cleanup();
        this.turns.delete(sessionID);
        if (sessionID) this._discard(sessionID, Boolean(err));
        if (err) reject(err);
        else resolve(text.trim());
      };
      const controls = attachTurnControls({
        timeoutMs,
        firstTokenTimeoutMs,
        signal,
        onTimeout: finish,
        onAbort: finish,
      });
      const fail = (error) =>
        finish(
          Object.assign(
            new Error(
              `OpenCode: ${String(error?.message || "request failed").slice(0, 300)}`,
            ),
            { type: error?.type, status: error?.status },
          ),
        );
      const onEvent = ({ type, data }) => {
        if (type === "permission.asked") {
          this._request(
            "POST",
            `/api/session/${sessionID}/permission/${data.id}/reply`,
            {
              decision: "reject",
              message: "Tools are not available. Answer in plain text.",
            },
          ).catch(fail);
        } else if (type === "session.retry.scheduled" && !text) {
          // OpenCode would wait in silence (measured: 15 s) and try again; another model answers sooner.
          fail(
            data.error || {
              message: "the model is overloaded or out of quota (rate limit)",
            },
          );
        } else if (type === "session.reasoning.delta") controls.markActivity();
        else if (type === "session.text.delta" && data.delta) {
          controls.markActivity();
          text += data.delta;
          onText?.(data.delta);
        } else if (
          type === "session.step.failed" ||
          type === "session.execution.failed"
        )
          fail(data.error);
        else if (type === "session.execution.interrupted")
          fail({ message: "reply was interrupted" });
        else if (type === "session.execution.succeeded") finish();
      };
      onEvent.abort = finish;

      (async () => {
        const slash = String(model || "").indexOf("/");
        const variant = pickThinkingVariant(this.variants.get(model), thinking); // least thinking = fastest
        // OpenCode must name the session itself: its free models refuse a made-up id with "usage limit reached".
        const { id } = await this._request("POST", "/api/session", {
          title: "Sidenote", // without one, OpenCode spends a second request on naming the session
          location: { directory: this.cwd },
          ...(slash > 0 && {
            model: {
              providerID: model.slice(0, slash),
              id: model.slice(slash + 1),
              ...(variant && { variant }),
            },
          }),
          permissions: SESSION_PERMISSIONS,
        });
        if (settled) {
          this._discard(id, false);
          return;
        }
        sessionID = id;
        this.turns.set(id, onEvent);
        await this._request("POST", `/api/session/${sessionID}/prompt`, {
          text: prompt,
          // A text-only model still has the OCR text in the prompt.
          ...(images.length > 0 &&
            this.vision.get(model) !== false && {
              files: images.map(({ inlineData }, i) => ({
                uri: `data:${inlineData.mimeType};base64,${inlineData.data}`,
                name: `screen-${i + 1}`,
              })),
            }),
        });
      })().catch(finish);
    });
  }

  // Keeps the app's prompts out of the user's OpenCode session list.
  async _discard(sessionID, interrupt) {
    if (interrupt)
      await this._request(
        "POST",
        `/api/session/${sessionID}/interrupt`,
        {},
      ).catch(() => {});
    await this._request("DELETE", `/api/session/${sessionID}`).catch(() => {});
  }

  // A crash after a good start is an ordinary failure: the router moves on and the next request
  // restarts the process. Only a failed start means this CLI cannot run this way.
  _stopped(detail) {
    return this.started
      ? new Error(`OpenCode: the CLI stopped (${detail})`)
      : unavailable(`opencode serve stopped (${detail})`);
  }

  _reset(err) {
    this.child = null;
    this.ready = null;
    this.events?.abort();
    const turns = [...this.turns.values()];
    this.turns.clear();
    for (const turn of turns) turn.abort(err);
  }

  dispose() {
    const child = this.child;
    this._reset(this._stopped("closed by the app"));
    try {
      child?.stdin.end();
      child?.kill();
    } catch (_) {}
  }
}

module.exports = { OpenCodeServer, isFreeModel, toModelEntries };
