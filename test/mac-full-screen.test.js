const test = require("node:test");
const assert = require("node:assert/strict");

// Loads window.js with a stand-in for Electron, on a pretend Mac, and returns the calls in order.
function callsWhileCreating(platform) {
  const calls = [];
  const recorder = (prefix, known = {}) =>
    new Proxy(known, {
      get: (target, name) =>
        name in target ? target[name] : (...args) => void calls.push([`${prefix}${String(name)}`, ...args]),
    });
  class BrowserWindow {
    constructor() {
      calls.push(["new BrowserWindow"]);
      return recorder("win.", { webContents: recorder("contents.", { session: recorder("session.") }) });
    }
  }
  const electron = require.resolve("electron");
  const file = require.resolve("../src/windows/assistant/window");
  const saved = { electron: require.cache[electron], platform: process.platform };
  require.cache[electron] = { id: electron, loaded: true, exports: { BrowserWindow } };
  delete require.cache[file];
  Object.defineProperty(process, "platform", { value: platform });
  try {
    require(file).createAssistantWindow({
      app: recorder("app.", { dock: recorder("dock.") }),
      screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }) },
      minWidth: 100,
      minHeight: 100,
      launchHidden: true,
    });
  } finally {
    Object.defineProperty(process, "platform", { value: saved.platform });
    delete require.cache[file];
    if (saved.electron) require.cache[electron] = saved.electron;
    else delete require.cache[electron];
  }
  return calls;
}

test("macOS: the app leaves the Dock before its window is made, or the window stays off full-screen apps", () => {
  const calls = callsWhileCreating("darwin");
  const policy = calls.findIndex(([name, value]) => name === "app.setActivationPolicy" && value === "accessory");
  const created = calls.findIndex(([name]) => name === "new BrowserWindow");
  assert.ok(policy >= 0 && policy < created);
  const spaces = calls.find(([name]) => name === "win.setVisibleOnAllWorkspaces");
  assert.equal(spaces[1], true);
  assert.equal(spaces[2].visibleOnFullScreen, true);
});

test("Windows: no Mac-only calls", () => {
  const names = callsWhileCreating("win32").map(([name]) => name);
  assert.ok(!names.includes("app.setActivationPolicy"));
  assert.ok(!names.includes("win.setVisibleOnAllWorkspaces"));
});
