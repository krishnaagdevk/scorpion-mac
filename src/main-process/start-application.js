const {
  app,
  BrowserWindow,
  dialog,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  net,
  screen,
  shell,
  systemPreferences,
} = require("electron");
const path = require("path");
const fs = require("fs");
const WebSocket = require("ws");

const {
  loadApplicationEnvironment,
  normalizeGeminiApiKeys,
  saveApplicationEnvironment,
} = require("../bootstrap/environment");
const { setKeyboardShortcutOverrides } = require("../config");
const {
  getAppStatePath,
  loadAppState,
  saveAppState,
} = require("../services/state/app-state");
const { createAssistantWindow } = require("../windows/assistant/window");
const { createScreenPointer } = require("./features/window/screen-pointer");
const { createScreenSelect } = require("./features/window/screen-select");
const {
  SCREEN_DENIED_HELP,
  SCREEN_SETTINGS_URL,
  addUserToolsToPath,
  ensureScreenAccess,
} = require("./shared/mac-support");
const { createSafeSender } = require("./shared/safe-send");
const { createSecureIpc } = require("./shared/secure-ipc");
const { createGeminiRuntime } = require("./features/assistant/gemini-runtime");
const {
  createScreenshotManager,
} = require("./features/assistant/screenshot-manager");
const { registerAssistantIpc } = require("./features/assistant/ipc");
const { createSttService } = require("../services/stt/service");
const { createChromeSpeechStt } = require("../services/stt/chrome-speech-stt");
const { createOcrService } = require("../services/ocr/service");
const { createCloudStt } = require("../services/stt/cloud-stt");
const { withFallback } = require("../services/stt/with-fallback");
const { registerSttIpc } = require("../services/stt/ipc");
const { registerSettingsIpc } = require("./features/settings/ipc");
const { registerPreferencesIpc } = require("./features/settings/preferences-ipc");
const { registerSessionsIpc } = require("./features/sessions/ipc");
const { createSessionStore } = require("./features/sessions/session-store");
const { createPracticeStore } = require("./features/sessions/practice-store");
const { createSentLog, isLocalUrl } = require("../services/privacy/outbound");
const { createVocabulary } = require("../services/stt/language");
const {
  createWindowController,
} = require("./features/window/window-controller");
const {
  DEFAULT_WINDOW_OPACITY_LEVEL,
} = require("./features/window/window-constants");
const { logStartupConfiguration } = require("./startup-logging");
const {
  createMobileCompanion,
} = require("./features/mobile-server/companion");
const { createQaManager } = require("./features/qa-history/qa-manager");
const {
  runAllReadinessChecks,
} = require("../services/system/system-readiness");
const { runPrivacyAudit } = require("../services/telemetry/environment-audit");
const {
  createSessionTelemetry,
} = require("../services/telemetry/session-telemetry");
const {
  createLicenseService,
  loadLicenseConfig,
} = require("../services/license/license-service");
const { createLicenseGate } = require("./license-gate");
const { setUpClis } = require("../services/ai/cli-setup");

// The only web pages the windows may open, always in the user's own browser.
const HELP_LINKS = new Set(["https://www.google.com/chrome/"]);

// AI and transcription actions that need an active pass or trial (when the build enforces it).
const LICENSED_CHANNELS = new Set([
  "analyze-stealth",
  "analyze-stealth-with-context",
  "ask-ai-with-session-context",
  "suggest-response",
  "generate-meeting-notes",
  "generate-follow-up-email",
  "answer-question",
  "get-conversation-insights",
  "translate-code-snippet",
  "ask-follow-up-question",
  "review-with-ai",
  "start-voice-recognition",
  "audio-chunk", // stops a running transcription when the trial ends
]);

function resolveStartupOptions(argv = process.argv) {
  const normalizedArgs = Array.isArray(argv)
    ? argv.map((value) =>
        String(value || "")
          .trim()
          .toLowerCase(),
      )
    : [];

  const hasFlag = (flag) => normalizedArgs.includes(flag);

  return {
    startHidden: hasFlag("--start-hidden") || hasFlag("--background"),
  };
}

async function startApplication() {
  addUserToolsToPath();

  // Saved settings, keys and history live in the folder named before the rename to Sidenote.
  // Keep it, and set it before the single-instance lock, which fixes the path.
  const userDataDir = path.join(app.getPath("appData"), "scorpion");
  fs.mkdirSync(userDataDir, { recursive: true });
  app.setPath("userData", userDataDir);

  if (
    typeof app.requestSingleInstanceLock === "function" &&
    !app.requestSingleInstanceLock()
  ) {
    app.quit();
    return;
  }

  // macOS/Linux name the keychain entry after the app name at startup. Keep the old name until
  // ready so saved API keys still decrypt.
  app.setName(process.platform === "win32" ? "InterviewNote" : "Utility Host");
  app.whenReady().then(() => app.setName("InterviewNote"));

  // One identity for the exe and its child processes, so Windows treats the app as a single
  // entry (taskbar, notifications, relaunch) instead of an ungrouped set of processes.
  // A Microsoft Store install already gets its identity from the package.
  if (
    process.platform === "win32" &&
    !process.windowsStore &&
    typeof app.setAppUserModelId === "function"
  ) {
    app.setAppUserModelId("com.interviewnote.desktop");
  }

  let appEnvironment = null;
  let appState = null;
  let isShuttingDown = false;
  const startupOptions = resolveStartupOptions();
  const sessionTelemetry = createSessionTelemetry();

  const sentLog = createSentLog();
  const geminiRuntime = createGeminiRuntime({
    getOutboundPolicy: () => appState || {},
    onSend: (entry) => sentLog.add(entry),
  });

  // Lasts until it is switched off or the app closes.
  let isIncognito = false;
  const userDataCache = path.join(userDataDir, "cache");

  let screenshotManager = null;
  let windowController = null;
  const ocrService = createOcrService();

  const baseSendToRenderer = createSafeSender(() => {
    if (!windowController) {
      return null;
    }

    return windowController.getMainWindow();
  });

  const license = createLicenseService({
    config: loadLicenseConfig({ isPackaged: app.isPackaged }),
    appVersion: app.getVersion(),
    dir: path.dirname(getAppStatePath(app)),
    fetchImpl: (...args) => net.fetch(...args),
    openExternal: (url) => shell.openExternal(url),
    onChange: (status) => {
      baseSendToRenderer("license-status-changed", status);
      licenseGate.check();
    },
  });

  // Wraps ipcMain so licensed channels answer "locked" without an active pass or trial.
  const secureIpc = createSecureIpc(ipcMain);
  const licenseGate = createLicenseGate({
    license,
    send: baseSendToRenderer,
    channels: LICENSED_CHANNELS,
    // Both sources.
    stopVoice: () =>
      ["mic", "system"].forEach((source) =>
        sttService.stopVoiceRecognition({ source }),
      ),
    // Ask the server once: free mode may be on, which unlocks again by itself.
    onLocked: () => license.refreshRemote().catch(() => {}),
  });
  const licensedIpc = licenseGate.wrap(secureIpc);

  // Mobile server reports its own status (listening, URLs, client count) to
  // the desktop renderer via the un-augmented sender — we don't want it
  // bouncing back to mobile clients.
  const mobileServer = createMobileCompanion({
    getGeminiRuntime: () => geminiRuntime,
    getScreenshotManager: () => screenshotManager,
    notifyDesktop: baseSendToRenderer,
    isUnlocked: () => license.isUnlocked(),
  });
  if (process.env.SCORPION_ENABLE_MOBILE_SERVER === "true") {
    mobileServer.start();
  }

  // Augmented sender: events flow to both the Electron renderer and all
  // connected mobile WebSocket clients simultaneously.
  const sendToRenderer = (channel, data) => {
    if (channel === "vosk-partial") sessionStore.onPartial(data.source);
    if (channel === "vosk-final") sessionStore.onFinal(data.source, data.text);
    if (channel === "qa-history-answer-complete") sessionStore.changed();
    baseSendToRenderer(channel, data);
    mobileServer.broadcast(channel, data);
  };

  const isLocalSpeech = () =>
    appState?.sttProvider === "openai" && isLocalUrl(appState?.sttBaseUrl);

  const chromeSpeechStt = createChromeSpeechStt({
    lang: () => appState?.sttLanguage || "en-IN",
    WebSocketServer: WebSocket.WebSocketServer,
    userDataDir: path.join(app.getPath("userData"), "chrome-stt-profile"),
  });

  // Chrome speech first; the API chosen in Settings takes over when Chrome cannot work.
  // Local-only: Chrome sends audio to Google, so only a speech server on this computer is used.
  const logSpeech = (engine, describe) => ({
    ...engine,
    start: (source, callbacks) => {
      sentLog.add({ kind: "Speech", ...describe() });
      return engine.start(source, callbacks);
    },
  });
  const speechEngine = withFallback(
    {
      ...logSpeech(chromeSpeechStt, () => ({ to: "Google (Chrome speech)" })),
      isSupported: () => !appState?.localOnly && chromeSpeechStt.isSupported(),
    },
    logSpeech(createCloudStt({
      WebSocket,
      getConfig: () => ({
        provider: appState?.sttProvider,
        apiKey: appState?.sttApiKey,
        baseUrl: appState?.sttBaseUrl,
        model: appState?.sttModel,
        language: appState?.sttLanguage,
      }),
    }), () => ({ to: appState?.sttProvider, local: isLocalSpeech() })),
    {
      onSwitch: (source, reason) =>
        console.log(`[STT] Using the backup speech service [${source}]: ${reason}`),
    },
  );

  const sttService = createSttService({
    chromeSpeech: speechEngine,
    desktopCapturer,
    isOnline: () => isLocalSpeech() || net.isOnline(),
    getBlockedReason: () =>
      appState?.localOnly && !isLocalSpeech()
        ? "Local-only mode is on, so nothing you say leaves this computer. To transcribe, set the backup speech service to a server on this computer, or turn local-only mode off in Settings > Privacy."
        : null,
    correctText: (text) => createVocabulary(appState?.sttVocabulary)(text),
    getGeminiService: () => geminiRuntime.getService(),
    sendToRenderer,
  });

  const qaManager = createQaManager({
    app,
    sendToMainWindow: sendToRenderer,
    isIncognito: () => isIncognito,
  });

  const sessionStore = createSessionStore({
    dir: path.join(userDataCache, "sessions"),
    getQaHistory: () => qaManager.getHistory(),
    getRetentionDays: () => appState?.sessionRetentionDays || 0,
    isIncognito: () => isIncognito,
  });
  const practiceStore = createPracticeStore({
    file: path.join(userDataCache, "practice.json"),
  });

  // Shortcuts have no page to answer to, so a missing macOS permission is said in a dialog.
  // macOS shows its own prompt once per run; a permission given meanwhile only counts after a restart.
  let askedForScreen = false;
  const allowScreen = () =>
    ensureScreenAccess({
      ask: !askedForScreen,
      systemPreferences,
      desktopCapturer,
      // Permissions are given with the normal mouse pointer.
      onPrompt: () => {
        askedForScreen = true;
        windowController.setPointerMode("system");
      },
    }).catch((error) => {
      dialog
        .showMessageBox({
          type: "warning",
          message: error.message,
          detail: SCREEN_DENIED_HELP,
          buttons: ["Open Settings", "Close"],
          defaultId: 0,
          cancelId: 1,
        })
        .then(({ response }) => response === 0 && shell.openExternal(SCREEN_SETTINGS_URL))
        .catch(() => {});
      throw error;
    });

  let screenSelect = null; // made on first use: it needs Electron's screen, ready by then
  windowController = createWindowController({
    app,
    screen,
    globalShortcut,
    createAssistantWindow,
    getAppEnvironment: () => appEnvironment,
    emitSttDebug: sttService.emitSttDebug,
    sendToRenderer,
    onTakeStealthScreenshot: async () => {
      if (screenshotManager) {
        await screenshotManager.takeStealthScreenshot();
      }
    },
    onToggleQaWindow: () => {
      qaManager.togglePanel();
    },
    isPanelOpen: () => qaManager.isPanelOpen(),
    onHiddenSelect: () => {
      if (windowController.isPhoneMode()) return; // it draws on this screen
      screenSelect ||= createScreenSelect({
        app,
        getMainWindow: () => windowController.getMainWindow(),
        isHiddenFromCapture: () =>
          appEnvironment.hideFromScreenCapture !== false,
        hasOwnPointer: () => windowController.getPointerStatus().wholeScreen,
      });
      allowScreen().then(() => screenSelect.toggle(), () => {});
    },
    onMainWindowClosed: () => quitApplication(),
    createScreenPointer: (onChange) =>
      process.platform === "win32" || process.platform === "darwin"
        ? createScreenPointer({
            onChange,
            isHiddenFromCapture: () =>
              appEnvironment.hideFromScreenCapture !== false,
          })
        : null,
  });

  screenshotManager = createScreenshotManager({
    app,
    getMainWindow: () => windowController.getMainWindow(),
    getAppEnvironment: () => appEnvironment,
    sendToRenderer,
    ensureAccess: allowScreen,
    onScreenshotCaptured: (entry) =>
      ocrService.extractTextFromEntries([entry]).catch(() => {}),
  });

  function loadPersistedAppState() {
    appState = loadAppState(app);
    setKeyboardShortcutOverrides(appState.shortcutOverrides);

    const activeAiProvider = geminiRuntime.setActiveAiProvider(
      appState.aiProvider,
    );
    const activeAiProviderOrder = geminiRuntime.setAiProviderOrder?.(
      appState.aiProviderOrder,
    );
    const keyState = geminiRuntime.setKeys(
      normalizeGeminiApiKeys(appState?.geminiApiKey),
      appState.geminiApiKeyIndex,
    );
    const activeGeminiModel = geminiRuntime.setActiveGeminiModel(
      appState.geminiModel,
    );
    const activeOpenAiCompatibleApiKey =
      geminiRuntime.setActiveOpenAiCompatibleApiKey?.(
        appState.openaiCompatibleApiKey,
      ) || "";
    const activeOpenAiCompatibleBaseUrl =
      geminiRuntime.setActiveOpenAiCompatibleBaseUrl?.(
        appState.openaiCompatibleBaseUrl,
      ) || "";
    const activeOpenAiCompatibleModel =
      geminiRuntime.setActiveOpenAiCompatibleModel?.(
        appState.openaiCompatibleModel,
      ) || "";
    const activeAntigravityModel = geminiRuntime.setActiveAntigravityModel?.(
      appState.antigravityModel,
    );
    const activeOpenCodeModel = geminiRuntime.setActiveOpenCodeModel?.(
      appState.opencodeModel,
    );
    geminiRuntime.setOpenCodeThinking(appState.opencodeThinking);
    const activeOllamaBaseUrl = geminiRuntime.setActiveOllamaBaseUrl(
      appState.ollamaBaseUrl,
    );
    const activeOllamaModel = geminiRuntime.setActiveOllamaModel(
      appState.ollamaModel,
    );
    const activeCliAgentType =
      geminiRuntime.setActiveCliAgentType?.(appState.cliAgentType) || "codex";
    const activeCliAgentCmd =
      geminiRuntime.setActiveCliAgentCmd?.(appState.cliAgentCmd) || "";
    const activeProgrammingLanguage =
      geminiRuntime.setActiveProgrammingLanguage(appState.programmingLanguage);
    const activeWindowOpacityLevel = windowController.setWindowOpacityLevel(
      appState.windowOpacityLevel,
    );

    if (
      appState.aiProvider !== activeAiProvider ||
      JSON.stringify(appState.aiProviderOrder || null) !==
        JSON.stringify(activeAiProviderOrder || null) ||
      appState.geminiApiKeyIndex !== keyState.activeApiKeyIndex ||
      appState.geminiModel !== activeGeminiModel ||
      (appState.openaiCompatibleApiKey || "") !==
        activeOpenAiCompatibleApiKey ||
      appState.openaiCompatibleBaseUrl !== activeOpenAiCompatibleBaseUrl ||
      appState.openaiCompatibleModel !== activeOpenAiCompatibleModel ||
      appState.antigravityModel !== activeAntigravityModel ||
      appState.opencodeModel !== activeOpenCodeModel ||
      appState.ollamaBaseUrl !== activeOllamaBaseUrl ||
      appState.ollamaModel !== activeOllamaModel ||
      appState.cliAgentType !== activeCliAgentType ||
      appState.cliAgentCmd !== activeCliAgentCmd ||
      appState.programmingLanguage !== activeProgrammingLanguage ||
      appState.windowOpacityLevel !== activeWindowOpacityLevel
    ) {
      appState = saveAppState(app, {
        aiProvider: activeAiProvider,
        aiProviderOrder: activeAiProviderOrder,
        geminiApiKeyIndex: keyState.activeApiKeyIndex,
        geminiModel: activeGeminiModel,
        openaiCompatibleApiKey: activeOpenAiCompatibleApiKey,
        openaiCompatibleBaseUrl: activeOpenAiCompatibleBaseUrl,
        openaiCompatibleModel: activeOpenAiCompatibleModel,
        antigravityModel: activeAntigravityModel,
        opencodeModel: activeOpenCodeModel,
        ollamaBaseUrl: activeOllamaBaseUrl,
        ollamaModel: activeOllamaModel,
        cliAgentType: activeCliAgentType,
        cliAgentCmd: activeCliAgentCmd,
        programmingLanguage: activeProgrammingLanguage,
        windowOpacityLevel: activeWindowOpacityLevel,
      });
    }

    console.log("Loaded app state from:", getAppStatePath(app));
    console.log("Restored AI provider from app state:", activeAiProvider);
    console.log(
      `Restored Gemini API key index from app state: ${keyState.activeApiKeyIndex + 1}/${keyState.geminiApiKeys.length}`,
    );
    console.log("Restored Gemini model from app state:", activeGeminiModel);
    console.log(
      "Restored Ollama config from app state:",
      activeOllamaModel,
      "at",
      activeOllamaBaseUrl,
    );
    console.log(
      "Restored programming language from app state:",
      activeProgrammingLanguage,
    );
    console.log(
      `Restored window opacity level from app state: ${activeWindowOpacityLevel}/10`,
    );
  }

  function cleanupTransientResources() {
    sttService.dispose();
    screenshotManager.cleanupTransientResources();
    ocrService.dispose().catch((error) => {
      console.error("Failed to dispose OCR worker:", error);
    });
    windowController.stopScreenPointer();
    windowController.unregisterShortcuts();
    mobileServer.close();
    geminiRuntime.dispose();
  }

  function wipeHistoryIfRequested() {
    sessionStore.saveNow(); // before the history it takes the answers from is gone
    if (appState?.wipeHistoryOnExit) {
      qaManager.wipeHistory();
    }
  }

  function quitApplication() {
    if (isShuttingDown) {
      return;
    }

    isShuttingDown = true;

    // Scheduled first, so a failing cleanup cannot keep the app and its windows open.
    // app.exit() skips "will-quit", so the history wipe has to happen here.
    setTimeout(() => {
      try {
        wipeHistoryIfRequested();
      } finally {
        app.exit(0);
      }
    }, 50);

    BrowserWindow.getAllWindows().forEach((win) => win.destroy());
    try {
      cleanupTransientResources();
    } catch (error) {
      console.error("Cleanup on exit failed:", error);
    }
  }

  secureIpc.handle("mobile-server-get-status", () => mobileServer.getStatus());
  secureIpc.handle("mobile-server-get-pairing", () =>
    mobileServer.getPairing(),
  );
  // Only with a phone connected: otherwise the answers would be nowhere to be seen.
  secureIpc.handle("start-phone-mode", () =>
    mobileServer.getStatus().clientCount > 0
      ? windowController.setPhoneMode(true)
      : { success: false, error: "Connect your phone first." },
  );
  secureIpc.handle("license-get-status", () => license.getStatus());
  secureIpc.handle("license-refresh", () => license.refreshRemote());
  secureIpc.handle("license-start-gate", () => license.openBuyPage());
  secureIpc.handle("license-open-update", () => license.openUpdatePage());
  secureIpc.handle("license-redeem", (_event, code) => license.redeem(code));

  qaManager.registerIpc(secureIpc);

  function startCliSetup() {
    setUpClis({
      dataDir: app.getPath("userData"),
      onStatus: (status) => sendToRenderer("cli-setup-status", status),
      onCliReady: (provider) => geminiRuntime.onCliReady(provider),
      // The browser opens by itself once; after that, signing in is a button in Settings.
      shouldPromptLogin: () => {
        if (appState?.antigravityLoginPrompted) return false;
        appState = saveAppState(app, { antigravityLoginPrompted: true });
        return true;
      },
    }).catch((error) => console.error("[Setup] Failed:", error));
  }

  secureIpc.handle("run-system-readiness-checks", async () => {
    return runAllReadinessChecks(app, appState);
  });

  secureIpc.handle("run-privacy-audit", async () => {
    let safeStorageAvailable = false;
    try {
      const { safeStorage } = require("electron");
      safeStorageAvailable = Boolean(safeStorage?.isEncryptionAvailable?.());
    } catch (_) {}

    const report = await runPrivacyAudit({
      appEnvironment: appEnvironment || {},
      appState: appState || {},
      mobileServerStatus: mobileServer.getStatus(),
      pointerMode: windowController?.getPointerMode?.() || "stealth",
      safeStorageAvailable,
    });
    sessionTelemetry.recordEvent("privacyAudits");
    sessionTelemetry.setLastPrivacyAudit(report);
    return report;
  });

  secureIpc.handle("get-session-telemetry", () =>
    sessionTelemetry.getSnapshot(),
  );

  secureIpc.handle("mark-system-checks-completed", () => {
    appState = saveAppState(app, { hasCompletedInitialChecks: true });
    return { success: true };
  });

  secureIpc.handle("mark-onboarding-seen", () => {
    appState = saveAppState(app, { hasSeenOnboarding: true });
    return { success: true };
  });

  registerAssistantIpc({
    ipcMain: licensedIpc,
    screenshotManager,
    ocrService,
    windowController,
    geminiRuntime,
    sttService,
    sendToRenderer,
    quitApplication,
    getAppState: () => appState,
    qaManager,
  });

  registerSttIpc({ ipcMain: licensedIpc, sttService });

  registerSettingsIpc({
    ipcMain: secureIpc,
    app,
    getAppEnvironment: () => appEnvironment,
    setAppEnvironment: (nextEnvironment) => {
      appEnvironment = nextEnvironment;
    },
    getAppState: () => appState,
    setAppState: (nextAppState) => {
      appState = nextAppState;
    },
    getAppStatePath,
    saveApplicationEnvironment,
    saveAppState,
    geminiRuntime,
    windowController,
    sendToRenderer,
  });

  registerSessionsIpc({
    ipcMain: licensedIpc,
    sessionStore,
    practiceStore,
    geminiRuntime,
    getState: () => appState,
  });

  registerPreferencesIpc({
    ipcMain: secureIpc,
    dialog,
    getMainWindow: () => windowController.getMainWindow(),
    getState: () => appState,
    saveState: (patch) => (appState = saveAppState(app, patch)),
    applyState: () => {
      loadPersistedAppState();
      geminiRuntime.initializeAiService();
      windowController.unregisterShortcuts();
      windowController.registerShortcuts();
    },
    windowController,
    incognito: {
      get: () => isIncognito,
      set: (enabled) => (isIncognito = enabled),
    },
    sentLog,
    onPhoneCompanion: (enabled) =>
      enabled ? mobileServer.start({ allowLan: true }) : mobileServer.close(),
    onLocalOnly: () => {
      sttService.stopVoiceRecognition({ source: "all" });
      geminiRuntime.cancelActiveRequests();
    },
    onRetentionChanged: () => {
      sessionStore.applyRetention();
      sessionStore.saveNow();
    },
    wipeAllData: () => {
      qaManager.wipeHistory();
      sendToRenderer("qa-history-cleared");
      sessionStore.wipe();
      practiceStore.wipe();
      sentLog.clear();
      geminiRuntime.clearHistory();
      sttService.resetSttHistoryBuffers();
      screenshotManager.cleanupTransientResources();
      sttService.stopVoiceRecognition({ source: "all" });
    },
  });

  app.commandLine.appendSwitch("enable-features", "VaapiVideoDecoder");
  app.commandLine.appendSwitch("enable-media-stream");

  // Lightweight resource & low-footprint flags:
  app.commandLine.appendSwitch("js-flags", "--max-old-space-size=512");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-background-timer-throttling");
  app.commandLine.appendSwitch("disable-component-update");
  app.commandLine.appendSwitch("disable-domain-reliability");
  app.commandLine.appendSwitch("disable-breakpad");
  app.commandLine.appendSwitch("disable-sync");
  app.commandLine.appendSwitch("disable-speech-api");

  app.whenReady().then(() => {
    try {
      appEnvironment = loadApplicationEnvironment(app);
    } catch (error) {
      console.error("Failed to load application environment:", error);
      dialog.showErrorBox("Configuration Error", error.message);
      app.exit(1);
      return;
    }

    loadPersistedAppState();
    qaManager.loadHistory();
    sessionStore.applyRetention();
    screenshotManager.cleanupTransientResources();
    license.refreshRemote().catch(() => {});
    // Expiry has no event: poll for it, and re-check bans and prices hourly in a long-running app.
    setInterval(() => licenseGate.check(), 5000).unref();
    setInterval(
      () => license.refreshRemote().catch(() => {}),
      60 * 60 * 1000,
    ).unref();

    if (appState.phoneCompanion) mobileServer.start({ allowLan: true });

    logStartupConfiguration({
      appEnvironment,
      appState,
      geminiModels: geminiRuntime.getGeminiModels(),
      defaultGeminiModel: geminiRuntime.getDefaultGeminiModel(),
      programmingLanguages: geminiRuntime.getProgrammingLanguages(),
      defaultProgrammingLanguage: geminiRuntime.getDefaultProgrammingLanguage(),
    });

    geminiRuntime.setActiveKeyIndexChangeHandler((nextIndex) => {
      if (!appState || appState.geminiApiKeyIndex === nextIndex) {
        return;
      }

      appState = saveAppState(app, { geminiApiKeyIndex: nextIndex });
      console.log(
        `Persisted Gemini API key index: ${nextIndex + 1}/${geminiRuntime.getApiKeys().length}`,
      );
    });

    const activeProvider = geminiRuntime.getActiveAiProvider();
    geminiRuntime.loadModelPool(
      path.join(path.dirname(getAppStatePath(app)), "model-pool.json"),
    );
    if (activeProvider === "auto") {
      geminiRuntime.initializeAiService();
    } else if (activeProvider === "ollama") {
      geminiRuntime.initializeOllamaService(
        geminiRuntime.getActiveOllamaBaseUrl(),
        geminiRuntime.getActiveOllamaModel(),
        geminiRuntime.getActiveProgrammingLanguage(),
      );
    } else if (activeProvider === "antigravity") {
      geminiRuntime.initializeAntigravityService(
        geminiRuntime.getActiveProgrammingLanguage(),
        geminiRuntime.getActiveAntigravityModel?.(),
      );
    } else if (activeProvider === "opencode") {
      geminiRuntime.initializeOpenCodeService(
        geminiRuntime.getActiveProgrammingLanguage(),
        geminiRuntime.getActiveOpenCodeModel?.(),
      );
    } else if (activeProvider === "codex" || activeProvider === "claude-code") {
      geminiRuntime.initializeCliAgentService(
        geminiRuntime.getActiveCliAgentType() || activeProvider,
        geminiRuntime.getActiveCliAgentCmd(),
        geminiRuntime.getActiveProgrammingLanguage(),
      );
    } else {
      geminiRuntime.initializeGeminiService(
        geminiRuntime.getActiveApiKey(),
        geminiRuntime.getActiveGeminiModel(),
        geminiRuntime.getActiveProgrammingLanguage(),
      );
    }

    const launchHidden =
      startupOptions.startHidden || appEnvironment.startHidden;
    console.log("App is ready, creating window...");
    console.log(`Startup mode: ${launchHidden ? "hidden" : "visible"}`);
    windowController.createWindow({ launchHidden });
    windowController.registerShortcuts();
    windowController.setPointerMode(windowController.getPointerMode());
    // Once the page can show the progress.
    if (process.env.NODE_ENV !== "test") {
      windowController
        .getMainWindow()
        .webContents.once("did-finish-load", () =>
          setTimeout(startCliSetup, 1500),
        );
    }

    if (!launchHidden) {
      windowController.markVisible();
    }

    if (appState?.windowOpacityLevel == null) {
      windowController.setWindowOpacityLevel(DEFAULT_WINDOW_OPACITY_LEVEL);
    }

    console.log(
      `Window setup complete (${launchHidden ? "hidden launch" : "visible launch"})`,
    );

    // Measures the models that are new, failed earlier or were last timed over 12 hours ago, and gets the
    // CLIs warm, so the user's first question is not the slow one (non-blocking).
    geminiRuntime
      .checkModels?.()
      .catch((err) => console.warn("[ModelPool] Check failed:", err.message));
    setInterval(
      () => geminiRuntime.keepWarm?.().catch(() => {}),
      60_000,
    ).unref?.();

    // Background Antigravity model discovery (non-blocking)
    geminiRuntime
      .refreshAntigravityModels?.()
      .then((agRes) => {
        if (
          agRes?.activeModel &&
          appState &&
          agRes.activeModel !== appState.antigravityModel
        ) {
          appState = saveAppState(app, { antigravityModel: agRes.activeModel });
        }
      })
      .catch((err) => {
        console.warn(
          "[Startup] Antigravity model discovery notice:",
          err.message,
        );
      });
  });

  app.on("window-all-closed", () => {
    // Keep running in background for stealth operation
  });

  app.on("activate", () => {
    if (!windowController.hasWindow()) {
      windowController.createWindow();
      windowController.markVisible();
    }
  });

  app.on("will-quit", () => {
    wipeHistoryIfRequested();
    cleanupTransientResources();
  });

  app.on("web-contents-created", (_event, contents) => {
    if (typeof contents.setWindowOpenHandler === "function") {
      contents.setWindowOpenHandler(({ url }) => {
        if (HELP_LINKS.has(url)) shell.openExternal(url).catch(() => {});
        return { action: "deny" };
      });
    }

    contents.on("new-window", (event) => {
      event.preventDefault();
    });

    contents.on("will-navigate", (event, navigationUrl) => {
      // Every window stays on the page it was opened with.
      if (navigationUrl !== contents.getURL()) event.preventDefault();
    });
  });
}

module.exports = {
  startApplication,
};
