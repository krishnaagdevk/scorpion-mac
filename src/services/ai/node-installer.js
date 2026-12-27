"use strict";

// Finds Node.js, or installs the official LTS version in the user's own folder on Windows.
// Not through winget: that needs administrator approval, and from a background process Windows
// shows the question only as a blinking taskbar icon, so the setup would wait for nothing.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { pipeline } = require("stream/promises");
const { Readable } = require("stream");
const { buildChildEnv } = require("./safe-spawn");

const STEP_TIMEOUT_MS = 60 * 60_000; // slow connections; some of these downloads are ~300 MB
const DIST_URL = "https://nodejs.org/dist";

function runFile(file, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        shell: false,
        windowsHide: true,
        timeout: STEP_TIMEOUT_MS,
        maxBuffer: 10 * 1024 * 1024,
        env: buildChildEnv(env),
      },
      (error, stdout, stderr) => {
        if (error)
          reject(
            new Error(
              `${stdout || ""}\n${stderr || ""}`.trim().slice(-500) ||
                error.message,
            ),
          );
        else resolve(stdout);
      },
    );
    child.stdin?.end(); // nobody can answer a question here
  });
}

const splitPath = () =>
  String(process.env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean);

// For this running app, which does not see PATH changes made after it started.
function ensureInProcessPath(binDir) {
  if (!binDir) return;
  const target = binDir.toLowerCase();
  if (!splitPath().some((p) => p.toLowerCase() === target)) {
    process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH || ""}`;
  }
}

// For new terminals. Reads and writes the raw registry value so entries such as %USERPROFILE%\bin
// stay as they are; setting and clearing a dummy variable tells Windows that PATH changed.
function persistWindowsUserPath(binDir) {
  if (process.platform !== "win32" || !binDir) return Promise.resolve(false);
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$bin = '${binDir.replace(/'/g, "''")}'`,
    "$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')",
    "$current = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
    "$parts = @($current -split ';' | Where-Object { $_ })",
    "$known = $parts | Where-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\\') -ieq $bin.TrimEnd('\\') }",
    "if (-not $known) { $key.SetValue('Path', (($parts + $bin) -join ';'), 'ExpandString'); [Environment]::SetEnvironmentVariable('SCORPION_PATH_REFRESH', '1', 'User'); [Environment]::SetEnvironmentVariable('SCORPION_PATH_REFRESH', $null, 'User') }",
  ].join("; ");
  return runFile("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    script,
  ]).then(
    () => true,
    (error) => {
      console.warn("[Setup] Could not add to PATH:", binDir, error.message);
      return false;
    },
  );
}

const getLocalNodeDir = () =>
  path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
    "Programs",
    "nodejs",
  );

// A folder holding both node.exe and npm. Running npm's own script with node avoids npm.cmd and a shell.
function findNodeDir() {
  return [
    ...splitPath(),
    path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs"),
    getLocalNodeDir(),
  ].find(
    (dir) =>
      fs.existsSync(path.join(dir, "node.exe")) &&
      fs.existsSync(path.join(dir, "node_modules", "npm", "bin", "npm-cli.js")),
  );
}

async function fetchOk(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  return res;
}

// Downloads to `file` and checks the checksum. An interrupted download stays next to it as
// `file`.part and is continued by the next attempt, also after the app was closed.
async function downloadVerified(url, file, { algorithm, digest, onPercent = () => {} }) {
  const part = `${file}.part`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let received = fs.statSync(part, { throwIfNoEntry: false })?.size || 0;
  let res = await fetch(url, {
    headers: received ? { Range: `bytes=${received}-` } : {},
  });
  if (res.status !== 416) {
    // 416: the part file is already complete
    if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
    if (res.status !== 206) received = 0;
    const total = received + Number(res.headers.get("content-length") || 0);
    let percent = -1;
    await pipeline(
      Readable.fromWeb(res.body),
      async function* (chunks) {
        for await (const chunk of chunks) {
          received += chunk.length;
          const now = Math.floor((received / total) * 100);
          if (now !== percent && now <= 100) onPercent((percent = now));
          yield chunk;
        }
      },
      fs.createWriteStream(part, { flags: received ? "a" : "w" }),
    );
  }
  const hash = crypto.createHash(algorithm);
  await pipeline(fs.createReadStream(part), hash);
  if (!digest || hash.digest("hex") !== digest.toLowerCase()) {
    fs.rmSync(part, { force: true });
    throw new Error("The download is damaged (checksum mismatch).");
  }
  fs.rmSync(file, { force: true });
  fs.renameSync(part, file);
}

async function installNodeFromZip(onPercent, targetDir = getLocalNodeDir()) {
  const releases = await (await fetchOk(`${DIST_URL}/index.json`)).json();
  const version = releases.find((r) => r.lts)?.version;
  if (!/^v\d+\.\d+\.\d+$/.test(version || ""))
    throw new Error("Could not find the current Node.js LTS version.");
  const name = `node-${version}-win-${process.arch === "arm64" ? "arm64" : "x64"}`;
  const sums = await (
    await fetchOk(`${DIST_URL}/${version}/SHASUMS256.txt`)
  ).text();
  const expected = sums
    .split("\n")
    .find((line) => line.trim().endsWith(`  ${name}.zip`))
    ?.split(" ")[0];

  // Next to the target, so the final move is a rename on the same drive.
  const tempDir = `${targetDir}-setup`;
  const zip = path.join(tempDir, `${name}.zip`);
  await downloadVerified(`${DIST_URL}/${version}/${name}.zip`, zip, {
    algorithm: "sha256",
    digest: expected,
    onPercent,
  });
  try {
    // Windows' own tar (Windows 10 1803+) reads zip files; a tar from Git on PATH does not.
    const tar = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "tar.exe",
    );
    await runFile(tar, ["-xf", zip, "-C", tempDir]);
    // findNodeDir() did not accept this folder, so anything in it is an incomplete copy.
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.renameSync(path.join(tempDir, name), targetDir);
    return targetDir;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

let activeInstall = null;

// The options are injectable for tests.
function installNode({
  onProgress = () => {},
  platform = process.platform,
  find = findNodeDir,
  installZip = installNodeFromZip,
  persistPath = persistWindowsUserPath,
  addToPath = ensureInProcessPath,
} = {}) {
  // Only Windows needs Node.js here: elsewhere the CLIs are installed without npm.
  if (platform !== "win32")
    return Promise.resolve({ success: true, alreadyInstalled: true });

  activeInstall ??= (async () => {
    const existing = find();
    if (existing)
      return { success: true, alreadyInstalled: true, dir: existing };

    onProgress({
      stage: "downloading",
      message: "Downloading Node.js from nodejs.org...",
    });
    const dir = await installZip((percent) =>
      onProgress({
        stage: "downloading",
        message: `Downloading Node.js: ${percent}%`,
      }),
    );
    await persistPath(dir);
    addToPath(dir);
    return { success: true, alreadyInstalled: false, dir };
  })()
    .catch((error) => ({ success: false, error: error.message }))
    .finally(() => {
      activeInstall = null;
    });
  return activeInstall;
}

module.exports = {
  ensureInProcessPath,
  downloadVerified,
  fetchOk,
  findNodeDir,
  installNode,
  installNodeFromZip,
  persistWindowsUserPath,
  runFile,
};
