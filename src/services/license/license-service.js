"use strict";

// Pass license: the server signs a token (Ed25519) for this device (20-minute trial,
// paid pass or free day) with an expiry; the app verifies it offline.
// Enforcement is decided at BUILD time (config.json), see scripts/license-config.js.

const crypto = require("crypto");
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { validateBaseUrl } = require("../ai/url-policy");

const HOUR_MS = 3600000;
const CLOCK_ROLLBACK_MS = 10 * 60 * 1000;
const PERSIST_EVERY_MS = 60 * 1000;
const REMOTE_TIMEOUT_MS = 12000;
const DEFAULT_CHECK_TIMEOUT_MS = 10000;
const DEFAULT_OFFLINE_GRACE_HOURS = 168; // 0 = the version check must succeed on every launch
const PLATFORMS = { win32: "windows", darwin: "macos" };
const STORED_ID_RE =
  /^([a-f0-9]{64}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

// Packaged builds use only the baked-in config. Env overrides exist for local
// testing of an unpackaged app, so end users cannot switch the lock off.
function loadLicenseConfig({
  isPackaged,
  env = process.env,
  base = require("./config.json"),
} = {}) {
  const config = { ...base };
  if (!isPackaged) {
    if (env.SCORPION_LICENSE_ENFORCED === "true") config.enforced = true;
    if (env.SCORPION_LICENSE_ENFORCED === "false") config.enforced = false;
    if (env.SCORPION_LICENSE_SERVER_URL) {
      config.serverUrl = env.SCORPION_LICENSE_SERVER_URL;
      config.buyUrl = env.SCORPION_LICENSE_BUY_URL || ""; // a test server sells its own test passes on /buy
    }
    if (env.SCORPION_LICENSE_PUBLIC_KEY)
      config.publicKey = env.SCORPION_LICENSE_PUBLIC_KEY;
  }
  return config;
}

// The OS install id, so deleting the cache or reinstalling keeps the same device id.
function readMachineId() {
  const run = (file, args) =>
    execFileSync(file, args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    });
  try {
    if (process.platform === "win32") {
      // Fixed path first: an environment variable must not decide which reg.exe runs.
      const fixed = "C:\\Windows\\System32\\reg.exe";
      const reg = fs.existsSync(fixed)
        ? fixed
        : path.join(
            process.env.SystemRoot || "C:\\Windows",
            "System32",
            "reg.exe",
          );
      const out = run(reg, [
        "query",
        "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
        "/v",
        "MachineGuid",
        "/reg:64",
      ]);
      return /MachineGuid\s+REG_SZ\s+(\S+)/.exec(out)?.[1] || null;
    }
    if (process.platform === "darwin") {
      const out = run("/usr/sbin/ioreg", [
        "-rd1",
        "-c",
        "IOPlatformExpertDevice",
      ]);
      return /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out)?.[1] || null;
    }
    return fs.readFileSync("/etc/machine-id", "utf8").trim() || null;
  } catch (_) {
    return null;
  }
}

function verifyToken(token, publicKeyB64, deviceId) {
  try {
    const [payloadB64, sigB64, extra] = String(token || "")
      .trim()
      .split(".");
    if (!payloadB64 || !sigB64 || extra !== undefined)
      return { valid: false, reason: "format" };

    const key = crypto.createPublicKey({
      key: Buffer.from(publicKeyB64, "base64"),
      format: "der",
      type: "spki",
    });
    if (
      !crypto.verify(
        null,
        Buffer.from(payloadB64),
        key,
        Buffer.from(sigB64, "base64url"),
      )
    ) {
      return { valid: false, reason: "signature" };
    }
    const payload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    );
    if (payload.v !== 1 || !Number.isFinite(payload.exp))
      return { valid: false, reason: "format" };
    if (payload.d !== deviceId) return { valid: false, reason: "device" };
    return {
      valid: true,
      exp: payload.exp,
      iat: payload.iat,
      kind: payload.kind,
    };
  } catch (_) {
    return { valid: false, reason: "format" };
  }
}

function createLicenseService({
  config,
  dir,
  now = Date.now,
  fetchImpl = (...args) => fetch(...args),
  openExternal = async () => {},
  machineId = readMachineId,
  appVersion = "", // when set, the server's startup-check can block or nag this version
  platform = PLATFORMS[process.platform] || "linux",
  mono = () => performance.now(),
  onChange = () => {},
}) {
  const enforced = Boolean(config?.enforced);
  let serverUrl = "";

  if (enforced) {
    if (!config.serverUrl || !config.publicKey) {
      throw new Error(
        "License is enforced but serverUrl/publicKey are not configured.",
      );
    }
    serverUrl = validateBaseUrl(config.serverUrl, "License server URL");
  }

  const filePath = dir ? path.join(dir, "license.json") : null;
  let state = {
    deviceId: "",
    token: "",
    lastSeen: 0,
    banned: false,
    release: null,
    remoteTimeoutMs: REMOTE_TIMEOUT_MS,
  };
  const remoteTimeout = () => {
    const ms = Number(state.remoteTimeoutMs);
    return Number.isInteger(ms) && ms >= 2000 && ms <= 60000
      ? ms
      : REMOTE_TIMEOUT_MS;
  };
  let lastPersist = 0;
  let hasMachineId = false;
  let trialOver = false;
  let launching = true; // until the first refreshRemote
  let countdown = null; // monotonic countdown of the current trial or pass within this process
  let plans = [];
  let freeMode = false; // the admin switch, as last reported by the server
  const checking = enforced && Boolean(appVersion);
  let versionPending = checking; // locked until the first startup-check answers or times out
  let versionFailed = false; // the last startup-check could not reach the server

  function load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      state = { ...state, ...parsed };
    } catch (_) {
      /* first run */
    }
    if (!enforced) return;

    // Always recomputed, so an edited or copied license.json cannot change the device id.
    const raw = machineId();
    hasMachineId = Boolean(raw);
    const stored = String(state.deviceId || "");
    if (hasMachineId) {
      // Never rename this prefix: paid codes, trials and bans are tied to this hash.
      state.deviceId = crypto
        .createHash("sha256")
        .update(`scorpion:${raw}`)
        .digest("hex");
    } else if (!STORED_ID_RE.test(stored)) {
      state.deviceId = crypto.randomUUID(); // unreadable machine id: no trial (a stored hash is kept)
    }
    if (state.deviceId !== stored) persist(true);
  }

  function persist(force = false) {
    if (!filePath) return;
    const t = now();
    if (!force && t - lastPersist < PERSIST_EVERY_MS) return;
    lastPersist = t;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      fs.writeFileSync(filePath, JSON.stringify(state), {
        encoding: "utf8",
        mode: 0o600,
      });
    } catch (error) {
      console.warn("[License] Could not save license state:", error.message);
    }
  }

  const currentVerdict = () =>
    state.token
      ? verifyToken(state.token, config.publicKey, state.deviceId)
      : null;

  // The last startup-check answer for THIS version (an upgrade makes an older answer irrelevant).
  const release = () =>
    checking && state.release?.forVersion === appVersion ? state.release : null;

  function getStatus() {
    if (!enforced) return { enforced: false, unlocked: true };
    const r = release();
    const update =
      r && r.status !== "active"
        ? {
            force: r.status === "blocked",
            title: r.title,
            message: r.message,
            latestVersion: r.latest_version,
            currentVersion: appVersion,
            hasLink: Boolean(r.download_url),
          }
        : null;
    // The short id the user reads out to support; /admin finds the computer by it.
    const id = state.deviceId.slice(0, 8).toUpperCase();
    return { ...lockState(), plans, update, computerId: `${id.slice(0, 4)}-${id.slice(4)}` };
  }

  // Locks the app for a blocked version, an unanswered startup-check, or offline beyond the grace period.
  function versionLock() {
    if (!checking) return null;
    const r = release();
    if (r?.status === "blocked") return "update_required"; // a saved block also holds offline
    if (versionPending) return "checking";
    const graceMs =
      (config.startupCheck?.offlineGraceHours ?? DEFAULT_OFFLINE_GRACE_HOURS) *
      HOUR_MS;
    if (versionFailed && (graceMs <= 0 || !r || now() - r.checkedAt > graceMs))
      return "offline";
    return null;
  }

  function lockState() {
    const t = now();
    if (t < state.lastSeen - CLOCK_ROLLBACK_MS) {
      return { enforced: true, unlocked: false, reason: "clock" };
    }
    if (t > state.lastSeen) {
      state.lastSeen = t;
      persist();
    }
    if (state.banned)
      return { enforced: true, unlocked: false, reason: "banned" };
    const versionReason = versionLock();
    if (versionReason)
      return { enforced: true, unlocked: false, reason: versionReason };

    const verdict = currentVerdict();
    if (!verdict?.valid) {
      return {
        enforced: true,
        unlocked: false,
        reason: trialOver ? "expired" : "none",
        trial: trialOver,
      };
    }

    // A code cannot predate its own issue time, so a clock set far back is refused.
    if (Number.isFinite(verdict.iat) && t < verdict.iat - CLOCK_ROLLBACK_MS) {
      return { enforced: true, unlocked: false, reason: "clock" };
    }

    const trial = verdict.kind === "trial";
    if (t < verdict.exp) {
      // Also timed with a clock that cannot be set back: at most exp - iat in this process.
      if (countdown?.exp !== verdict.exp) {
        const length = Number.isFinite(verdict.iat)
          ? verdict.exp - verdict.iat
          : Infinity;
        countdown = {
          exp: verdict.exp,
          at: mono(),
          left: Math.min(verdict.exp - t, length),
        };
      }
      const left = countdown.left - (mono() - countdown.at);
      if (left > 0) {
        return {
          enforced: true,
          unlocked: true,
          expiresAt: trial ? Math.min(verdict.exp, t + left) : verdict.exp,
          trial,
          // Free mode covers a paid pass too: no pass date, nothing to buy, renewed before it ends.
          free: verdict.kind === "free" || (freeMode && !trial),
        };
      }
    }
    // Trial and pass both end on time, also while the app is open. The window warns an hour before a pass ends.
    return {
      enforced: true,
      unlocked: false,
      reason: "expired",
      trial,
      free: verdict.kind === "free",
    };
  }

  async function api(pathname, options) {
    const response = await fetchImpl(`${serverUrl}${pathname}`, {
      ...options,
      signal: AbortSignal.timeout(remoteTimeout()),
    });
    const body = await response.json().catch(() => ({}));
    trustClock(response.headers?.get("date"));
    return { ok: response.ok, status: response.status, body };
  }

  // If this computer's clock was once far ahead, lastSeen stays in the future and locks the app for good.
  // The server agreeing with the clock now proves it has been put right.
  function trustClock(serverDate) {
    const t = now();
    if (
      state.lastSeen > t + CLOCK_ROLLBACK_MS &&
      Math.abs(Date.parse(serverDate) - t) <= CLOCK_ROLLBACK_MS
    ) {
      state.lastSeen = t;
      persist(true);
    }
  }

  // Asks the server whether this app version may run. Never throws; offline keeps the saved answer.
  // Returns the account status that comes with it, or null (offline, or an older server).
  async function checkVersion() {
    if (!checking) return null;
    const timeout = config.startupCheck?.timeoutMs ?? remoteTimeout();
    try {
      const response = await fetchImpl(
        `${serverUrl}/api/v1/app/startup-check`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            app_version: appVersion,
            platform,
            device_id: state.deviceId,
          }),
          signal: AbortSignal.timeout(timeout),
        },
      );
      const body = await response.json().catch(() => ({}));
      if (
        !response.ok ||
        !["active", "update_available", "blocked"].includes(body.status)
      ) {
        throw new Error(`startup-check answered ${response.status}`);
      }
      state.release = {
        forVersion: appVersion,
        checkedAt: now(),
        status: body.status,
        latest_version: String(body.latest_version || ""),
        title: String(body.title || ""),
        message: String(body.message || ""),
        download_url: /^https:\/\/\S+$/.test(body.download_url || "")
          ? body.download_url
          : "",
      };
      versionFailed = false;
      persist(true);
      trustClock(response.headers?.get("date"));
      return body.account || null;
    } catch (_) {
      versionFailed = true; // keep whatever answer was saved
      return null;
    } finally {
      versionPending = false;
    }
  }

  // Opens the update page the server named. The link is the saved one, never a renderer-supplied URL.
  async function openUpdatePage() {
    const url = release()?.download_url;
    if (!url)
      return { success: false, error: "No download link was provided." };
    try {
      await openExternal(url);
      return { success: true };
    } catch (_) {
      return { success: false, error: "Could not open the download page." };
    }
  }

  async function openBuyPage() {
    if (!enforced) return { success: true };
    try {
      await openExternal(
        config.buyUrl || `${serverUrl.replace(/\/$/, "")}/buy`,
      );
      return { success: true };
    } catch (_) {
      return { success: false, error: "Could not open the payment page." };
    }
  }

  const REDEEM_ERRORS = {
    unknown_code: "That code was not found. Check it and try again.",
    code_expired: "That code has already expired.",
    used_elsewhere: "This code is already in use on another computer.",
    banned: "This device has been blocked.",
    rate_limited: "Too many attempts. Wait a minute and try again.",
  };

  // The server checks the code once; the signed token it returns works offline afterwards.
  async function redeem(code) {
    if (!enforced) return { success: true, status: getStatus() };
    let res;
    try {
      res = await api("/api/redeem", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: String(code || "").trim(),
          deviceId: state.deviceId,
        }),
      });
    } catch (_) {
      return {
        success: false,
        error: "Could not reach the server. Check your internet and try again.",
      };
    }
    if (
      !res.ok ||
      !verifyToken(res.body.token, config.publicKey, state.deviceId).valid
    ) {
      return {
        success: false,
        error: REDEEM_ERRORS[res.body.error] || "That code did not work.",
      };
    }

    state.token = res.body.token;
    persist(true);
    // A ban is lifted only by the server (refreshRemote), never by redeeming an older code.
    const status = getStatus();
    onChange(status);
    return { success: true, status };
  }

  const postDevice = (pathname) =>
    api(pathname, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId: state.deviceId }),
    });

  function store(token) {
    state.token = token;
    persist(true);
  }

  // Takes over what the server says about this computer: ban, prices, timeout, end of free mode.
  function applyAccount(account, atLaunch) {
    const banned = Boolean(account.banned);
    if (banned !== state.banned) {
      state.banned = banned;
      persist(true);
    }
    if (Array.isArray(account.plans)) plans = account.plans;
    freeMode = Boolean(account.freeMode);
    const nextTimeout = Number(account.remoteTimeoutMs);
    if (
      Number.isInteger(nextTimeout) &&
      nextTimeout >= 2000 &&
      nextTimeout <= 60000 &&
      nextTimeout !== state.remoteTimeoutMs
    ) {
      state.remoteTimeoutMs = nextTimeout;
      persist(true);
    }
    // Free mode was switched off: free access ends at the next launch, never in the middle of a
    // session (an interview may be running). A session left open ends at midnight with its token.
    if (
      atLaunch &&
      account.freeMode === false &&
      currentVerdict()?.kind === "free"
    ) {
      store("");
    }
  }

  // Without a pass: a free day while free mode is on, otherwise the trial or a pass bought earlier.
  async function claimAccess(account) {
    const needsToken = () => {
      const status = getStatus();
      return !status.unlocked || status.trial;
    };
    if (account.banned) return;
    // An open app renews its free day before midnight, so it never locks in between.
    const freeEndsSoon = () => {
      const status = getStatus();
      return status.free && status.expiresAt - now() <= 2 * HOUR_MS;
    };
    if (account.freeMode && (needsToken() || freeEndsSoon())) {
      const free = await postDevice("/api/free");
      if (free.ok && free.body.token) store(free.body.token);
    }
    // The server has the last word on the trial, whatever the local clock says.
    if (hasMachineId && needsToken()) {
      const trial = await postDevice("/api/trial");
      if (trial.ok && trial.body.token) {
        store(trial.body.token);
      } else if (trial.body.error === "trial_expired") {
        const current = currentVerdict();
        if (!current?.valid || current.kind === "trial") {
          trialOver = true;
          store("");
        }
      }
    }
  }

  // Best effort at launch, hourly and on "Check again". Offline = no change.
  async function refreshRemote() {
    if (!enforced) return getStatus();
    const atLaunch = launching;
    launching = false;
    let account = await checkVersion();
    if (account) applyAccount(account, atLaunch);
    onChange(getStatus()); // a block, a ban or the end of "checking" shows at once
    try {
      if (!account) {
        const res = await api(
          `/api/status?d=${encodeURIComponent(state.deviceId)}`,
        );
        if (res.ok) {
          account = res.body;
          applyAccount(account, atLaunch);
        }
      }
      if (account) await claimAccess(account);
    } catch (_) {
      /* offline: keep current state */
    }
    const status = getStatus();
    onChange(status);
    return status;
  }

  load();
  getStatus(); // starts the countdown

  return {
    getStatus,
    isUnlocked: () => getStatus().unlocked,
    redeem,
    openBuyPage,
    openUpdatePage,
    refreshRemote,
    getDeviceId: () => state.deviceId,
  };
}

module.exports = { createLicenseService, loadLicenseConfig, verifyToken };
