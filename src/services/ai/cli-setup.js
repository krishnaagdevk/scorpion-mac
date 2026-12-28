"use strict";

// Setup on every launch: installs whichever of Node.js, the OpenCode CLI, the Antigravity CLI and, on
// a Mac, Google Chrome and the macOS 12 audio driver is missing, in the background, then opens
// Google's account chooser once if Antigravity is not signed in.
// Sign-in is `agy login` itself: it opens the browser and receives the code on its own localhost
// address, so nothing is copied by hand and this app never sees a token.

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { buildChildEnv } = require("./safe-spawn");
const { installAntigravityCli } = require("./antigravity-installer");
const { installNode } = require("./node-installer");
const {
  isOpenCodeInstalled,
  ensureOpenCodeReady,
} = require("./opencode-installer");
const { setUpAudioDriver, setUpBrowser } = require("../system/mac-setup");

const LOGIN_TIMEOUT_MS = 5 * 60_000; // time to pick an account and approve

function runAgy(args, timeout) {
  const { resolveAgyCommand } = require("./antigravity-service");
  return new Promise((resolve) => {
    execFile(
      resolveAgyCommand(),
      args,
      { shell: false, windowsHide: true, timeout, env: buildChildEnv() },
      (error, stdout, stderr) =>
        resolve({
          ok: !error,
          output: `${stdout || ""}\n${stderr || ""}`.trim(),
        }),
    );
  });
}

async function isAntigravitySignedIn(run = runAgy) {
  return (await run(["login", "--status"], 20_000)).ok;
}

let activeLogin = null;
function signInToAntigravity({ run = runAgy } = {}) {
  activeLogin ??= (async () => {
    if (await isAntigravitySignedIn(run))
      return { success: true, alreadySignedIn: true };
    const { output } = await run(["login"], LOGIN_TIMEOUT_MS);
    if (await isAntigravitySignedIn(run)) return { success: true };
    console.warn(
      "[Setup] Antigravity sign-in did not finish:",
      output.slice(-200),
    );
    return {
      success: false,
      error:
        'Antigravity sign-in was not completed. Use "Sign in to Antigravity" in Settings to try again.',
    };
  })().finally(() => {
    activeLogin = null;
  });
  return activeLogin;
}

// onStatus({ stage: 'progress' | 'action' | 'ready' | 'error', message }); onCliReady(provider) is called
// as soon as each CLI can be used. shouldPromptLogin() decides whether the browser may be opened.
async function setUpAntigravity({
  onStatus = () => {},
  onCliReady = () => {},
  shouldPromptLogin = () => true,
  install = installAntigravityCli,
  isSignedIn = isAntigravitySignedIn,
  signIn = signInToAntigravity,
} = {}) {
  const installed = await install({
    onProgress: ({ stage, message }) => {
      if (stage === "downloading" || stage === "installing")
        onStatus({ stage: "progress", message });
    },
  });
  if (!installed.success) {
    onStatus({
      stage: "error",
      message: `Antigravity setup failed: ${installed.error}`,
    });
    return installed;
  }
  if (await isSignedIn()) {
    if (!installed.alreadyInstalled) {
      onStatus({
        stage: "ready",
        message: "Antigravity is installed and signed in.",
      });
      onCliReady("antigravity");
    }
    return { ...installed, signedIn: true };
  }
  if (!shouldPromptLogin()) return { ...installed, signedIn: false };

  onStatus({
    stage: "action",
    message:
      "Your browser is opening: choose the Google account to use with Antigravity. The rest is automatic.",
  });
  const login = await signIn();
  if (login.success) {
    onStatus({
      stage: "ready",
      message: "Antigravity is signed in and ready.",
    });
    onCliReady("antigravity");
  } else {
    onStatus({ stage: "error", message: login.error });
  }
  return { ...installed, signedIn: login.success, error: login.error };
}

async function setUpOpenCode({
  onStatus = () => {},
  onCliReady = () => {},
  isInstalled = isOpenCodeInstalled,
  ensureReady = ensureOpenCodeReady,
} = {}) {
  if (await isInstalled()) return { success: true, alreadyInstalled: true };
  let lastMessage = "";
  const result = await ensureReady({
    onProgress: ({ stage, message }) => {
      // Download percentages would flood the window.
      const text = String(message).replace(/\s*\d+%$/, "");
      if (
        ["downloading", "installing"].includes(stage) &&
        text !== lastMessage
      ) {
        lastMessage = text;
        onStatus({ stage: "progress", message: text });
      }
    },
  });
  if (result.success) {
    onStatus({ stage: "ready", message: "OpenCode is installed and ready." });
    onCliReady("opencode");
  } else {
    onStatus({
      stage: "error",
      message: `OpenCode setup failed: ${result.error}`,
    });
  }
  return result;
}

async function setUpNode({ onStatus = () => {}, installNodeJs = installNode } = {}) {
  const result = await installNodeJs({
    onProgress: ({ message }) => onStatus({ stage: "progress", message }),
  });
  if (!result.success)
    onStatus({
      stage: "error",
      message: `Node.js setup failed: ${result.error}`,
    });
  else if (!result.alreadyInstalled)
    onStatus({ stage: "ready", message: "Node.js is installed and ready." });
  return result;
}

const RETRY_DELAY_MS = 30_000;
const ATTEMPTS = 3; // downloads this large do get interrupted

// Resolves to true when everything is installed. Every message also goes to cli-setup.log in
// `dataDir`, to see what happened on a computer where something did not install.
async function setUpClis({
  onStatus = () => {},
  dataDir,
  retryDelayMs = RETRY_DELAY_MS,
  ...options
} = {}) {
  const report = (tool) => (status) => {
    if (dataDir) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.appendFileSync(
          path.join(dataDir, "cli-setup.log"),
          `${new Date().toISOString()} ${tool} ${status.stage}: ${status.message}\n`,
        );
      } catch (_) {
        /* the log is optional */
      }
    }
    onStatus({ ...status, tool });
  };
  const withRetry = async (tool, setUp) => {
    const toolOptions = { ...options, dataDir, onStatus: report(tool) };
    for (let attempt = 1; ; attempt++) {
      const result = await setUp(toolOptions).catch((error) => {
        toolOptions.onStatus({ stage: "error", message: error.message });
        return { success: false };
      });
      if (result.success || attempt === ATTEMPTS) return result.success;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  };

  // OpenCode needs npm, so it waits for Node.js; a Node.js failure does not stop the others.
  const results = await Promise.all([
    withRetry("node", setUpNode).then(
      async (node) => (await withRetry("opencode", setUpOpenCode)) && node,
    ),
    withRetry("antigravity", setUpAntigravity),
    withRetry("browser", setUpBrowser),
    withRetry("audio driver", setUpAudioDriver),
  ]);
  return results.every(Boolean);
}

module.exports = {
  isAntigravitySignedIn,
  setUpAntigravity,
  setUpClis,
  setUpNode,
  setUpOpenCode,
  signInToAntigravity,
};
