"use strict";

// What a Mac needs besides the CLIs, installed on launch by cli-setup.js: a browser for live
// transcription and, on macOS 12 only, the BlackHole driver that lets the app hear the computer.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { downloadVerified, fetchOk, runFile } = require("../ai/node-installer");
const { supportsSystemAudio } = require("../../main-process/shared/mac-support");

const CHROME_URL =
  "https://dl.google.com/chrome/mac/universal/stable/GGRO/googlechrome.dmg";
// Signed by Google with a certificate from Apple. The address always has the newest version, so
// there is no fixed checksum to compare with.
const SIGNED_BY_GOOGLE =
  '-R=anchor apple generic and certificate leaf[subject.OU] = "EQHXZ8M8AV"';

// The same file as in setup-mac-audio.sh.
const BLACKHOLE_URL = "https://existential.audio/downloads/BlackHole2ch-0.7.1.pkg";
const BLACKHOLE_SHA256 =
  "57b540f27a3e29c37e310e01bee0fdfab76733087e47f997ef9dccf851400dcf";
const BLACKHOLE_DRIVER = "/Library/Audio/Plug-Ins/HAL/BlackHole2ch.driver";

function isOlder(version, needed) {
  const [a, b] = [version, needed].map((v) => String(v).trim().split(".").map(Number));
  for (let i = 0; i < b.length; i += 1) {
    if ((a[i] || 0) !== b[i]) return (a[i] || 0) < b[i];
  }
  return false;
}

async function download(url, file, onPercent) {
  const res = await fetchOk(url);
  const total = Number(res.headers.get("content-length")) || 0;
  let received = 0;
  let percent = -1;
  await pipeline(
    Readable.fromWeb(res.body),
    async function* (chunks) {
      for await (const chunk of chunks) {
        received += chunk.length;
        const now = total ? Math.floor((received / total) * 100) : 0;
        if (now !== percent) onPercent((percent = now));
        yield chunk;
      }
    },
    fs.createWriteStream(file),
  );
}

function applicationsFolder() {
  try {
    fs.accessSync("/Applications", fs.constants.W_OK);
    return "/Applications";
  } catch (_) {
    const own = path.join(os.homedir(), "Applications"); // not an administrator
    fs.mkdirSync(own, { recursive: true });
    return own;
  }
}

async function installChrome({
  onPercent = () => {},
  run = runFile,
  fetchFile = download,
  folder = applicationsFolder(),
} = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "chrome-setup-"));
  const dmg = path.join(temp, "chrome.dmg");
  const mount = path.join(temp, "dmg");
  const source = path.join(mount, "Google Chrome.app");
  const partial = path.join(folder, ".Google Chrome-setup.app");
  try {
    await fetchFile(CHROME_URL, dmg, onPercent);
    fs.mkdirSync(mount);
    await run("/usr/bin/hdiutil", [
      "attach", dmg, "-nobrowse", "-readonly", "-quiet", "-mountpoint", mount,
    ]);
    await run("/usr/bin/codesign", ["--verify", "--strict", SIGNED_BY_GOOGLE, source]);
    const needed = await run("/usr/bin/plutil", [
      "-extract", "LSMinimumSystemVersion", "raw", "-o", "-",
      path.join(source, "Contents", "Info.plist"),
    ]);
    const version = await run("/usr/bin/sw_vers", ["-productVersion"]);
    if (isOlder(version, needed)) {
      throw new Error(
        `Google Chrome now needs macOS ${needed.trim()} or later. Update macOS, or add a backup speech-to-text key in Settings.`,
      );
    }
    fs.rmSync(partial, { recursive: true, force: true });
    await run("/usr/bin/ditto", [source, partial]);
    fs.renameSync(partial, path.join(folder, "Google Chrome.app"));
  } finally {
    await run("/usr/bin/hdiutil", ["detach", mount, "-quiet", "-force"]).catch(() => {});
    fs.rmSync(partial, { recursive: true, force: true });
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function setUpBrowser({
  onStatus = () => {},
  platform = process.platform,
  findBrowser = () =>
    require("../stt/chrome-speech-stt").findBrowserExecutable(),
  installBrowser = installChrome,
} = {}) {
  // Windows always has Edge.
  if (platform !== "darwin" || findBrowser())
    return { success: true, alreadyInstalled: true };
  await installBrowser({
    onPercent: (percent) =>
      onStatus({
        stage: "progress",
        message: `Downloading Google Chrome for live transcription: ${percent}%`,
      }),
  });
  onStatus({
    stage: "ready",
    message: "Google Chrome is installed. Live transcription is ready.",
  });
  return { success: true, alreadyInstalled: false };
}

// macOS wants a password for a driver, and a restart before it works. So: open Apple's installer
// once, and send the sound through the driver when it is there, also if that is after a restart.
async function setUpAudioDriver({
  onStatus = () => {},
  dataDir,
  needed = process.platform === "darwin" && !supportsSystemAudio(),
  helper = path.join(process.resourcesPath || "", "mac-audio-route"), // made by scripts/harden-electron.js
  driver = BLACKHOLE_DRIVER,
  run = runFile,
  fetchFile = downloadVerified,
} = {}) {
  if (!needed || !dataDir || !fs.existsSync(helper))
    return { success: true, alreadyInstalled: true };
  const marker = path.join(dataDir, "audio-driver-setup"); // the installer was opened, sound not routed yet
  const isActive = () => run(helper, ["check"]).then(() => true, () => false);
  const route = async () => {
    await run(helper, ["on"]);
    fs.writeFileSync(marker, "done");
    onStatus({
      stage: "ready",
      message:
        "Computer audio is ready. The volume keys do not work with this output: set the volume in the app that plays the sound.",
    });
    return { success: true };
  };

  const state = fs.existsSync(marker) ? fs.readFileSync(marker, "utf8") : "";
  // Once only: after that the sound output is the user's own choice.
  if (state === "done") return { success: true, alreadyInstalled: true };
  if (await isActive()) {
    if (state === "opened") return route();
    return { success: true, alreadyInstalled: true }; // the user's own BlackHole
  }
  if (!state && !fs.existsSync(driver)) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "audio-setup-"));
    const pkg = path.join(temp, "BlackHole2ch.pkg");
    try {
      onStatus({ stage: "progress", message: "Downloading the BlackHole audio driver..." });
      await fetchFile(BLACKHOLE_URL, pkg, { algorithm: "sha256", digest: BLACKHOLE_SHA256 });
      onStatus({
        stage: "action",
        message:
          "To hear the computer's sound, macOS 12 needs the BlackHole driver. Follow the installer that opens; it asks for your Mac password.",
      });
      fs.writeFileSync(marker, "opened");
      await run("/usr/bin/open", ["-W", pkg]);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
    if (await isActive()) return route();
  }
  if (fs.existsSync(driver)) {
    onStatus({
      stage: "action",
      message: "Restart the Mac to finish the audio setup, then open InterviewNote again.",
    });
  }
  return { success: true };
}

module.exports = { installChrome, isOlder, setUpAudioDriver, setUpBrowser };
