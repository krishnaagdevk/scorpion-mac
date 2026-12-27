"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (file) => fs.readFileSync(path.join(__dirname, "../src/windows/assistant", file), "utf8");

test("the app opens dark, from the first paint, unless light was chosen", () => {
  assert.match(read("renderer.html"), /<body class="theme-dark">/);
  const source = read("renderer.js").match(/function parseThemePreference[\s\S]*?(?=function resolveInitialThemePreference)/)[0];
  const load = (saved) =>
    new Function("window", `const THEME_STORAGE_KEY = "t", THEME_LIGHT = "light", THEME_DARK = "dark"; ${source}; return normalizeTheme(loadStoredThemePreference());`)(
      { localStorage: { getItem: () => saved } },
    );
  assert.deepEqual([null, "junk", "dark", "light"].map(load), ["dark", "dark", "dark", "light"]);
});
