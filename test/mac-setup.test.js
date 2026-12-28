const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { installChrome, isOlder, setUpAudioDriver, setUpBrowser } = require("../src/services/system/mac-setup");

const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mac-setup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("Chrome is installed only on a Mac without a browser", async () => {
  let installs = 0;
  const options = { platform: "darwin", findBrowser: () => null, installBrowser: async () => { installs += 1; } };
  await setUpBrowser({ ...options, platform: "win32" });
  await setUpBrowser({ ...options, findBrowser: () => "/Applications/Google Chrome.app" });
  assert.equal(installs, 0);
  await setUpBrowser(options);
  assert.equal(installs, 1);
});

// Stands in for the macOS tools; `ditto` really makes the folder.
const macTools = ({ macOS = "15.2", signed = true, ran = [] } = {}) => async (file, args) => {
  const tool = path.posix.basename(file);
  ran.push(`${tool} ${args[0]}`);
  if (tool === "codesign" && !signed) throw new Error("not signed by Google");
  if (tool === "plutil") return "13.0\n";
  if (tool === "sw_vers") return `${macOS}\n`;
  if (tool === "ditto") fs.mkdirSync(args[1]);
  return "";
};

test("Chrome: checked, copied, and nothing is left behind when a check fails", async (t) => {
  const folder = tempDir(t);
  const install = (options) =>
    installChrome({ folder, fetchFile: async (_url, file) => fs.writeFileSync(file, "dmg"), run: macTools(options) });
  const ran = [];
  await assert.rejects(install({ signed: false, ran }), /not signed/);
  assert.equal(ran.at(-1), "hdiutil detach");
  await assert.rejects(install({ macOS: "12.7.6" }), /needs macOS 13\.0/);
  assert.deepEqual(fs.readdirSync(folder), []);
  await install();
  assert.deepEqual(fs.readdirSync(folder), ["Google Chrome.app"]);
});

test("macOS versions are compared as numbers", () => {
  assert.equal(isOlder("12.7.6", "13.0"), true);
  assert.equal(isOlder("9.10", "9.9"), false);
  assert.equal(isOlder("13", "13.0"), false);
  assert.equal(isOlder("26.1", "13.0"), false);
});

test("macOS 12 audio: the installer opens once, sound is routed once after the restart", async (t) => {
  const dataDir = tempDir(t);
  const helper = path.join(dataDir, "helper");
  const driver = path.join(dataDir, "driver");
  fs.writeFileSync(helper, "");
  const ran = [];
  const stages = [];
  let active = false;
  const launch = (more = {}) => setUpAudioDriver({
    needed: true,
    dataDir,
    helper,
    driver,
    onStatus: ({ stage }) => stages.push(stage),
    fetchFile: async () => {},
    run: async (file, args) => {
      if (args[0] === "check") { if (!active) throw new Error("no driver"); return; }
      ran.push(path.basename(file) === "open" ? "installer" : args[0]);
    },
    ...more,
  });
  await launch({ needed: false }); // macOS 13 and later
  assert.deepEqual(ran, []);
  await launch(); // the user closes the installer
  await launch();
  assert.deepEqual(ran, ["installer"]);
  fs.writeFileSync(driver, "");
  await launch(); // installed, not restarted
  assert.equal(stages.at(-1), "action");
  active = true;
  await launch();
  await launch();
  assert.deepEqual(ran, ["installer", "on"]);
});

test("macOS 12 audio: a BlackHole the user already had keeps their own sound output", async (t) => {
  const dataDir = tempDir(t);
  const helper = path.join(dataDir, "helper");
  fs.writeFileSync(helper, "");
  await setUpAudioDriver({
    needed: true,
    dataDir,
    helper,
    run: async (_file, args) => assert.equal(args[0], "check"),
  });
});
