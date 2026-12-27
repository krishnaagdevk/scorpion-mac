// A script that looks up an id missing from the page throws during startup, and everything set up
// after it (window drag and resize among them) silently never happens.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const dir = path.join(__dirname, "../src/windows/assistant");

test("every element preferences.js looks up is in renderer.html", () => {
  const html = fs.readFileSync(path.join(dir, "renderer.html"), "utf8");
  const code = fs.readFileSync(path.join(dir, "renderer/features/settings/preferences.js"), "utf8");
  const missing = [...code.matchAll(/byId\("([^"]+)"\)/g)]
    .map((match) => match[1])
    .filter((id) => !html.includes(`id="${id}"`));
  assert.deepStrictEqual(missing, []);
});
