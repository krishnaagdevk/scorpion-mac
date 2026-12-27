"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { buildAgyEnv } = require("../src/services/ai/antigravity-service");
const {
  ISOLATED_OPENCODE_WORKSPACE,
} = require("../src/services/ai/opencode-service");

test("Antigravity uses a clean profile on Windows only, and can fall back", () => {
  assert.match(buildAgyEnv(true, "win32").USERPROFILE, /app-agy-home$/);
  assert.strictEqual(
    buildAgyEnv(false, "win32").USERPROFILE,
    process.env.USERPROFILE,
  );
  assert.strictEqual(buildAgyEnv(true, "darwin").HOME, process.env.HOME);
});

test("OpenCode workspace config leaves skills out and never approves a tool by itself", () => {
  const config = JSON.parse(
    fs.readFileSync(
      path.join(ISOLATED_OPENCODE_WORKSPACE, "opencode.json"),
      "utf8",
    ),
  );
  assert.deepStrictEqual(config.permission, { "*": "ask", skill: "deny" });
});
