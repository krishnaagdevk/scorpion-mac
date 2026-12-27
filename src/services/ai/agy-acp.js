"use strict";

// One long-lived `agy acp` process (JSON-RPC over stdio) shared by all Antigravity requests.
// Each question gets its own session (~50 ms), so switching models does not restart the CLI and
// earlier questions do not leak into later ones. Login is agy's own; no tokens are read here.

const { spawn } = require("child_process");
const { attachTurnControls } = require("./cli-latency-logger");

const START_TIMEOUT_MS = 25_000;

// Thrown when the process itself cannot be used, so the caller can fall back to the older CLI modes.
function unavailable(message) {
  return Object.assign(new Error(message), { code: "PERSISTENT_UNAVAILABLE" });
}

class AgyAcpClient {
  constructor({ command, cwd, env, spawnFn = spawn }) {
    Object.assign(this, { command, cwd, env, spawnFn });
    this.child = null;
    this.ready = null;
    this.nextId = 0;
    this.pending = new Map();
    this.turns = new Map();
  }

  // Resolves with the model list [{ id, name }] once agy is up and logged in.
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
    const child = this.spawnFn(this.command(), ["acp"], {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: this.cwd,
      env: this.env(),
      shell: false,
      windowsHide: true,
    });
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stdin.on("error", () => {});
    child.stderr.on("data", () => {});
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        let message;
        try {
          message = JSON.parse(line);
        } catch (_) {
          continue;
        }
        this._onMessage(message);
      }
    });
    const onGone = (detail) => {
      if (this.child === child) this._reset(this._stopped(detail));
    };
    child.on("error", (err) => onGone(err.message));
    child.on("close", (code) => onGone(`code ${code}`));

    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(unavailable("agy acp did not start in time")),
        START_TIMEOUT_MS,
      );
    });
    try {
      return await Promise.race([
        timeout,
        (async () => {
          await this._call("initialize", {
            protocolVersion: 1,
            clientCapabilities: {},
          }).catch((err) => {
            throw unavailable(err.message);
          });
          const session = await this._call("session/new", {
            cwd: this.cwd,
            mcpServers: [],
          });
          this._notifyClose(session.sessionId);
          return (session.models?.availableModels || []).map((m) => ({
            id: m.modelId,
            name: m.name || m.modelId,
          }));
        })(),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  _send(message) {
    if (!this.child) throw unavailable("agy acp is not running");
    this.child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`,
    );
  }

  _call(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve, reject });
      try {
        this._send({ id, method, params });
      } catch (err) {
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  _notifyClose(sessionId) {
    this._call("session/close", { sessionId }).catch(() => {});
  }

  _onMessage(message) {
    if (message.method) {
      if (message.method === "session/update") {
        this.turns.get(message.params?.sessionId)?.(
          message.params.update || {},
        );
      } else if (message.id != null) {
        // The app only wants text. Transcripts and OCR are untrusted, so every tool request is refused.
        this._send(
          message.method === "session/request_permission"
            ? { id: message.id, result: { outcome: { outcome: "cancelled" } } }
            : {
                id: message.id,
                error: { code: -32601, message: "Not supported" },
              },
        );
      }
      return;
    }
    const waiter = this.pending.get(message.id);
    if (!waiter) return;
    this.pending.delete(message.id);
    if (message.error) {
      const detail =
        message.error.data?.message || message.error.data?.details || "";
      waiter.reject(
        new Error(
          `Antigravity: ${[message.error.message, detail].filter(Boolean).join(" - ")}`,
        ),
      );
    } else {
      waiter.resolve(message.result || {});
    }
  }

  async runTurn({
    model,
    prompt,
    images = [],
    onText,
    signal,
    timeoutMs,
    firstTokenTimeoutMs,
  }) {
    await this.start();
    if (signal?.aborted) throw new Error("AI request cancelled");
    return new Promise((resolve, reject) => {
      let sessionId = null;
      let text = "";
      let settled = false;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        controls.cleanup();
        if (sessionId) {
          this.turns.delete(sessionId);
          if (err) {
            try {
              this._send({ method: "session/cancel", params: { sessionId } });
            } catch (_) {}
          }
          this._notifyClose(sessionId);
        }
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
      (async () => {
        const session = await this._call("session/new", {
          cwd: this.cwd,
          mcpServers: [],
        });
        if (settled) {
          this._notifyClose(session.sessionId);
          return;
        }
        sessionId = session.sessionId;
        if (model)
          await this._call("session/set_model", { sessionId, modelId: model });
        this.turns.set(sessionId, (update) => {
          if (settled) return;
          if (update.sessionUpdate === "agent_thought_chunk")
            controls.markActivity();
          if (
            update.sessionUpdate !== "agent_message_chunk" ||
            !update.content?.text
          )
            return;
          controls.markActivity();
          text += update.content.text;
          onText?.(update.content.text);
        });
        const result = await this._call("session/prompt", {
          sessionId,
          prompt: [
            { type: "text", text: prompt },
            ...images.map(({ inlineData }) => ({
              type: "image",
              mimeType: inlineData.mimeType,
              data: inlineData.data,
            })),
          ],
        });
        if (
          result.stopReason &&
          !["end_turn", "max_tokens"].includes(result.stopReason)
        ) {
          throw new Error(`Antigravity stopped early (${result.stopReason})`);
        }
        finish();
      })().catch(finish);
    });
  }

  // A crash after a good start is an ordinary failure: the router moves on and the next request
  // restarts the process. Only a failed start means this CLI cannot run this way.
  _stopped(detail) {
    return this.started
      ? new Error(`Antigravity: the CLI stopped (${detail})`)
      : unavailable(`agy acp stopped (${detail})`);
  }

  _reset(err) {
    this.child = null;
    this.ready = null;
    const waiters = [...this.pending.values()];
    this.pending.clear();
    for (const waiter of waiters) waiter.reject(err);
  }

  dispose() {
    const child = this.child;
    this._reset(this._stopped("closed by the app"));
    try {
      child?.kill();
    } catch (_) {}
  }
}

module.exports = { AgyAcpClient };
