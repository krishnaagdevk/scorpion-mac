const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const pkg = require("../package.json");
const { patchManifest } = require("../scripts/store-manifest");

test("the app shows one name everywhere", () => {
  const { build } = pkg;
  for (const name of [pkg.description, pkg.author, build.productName, build.nsis.shortcutName]) {
    assert.equal(name, "InterviewNote");
  }
  const html = fs.readFileSync(path.join(__dirname, "../src/windows/assistant/renderer.html"), "utf8");
  assert.match(html, /<title>InterviewNote<\/title>/); // the only page
});

test("the Store manifest gets a current Windows version and the microphone", () => {
  const raw = fs.readFileSync(
    path.join(path.dirname(require.resolve("app-builder-lib/package.json")), "templates/appx/appxmanifest.xml"),
    "utf8",
  );
  // electron-builder v26 injects <Capabilities> via ${capabilities} before calling appxManifestCreated.
  const template = raw.replace("${capabilities}", "<Capabilities></Capabilities>");
  const xml = patchManifest(template);
  assert.match(xml, /MinVersion="10\.0\.17763\.0" MaxVersionTested="10\.0\.26100\.0"/);
  assert.match(xml, /<DeviceCapability Name="microphone"\/>\s*<\/Capabilities>/);
  assert.throws(() => patchManifest("<Package/>"));
});
