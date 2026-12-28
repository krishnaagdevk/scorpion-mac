'use strict';

// What macOS needs that Windows does not: permission prompts, and a PATH with the user's own tools.
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCREEN_DENIED =
  'macOS is blocking screenshots. Allow InterviewNote in System Settings (System Preferences on macOS 12) > Privacy > Screen Recording, then quit and reopen it.';
const SCREEN_DENIED_HELP =
  'Already switched on there? Then the permission belongs to an earlier build. Select InterviewNote, remove it with the minus button, add it again, and reopen the app.';
const SCREEN_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
const SYSTEM_AUDIO_UNSUPPORTED =
  'On macOS 12, computer audio needs the free BlackHole audio driver. InterviewNote opens its installer once: finish it, restart the Mac, and open InterviewNote again. The microphone works without it.';

// Darwin 22 is macOS 13, the first with a system audio API.
function supportsSystemAudio(platform = process.platform, release = os.release()) {
  if (platform === 'win32') return true;
  return platform === 'darwin' && Number.parseInt(release, 10) >= 22;
}

// From macOS 14.2 (Darwin 23.2) computer audio has a permission of its own, apart from Screen Recording.
function hasAudioOnlyCapture(platform = process.platform, release = os.release()) {
  const [major, minor] = release.split('.').map(Number);
  return platform === 'darwin' && (major > 23 || (major === 23 && minor >= 2));
}

// What getDisplayMedia gets for Host audio. It must be given a picture too, which is never used: where
// sound alone is allowed, that is our own page, because listing screens asks for Screen Recording.
async function hostAudioStreams({ frame, desktopCapturer, platform, release }) {
  if (hasAudioOnlyCapture(platform, release)) return frame ? { video: frame, audio: 'loopback' } : {};
  const [source] = await desktopCapturer.getSources({ types: ['screen'] });
  return source ? { video: source, audio: 'loopback' } : {};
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
// `ask: false` only checks, so that macOS does not show its prompt again.
async function ensureScreenAccess({
  systemPreferences,
  desktopCapturer,
  platform = process.platform,
  ask = true,
  onPrompt
}) {
  if (platform !== 'darwin' || systemPreferences.getMediaAccessStatus('screen') === 'granted') return;
  onPrompt?.();
  // Asking for sources is what makes macOS show its prompt and list the app in the settings.
  if (ask) {
    await desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      .catch(() => {});
  }
  if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') throw new Error(SCREEN_DENIED);
}

async function ensureMicrophoneAccess({ systemPreferences, platform = process.platform, onPrompt }) {
  if (platform !== 'darwin') return true;
  if (systemPreferences.getMediaAccessStatus?.('microphone') !== 'granted') onPrompt?.();
  return systemPreferences.askForMediaAccess('microphone');
}

module.exports = {
  SCREEN_DENIED,
  SCREEN_DENIED_HELP,
  SCREEN_SETTINGS_URL,
  SYSTEM_AUDIO_UNSUPPORTED,
  addUserToolsToPath,
  ensureMicrophoneAccess,
  ensureScreenAccess,
  hostAudioStreams,
  supportsSystemAudio
};
