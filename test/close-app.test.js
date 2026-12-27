const test = require("node:test");
const assert = require("node:assert/strict");

// Just enough of the paywall's markup for setupLicenseUi to render into.
function fakeDocument() {
  const elements = {};
  const element = () => ({
    listeners: {},
    classes: new Set(),
    classList: {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    focus() {},
  });
  return {
    getElementById(id) {
      if (!elements[id]) {
        const el = element();
        el.classList = {
          add: (c) => el.classes.add(c),
          remove: (c) => el.classes.delete(c),
          toggle: (c, on) => (on ? el.classes.add(c) : el.classes.delete(c)),
        };
        elements[id] = el;
      }
      return elements[id];
    },
  };
}

async function paywall(status) {
  const { setupLicenseUi } =
    await import("../src/windows/assistant/renderer/features/license/license-ui.js");
  global.document = fakeDocument();
  const calls = { closed: 0, unlocked: 0 };
  let push;
  const interval = global.setInterval;
  global.setInterval = () => 1; // no polling in the test
  try {
    setupLicenseUi({
      windowApi: {
        getLicenseStatus: async () => status,
        onLicenseStatus: (fn) => (push = fn),
        closeApp: () => calls.closed++,
      },
      onUnlocked: () => calls.unlocked++,
    });
    await new Promise(setImmediate);
  } finally {
    global.setInterval = interval;
  }
  return { calls, push, get: (id) => global.document.getElementById(id) };
}

test("first-run popups wait until the paywall is gone, and its X closes the app", async () => {
  const { calls, push, get } = await paywall({
    enforced: true,
    unlocked: false,
    reason: "expired",
    trial: true,
  });
  assert.equal(get("license-overlay").classes.has("hidden"), false);
  assert.equal(calls.unlocked, 0, "nothing may open over the paywall");
  get("license-quit-btn").listeners.click();
  assert.equal(calls.closed, 1);

  push({
    enforced: true,
    unlocked: true,
    trial: true,
    expiresAt: Date.now() + 6e5,
  });
  assert.equal(calls.unlocked, 1);
});

test("a build without the lock shows the first-run popups straight away", async () => {
  const { calls } = await paywall({ enforced: false, unlocked: true });
  assert.equal(calls.unlocked, 1);
});

test("free mode shows no pass line, no Buy / enter code and no Pass tab", async () => {
  const pass = {
    enforced: true,
    unlocked: true,
    trial: false,
    free: false,
    expiresAt: Date.now() + 864e5,
  };
  const { push, get } = await paywall(pass);
  const hidden = () =>
    ["license-badge", "license-open-btn", "settings-pass-tab"].map((id) =>
      get(id).classes.has("hidden"),
    );
  assert.deepEqual(hidden(), [false, false, false]);

  get("settings-radio-pass").checked = true;
  push({ ...pass, free: true });
  assert.deepEqual(hidden(), [true, true, true]);
  assert.equal(get("settings-radio-ai").checked, true, "leaves the open Pass tab");

  push(pass);
  assert.deepEqual(hidden(), [false, false, false]);
});
