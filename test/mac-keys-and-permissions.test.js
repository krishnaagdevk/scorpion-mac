const test = require("node:test");
const assert = require("node:assert/strict");
const { optionKeyText } = require("../src/windows/assistant/mac-keys");
const { ensureMicrophoneAccess, ensureScreenAccess } = require("../src/main-process/shared/mac-support");

test("Alt is called Option in shortcut labels", () => {
  assert.equal(optionKeyText("Alt+Shift+M"), "Option+Shift+M");
  assert.equal(optionKeyText("Hide (Alt+⇧+V) or Alt + Shift + K"), "Hide (Option+⇧+V) or Option + Shift + K");
  assert.equal(optionKeyText("Alt"), "Option"); // a key cap on its own
  assert.equal(optionKeyText("Alternative altitude"), "Alternative altitude");
});

test("the normal pointer comes back before macOS asks for a permission", async () => {
  const run = async (status) => {
    let prompts = 0;
    const onPrompt = () => prompts++;
    const systemPreferences = { getMediaAccessStatus: () => status, askForMediaAccess: async () => true };
    const desktopCapturer = { getSources: async () => [] };
    await ensureScreenAccess({ systemPreferences, desktopCapturer, platform: "darwin", onPrompt }).catch(() => {});
    await ensureMicrophoneAccess({ systemPreferences, platform: "darwin", onPrompt });
    return prompts;
  };
  assert.equal(await run("not-determined"), 2);
  assert.equal(await run("granted"), 0);
});
