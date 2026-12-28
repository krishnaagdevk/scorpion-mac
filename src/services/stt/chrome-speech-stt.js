// Chrome Web Speech API STT bridge adapted from cc-gc-stts (daemon + WebSocket + Web Speech API).
// Uses one isolated browser window + profile per source (mic vs system/host) so Chrome never
// aborts one SpeechRecognition session when the other starts, and disables background throttling.
// Both sources are fed the app's own 16 kHz PCM, so the mic gets the app's echo cancellation and
// device choice instead of whatever Chrome's default mic is.
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn: nodeSpawn, execFileSync } = require("node:child_process");

const MAX_BACKLOG_CHUNKS = 200; // about 20 s of 100 ms chunks, kept while the browser starts
const DRAIN_MS = 2500; // how long the last words may still arrive after Stop
const LAUNCH_TIMEOUT_MS = 20000;

function normalizeSource(source) {
  return source === "system" ? "system" : "mic";
}

function findBrowserExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }

  if (process.platform === "win32") {
    const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
    const programFilesX86 =
      process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
    const localAppData = process.env.LOCALAPPDATA || "";
    const candidates = [
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(
        programFilesX86,
        "Google",
        "Chrome",
        "Application",
        "chrome.exe",
      ),
      localAppData &&
        path.join(
          localAppData,
          "Google",
          "Chrome",
          "Application",
          "chrome.exe",
        ),
      path.join(
        programFiles,
        "Microsoft",
        "Edge",
        "Application",
        "msedge.exe",
      ),
      path.join(
        programFilesX86,
        "Microsoft",
        "Edge",
        "Application",
        "msedge.exe",
      ),
    ].filter(Boolean);
    return candidates.find((p) => fs.existsSync(p)) || null;
  }

  if (process.platform === "darwin") {
    const candidates = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
    return (
      candidates
        .flatMap((p) => [p, path.join(os.homedir(), p)]) // ~/Applications: users who are not administrators
        .find((p) => fs.existsSync(p)) || null
    );
  }

  const bins = ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"];
  for (const bin of bins) {
    try {
      const resolved = execFileSync("which", [bin], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (resolved) return resolved;
    } catch (_) {
      // keep searching
    }
  }
  return null;
}

function createChromeSpeechStt({
  WebSocketServer,
  userDataDir = path.join(os.tmpdir(), "scorpion-chrome-stt-profile"),
  htmlPath = path.join(__dirname, "chrome-speech-bridge.html"),
  browserPath = undefined,
  // Measured on real Chrome: en-IN writes English, Hindi and Hinglish readably (Hindi in Roman
  // letters); hi-IN garbles the English words in Hinglish.
  lang = "en-IN",
  spawn = nodeSpawn,
  port = 0,
  launchBrowser = true,
  platform = process.platform,
} = {}) {
  const resolveBrowser = () =>
    browserPath === undefined ? findBrowserExecutable() : browserPath;

  let server = null;
  let wss = null;
  let listeningPort = null;
  let serverStarting = null;

  // One isolated socket, browser process, and callback entry per source.
  const pageSockets = new Map(); // source -> WebSocket
  const browserProcs = new Map(); // source -> ChildProcess
  const activeSources = new Map(); // source -> { callbacks, readyNotified, backlog, launchTimer }
  const draining = new Map(); // source -> { callbacks, timer } for sources that were just stopped

  function fail(source, error) {
    activeSources.get(source)?.callbacks?.onError?.(error);
  }

  function loadHtml() {
    return fs.readFileSync(htmlPath, "utf8");
  }

  function sendJsonToPage(source, msg) {
    const sock = pageSockets.get(source);
    if (sock && sock.readyState === 1) {
      sock.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  function sendBinaryToPage(source, buffer) {
    const sock = pageSockets.get(source);
    if (sock && sock.readyState === 1) {
      sock.send(buffer, { binary: true });
      return true;
    }
    return false;
  }

  function notifyReady(source) {
    const entry = activeSources.get(source);
    clearTimeout(entry?.launchTimer);
    if (entry && !entry.readyNotified && entry.callbacks?.onReady) {
      entry.readyNotified = true;
      entry.callbacks.onReady();
    }
  }

  function startPage(source) {
    const entry = activeSources.get(source);
    if (!entry) return;
    if (!sendJsonToPage(source, { type: "start", source, lang: typeof lang === "function" ? lang() : lang })) return;
    for (const chunk of entry.backlog.splice(0)) sendBinaryToPage(source, chunk);
  }

  function handlePageMessage(socketSource, raw, isBinary) {
    if (isBinary) return;
    let msg;
    try {
      msg = JSON.parse(raw.toString("utf8"));
    } catch (_) {
      return;
    }

    if (!msg || typeof msg !== "object") return;

    const source = normalizeSource(msg.source || socketSource);
    const entry = activeSources.get(source);
    if (!entry) {
      if (msg.type === "final" && typeof msg.text === "string" && msg.text.trim()) {
        draining.get(source)?.callbacks?.onFinal?.(msg.text.trim());
      }
      return;
    }

    switch (msg.type) {
      case "ready":
        startPage(source);
        return;
      case "listening":
        notifyReady(source);
        return;
      case "partial":
        if (typeof msg.text === "string" && msg.text.trim()) {
          entry.callbacks?.onPartial?.(msg.text.trim());
        }
        return;
      case "final":
        if (typeof msg.text === "string" && msg.text.trim()) {
          entry.callbacks?.onFinal?.(msg.text.trim());
        }
        return;
      case "error":
        if (msg.error) {
          entry.callbacks?.onError?.(String(msg.error));
        }
        return;
      default:
        return;
    }
  }

  function ensureServer() {
    if (server && listeningPort !== null) {
      return Promise.resolve(listeningPort);
    }
    if (serverStarting) return serverStarting;

    serverStarting = new Promise((resolve, reject) => {
      const httpServer = http.createServer((req, res) => {
        const url = new URL(req.url || "/", "http://127.0.0.1");
        if (req.method === "GET" && url.pathname === "/") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(loadHtml());
          return;
        }
        if (req.method === "GET" && url.pathname === "/api/ping") {
          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("ok");
          return;
        }
        res.writeHead(404);
        res.end("Not found");
      });

      // Disable HTTP timeouts just like cc-gc-stts so persistent connections stay open.
      httpServer.requestTimeout = 0;
      httpServer.headersTimeout = 0;
      httpServer.timeout = 0;
      httpServer.keepAliveTimeout = 0;

      const wsServer = new WebSocketServer({ server: httpServer, path: "/ws" });
      wsServer.on("connection", (socket, req) => {
        const reqUrl = new URL(req?.url || "/ws", "http://127.0.0.1");
        const socketSource = normalizeSource(reqUrl.searchParams.get("source"));

        const prev = pageSockets.get(socketSource);
        if (prev && prev !== socket && prev.readyState === 1) {
          try {
            prev.close(4000, "replaced");
          } catch (_) {}
        }
        pageSockets.set(socketSource, socket);

        socket.on("message", (raw, isBinary) =>
          handlePageMessage(socketSource, raw, isBinary),
        );
        const detach = () => {
          if (pageSockets.get(socketSource) === socket) {
            pageSockets.delete(socketSource);
            recoverWindow(socketSource);
          }
        };
        socket.on("close", detach);
        socket.on("error", detach);
      });

      httpServer.once("error", (err) => {
        serverStarting = null;
        reject(err);
      });

      httpServer.listen(port, "127.0.0.1", () => {
        const addr = httpServer.address();
        server = httpServer;
        wss = wsServer;
        listeningPort = typeof addr === "object" && addr ? addr.port : port;
        serverStarting = null;
        resolve(listeningPort);
      });
    });

    return serverStarting;
  }

  function ensureBrowser(source, targetPort) {
    // A window can outlive its process handle: Chrome hands over to one already using the profile.
    if (!launchBrowser || browserProcs.has(source) || pageSockets.has(source)) return;
    const exe = resolveBrowser();
    if (!exe) {
      fail(source, "Google Chrome was not found. Install it to use live transcription.");
      return;
    }

    const profileDir = `${userDataDir}-${source}`;
    fs.mkdirSync(profileDir, { recursive: true });
    const flags = [
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-infobars",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      `--app=http://127.0.0.1:${targetPort}/?source=${source}`,
      "--window-position=-32000,-32000",
      "--window-size=400,200",
      "--autoplay-policy=no-user-gesture-required",
      "--auto-accept-camera-and-microphone-capture",
      // macOS moves a window placed off the screen back into view, so there it gets none at all.
      ...(platform === "darwin" ? ["--headless=new"] : []),
    ];

    const proc = spawn(exe, flags, {
      stdio: "ignore",
      windowsHide: true,
    });
    browserProcs.set(source, proc);

    const clearProc = () => {
      if (browserProcs.get(source) === proc) {
        browserProcs.delete(source);
      }
    };

    proc.on("exit", clearProc);
    proc.on("error", (err) => {
      clearProc();
      fail(source, `Failed to launch browser for ${source} STT: ${err.message}`);
    });
  }

  // The window crashed or was closed mid-call: give it a moment to reconnect, then open a new one.
  function recoverWindow(source) {
    if (!launchBrowser || !activeSources.has(source)) return;
    setTimeout(() => {
      if (!activeSources.has(source) || pageSockets.has(source)) return;
      watchLaunch(source);
      ensureBrowser(source, listeningPort);
    }, 1500).unref();
  }

  function watchLaunch(source) {
    const entry = activeSources.get(source);
    if (!launchBrowser || !entry) return;
    clearTimeout(entry.launchTimer);
    entry.launchTimer = setTimeout(() => {
      if (activeSources.get(source) === entry && !pageSockets.has(source)) {
        fail(source, "Chrome did not start. Close and reopen transcription.");
      }
    }, LAUNCH_TIMEOUT_MS);
    entry.launchTimer.unref();
  }

  function endDrain(source) {
    clearTimeout(draining.get(source)?.timer);
    draining.delete(source);
  }

  async function start(source, callbacks = {}) {
    const resolved = normalizeSource(source);
    endDrain(resolved);
    clearTimeout(activeSources.get(resolved)?.launchTimer);
    activeSources.set(resolved, { callbacks, readyNotified: false, backlog: [] });
    watchLaunch(resolved);

    try {
      const targetPort = await ensureServer();
      ensureBrowser(resolved, targetPort);
      startPage(resolved);
    } catch (err) {
      callbacks?.onError?.(
        `Chrome Speech bridge failed to start: ${err.message}`,
      );
    }
  }

  function feed(source, samples) {
    const resolved = normalizeSource(source);
    const entry = activeSources.get(resolved);
    if (!entry) return;
    if (!samples) return;
    const buffer = Buffer.isBuffer(samples)
      ? samples
      : Buffer.from(
          samples.buffer
            ? samples.buffer.slice(
                samples.byteOffset,
                samples.byteOffset + samples.byteLength,
              )
            : samples,
        );
    if (buffer.length < 2 || sendBinaryToPage(resolved, buffer)) return;
    entry.backlog.push(buffer);
    if (entry.backlog.length > MAX_BACKLOG_CHUNKS) entry.backlog.shift();
  }

  function stop(source) {
    if (!source) {
      for (const key of [...activeSources.keys()]) stop(key);
      return;
    }
    const resolved = normalizeSource(source);
    const entry = activeSources.get(resolved);
    if (!entry) return;
    clearTimeout(entry.launchTimer);
    activeSources.delete(resolved);
    endDrain(resolved);
    const timer = setTimeout(() => draining.delete(resolved), DRAIN_MS);
    timer.unref();
    draining.set(resolved, { callbacks: entry.callbacks, timer });
    sendJsonToPage(resolved, { type: "stop", source: resolved });
  }

  function dispose() {
    stop();
    for (const key of [...draining.keys()]) endDrain(key);

    for (const sock of pageSockets.values()) {
      try {
        sock.close();
      } catch (_) {}
    }
    pageSockets.clear();

    for (const proc of browserProcs.values()) {
      try {
        proc.kill();
      } catch (_) {}
    }
    browserProcs.clear();

    if (wss) {
      try {
        wss.close();
      } catch (_) {}
      wss = null;
    }

    if (server) {
      try {
        server.close();
      } catch (_) {}
      server = null;
    }
    listeningPort = null;
  }

  return {
    isSupported: () => Boolean(resolveBrowser()),
    getPort: () => listeningPort,
    start,
    feed,
    stop,
    isActive: (source) =>
      source
        ? activeSources.has(normalizeSource(source))
        : activeSources.size > 0,
    dispose,
  };
}

module.exports = {
  createChromeSpeechStt,
  findBrowserExecutable,
};
