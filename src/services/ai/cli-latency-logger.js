"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_RECENT_METRICS = 50;
const DEFAULT_CLI_TIMEOUT_MS = 45000;
const DEFAULT_DAEMON_INIT_TIMEOUT_MS = 25000;
const DEFAULT_FIRST_TOKEN_TIMEOUT_MS = 20000;
const recentMetrics = [];

function getPerfLogPath() {
  return (
    process.env.SCORPION_PERF_LOG_PATH ||
    path.join(os.tmpdir(), "app-cli-latency.jsonl")
  );
}

function resolveCliTimeoutMs(override, fallback = DEFAULT_CLI_TIMEOUT_MS) {
  if (override === 0 || override === Infinity) {
    return override;
  }
  const parsed = Number.parseInt(
    String(override ?? process.env.SCORPION_AI_TIMEOUT_MS ?? ""),
    10,
  );
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// `firstTokenTimeoutMs` limits the wait for the first sign of life; the caller reports it with markActivity().
function attachTurnControls({
  timeoutMs,
  fallbackTimeoutMs = DEFAULT_CLI_TIMEOUT_MS,
  firstTokenTimeoutMs,
  signal,
  onTimeout,
  onAbort,
} = {}) {
  const effectiveTimeoutMs = resolveCliTimeoutMs(timeoutMs, fallbackTimeoutMs);
  let settled = false;
  let timer = null;
  let firstTokenTimer = null;

  const markActivity = () => clearTimeout(firstTokenTimer);

  const cleanup = () => {
    settled = true;
    markActivity();
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (signal && typeof signal.removeEventListener === "function") {
      signal.removeEventListener("abort", handleAbort);
    }
  };

  function handleAbort() {
    if (settled) return;
    cleanup();
    if (typeof onAbort === "function") {
      onAbort(new Error("AI request cancelled"));
    }
  }

  if (signal) {
    if (signal.aborted) {
      handleAbort();
      return { cleanup, markActivity, abortedImmediately: true };
    }
    if (typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", handleAbort, { once: true });
    }
  }

  if (effectiveTimeoutMs > 0 && Number.isFinite(effectiveTimeoutMs)) {
    timer = setTimeout(() => {
      if (settled) return;
      cleanup();
      if (typeof onTimeout === "function") {
        onTimeout(
          new Error(`AI CLI request timed out after ${effectiveTimeoutMs}ms`),
        );
      }
    }, effectiveTimeoutMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
  }

  if (firstTokenTimeoutMs > 0 && Number.isFinite(firstTokenTimeoutMs)) {
    firstTokenTimer = setTimeout(() => {
      if (settled) return;
      cleanup();
      onTimeout?.(
        new Error(
          `AI model sent nothing for ${firstTokenTimeoutMs}ms (timed out)`,
        ),
      );
    }, firstTokenTimeoutMs);
  }

  return { cleanup, markActivity, abortedImmediately: false };
}

function createTurnTimer({ provider, mode, model = "" } = {}) {
  const startedAt = Date.now();
  let spawnAt = null;
  let firstByteAt = null;
  let firstTokenAt = null;
  let finished = false;

  function markSpawned() {
    if (spawnAt === null) {
      spawnAt = Date.now();
    }
  }

  function markFirstByte() {
    if (firstByteAt === null) {
      firstByteAt = Date.now();
    }
  }

  function markFirstToken() {
    if (firstTokenAt === null) {
      firstTokenAt = Date.now();
      if (firstByteAt === null) {
        firstByteAt = firstTokenAt;
      }
    }
  }

  function finish({ success = true, error = null } = {}) {
    if (finished) return null;
    finished = true;
    const endedAt = Date.now();
    const record = {
      ts: new Date(endedAt).toISOString(),
      provider: String(provider || "unknown"),
      mode: String(mode || "unknown"),
      model: String(model || ""),
      spawnMs: spawnAt !== null ? Math.max(0, spawnAt - startedAt) : 0,
      firstByteMs:
        firstByteAt !== null ? Math.max(0, firstByteAt - startedAt) : null,
      firstTokenMs:
        firstTokenAt !== null ? Math.max(0, firstTokenAt - startedAt) : null,
      totalMs: Math.max(0, endedAt - startedAt),
      success: Boolean(success),
      error: error ? String(error?.message || error).slice(0, 160) : null,
    };

    recentMetrics.push(record);
    if (recentMetrics.length > MAX_RECENT_METRICS) {
      recentMetrics.shift();
    }

    if (process.env.SCORPION_PERF_LOG === "true") {
      console.log(
        `[Perf:${record.provider}:${record.mode}] model=${record.model || "default"} ` +
          `spawn=${record.spawnMs}ms fb=${record.firstByteMs ?? "-"}ms ` +
          `ttft=${record.firstTokenMs ?? "-"}ms total=${record.totalMs}ms ok=${record.success}`,
      );
      try {
        fs.appendFileSync(getPerfLogPath(), `${JSON.stringify(record)}\n`, {
          encoding: "utf8",
          mode: 0o600,
        });
      } catch (_) {}
    }

    return record;
  }

  return {
    markSpawned,
    markFirstByte,
    markFirstToken,
    finish,
  };
}

// Time for an answer of 1000 characters, so a model is not called slow for a long answer.
// A very short reply says nothing about writing speed.
function estimateAnswerMs(firstTokenMs, totalMs, length) {
  if (!(length >= 300)) return undefined;
  return firstTokenMs + (totalMs - firstTokenMs) * Math.min(1, 1000 / length);
}

// One question on a persistent client (agy acp / opencode serve): chunk numbering, latency record,
// cancellation and the empty-reply check, which are the same for both services.
async function runPersistentTurn(
  service,
  client,
  provider,
  prompt,
  options = {},
) {
  await client.start(); // CLI startup must not count as this model being slow
  const timer = createTurnTimer({
    provider,
    mode: "persistent",
    model: service.modelName,
  });
  const controller = new AbortController();
  service.activeControllers.add(controller);
  let index = 0;
  try {
    const text = await client.runTurn({
      model: service.modelName,
      prompt,
      images: options.images,
      thinking: service.thinking,
      timeoutMs: options.timeoutMs ?? service.timeoutMs,
      firstTokenTimeoutMs:
        options.firstTokenTimeoutMs ??
        service.firstTokenTimeoutMs ??
        DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
      signal: options.signal
        ? AbortSignal.any([controller.signal, options.signal])
        : controller.signal,
      onText: (delta) => {
        timer.markFirstToken();
        index += 1;
        options.onChunk?.({ text: delta, index });
      },
    });
    if (!text)
      throw new Error(
        `${provider} model "${service.modelName}" returned an empty reply`,
      );
    const { firstTokenMs, totalMs } = timer.finish({ success: true });
    service.lastFirstTokenMs = firstTokenMs;
    service.lastAnswerMs = estimateAnswerMs(firstTokenMs, totalMs, text.length);
    return text;
  } catch (error) {
    timer.finish({ success: false, error });
    throw error;
  } finally {
    service.activeControllers.delete(controller);
  }
}

function getLatencyMetrics() {
  return [...recentMetrics];
}

function resetLatencyMetrics() {
  recentMetrics.length = 0;
}

module.exports = {
  DEFAULT_CLI_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
  runPersistentTurn,
  estimateAnswerMs,
  DEFAULT_DAEMON_INIT_TIMEOUT_MS,
  resolveCliTimeoutMs,
  attachTurnControls,
  createTurnTimer,
  getLatencyMetrics,
  resetLatencyMetrics,
  getPerfLogPath,
};
