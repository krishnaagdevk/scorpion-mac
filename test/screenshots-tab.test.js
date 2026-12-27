"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");

const realLoad = Module._load;
Module._load = (name, ...rest) =>
  name === "screenshot-desktop"
    ? async ({ filename }) => fs.writeFileSync(filename, "png")
    : realLoad(name, ...rest);
const { createScreenshotManager } = require("../src/main-process/features/assistant/screenshot-manager");
Module._load = realLoad;

test("screenshots outlive Clear transcript, but only go to the AI when picked", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shots-"));
  const sent = [];
  const manager = createScreenshotManager({
    app: { isPackaged: true, getPath: () => dir },
    getMainWindow: () => ({ isDestroyed: () => false, getOpacity: () => 1, setOpacity() {} }),
    getAppEnvironment: () => ({ maxScreenshots: 50, screenshotDelay: 1 }),
    sendToRenderer: (_channel, data) => sent.push(data),
  });
  const partCount = async (includeIds) =>
    (await manager.buildImagePartsFromScreenshots({ includeIds })).imageParts.length;
  try {
    await manager.takeStealthScreenshot();
    await new Promise((resolve) => setTimeout(resolve, 5)); // the file name is the time
    await manager.takeStealthScreenshot();
    const [first, second] = manager.listScreenshots().map((shot) => shot.id);
    assert.equal(await partCount(null), 2);
    assert.equal(await partCount([]), 0, "none picked means none sent");
    assert.equal(manager.hasScreenshots([]), false);

    manager.clearStealth();
    assert.deepEqual([manager.getScreenshotsCount(), manager.hasScreenshots(), await partCount(null)], [0, false, 0]);
    assert.equal(manager.listScreenshots().length, 2);
    assert.equal(await partCount([first]), 1);
    assert.match(manager.getScreenshotImage({ id: first }), /^data:image\/png;base64,/);

    assert.deepEqual(manager.deleteScreenshot({ id: first }), { success: true, count: 0 });
    assert.equal(manager.getScreenshotImage({ id: first }), null);
    assert.equal(manager.getScreenshotImage({ id: "../secret" }), null);
    assert.deepEqual(manager.listScreenshots().map((shot) => shot.id), [second]);

    await manager.takeStealthScreenshot();
    assert.equal(sent.at(-1).count, 1, "the count is of the current chat");
    manager.cleanupTransientResources();
    assert.deepEqual(fs.readdirSync(path.join(dir, "captures")), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
