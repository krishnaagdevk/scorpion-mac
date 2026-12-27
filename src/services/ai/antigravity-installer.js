"use strict";

// Installs Google's Antigravity CLI (`agy`) using the vendor's official
// installer script. Runs by itself on first launch (see cli-setup.js).

const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");
const {
  downloadVerified,
  fetchOk,
  persistWindowsUserPath,
  runFile,
} = require("./node-installer");

const ALLOWED_HOST = "antigravity.google";
const MAX_SCRIPT_BYTES = 1024 * 1024;

let activeInstall = null;

function getInstallSource(platform = process.platform) {
  return platform === "win32"
    ? { url: "https://antigravity.google/cli/install.cmd", ext: ".cmd" }
    : { url: "https://antigravity.google/cli/install.sh", ext: ".sh" };
}

// macOS and Linux; Windows is installFromManifest().
function getRunCommand(scriptPath) {
  return { cmd: "bash", args: [scriptPath] };
}

// HTTPS only, official host only (including after redirects), size-capped.
function downloadScript(url, { redirects = 3 } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return reject(new Error("Invalid installer URL."));
    }
    if (parsed.protocol !== "https:" || parsed.hostname !== ALLOWED_HOST) {
      return reject(
        new Error(`Refusing to download installer from ${parsed.hostname}.`),
      );
    }

    const req = https.get(parsed, { timeout: 30000 }, (res) => {
      if (
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location
      ) {
        res.resume();
        if (redirects <= 0) return reject(new Error("Too many redirects."));
        return resolve(
          downloadScript(new URL(res.headers.location, parsed).toString(), {
            redirects: redirects - 1,
          }),
        );
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(
          new Error(`Installer download failed (HTTP ${res.statusCode}).`),
        );
      }
      const chunks = [];
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_SCRIPT_BYTES) {
          req.destroy(new Error("Installer script is unexpectedly large."));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("timeout", () =>
      req.destroy(new Error("Installer download timed out.")),
    );
    req.on("error", reject);
  });
}

// Windows: does what Google's script does (same release list, checksum and folder), except that
// the app downloads the ~325 MB program itself. The script leaves its download running when the
// app is closed, and the next launch then started a second one into the same file. It also cannot
// show progress or continue an interrupted download.
async function installFromManifest(script, onProgress) {
  const baseUrl = script.match(
    /DOWNLOAD_BASE_URL=(https:\/\/[\w.-]+)"/,
  )?.[1];
  if (!baseUrl) throw new Error("No release address in Google's installer.");
  const arch = process.arch === "arm64" ? "arm64" : "amd64";
  const manifest = await (
    await fetchOk(`${baseUrl}/manifests/windows_${arch}.json`)
  ).json();
  if (!/^https:\/\//.test(manifest.url) || !manifest.sha512)
    throw new Error("Google's release list could not be read.");

  const binDir = path.join(process.env.LOCALAPPDATA || "", "agy", "bin");
  const exe = path.join(binDir, "agy.exe");
  await downloadVerified(manifest.url, exe, {
    algorithm: "sha512",
    digest: manifest.sha512,
    onPercent: (percent) =>
      onProgress({
        stage: "downloading",
        message: `Downloading the Antigravity CLI: ${percent}%`,
      }),
  });
  // Its own setup step. PATH is the part that matters, so make sure of that one.
  await runFile(exe, ["install"]).catch((error) =>
    console.warn("[Setup] agy install:", error.message),
  );
  await persistWindowsUserPath(binDir);
}

// `download`, `run` and `isInstalled` are injectable for tests.
async function installAntigravityCli({
  onProgress = () => {},
  download = downloadScript,
  run = ({ cmd, args }) => runFile(cmd, args),
  installWindows = installFromManifest,
  isInstalled,
  platform = process.platform,
} = {}) {
  if (activeInstall) return activeInstall;

  activeInstall = (async () => {
    const check =
      isInstalled ||
      (async () => require("./antigravity-service").isAntigravityInstalled());
    if (await check()) {
      return { success: true, alreadyInstalled: true };
    }

    const source = getInstallSource(platform);
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-install-"));
    const scriptPath = path.join(tempDir, `install${source.ext}`);
    try {
      onProgress({
        stage: "downloading",
        message: "Downloading the Antigravity CLI installer...",
      });
      const script = await download(source.url);
      if (platform === "win32") {
        await installWindows(String(script), onProgress);
      } else {
        fs.writeFileSync(scriptPath, script, { mode: 0o600 });
        onProgress({
          stage: "installing",
          message: "Installing Antigravity CLI (a large download)...",
        });
        await run(getRunCommand(scriptPath));
      }

      onProgress({ stage: "verifying", message: "Verifying install..." });
      if (!(await check())) {
        throw new Error(
          "Installer finished but `agy` was not found. Open a new terminal and run `agy --version`.",
        );
      }
      onProgress({ stage: "ready", message: "Antigravity CLI installed." });
      return { success: true, alreadyInstalled: false };
    } catch (error) {
      onProgress({ stage: "error", message: error.message });
      return { success: false, error: error.message };
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  })().finally(() => {
    activeInstall = null;
  });

  return activeInstall;
}

module.exports = {
  ALLOWED_HOST,
  downloadScript,
  getInstallSource,
  getRunCommand,
  installAntigravityCli,
};
