"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const {
  setUpAntigravity,
  setUpClis,
  setUpOpenCode,
  signInToAntigravity,
} = require("../src/services/ai/cli-setup");
const {
  installOpenCodeWithNpm,
} = require("../src/services/ai/opencode-installer");
const {
  downloadVerified,
  installNode,
} = require("../src/services/ai/node-installer");
const {
  setDiscoveredOpenCodeModels,
  getOpenCodeModels,
  getDefaultOpenCodeModel,
  pickThinkingVariant,
} = require("../src/config");

const recorder = () => {
  const stages = [];
  const ready = [];
  return {
    stages,
    ready,
    onStatus: (s) => stages.push(s.stage),
    onCliReady: (p) => ready.push(p),
  };
};

const nodeOptions = (over = {}) => ({
  platform: "win32",
  persistPath: async () => {},
  addToPath: () => {},
  ...over,
});

test("a computer that has Node.js keeps it", async () => {
  const result = await installNode(
    nodeOptions({
      find: () => "nodedir",
      installZip: () => assert.fail("must not download"),
    }),
  );
  assert.deepEqual(result, {
    success: true,
    alreadyInstalled: true,
    dir: "nodedir",
  });
});

test("a fresh computer gets Node.js from nodejs.org, on PATH", async () => {
  const persisted = [];
  const options = nodeOptions({
    find: () => undefined,
    installZip: async () => "zipdir",
    persistPath: async (d) => persisted.push(d),
  });
  assert.equal((await installNode(options)).dir, "zipdir");
  assert.deepEqual(persisted, ["zipdir"]);

  const failed = await installNode({
    ...options,
    installZip: async () => {
      throw new Error("offline");
    },
  });
  assert.deepEqual(failed, { success: false, error: "offline" });
});

test("an interrupted download continues, and a damaged one is refused", async () => {
  const body = crypto.randomBytes(300_000);
  const digest = crypto.createHash("sha256").update(body).digest("hex");
  const ranges = [];
  const server = http.createServer((req, res) => {
    ranges.push(req.headers.range);
    const from = Number(req.headers.range?.match(/\d+/)[0] || 0);
    if (from >= body.length) return res.writeHead(416).end();
    res.writeHead(from ? 206 : 200, { "Content-Length": body.length - from });
    res.end(body.subarray(from));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "setup-download-"));
  const file = path.join(dir, "tool.exe");
  const percents = [];
  const options = {
    algorithm: "sha256",
    digest,
    onPercent: (p) => percents.push(p),
  };
  try {
    for (const already of [0, 100_000, body.length]) {
      if (already) fs.writeFileSync(`${file}.part`, body.subarray(0, already));
      await downloadVerified(url, file, options);
      assert.ok(fs.readFileSync(file).equals(body));
    }
    assert.deepEqual(ranges, [undefined, "bytes=100000-", "bytes=300000-"]);
    assert.equal(percents.at(-1), 100);

    fs.writeFileSync(`${file}.part`, "garbage");
    await assert.rejects(downloadVerified(url, file, options), /damaged/);
    assert.equal(fs.existsSync(`${file}.part`), false, "next time from zero");
    assert.ok(fs.existsSync(file), "the good copy stays");
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true });
  }
});

test("OpenCode is installed by npm, without a shell", async () => {
  const ran = [];
  await installOpenCodeWithNpm({
    emit: () => {},
    ensureNode: async () => ({ success: true, dir: "nodedir" }),
    run: async (file, args) =>
      ran.push(`${path.basename(file)} ${args.join(" ")}`),
  });
  assert.equal(ran.length, 1);
  assert.match(ran[0], /^node\.exe .*npm-cli\.js install -g .*@opencode\/cli/);
});

test("failures are retried and logged, and do not stop the other tools", async () => {
  const log = recorder();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "setup-log-"));
  let tries = 0;
  const allInstalled = await setUpClis({
    ...log,
    dataDir,
    retryDelayMs: 1,
    findBrowser: () => "browser", // never install on the computer that runs the test
    needed: false,
    installNodeJs: async () => ({ success: false, error: "no network" }),
    isInstalled: async () => false,
    ensureReady: async () =>
      ++tries < 3 ? { success: false, error: "cut off" } : { success: true },
    install: async () => ({ success: true, alreadyInstalled: false }),
    isSignedIn: async () => true,
  });
  assert.equal(allInstalled, false);
  assert.deepEqual(log.ready.sort(), ["antigravity", "opencode"]);
  const text = fs.readFileSync(path.join(dataDir, "cli-setup.log"), "utf8");
  assert.equal(text.match(/node error: .*no network/g).length, 3);
  assert.match(text, /opencode ready/);
  fs.rmSync(dataDir, { recursive: true });
});

test("Antigravity: install, ask for the account once, then report ready", async () => {
  const log = recorder();
  const options = {
    ...log,
    install: async () => ({ success: true, alreadyInstalled: false }),
    isSignedIn: async () => false,
    signIn: async () => ({ success: true }),
  };
  assert.equal((await setUpAntigravity(options)).signedIn, true);
  assert.deepEqual(log.stages, ["action", "ready"]);
  assert.deepEqual(log.ready, ["antigravity"]);

  const later = await setUpAntigravity({
    ...options,
    shouldPromptLogin: () => false,
    signIn: () => assert.fail("must not open the browser"),
  });
  assert.equal(later.signedIn, false);
});

test("a computer that is already set up is left alone", async () => {
  const log = recorder();
  await setUpAntigravity({
    ...log,
    install: async () => ({ success: true, alreadyInstalled: true }),
    isSignedIn: async () => true,
  });
  await setUpOpenCode({
    ...log,
    isInstalled: async () => true,
    ensureReady: () => assert.fail("must not install"),
  });
  assert.deepEqual([log.stages, log.ready], [[], []]);
});

test("sign-in is confirmed with agy, not assumed", async () => {
  let signedIn = false;
  const calls = [];
  const run = (completes) => async (args) => {
    calls.push(args.join(" "));
    if (args.length === 1) signedIn = completes;
    return { ok: signedIn, output: "" };
  };
  assert.equal((await signInToAntigravity({ run: run(false) })).success, false);
  assert.equal((await signInToAntigravity({ run: run(true) })).success, true);
  assert.deepEqual(calls.slice(0, 3), [
    "login --status",
    "login",
    "login --status",
  ]);
});

test("OpenCode: Cloudflare is hidden and the default model can think less", () => {
  setDiscoveredOpenCodeModels([
    { id: "opencode/big-pickle", isFree: true },
    { id: "opencode/flash-free", isFree: true, variants: ["high", "low"] },
    {
      id: "cloudflare-workers-ai/@cf/openai/gpt-oss-20b",
      provider: "cloudflare-workers-ai",
    },
  ]);
  assert.deepEqual(getOpenCodeModels(), [
    "opencode/big-pickle",
    "opencode/flash-free",
  ]);
  assert.equal(getDefaultOpenCodeModel(), "opencode/flash-free");
  assert.equal(pickThinkingVariant(["high", "low"], undefined), "low");
  assert.equal(pickThinkingVariant(["high", "low"], "high"), "high");
  assert.equal(pickThinkingVariant([], "high"), undefined);
});
