'use strict';

// What macOS needs that Windows does not: permission prompts, and a PATH with the user's own tools.
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCREEN_DENIED =
  'macOS is blocking screenshots. Allow InterviewNote in System Settings (System Preferences on macOS 12) > Privacy > Screen Recording, then quit and reopen it.';
const SYSTEM_AUDIO_UNSUPPORTED =
  'On macOS 12, computer audio needs the free BlackHole audio driver. Run setup-mac-audio.sh, or see "Computer audio on macOS 12" in docs/MAC_INSTALL.md. The microphone works without it.';

// Darwin 22 is macOS 13, the first with a system audio API.
function supportsSystemAudio(platform = process.platform, release = os.release()) {
  if (platform === 'win32') return true;
  return platform === 'darwin' && Number.parseInt(release, 10) >= 22;
}

// Programs opened from Finder get only the system folders, so Homebrew and per-user CLIs are not found.
function addUserToolsToPath({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  exists = fs.existsSync
} = {}) {
  if (platform !== 'darwin') return;
  const current = String(env.PATH || '').split(':').filter(Boolean);
  const extra = [
    path.posix.join(home, '.local/bin'),
    path.posix.join(home, '.opencode/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ].filter((dir) => !current.includes(dir) && exists(dir));
  env.PATH = [...current, ...extra].join(':');
}

// Without this permission macOS does not fail: it returns a picture of the empty desktop.
async function ensureScreenAccess({ systemPreferences, desktopCapturer, platform = process.platform, onPrompt }) {
  if (platform !== 'darwin' || systemPreferences.getMediaAccessStatus('screen') === 'granted') return;
  onPrompt?.();
  // Asking for sources is what makes macOS show its prompt and list the app in the settings.
  await desktopCapturer
    .getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
    .catch(() => {});
  if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') throw new Error(SCREEN_DENIED);
}

async function ensureMicrophoneAccess({ systemPreferences, platform = process.platform, onPrompt }) {
  if (platform !== 'darwin') return true;
  if (systemPreferences.getMediaAccessStatus?.('microphone') !== 'granted') onPrompt?.();
  return systemPreferences.askForMediaAccess('microphone');
}

module.exports = {
  SCREEN_DENIED,
  SYSTEM_AUDIO_UNSUPPORTED,
  addUserToolsToPath,
  ensureMicrophoneAccess,
  ensureScreenAccess,
  supportsSystemAudio
};
