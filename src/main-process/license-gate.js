"use strict";

// Keeps licensed IPC channels shut while locked, and stops running transcription the moment
// the licence becomes locked (trial or pass expiry has no event of its own, so check() is polled).

function createLicenseGate({
  license,
  send,
  channels,
  stopVoice,
  onLocked = () => {},
}) {
  let wasUnlocked = license.isUnlocked();

  const refuse = () => {
    send("license-status-changed", license.getStatus());
    return { success: false, locked: true, error: "A pass is required." };
  };

  function check() {
    const unlocked = license.isUnlocked();
    if (wasUnlocked && !unlocked) {
      stopVoice();
      send("license-status-changed", license.getStatus());
    }
    const justLocked = wasUnlocked && !unlocked;
    wasUnlocked = unlocked;
    if (justLocked) onLocked();
  }

  // Same shape as ipcMain, but licensed channels only run while unlocked.
  const wrap = (secureIpc) => ({
    handle: (channel, handler) =>
      secureIpc.handle(
        channel,
        channels.has(channel)
          ? (event, ...args) =>
              license.isUnlocked() ? handler(event, ...args) : refuse()
          : handler,
      ),
    on: (channel, handler) =>
      secureIpc.on(
        channel,
        channels.has(channel)
          ? (event, ...args) =>
              license.isUnlocked() ? handler(event, ...args) : undefined
          : handler,
      ),
  });

  return { wrap, check };
}

module.exports = { createLicenseGate };
