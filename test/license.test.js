const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  createLicenseService,
  loadLicenseConfig,
} = require("../src/services/license/license-service");

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const PUBLIC_B64 = publicKey
  .export({ format: "der", type: "spki" })
  .toString("base64");
const HOUR = 3600000;

function sign(payload, key = privateKey) {
  const body = Buffer.from(JSON.stringify({ v: 1, ...payload })).toString(
    "base64url",
  );
  return `${body}.${crypto.sign(null, Buffer.from(body), key).toString("base64url")}`;
}

// Fake /api/redeem: the "code" typed in these tests is the signed token the server would return.
const redeemServer = async (_url, init) => ({
  ok: true,
  status: 200,
  json: async () => ({ token: JSON.parse(init.body).code }),
});
const withRedeem = (other) => (url, init) =>
  String(url).endsWith("/api/redeem")
    ? redeemServer(url, init)
    : other(url, init);

function setup(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "license-test-"));
  const clock = { t: Date.UTC(2026, 0, 10, 12, 0, 0) };
  const opened = [];
  const make = (extra = {}) =>
    createLicenseService({
      config: {
        enforced: true,
        serverUrl: "https://lic.example.com",
        publicKey: PUBLIC_B64,
        ...overrides,
      },
      dir,
      now: () => clock.t,
      machineId: () => "test-machine",
      mono: () => clock.t,
      openExternal: async (url) => opened.push(url),
      fetchImpl: redeemServer,
      ...extra,
    });
  return {
    dir,
    clock,
    opened,
    make,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("config: packaged builds ignore env overrides; unpackaged honours them", async () => {
  const base = { enforced: false, serverUrl: "", publicKey: "" };
  const env = {
    SCORPION_LICENSE_ENFORCED: "true",
    SCORPION_LICENSE_SERVER_URL: "https://x.example",
    SCORPION_LICENSE_PUBLIC_KEY: "k",
  };
  assert.equal(
    loadLicenseConfig({ isPackaged: true, env, base }).enforced,
    false,
  );
  const dev = loadLicenseConfig({ isPackaged: false, env, base });
  assert.equal(dev.enforced, true);
  assert.equal(dev.serverUrl, "https://x.example");
});

test("not enforced: always unlocked, nothing else needed", async () => {
  const svc = createLicenseService({ config: { enforced: false } });
  assert.deepEqual(svc.getStatus(), { enforced: false, unlocked: true });
  assert.equal(svc.isUnlocked(), true);
});

test("enforced without server config fails loudly", async () => {
  assert.throws(
    () => createLicenseService({ config: { enforced: true } }),
    /not configured/,
  );
});

test("redeem: valid code unlocks until expiry; bad codes are refused", async () => {
  const t = setup();
  try {
    const svc = t.make();
    assert.equal(svc.getStatus().reason, "none");
    const exp = t.clock.t + 6 * HOUR;
    const device = svc.getDeviceId();

    assert.equal(
      (await svc.redeem(sign({ d: "other-device-1234567890", exp }))).success,
      false,
    );
    const forged = crypto.generateKeyPairSync("ed25519").privateKey;
    assert.equal(
      (await svc.redeem(sign({ d: device, exp }, forged))).success,
      false,
    );
    assert.equal((await svc.redeem("garbage")).success, false);
    assert.equal(svc.isUnlocked(), false);

    const ok = await svc.redeem(sign({ d: device, exp }));
    assert.equal(ok.success, true);
    assert.equal(ok.status.unlocked, true);
    assert.equal(ok.status.expiresAt, exp);
  } finally {
    t.cleanup();
  }
});

test("expiry: a pass locks on time, also in a running session, and a renewal in the last hour adds up", async () => {
  const t = setup();
  try {
    const svc = t.make();
    const exp = t.clock.t + HOUR;
    await svc.redeem(sign({ d: svc.getDeviceId(), exp }));

    t.clock.t = exp - 1;
    assert.deepEqual(
      [svc.isUnlocked(), svc.getStatus().expiresAt],
      [true, exp],
    );
    t.clock.t = exp;
    assert.deepEqual(
      [svc.getStatus().unlocked, svc.getStatus().reason, svc.getStatus().trial],
      [false, "expired", false],
    );
    assert.equal(t.make().getStatus().reason, "expired");

    await svc.redeem(sign({ d: svc.getDeviceId(), exp: exp + 24 * HOUR }));
    t.clock.t = exp + 24 * HOUR - 1;
    assert.equal(svc.isUnlocked(), true);
  } finally {
    t.cleanup();
  }
});

test("redeem: the server refusal is shown, and offline says so", async () => {
  const t = setup();
  try {
    const refuse = async () => ({
      ok: false,
      status: 409,
      json: async () => ({ error: "used_elsewhere" }),
    });
    assert.match(
      (await t.make({ fetchImpl: refuse }).redeem("ABCD")).error,
      /another computer/,
    );
    const offline = async () => {
      throw new Error("offline");
    };
    assert.match(
      (await t.make({ fetchImpl: offline }).redeem("ABCD")).error,
      /internet/,
    );
  } finally {
    t.cleanup();
  }
});

test("clock rolled back is detected", async () => {
  const t = setup();
  try {
    const svc = t.make();
    await svc.redeem(
      sign({ d: svc.getDeviceId(), exp: t.clock.t + 20 * HOUR }),
    );
    t.clock.t += 5 * HOUR;
    assert.equal(svc.getStatus().unlocked, true);
    t.clock.t -= 5 * HOUR;
    const status = svc.getStatus();
    assert.equal(status.unlocked, false);
    assert.equal(status.reason, "clock");
  } finally {
    t.cleanup();
  }
});

test("a ban survives redeeming an older code and is lifted only by the server", async () => {
  const t = setup();
  try {
    let banned = true;
    const svc = t.make({
      fetchImpl: withRedeem(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ banned }),
      })),
    });
    assert.equal((await svc.refreshRemote()).reason, "banned");
    const redeemed = await svc.redeem(
      sign({ d: svc.getDeviceId(), exp: t.clock.t + HOUR }),
    );
    assert.equal(
      redeemed.status.reason,
      "banned",
      "redeeming does not clear a ban",
    );

    banned = false; // admin unbans
    assert.equal((await svc.refreshRemote()).unlocked, true);
  } finally {
    t.cleanup();
  }
});

test("device id is a hash of the machine id, whatever license.json says", async () => {
  const t = setup();
  try {
    const expected = crypto
      .createHash("sha256")
      .update("scorpion:test-machine")
      .digest("hex");
    assert.equal(t.make().getDeviceId(), expected);
    fs.writeFileSync(
      path.join(t.dir, "license.json"),
      JSON.stringify({ deviceId: "a".repeat(64) }),
    );
    assert.equal(t.make().getDeviceId(), expected);
    fs.rmSync(path.join(t.dir, "license.json"));
    assert.equal(t.make().getDeviceId(), expected);
  } finally {
    t.cleanup();
  }
});

// A server that behaves like /api/status + /api/trial: one expiry per device, then 403.
function trialServer(t, calls = []) {
  const trials = new Map();
  const reply = (body, status = 200) => ({
    ok: status < 400,
    status,
    json: async () => body,
  });
  return async (url, init) => {
    calls.push(new URL(url).pathname);
    if (String(url).includes("/api/status"))
      return reply({
        banned: false,
        freeMode: false,
        plans: [{ name: "1 day", price: 3, days: 1 }],
      });
    const { deviceId } = JSON.parse(init.body);
    if (!trials.has(deviceId)) trials.set(deviceId, t.clock.t + HOUR / 3);
    const exp = trials.get(deviceId);
    return exp > t.clock.t
      ? reply({
          token: sign({ d: deviceId, iat: exp - HOUR / 3, exp, kind: "trial" }),
        })
      : reply({ error: "trial_expired" }, 403);
  };
}

test("trial locks exactly at expiry (no grace) and deleting the cache does not reset it", async () => {
  const t = setup();
  try {
    const fetchImpl = trialServer(t);
    const svc = t.make({ fetchImpl });
    const started = await svc.refreshRemote();
    assert.deepEqual([started.unlocked, started.trial], [true, true]);
    assert.equal(started.plans[0].price, 3);
    const exp = started.expiresAt;

    t.clock.t = exp - 1;
    assert.equal(svc.isUnlocked(), true);
    t.clock.t = exp;
    const locked = svc.getStatus();
    assert.deepEqual(
      [locked.unlocked, locked.reason, locked.trial],
      [false, "expired", true],
    );

    fs.rmSync(path.join(t.dir, "license.json"));
    const again = await t.make({ fetchImpl }).refreshRemote();
    assert.deepEqual(
      [again.unlocked, again.reason, again.trial],
      [false, "expired", true],
    );
  } finally {
    t.cleanup();
  }
});

test("cache deleted during the trial: the same expiry comes back", async () => {
  const t = setup();
  try {
    const fetchImpl = trialServer(t);
    const first = await t.make({ fetchImpl }).refreshRemote();
    fs.rmSync(path.join(t.dir, "license.json"));
    t.clock.t += 5 * 60000;
    assert.equal(
      (await t.make({ fetchImpl }).refreshRemote()).expiresAt,
      first.expiresAt,
    );
  } finally {
    t.cleanup();
  }
});

test("no trial is requested while a pass runs, and an ended pass does not bring one", async () => {
  const t = setup();
  try {
    const calls = [];
    const svc = t.make({ fetchImpl: withRedeem(trialServer(t, calls)) });
    const exp = t.clock.t + HOUR;
    await svc.redeem(sign({ d: svc.getDeviceId(), exp, kind: "paid" }));
    await svc.refreshRemote();
    assert.ok(!calls.includes("/api/trial"));
    t.clock.t = exp + HOUR;
    const trials = async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: "trial_expired" }),
    });
    const status = await t
      .make({
        fetchImpl: withRedeem(async (url) =>
          String(url).includes("/api/trial") ? trials() : trialServer(t)(url),
        ),
      })
      .refreshRemote();
    assert.deepEqual(
      [status.unlocked, status.reason, status.trial],
      [false, "expired", false],
    );
  } finally {
    t.cleanup();
  }
});

test("unreadable machine id: no trial, and a stored hash is kept", async () => {
  const t = setup();
  try {
    const calls = [];
    const options = { machineId: () => null, fetchImpl: trialServer(t, calls) };
    const svc = t.make(options);
    assert.match(svc.getDeviceId(), /^[0-9a-f-]{36}$/);
    assert.equal((await svc.refreshRemote()).unlocked, false);
    assert.ok(!calls.includes("/api/trial"));

    const hash = t.make().getDeviceId();
    const later = t.make(options);
    assert.equal(
      later.getDeviceId(),
      hash,
      "stored hash survives a failed read",
    );
    await later.refreshRemote();
    assert.ok(
      !calls.includes("/api/trial"),
      "a failed read never opens a fresh trial",
    );
  } finally {
    t.cleanup();
  }
});

test("a code issued far in the future (clock a year behind) is refused", async () => {
  const t = setup();
  try {
    const device = t.make().getDeviceId();
    fs.writeFileSync(
      path.join(t.dir, "license.json"),
      JSON.stringify({
        token: sign({
          d: device,
          iat: t.clock.t,
          exp: t.clock.t + HOUR,
          kind: "paid",
        }),
        lastSeen: 0,
      }),
    );
    t.clock.t -= 365 * 24 * HOUR;
    const status = t.make().getStatus();
    assert.deepEqual([status.unlocked, status.reason], [false, "clock"]);
  } finally {
    t.cleanup();
  }
});

test("trial is also timed monotonically: a clock set back a little does not extend it", async () => {
  const t = setup();
  try {
    const mono = { t: 0 };
    const svc = t.make({ mono: () => mono.t });
    await svc.redeem(
      sign({
        d: svc.getDeviceId(),
        iat: t.clock.t,
        exp: t.clock.t + 20 * 60000,
        kind: "trial",
      }),
    );
    assert.equal(svc.isUnlocked(), true);
    mono.t = 21 * 60000;
    t.clock.t -= 5 * 60000; // within the rollback tolerance
    const status = svc.getStatus();
    assert.deepEqual([status.unlocked, status.reason], [false, "expired"]);
  } finally {
    t.cleanup();
  }
});

test("a ban is saved and cleared only when the server says not banned", async () => {
  const t = setup();
  try {
    let body = { banned: true };
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      json: async () => body,
    });
    await t.make({ fetchImpl }).refreshRemote();
    const restarted = t.make({
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    assert.equal(
      restarted.getStatus().reason,
      "banned",
      "survives a restart while offline",
    );
    body = { banned: false };
    assert.equal((await t.make({ fetchImpl }).refreshRemote()).reason, "none");
  } finally {
    t.cleanup();
  }
});

test("packaged builds sell on the website; a test server sells on its own page", async () => {
  const t = setup({ buyUrl: "https://interviewnote.tech/#pricing" });
  try {
    await t.make().openBuyPage();
    assert.deepEqual(t.opened, ["https://interviewnote.tech/#pricing"]);
    assert.equal(
      loadLicenseConfig({ isPackaged: true, env: {} }).buyUrl,
      "https://interviewnote.tech/#pricing",
    );
    assert.equal(
      loadLicenseConfig({
        isPackaged: false,
        env: { SCORPION_LICENSE_SERVER_URL: "http://localhost:8787" },
      }).buyUrl,
      "",
    );
  } finally {
    t.cleanup();
  }
});

test("openBuyPage opens the server buy page without any computer id", async () => {
  const t = setup();
  try {
    const svc = t.make();
    assert.equal((await svc.openBuyPage()).success, true);
    assert.deepEqual(t.opened, ["https://lic.example.com/buy"]);
    const failing = t.make({
      openExternal: async () => {
        throw new Error("no browser");
      },
    });
    assert.equal((await failing.openBuyPage()).success, false);
  } finally {
    t.cleanup();
  }
});

test("refreshRemote: ban locks the device, free mode unlocks it, offline changes nothing", async () => {
  const t = setup();
  try {
    let svc = t.make({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ banned: true }),
      }),
    });
    await svc.redeem(sign({ d: svc.getDeviceId(), exp: t.clock.t + HOUR }));
    assert.equal((await svc.refreshRemote()).reason, "banned");

    // Fresh device (no stored token) on a free day gets a token from /api/free.
    fs.rmSync(path.join(t.dir, "license.json"));
    const exp = t.clock.t + 5 * HOUR;
    svc = t.make({
      fetchImpl: async (url, init) => {
        if (String(url).includes("/api/status")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ banned: false, freeMode: true }),
          };
        }
        const deviceId = JSON.parse(init.body).deviceId;
        return {
          ok: true,
          status: 200,
          json: async () => ({ token: sign({ d: deviceId, exp }) }),
        };
      },
    });
    assert.equal((await svc.refreshRemote()).unlocked, true);

    const offline = t.make({
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    assert.equal(
      (await offline.refreshRemote()).unlocked,
      true,
      "keeps the stored valid token",
    );
  } finally {
    t.cleanup();
  }
});

// Fake server whose free mode can be flipped; the trial of this computer is already used up.
function freeModeServer(t, admin) {
  return async (url, init) => {
    if (admin.offline) throw new Error("offline");
    const path = new URL(url).pathname;
    const reply = (status, body) => ({
      ok: status === 200,
      status,
      json: async () => body,
    });
    if (path === "/api/status")
      return reply(200, { banned: false, freeMode: admin.freeMode });
    const d = JSON.parse(init.body).deviceId;
    if (path === "/api/free")
      return admin.freeMode
        ? reply(200, {
            token: sign({ d, iat: t.clock.t, exp: admin.midnight, kind: "free" }),
          })
        : reply(403, { error: "not_free" });
    if (path === "/api/trial")
      return admin.paidUntil
        ? reply(200, { token: sign({ d, exp: admin.paidUntil, kind: "paid" }) })
        : reply(403, { error: "trial_expired" });
    throw new Error(`unexpected request ${path}`);
  };
}

test("free mode switched off: an open session goes on, the next launch shows the paywall", async () => {
  const t = setup();
  try {
    const admin = { freeMode: true, midnight: t.clock.t + 6 * HOUR };
    const fetchImpl = freeModeServer(t, admin);
    const open = t.make({ fetchImpl });
    assert.equal((await open.refreshRemote()).free, true);

    admin.freeMode = false;
    assert.equal(
      (await open.refreshRemote()).unlocked,
      true,
      "the hourly check does not lock a running session",
    );

    const next = await t.make({ fetchImpl }).refreshRemote();
    assert.equal(next.unlocked, false);
    assert.equal(next.reason, "expired");

    admin.freeMode = true;
    assert.equal((await t.make({ fetchImpl }).refreshRemote()).free, true);
  } finally {
    t.cleanup();
  }
});

test("free mode switched off: a paid pass comes back at the next launch", async () => {
  const t = setup();
  try {
    const admin = { freeMode: true, midnight: t.clock.t + 6 * HOUR };
    const fetchImpl = freeModeServer(t, admin);
    await t.make({ fetchImpl }).refreshRemote();

    admin.freeMode = false;
    admin.paidUntil = t.clock.t + 24 * HOUR;
    const status = await t.make({ fetchImpl }).refreshRemote();
    assert.equal(status.unlocked, true);
    assert.equal(status.free, false);
    assert.equal(status.expiresAt, admin.paidUntil);
  } finally {
    t.cleanup();
  }
});

test("free mode also covers a computer with a paid pass", async () => {
  const t = setup();
  try {
    const admin = { freeMode: false, midnight: t.clock.t + 6 * HOUR };
    admin.paidUntil = t.clock.t + 5 * HOUR;
    const svc = t.make({ fetchImpl: freeModeServer(t, admin) });
    assert.equal((await svc.refreshRemote()).free, false);

    admin.freeMode = true;
    const status = await svc.refreshRemote();
    assert.equal(status.free, true);
    assert.equal(status.expiresAt, admin.paidUntil, "the paid pass is kept");

    t.clock.t += 4 * HOUR;
    assert.equal(
      (await svc.refreshRemote()).expiresAt,
      admin.midnight,
      "a free day takes over before the pass ends",
    );
  } finally {
    t.cleanup();
  }
});

test("free access that could not be re-checked at launch lasts until midnight, then says it was free", async () => {
  const t = setup();
  try {
    const admin = { freeMode: true, midnight: t.clock.t + 6 * HOUR };
    const fetchImpl = freeModeServer(t, admin);
    await t.make({ fetchImpl }).refreshRemote();

    admin.freeMode = false;
    admin.offline = true;
    const svc = t.make({ fetchImpl });
    assert.equal((await svc.refreshRemote()).unlocked, true);
    admin.offline = false;
    assert.equal(
      (await svc.refreshRemote()).unlocked,
      true,
      "coming back online does not lock a running session",
    );

    t.clock.t = admin.midnight;
    const ended = await svc.refreshRemote();
    assert.equal(ended.unlocked, false);
    assert.equal(ended.free, true, "not announced as an ended pass");
  } finally {
    t.cleanup();
  }
});

test("build output names differ between personal and public builds", async () => {
  const { artifactNameArgs } = require("../scripts/license-config");
  const names = (mode) => artifactNameArgs(mode).map((a) => a.split("=")[1]);
  assert.deepEqual(names("internal"), [
    "InterviewNote-personal.exe",
    "InterviewNote-personal-Setup.exe",
    "InterviewNote-personal-${version}-${arch}.${ext}",
    "InterviewNote-personal-${version}.${ext}",
  ]);
  assert.deepEqual(names("public"), [
    "InterviewNote.exe",
    "InterviewNote-Setup.exe",
    "InterviewNote-${version}-${arch}.${ext}",
    "InterviewNote-${version}.${ext}",
  ]);
});

// Fake server for the startup check: `answer` is what /api/v1/app/startup-check returns (null = unreachable).
function checkServer(state) {
  return async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/redeem") return redeemServer(url, init);
    if (path === "/api/v1/app/startup-check") {
      state.sent = JSON.parse(init.body);
      if (!state.answer) throw new Error("offline");
      return { ok: true, status: 200, json: async () => state.answer };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

const answer = (extra) => ({
  status: "active",
  current_version: "1.0.0",
  latest_version: "1.2.0",
  force_update: false,
  title: "",
  message: "",
  download_url: "",
  ...extra,
});

async function paidService(t, server, extra = {}) {
  const svc = t.make({
    appVersion: "1.0.0",
    platform: "windows",
    fetchImpl: checkServer(server),
    ...extra,
  });
  await svc.redeem(sign({ d: svc.getDeviceId(), exp: t.clock.t + 48 * HOUR }));
  return svc;
}

test("startup check: locked until answered, sends version and platform, active proceeds", async () => {
  const t = setup();
  try {
    const server = { answer: answer() };
    const svc = await paidService(t, server);
    assert.equal(
      svc.getStatus().reason,
      "checking",
      "nothing runs before the server answers",
    );
    const status = await svc.refreshRemote();
    assert.deepEqual(server.sent, {
      app_version: "1.0.0",
      platform: "windows",
      device_id: svc.getDeviceId(),
    });
    assert.deepEqual([status.unlocked, status.update], [true, null]);
  } finally {
    t.cleanup();
  }
});

test("startup check: soft update keeps the app usable and carries the notice", async () => {
  const t = setup();
  try {
    const server = {
      answer: answer({
        status: "update_available",
        title: "Update Available",
        message: "Version 1.2.0 is out.",
        download_url: "https://dl.example.com/app",
      }),
    };
    const svc = await paidService(t, server);
    const status = await svc.refreshRemote();
    assert.equal(status.unlocked, true);
    assert.deepEqual(status.update, {
      force: false,
      title: "Update Available",
      message: "Version 1.2.0 is out.",
      latestVersion: "1.2.0",
      currentVersion: "1.0.0",
      hasLink: true,
    });
    assert.deepEqual(await svc.openUpdatePage(), { success: true });
    assert.deepEqual(t.opened, ["https://dl.example.com/app"]);
  } finally {
    t.cleanup();
  }
});

test("startup check: blocked version is locked even with a valid pass, and stays locked offline", async () => {
  const t = setup();
  try {
    const server = {
      answer: answer({
        status: "blocked",
        force_update: true,
        title: "Update Required",
        message: "Version 1.0.0 is no longer supported.",
        download_url: "https://dl.example.com/app",
      }),
    };
    const svc = await paidService(t, server);
    const status = await svc.refreshRemote();
    assert.deepEqual(
      [
        status.unlocked,
        status.reason,
        status.update.force,
        status.update.message,
      ],
      [false, "update_required", true, "Version 1.0.0 is no longer supported."],
    );

    server.answer = null; // going offline does not lift it
    assert.equal(
      (
        await t
          .make({ appVersion: "1.0.0", fetchImpl: checkServer(server) })
          .refreshRemote()
      ).reason,
      "update_required",
    );

    // The admin unblocks: the next check lifts it.
    server.answer = answer();
    assert.equal((await svc.refreshRemote()).unlocked, true);
  } finally {
    t.cleanup();
  }
});

test("startup check: a saved answer for an older version does not apply after an upgrade", async () => {
  const t = setup();
  try {
    const server = {
      answer: answer({ status: "blocked", force_update: true }),
    };
    await (await paidService(t, server)).refreshRemote();
    server.answer = null;
    const upgraded = t.make({
      appVersion: "1.2.0",
      fetchImpl: checkServer(server),
    });
    assert.equal(
      (await upgraded.refreshRemote()).reason,
      "offline",
      "no saved answer for 1.2.0, so the offline policy decides",
    );
  } finally {
    t.cleanup();
  }
});

test("startup check: offline policy is a grace period from the last good answer, or always require the server", async () => {
  const t = setup({ startupCheck: { offlineGraceHours: 24 } });
  try {
    const server = { answer: answer() };
    const svc = await paidService(t, server);
    server.answer = null;
    assert.equal(
      (await svc.refreshRemote()).reason,
      "offline",
      "never reached the server: no grace",
    );

    server.answer = answer();
    await svc.refreshRemote();
    server.answer = null;
    assert.equal(
      (await svc.refreshRemote()).unlocked,
      true,
      "inside the grace period",
    );
    t.clock.t += 25 * HOUR;
    await svc.redeem(
      sign({ d: svc.getDeviceId(), exp: t.clock.t + 48 * HOUR }),
    );
    assert.equal((await svc.refreshRemote()).reason, "offline", "grace over");
  } finally {
    t.cleanup();
  }

  const strict = setup({ startupCheck: { offlineGraceHours: 0 } });
  try {
    const server = { answer: answer() };
    const svc = await paidService(strict, server);
    await svc.refreshRemote();
    server.answer = null;
    assert.equal(
      (await svc.refreshRemote()).reason,
      "offline",
      "connectivity required every time",
    );
  } finally {
    strict.cleanup();
  }
});

test("startup check: an unreachable server times out instead of hanging the launch", async () => {
  const t = setup({ startupCheck: { timeoutMs: 50 } });
  // AbortSignal.timeout does not keep Node running, and nothing else is pending here.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const hang = (url, init) =>
      String(url).includes("startup-check")
        ? new Promise((_resolve, reject) =>
            init.signal.addEventListener("abort", () =>
              reject(new Error("timeout")),
            ),
          )
        : Promise.reject(new Error("offline"));
    const svc = t.make({ appVersion: "1.0.0", fetchImpl: hang });
    const started = Date.now();
    assert.equal((await svc.refreshRemote()).reason, "offline");
    assert.ok(Date.now() - started < 2000);
  } finally {
    clearInterval(keepAlive);
    t.cleanup();
  }
});

test("a reinstalled app gets its paid pass back through the trial request", async () => {
  const { clock, make, cleanup } = setup();
  try {
    const exp = clock.t + 8 * 24 * HOUR;
    const service = make({
      fetchImpl: async (url) => ({
        ok: true,
        status: 200,
        json: async () =>
          String(url).endsWith("/api/trial")
            ? {
                token: sign({
                  d: service.getDeviceId(),
                  iat: clock.t - HOUR,
                  exp,
                  kind: "paid",
                }),
              }
            : { banned: false, plans: [] },
      }),
    });
    assert.equal(service.isUnlocked(), false);
    const status = await service.refreshRemote();
    assert.equal(status.unlocked, true);
    assert.equal(status.trial, false);
    assert.equal(status.expiresAt, exp);
    clock.t = exp - 1;
    assert.equal(service.isUnlocked(), true, "no gap before the very end");
    clock.t = exp + 1;
    assert.equal(service.isUnlocked(), false);
  } finally {
    cleanup();
  }
});

test("a collapsed window hides the paywall so it can be expanded again", () => {
  const css = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../src/windows/assistant/styles.css"),
    "utf8",
  );
  assert.match(css, /body:has\(\.hud-collapsed\)\s+:is\([^)]*\.license-overlay[^)]*\)\s*\{\s*display:\s*none/);
});

test("a clock that was once far ahead stops locking once the server confirms the time", async () => {
  const t = setup();
  try {
    let serverTime;
    const fetchImpl = async (url, init) => ({
      ...(await redeemServer(url, init)),
      headers: { get: () => new Date(serverTime).toUTCString() },
    });
    const svc = t.make({ fetchImpl });
    const right = t.clock.t;
    t.clock.t = right + 1000 * HOUR;
    svc.getStatus();
    t.clock.t = right;
    assert.equal(svc.getStatus().reason, "clock");
    const code = sign({ d: svc.getDeviceId(), exp: right + 20 * HOUR });

    serverTime = right + 1000 * HOUR; // the server disagrees: still locked
    await svc.redeem(code);
    assert.equal(svc.getStatus().reason, "clock");

    serverTime = right;
    await svc.redeem(code);
    assert.equal(svc.getStatus().unlocked, true);
  } finally {
    t.cleanup();
  }
});

test("a public build refuses a key or server that is not the live one", () => {
  const { applyLicenseConfig } = require("../scripts/license-config");
  for (const name of ["SCORPION_LICENSE_PUBLIC_KEY", "SCORPION_LICENSE_SERVER_URL"]) {
    assert.throws(() => applyLicenseConfig("public", { [name]: "other" }), /does not match/);
  }
});

test("one request is enough: the startup check also carries ban, free mode and prices", async () => {
  const t = setup();
  try {
    const asked = [];
    const account = { banned: false, freeMode: false, plans: [{ id: 1 }] };
    const make = () =>
      t.make({
        appVersion: "1.0.0",
        platform: "windows",
        fetchImpl: async (url, init) => {
          const { pathname } = new URL(url);
          asked.push(pathname);
          if (pathname === "/api/redeem") return redeemServer(url, init);
          return {
            ok: true,
            status: 200,
            json: async () => answer({ account }),
          };
        },
      });
    const svc = make();
    await svc.redeem(sign({ d: svc.getDeviceId(), exp: t.clock.t + HOUR }));
    asked.length = 0;
    const status = await svc.refreshRemote();
    assert.deepEqual(asked, ["/api/v1/app/startup-check"]);
    assert.equal(status.unlocked, true);
    assert.deepEqual(status.plans, [{ id: 1 }]);
    assert.equal(
      status.computerId.replace("-", "").toLowerCase(),
      svc.getDeviceId().slice(0, 8),
    );

    account.banned = true;
    assert.equal((await svc.refreshRemote()).reason, "banned");
  } finally {
    t.cleanup();
  }
});

test("free mode switched off: the next launch never shows the app unlocked first", async () => {
  const t = setup();
  try {
    const shown = [];
    const device = t.make().getDeviceId();
    const token = sign({ d: device, exp: t.clock.t + HOUR, kind: "free" });
    await t.make().redeem(token);
    const svc = t.make({
      appVersion: "1.0.0",
      platform: "windows",
      onChange: (status) => shown.push(status.unlocked),
      fetchImpl: async (url) =>
        String(url).includes("startup-check")
          ? {
              ok: true,
              status: 200,
              json: async () => answer({ account: { freeMode: false } }),
            }
          : {
              ok: false,
              status: 403,
              json: async () => ({ error: "trial_expired" }),
            },
    });
    await svc.refreshRemote();
    assert.deepEqual(shown, [false, false]);
  } finally {
    t.cleanup();
  }
});

test("free mode: an open app renews its free day before midnight, so it never locks", async () => {
  const t = setup();
  try {
    let asked = 0;
    const svc = t.make({
      appVersion: "1.0.0",
      platform: "windows",
      fetchImpl: async (url) => {
        const isFree = String(url).includes("/api/free");
        if (isFree) asked += 1;
        const exp = asked === 1 ? t.clock.t + 3 * HOUR : t.clock.t + 25 * HOUR;
        return {
          ok: true,
          status: 200,
          json: async () =>
            isFree
              ? { token: sign({ d: svc.getDeviceId(), iat: t.clock.t, exp, kind: "free" }) }
              : answer({ account: { freeMode: true } }),
        };
      },
    });
    assert.equal((await svc.refreshRemote()).free, true);
    await svc.refreshRemote();
    assert.equal(asked, 1, "plenty of time left: no extra request");
    t.clock.t += 2 * HOUR;
    await svc.refreshRemote();
    assert.equal(asked, 2);
    t.clock.t += 2 * HOUR;
    assert.equal(svc.getStatus().unlocked, true);
  } finally {
    t.cleanup();
  }
});
