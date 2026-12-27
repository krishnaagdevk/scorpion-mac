const fs = require("fs");
const path = require("path");
const { BrowserWindow, desktopCapturer, systemPreferences } = require("electron");
const {
  ensureMicrophoneAccess,
} = require("../../main-process/shared/mac-support");

// Sandboxed preloads cannot require sibling files, so use the esbuild bundle.
function resolvePreload() {
  const bundle = path.join(__dirname, "preload.bundle.js");
  if (!fs.existsSync(bundle)) {
    try {
      require("../../../scripts/build-preload").build();
    } catch (error) {
      console.error(
        "Preload bundle missing and could not be built (run: node scripts/build-preload.js):",
        error.message,
      );
    }
  }
  return bundle;
}

function createAssistantWindow({
  app,
  screen,
  defaultWidth,
  defaultHeight,
  minWidth,
  minHeight,
  hideFromScreenCapture,
  initialOpacity,
  launchHidden,
  nodeEnv,
  onPermissionPrompt,
}) {
  console.log("Creating assistant window...");
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const winWidth = Math.min(
    Math.max(520, Math.round(width * 0.75)),
    width - 40,
  );
  const winHeight = Math.min(
    Math.max(360, Math.round(height * 0.72)),
    height - 40,
  );
  const x = Math.round((width - winWidth) / 2);
  const y = Math.round(height * 0.08);
  const windowOpacity = Number.isFinite(initialOpacity) ? initialOpacity : 1;

  console.log(`Window position: ${x}, ${y}, size: ${winWidth}x${winHeight}`);

  const appIconPath = path.join(__dirname, "../../../assets/icon.ico");

  // Before the window is made: macOS never lets a window of an app that is in the Dock at that moment
  // over another app's full screen (Chrome, Safari), whatever is set on it afterwards.
  if (process.platform === "darwin") app.setActivationPolicy("accessory");

  const mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    minWidth,
    minHeight,
    maxWidth: width,
    maxHeight: height,
    x,
    y,
    title: "InterviewNote",
    icon: appIconPath,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: resolvePreload(),
      // Do not set backgroundThrottling to false: on Windows, Chromium then never brings back the part
      // of the window that takes clicks once it was hidden or covered. Hover works, clicks are lost.
      // Timers keep running while hidden through the switches in start-application.js.
      offscreen: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      enableRemoteModule: false,
      sandbox: true,
    },
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    focusable: false,
    show: false,
    opacity: windowOpacity,
    type: "toolbar",
    acceptFirstMouse: true,
    disableAutoHideCursor: true,
    enableLargerThanScreen: false,
    hasShadow: false,
    thickFrame: false,
    titleBarStyle: "hidden",
    backgroundColor: "#00000000",
  });

  const htmlPath = path.join(__dirname, "renderer.html");
  console.log("Loading HTML from:", htmlPath);
  mainWindow.loadFile(htmlPath);

  mainWindow.webContents.session.setPermissionRequestHandler(
    async (webContents, permission, callback, details) => {
      console.log("Permission requested:", permission);
      if (
        details?.mediaTypes?.includes("audio") &&
        !(await ensureMicrophoneAccess({ systemPreferences, onPrompt: onPermissionPrompt }).catch(() => false))
      ) {
        console.log("macOS denied the microphone");
        return callback(false);
      }
      if (
        permission === "microphone" ||
        permission === "media" ||
        permission === "display-capture"
      ) {
        console.log("Granting microphone permission");
        callback(true);
      } else {
        console.log("Denying permission:", permission);
        callback(false);
      }
    },
  );

  // System ("Host") audio: answer getDisplayMedia with loopback audio (Windows, macOS 13+).
  // The video track is never used; the renderer stops it immediately.
  mainWindow.webContents.session.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ["screen"] });
        if (!sources.length) return callback({});
        callback({ video: sources[0], audio: "loopback" });
      } catch (error) {
        console.error("Display media request failed:", error.message);
        callback({});
      }
    },
  );

  mainWindow.webContents.session.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin) => {
      console.log("Permission check:", permission, requestingOrigin);
      return (
        permission === "microphone" ||
        permission === "media" ||
        permission === "display-capture"
      );
    },
  );

  if (process.platform === "darwin") {
    mainWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    mainWindow.setAlwaysOnTop(true, "floating");
    app.dock.hide();
    mainWindow.setHiddenInMissionControl(true);
  } else if (process.platform === "win32") {
    console.log("Applying Windows application & stealth settings");
    mainWindow.setSkipTaskbar(true);
    mainWindow.setAlwaysOnTop(true, "floating");
    // Windows drops the topmost flag on the way to being shown, and Electron, believing it is still
    // set, ignores a plain repeat: off, then on again.
    mainWindow.on("show", () => {
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setAlwaysOnTop(true, "floating");
    });
    mainWindow.setAppDetails({
      appId: "com.interviewnote.desktop",
      appIconPath,
      relaunchCommand: "",
      relaunchDisplayName: "",
    });
  }

  const enforceContentProtection = hideFromScreenCapture !== false;
  mainWindow.setContentProtection(enforceContentProtection);
  console.log(
    `Content protection ${enforceContentProtection ? "enabled" : "disabled"} (HIDE_FROM_SCREEN_CAPTURE=${enforceContentProtection})`,
  );

  mainWindow.setIgnoreMouseEvents(false);

  mainWindow.on("blur", () => {
    try {
      if (
        !mainWindow.isDestroyed() &&
        typeof mainWindow.setFocusable === "function"
      ) {
        mainWindow.setFocusable(false);
      }
    } catch (_) {}
  });

  mainWindow.webContents.on("dom-ready", () => {
    console.log("DOM is ready");
  });

  mainWindow.webContents.on("did-finish-load", () => {
    console.log("HTML finished loading");

    mainWindow.webContents
      .executeJavaScript(
        `
      console.log('Content check...');
      console.log('Document title:', document.title);
      console.log('Body exists:', !!document.body);
      console.log('App element exists:', !!document.getElementById('app'));
      console.log('Glass container exists:', !!document.querySelector('.glass-container'));

      document.body.style.background = 'transparent';

      if (document.body) {
        document.body.style.visibility = 'visible';
        document.body.style.display = 'block';
        console.log('Body made visible');
      }

      const app = document.getElementById('app');
      if (app) {
        app.style.visibility = 'visible';
        app.style.display = 'flex';
        console.log('App container made visible');
      }

      'Content visibility check complete';
    `,
      )
      .then((result) => {
        console.log("JavaScript result:", result);
        if (launchHidden) {
          console.log("Window initialized in hidden launch mode");
          return;
        }

        mainWindow.showInactive();
        if (typeof mainWindow.setIgnoreMouseEvents === "function") {
          mainWindow.setIgnoreMouseEvents(false, { forward: true });
        }
        console.log(
          "Window shown in inactive mode with transparent background",
        );
      })
      .catch((error) => {
        console.log("JavaScript execution failed:", error);
        if (!launchHidden) {
          mainWindow.showInactive();
          if (typeof mainWindow.setIgnoreMouseEvents === "function") {
            mainWindow.setIgnoreMouseEvents(false, { forward: true });
          }
        }
      });
  });

  mainWindow.webContents.on(
    "did-fail-load",
    (event, errorCode, errorDescription) => {
      console.error("Failed to load:", errorCode, errorDescription);
    },
  );

  mainWindow.webContents.on("console-message", (event, level, message) => {
    if (nodeEnv !== "production") {
      console.log(`Renderer console.${level}: ${message}`);
    }
  });

  if (nodeEnv === "development" && process.env.SCORPION_DEVTOOLS === "true") {
    mainWindow.webContents.openDevTools();
  }

  return mainWindow;
}

module.exports = {
  createAssistantWindow,
};
