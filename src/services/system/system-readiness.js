const { resolveAgyCommand } = require("../ai/antigravity-service");
const {
  supportsSystemAudio,
} = require("../../main-process/shared/mac-support");
const { findBrowserExecutable } = require("../stt/chrome-speech-stt");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const os = require("os");
const {
  getDefaultAntigravityModel,
  getDefaultOpenCodeModel,
} = require("../../config");
const {
  resolveOpenCodeCommand,
  isCmdWrapper,
} = require("../ai/opencode-installer");

const AGY_NAME =
  process.platform === "win32"
    ? "Antigravity AI Engine (agy.exe)"
    : "Antigravity AI Engine (agy)";
const AGY_FOLDER =
  process.platform === "win32" ? "%LOCALAPPDATA%\\agy\\bin" : "~/.local/bin";

// The program is there but "--version" failed: broken install, or no answer in time.
function brokenCli(id, name, cmd, error, stderr) {
  const reason = error.killed
    ? "it did not answer within 5 seconds"
    : String(stderr || error.message)
        .trim()
        .split("\n")[0];
  return {
    id,
    name,
    status: "warn",
    summary: "Found, but it does not start",
    details: `"${cmd}" could not be run: ${reason}`,
    fix: "Run the checks again. If this stays, reinstall it.",
  };
}

async function checkAntigravityCli() {
  const agyCmd = resolveAgyCommand();
  const exists = fs.existsSync(agyCmd);

  return new Promise((resolve) => {
    execFile(
      agyCmd,
      ["--version"],
      { windowsHide: true, timeout: 5000 },
      (error, stdout, stderr) => {
        if (error && !exists) {
          resolve({
            id: "antigravity",
            name: AGY_NAME,
            status: "fail",
            summary: "CLI not found",
            details: `Antigravity CLI binary was not found at "${agyCmd}". Please ensure Antigravity is installed in ${AGY_FOLDER} or added to your system PATH.`,
            fix: `Install Google Antigravity or verify it is in ${AGY_FOLDER}.`,
          });
          return;
        }
        if (error) {
          resolve(
            brokenCli(
              "antigravity",
              AGY_NAME,
              agyCmd,
              error,
              stderr,
            ),
          );
          return;
        }

        const version =
          (stdout || stderr || "").trim().split("\n")[0] || "Available";
        const defaultModel = getDefaultAntigravityModel();

        resolve({
          id: "antigravity",
          name: AGY_NAME,
          status: "pass",
          summary: `Connected (${version})`,
          details: `Binary located at "${agyCmd}". Ready to serve ultra-fast responses via Antigravity model: ${defaultModel || "auto"}.`,
          model: defaultModel,
          path: agyCmd,
        });
      },
    );
  });
}

async function checkOpenCodeCli() {
  const opencodeCmd = resolveOpenCodeCommand();
  const exists = fs.existsSync(opencodeCmd);

  return new Promise((resolve) => {
    execFile(
      opencodeCmd,
      ["--version"],
      { shell: isCmdWrapper(opencodeCmd), windowsHide: true, timeout: 5000 },
      (error, stdout, stderr) => {
        if (error && !exists) {
          resolve({
            id: "opencode",
            name: "OpenCode CLI Engine (opencode)",
            status: "warn",
            summary: "Not installed (Auto-install ready)",
            details:
              "OpenCode CLI will be automatically downloaded and configured in the background when selected or on startup.",
            fix: "Select OpenCode in Settings to trigger automatic installation.",
          });
          return;
        }
        if (error) {
          resolve(
            brokenCli(
              "opencode",
              "OpenCode CLI Engine (opencode)",
              opencodeCmd,
              error,
              stderr,
            ),
          );
          return;
        }

        const version =
          (stdout || stderr || "").trim().split("\n")[0] || "Available";
        const defaultModel = getDefaultOpenCodeModel();

        resolve({
          id: "opencode",
          name: "OpenCode CLI Engine (opencode)",
          status: "pass",
          summary: `Connected (${version})`,
          details: `Binary located at "${opencodeCmd}".${defaultModel ? ` Default free model: ${defaultModel}.` : ""}`,
          model: defaultModel,
          path: opencodeCmd,
        });
      },
    );
  });
}

async function checkScreenProtection(
  releaseOverride = null,
  platformOverride = process.platform,
) {
  const isWin = platformOverride === "win32";
  const release = releaseOverride || os.release();
  const parts = String(release).split(".");
  const major = parseInt(parts[0] || "0", 10);
  const build = parseInt(parts[2] || "0", 10);

  if (platformOverride === "darwin") {
    return {
      id: "screenProtection",
      name: "Screen Sharing",
      status: "warn",
      summary: "Visible when you share your entire screen",
      details:
        "macOS cannot keep this window out of a shared screen. Share one window or one browser tab instead.",
    };
  }

  if (!isWin) {
    return {
      id: "screenProtection",
      name: "Screen Share Invisibility (WDA Cloak)",
      status: "warn",
      summary: "Non-Windows Platform",
      details: `Current OS is ${platformOverride}. Linux uses standard window protection instead of Windows SetWindowDisplayAffinity.`,
    };
  }

  // Windows 10 build 2004+ (10.0.19041+) or Windows 11 supports WDA_EXCLUDEFROMCAPTURE.
  // Earlier Windows 10 builds (e.g. 17763/18363) fall back to WDA_MONITOR (black rectangle).
  const isSupported = major > 10 || (major === 10 && build >= 19041);
  return {
    id: "screenProtection",
    name: "Screen Share Invisibility (WDA Cloak)",
    status: isSupported ? "pass" : "warn",
    summary: isSupported ? "Active & Protected" : "WDA_MONITOR Fallback Risk",
    details: isSupported
      ? `Windows ${release} (build ${build}) supports SetWindowDisplayAffinity (WDA_EXCLUDEFROMCAPTURE).`
      : `Windows build ${release} (build ${build} < 19041) falls back to WDA_MONITOR (renders a black rectangle on capture) instead of WDA_EXCLUDEFROMCAPTURE. Upgrade to Windows 10 2004+ (build 19041+) or Windows 11.`,
  };
}

async function checkAudioSystem() {
  if (process.platform === "darwin" && supportsSystemAudio()) {
    return {
      id: "audio",
      name: "Computer Audio & Microphone",
      status: "pass",
      summary: "Available on this macOS version",
      details:
        "macOS asks once for the microphone and once for computer audio. Allow both in the privacy settings.",
    };
  }
  if (process.platform !== "win32") {
    return {
      id: "audio",
      name: "Microphone Audio",
      status: "warn",
      summary: "Microphone only",
      details:
        "Computer audio needs Windows, or macOS 13 or later. Here only the microphone is captured.",
    };
  }
  return {
    id: "audio",
    name: "WASAPI System Audio & Microphone",
    status: "pass",
    summary: "WASAPI Loopback Ready",
    details:
      "System loopback audio capture and microphone pipelines are configured to capture interviewer speech and candidate voice simultaneously without external virtual cables.",
  };
}

async function checkSttEngine() {
  const found = Boolean(findBrowserExecutable());
  return {
    id: "stt",
    name: "Speech-to-Text Transcription",
    status: found ? "pass" : "warn",
    summary: found ? "Chrome Speech Ready" : "Google Chrome Not Found",
    details: found
      ? "Live transcription uses Chrome's speech recognizer for the microphone and computer audio. It needs an internet connection."
      : "Install Google Chrome to use live transcription.",
  };
}

async function checkWorkspaceCache(app) {
  try {
    const baseDir =
      app && typeof app.getPath === "function"
        ? app.getPath("userData")
        : os.tmpdir();
    const cacheDir = path.join(baseDir, "cache");
    if (!fs.existsSync(cacheDir)) {
      fs.mkdirSync(cacheDir, { recursive: true });
    }
    const testFile = path.join(cacheDir, ".write-test");
    fs.writeFileSync(testFile, "ok");
    fs.unlinkSync(testFile);

    return {
      id: "workspace",
      name: "Local Storage & App Cache",
      status: "pass",
      summary: "Read/Write Verified",
      details: `Local cache at "${cacheDir}" is writable. State, session logs, and Q&A history can persist safely.`,
    };
  } catch (err) {
    return {
      id: "workspace",
      name: "Local Storage & App Cache",
      status: "fail",
      summary: "Cache write failed",
      details: err.message,
    };
  }
}

async function runAllReadinessChecks(app, appState = {}) {
  const [antigravity, opencode, screenProtection, audio, stt, workspace] =
    await Promise.all([
      checkAntigravityCli(),
      checkOpenCodeCli(),
      checkScreenProtection(),
      checkAudioSystem(),
      checkSttEngine(),
      checkWorkspaceCache(app),
    ]);

  const checks = [
    antigravity,
    opencode,
    screenProtection,
    audio,
    stt,
    workspace,
  ];
  const allPassed = checks.every(
    (c) => c.status === "pass" || c.status === "warn",
  );
  const hasCriticalFailure = checks.some((c) => c.status === "fail");

  return {
    success: true,
    allPassed,
    hasCriticalFailure,
    timestamp: new Date().toISOString(),
    checks,
  };
}

module.exports = {
  brokenCli,
  checkScreenProtection,
  runAllReadinessChecks,
};
