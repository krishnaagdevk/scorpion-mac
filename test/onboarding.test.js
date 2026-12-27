"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  ONBOARDING_STEPS,
  createOnboarding,
} = require("../src/windows/assistant/onboarding");
const {
  getKeyboardShortcutById,
  getKeyboardShortcuts,
} = require("../src/config");
const {
  getDefaultAppState,
  sanitizeAppState,
} = require("../src/services/state/app-state");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

test("onboarding starts with speech, and every link in it is one the app may open", () => {
  assert.match(ONBOARDING_STEPS[0].title, /speech/i);
  const allowed = read("src/main-process/start-application.js").match(/HELP_LINKS\s*=\s*new Set\(\[([^\]]*)\]\)/)[1];
  for (const { link } of ONBOARDING_STEPS) {
    if (link) assert.ok(allowed.includes(`"${link.url}"`), link.url);
  }
});

test("onboarding has 6 steps with real shortcuts", () => {
  assert.equal(ONBOARDING_STEPS.length, 6);
  const html = read("src/windows/assistant/renderer.html");
  ONBOARDING_STEPS.forEach((_, i) => assert.ok(html.includes(`data-go="${i}"`) && html.includes(`data-step="${i}"`)));
  for (const id of ONBOARDING_STEPS.flatMap((step) => step.shortcutIds)) {
    assert.match(getKeyboardShortcutById(id).accelerator, /^Alt\+Shift\+/);
  }
});

test("onboarding copy stays accurate", () => {
  const copy = ONBOARDING_STEPS.map(
    (step) => [step.title, step.body, ...step.list].join(" ") + " " + step.keys.join(" "),
  ).join(" ");
  assert.ok(!copy.includes("Ctrl"));
  assert.doesNotMatch(
    copy,
    /stealth|invisib|undetect|proctor|task manager|screen ?share/i,
  );
  assert.match(ONBOARDING_STEPS[1].list.join(" "), /does not read your screen/i);
});

test("hasSeenOnboarding is a guarded boolean", () => {
  assert.equal(getDefaultAppState().hasSeenOnboarding, false);
  assert.equal(
    sanitizeAppState({ hasSeenOnboarding: true }).hasSeenOnboarding,
    true,
  );
  assert.equal(
    sanitizeAppState({ hasSeenOnboarding: "yes" }).hasSeenOnboarding,
    false,
  );
});

test("mark-onboarding-seen is wired and not license gated", () => {
  const main = read("src/main-process/start-application.js");
  assert.match(main, /secureIpc\.handle\(['"]mark-onboarding-seen['"]/);
  const licensed = main.match(
    /const LICENSED_CHANNELS = new Set\(\[[\s\S]*?\]\)/,
  )[0];
  assert.ok(!licensed.includes("mark-onboarding-seen"));
  for (const file of ["preload/actions.js", "preload.bundle.js"]) {
    assert.match(
      read("src/windows/assistant/" + file),
      /['"]mark-onboarding-seen['"]/,
    );
  }
});

test("wizard navigates, traps Escape and reports seen once", () => {
  const node = () => ({
    dataset: {},
    listeners: {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    appendChild() {},
    replaceChildren() {},
    focus() {},
  });
  const nodes = {};
  let keydown = null;
  const root = {
    hidden: true,
    ownerDocument: {
      createElement: node,
      addEventListener: (_type, fn) => {
        keydown = fn;
      },
      removeEventListener: () => {
        keydown = null;
      },
    },
    querySelector: (selector) => (nodes[selector] ||= node()),
    querySelectorAll: () => [],
  };
  const app = { inert: false };
  let seen = 0;
  const wizard = createOnboarding({
    root,
    shortcuts: getKeyboardShortcuts(),
    inertTargets: [app, null],
    onClose: () => {
      seen += 1;
    },
  });
  const click = (id) => nodes["#" + id].listeners.click();

  wizard.open();
  assert.equal(wizard.isOpen(), true);
  assert.equal(app.inert, true);
  assert.equal(nodes["#onb-back"].disabled, true);
  click("onb-next");
  click("onb-next");
  click("onb-next");
  click("onb-next");
  click("onb-next");
  assert.equal(nodes["#onb-progress"].textContent, "Step 6 of 6");
  assert.equal(nodes["#onb-next"].textContent, "Done");
  click("onb-next");
  assert.equal(wizard.isOpen(), false);
  assert.equal(app.inert, false);
  assert.equal(seen, 1);

  wizard.open();
  assert.equal(nodes["#onb-progress"].textContent, "Step 1 of 6");
  let stopped = false;
  keydown({
    key: "Escape",
    preventDefault() {},
    stopPropagation() {
      stopped = true;
    },
  });
  assert.equal(stopped, true);
  wizard.close();
  assert.equal(seen, 2);
  assert.equal(keydown, null);
});
