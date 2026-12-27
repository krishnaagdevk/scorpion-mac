const { invokeWithFallback } = require("./helpers");

// All of these take one object and answer { success, ... }.
const PLAIN_ACTIONS = {
  getPreferences: "get-preferences",
  setPreferences: "set-preferences",
  setIncognito: "set-incognito",
  getSentLog: "get-sent-log",
  wipeAllData: "wipe-all-data",
  pauseShortcuts: "pause-shortcuts",
  setShortcut: "set-shortcut",
  exportSettings: "export-settings",
  importSettings: "import-settings",
  listSessions: "sessions-list",
  getSession: "sessions-get",
  deleteSession: "sessions-delete",
  correctTranscript: "correct-transcript",
  listPractice: "practice-list",
  addPractice: "practice-add",
  gradePractice: "practice-grade",
  deletePractice: "practice-delete",
  comparePractice: "practice-compare",
  reviewWithAi: "review-with-ai",
};

function createInvokeActions(ipcRenderer) {
  return {
    toggleStealth: invokeWithFallback(ipcRenderer, {
      channel: "toggle-stealth",
      label: "toggleStealth",
      fallback: (error) => ({ error: error.message }),
    }),

    toggleClickThrough: invokeWithFallback(ipcRenderer, {
      channel: "toggle-click-through",
      label: "toggleClickThrough",
      fallback: (error) => ({ error: error.message }),
    }),

    setWindowFocusable: invokeWithFallback(ipcRenderer, {
      channel: "set-window-focusable",
      label: "setWindowFocusable",
      fallback: () => ({ success: false }),
    }),

    getClickThroughStatus: invokeWithFallback(ipcRenderer, {
      channel: "get-click-through-status",
      label: "getClickThroughStatus",
      fallback: () => ({ success: false, clickThroughEnabled: false }),
    }),

    togglePointerVisibility: invokeWithFallback(ipcRenderer, {
      channel: "toggle-pointer-visibility",
      label: "togglePointerVisibility",
      fallback: (error) => ({ error: error.message }),
    }),

    getPointerVisibilityStatus: invokeWithFallback(ipcRenderer, {
      channel: "get-pointer-visibility-status",
      label: "getPointerVisibilityStatus",
      fallback: () => ({ success: true, mode: "system", isStealth: false }),
    }),

    dockToTop: invokeWithFallback(ipcRenderer, {
      channel: "dock-to-top",
      label: "dockToTop",
      fallback: (error) => ({ error: error.message }),
    }),

    emergencyHide: invokeWithFallback(ipcRenderer, {
      channel: "emergency-hide",
      label: "emergencyHide",
      fallback: (error) => ({ error: error.message }),
    }),

    takeStealthScreenshot: invokeWithFallback(ipcRenderer, {
      channel: "take-stealth-screenshot",
      label: "takeStealthScreenshot",
      fallback: (error) => ({ error: error.message }),
    }),

    analyzeStealth: invokeWithFallback(ipcRenderer, {
      channel: "analyze-stealth",
      label: "analyzeStealth",
      fallback: (error) => ({ error: error.message }),
    }),

    analyzeStealthWithContext: invokeWithFallback(ipcRenderer, {
      channel: "analyze-stealth-with-context",
      label: "analyzeStealthWithContext",
      fallback: (error) => ({ error: error.message }),
    }),

    askAiWithSessionContext: invokeWithFallback(ipcRenderer, {
      channel: "ask-ai-with-session-context",
      label: "askAiWithSessionContext",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    supersedeAskAi: invokeWithFallback(ipcRenderer, {
      channel: "supersede-ask-ai",
      label: "supersedeAskAi",
      fallback: () => ({ success: false }),
    }),

    cancelAiRequest: invokeWithFallback(ipcRenderer, {
      channel: "cancel-ai-request",
      label: "cancelAiRequest",
      fallback: () => ({ success: false }),
    }),

    clearStealth: invokeWithFallback(ipcRenderer, {
      channel: "clear-stealth",
      label: "clearStealth",
      fallback: (error) => ({ error: error.message }),
    }),

    listScreenshots: invokeWithFallback(ipcRenderer, {
      channel: "list-screenshots",
      label: "listScreenshots",
      fallback: () => null,
    }),

    getScreenshotImage: invokeWithFallback(ipcRenderer, {
      channel: "get-screenshot-image",
      label: "getScreenshotImage",
      fallback: () => null,
    }),

    deleteScreenshot: invokeWithFallback(ipcRenderer, {
      channel: "delete-screenshot",
      label: "deleteScreenshot",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    getScreenshotsCount: invokeWithFallback(ipcRenderer, {
      channel: "get-screenshots-count",
      label: "getScreenshotsCount",
      fallback: () => 0,
    }),

    getWindowBounds: invokeWithFallback(ipcRenderer, {
      channel: "get-window-bounds",
      label: "getWindowBounds",
      fallback: (error) => ({ error: error.message }),
    }),

    resizeWindowBy: invokeWithFallback(ipcRenderer, {
      channel: "resize-window-by",
      label: "resizeWindowBy",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    setWindowBounds: invokeWithFallback(ipcRenderer, {
      channel: "set-window-bounds",
      label: "setWindowBounds",
      fallback: (error) => ({ error: error.message }),
    }),

    moveWindowBy: invokeWithFallback(ipcRenderer, {
      channel: "move-window-by",
      label: "moveWindowBy",
      transformArgs: (args) => [
        {
          deltaX: args[0],
          deltaY: args[1],
          ...(args[2] && typeof args[2] === "object" ? args[2] : {}),
        },
      ],
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    setWindowSizePreset: invokeWithFallback(ipcRenderer, {
      channel: "set-window-size-preset",
      label: "setWindowSizePreset",
      transformArgs: (args) => [{ preset: args[0] }],
      fallback: (error) => ({ error: error.message }),
    }),

    startVoiceRecognition: invokeWithFallback(ipcRenderer, {
      channel: "start-voice-recognition",
      label: "startVoiceRecognition",
      transformArgs: (args) => [{ source: args[0], ...args[1] }],
      fallback: (error) => ({ error: error.message }),
    }),

    stopVoiceRecognition: invokeWithFallback(ipcRenderer, {
      channel: "stop-voice-recognition",
      label: "stopVoiceRecognition",
      transformArgs: (args) => [{ source: args[0] }],
      fallback: (error) => ({ error: error.message }),
    }),

    sendAudioChunk: (source, audioData) => {
      ipcRenderer.send("audio-chunk", { source, data: audioData });
    },

    getDesktopSources: invokeWithFallback(ipcRenderer, {
      channel: "get-desktop-sources",
      label: "getDesktopSources",
      fallback: () => [],
    }),

    addVoiceTranscript: invokeWithFallback(ipcRenderer, {
      channel: "add-voice-transcript",
      label: "addVoiceTranscript",
      fallback: (error) => ({ error: error.message }),
    }),

    suggestResponse: invokeWithFallback(ipcRenderer, {
      channel: "suggest-response",
      label: "suggestResponse",
      fallback: (error) => ({ error: error.message }),
    }),

    generateMeetingNotes: invokeWithFallback(ipcRenderer, {
      channel: "generate-meeting-notes",
      label: "generateMeetingNotes",
      fallback: (error) => ({ error: error.message }),
    }),

    generateFollowUpEmail: invokeWithFallback(ipcRenderer, {
      channel: "generate-follow-up-email",
      label: "generateFollowUpEmail",
      fallback: (error) => ({ error: error.message }),
    }),

    answerQuestion: invokeWithFallback(ipcRenderer, {
      channel: "answer-question",
      label: "answerQuestion",
      fallback: (error) => ({ error: error.message }),
    }),

    getConversationInsights: invokeWithFallback(ipcRenderer, {
      channel: "get-conversation-insights",
      label: "getConversationInsights",
      fallback: (error) => ({ error: error.message }),
    }),

    clearConversationHistory: invokeWithFallback(ipcRenderer, {
      channel: "clear-conversation-history",
      label: "clearConversationHistory",
      fallback: (error) => ({ error: error.message }),
    }),

    getConversationHistory: invokeWithFallback(ipcRenderer, {
      channel: "get-conversation-history",
      label: "getConversationHistory",
      fallback: (error) => ({ error: error.message }),
    }),

    getSettings: invokeWithFallback(ipcRenderer, {
      channel: "get-settings",
      label: "getSettings",
      fallback: (error) => ({ error: error.message }),
    }),

    saveSettings: invokeWithFallback(ipcRenderer, {
      channel: "save-settings",
      label: "saveSettings",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    refreshAntigravityModels: invokeWithFallback(ipcRenderer, {
      channel: "refresh-antigravity-models",
      label: "refreshAntigravityModels",
      fallback: (error) => ({
        success: false,
        error: error.message,
        models: [],
        entries: [],
      }),
    }),

    getLicenseStatus: invokeWithFallback(ipcRenderer, {
      channel: "license-get-status",
      label: "getLicenseStatus",
      fallback: () => ({ enforced: false, unlocked: true }),
    }),

    refreshLicense: invokeWithFallback(ipcRenderer, {
      channel: "license-refresh",
      label: "refreshLicense",
      fallback: () => ({ enforced: false, unlocked: true }),
    }),

    startLicenseGate: invokeWithFallback(ipcRenderer, {
      channel: "license-start-gate",
      label: "startLicenseGate",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    openUpdatePage: invokeWithFallback(ipcRenderer, {
      channel: "license-open-update",
      label: "openUpdatePage",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    redeemLicenseCode: invokeWithFallback(ipcRenderer, {
      channel: "license-redeem",
      label: "redeemLicenseCode",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    getCliStatus: invokeWithFallback(ipcRenderer, {
      channel: "get-cli-status",
      label: "getCliStatus",
      fallback: () => ({ antigravity: false, opencode: false }),
    }),

    setUpAntigravity: invokeWithFallback(ipcRenderer, {
      channel: "set-up-antigravity",
      label: "setUpAntigravity",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    ensureOpenCodeReady: invokeWithFallback(ipcRenderer, {
      channel: "ensure-opencode-ready",
      label: "ensureOpenCodeReady",
      fallback: (error) => ({
        success: false,
        error: error.message,
        entries: [],
        freeModels: [],
      }),
    }),

    fetchOllamaModels: invokeWithFallback(ipcRenderer, {
      channel: "fetch-ollama-models",
      label: "fetchOllamaModels",
      fallback: (error) => ({
        success: false,
        error: error.message,
        models: [],
      }),
    }),

    setThemePreference: invokeWithFallback(ipcRenderer, {
      channel: "set-theme-preference",
      label: "setThemePreference",
      transformArgs: (args) => [{ theme: args[0] }],
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    closeApp: invokeWithFallback(ipcRenderer, {
      channel: "close-app",
      label: "closeApp",
      fallback: (error) => ({ error: error.message }),
    }),

    getMobileServerStatus: invokeWithFallback(ipcRenderer, {
      channel: "mobile-server-get-status",
      label: "getMobileServerStatus",
      fallback: () => ({
        listening: false,
        port: 7823,
        urls: [],
        clientCount: 0,
        error: null,
      }),
    }),

    startPhoneMode: invokeWithFallback(ipcRenderer, {
      channel: "start-phone-mode",
      label: "startPhoneMode",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    getMobileServerPairing: invokeWithFallback(ipcRenderer, {
      channel: "mobile-server-get-pairing",
      label: "getMobileServerPairing",
      fallback: () => null,
    }),

    runSystemReadinessChecks: invokeWithFallback(ipcRenderer, {
      channel: "run-system-readiness-checks",
      label: "runSystemReadinessChecks",
      fallback: (error) => ({
        success: false,
        error: error.message,
        checks: [],
      }),
    }),

    markSystemChecksCompleted: invokeWithFallback(ipcRenderer, {
      channel: "mark-system-checks-completed",
      label: "markSystemChecksCompleted",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    markOnboardingSeen: invokeWithFallback(ipcRenderer, {
      channel: "mark-onboarding-seen",
      label: "markOnboardingSeen",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    toggleAllWindows: invokeWithFallback(ipcRenderer, {
      channel: "toggle-all-windows",
      label: "toggleAllWindows",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    toggleQaWindow: invokeWithFallback(ipcRenderer, {
      channel: "toggle-qa-window",
      label: "toggleQaWindow",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    bringToFront: invokeWithFallback(ipcRenderer, {
      channel: "bring-window-to-front",
      label: "bringToFront",
      fallback: () => ({ success: false }),
    }),

    setWindowSize: invokeWithFallback(ipcRenderer, {
      channel: "set-window-size",
      label: "setWindowSize",
      fallback: () => ({ success: false }),
    }),

    setWindowHeight: invokeWithFallback(ipcRenderer, {
      channel: "set-window-height",
      label: "setWindowHeight",
      fallback: () => ({ success: false }),
    }),

    switchAiProvider: invokeWithFallback(ipcRenderer, {
      channel: "switch-ai-provider",
      label: "switchAiProvider",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    getQaHistory: invokeWithFallback(ipcRenderer, {
      channel: "get-qa-history",
      label: "getQaHistory",
      fallback: () => [],
    }),

    clearQaHistory: invokeWithFallback(ipcRenderer, {
      channel: "clear-qa-history",
      label: "clearQaHistory",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    deleteQaItem: invokeWithFallback(ipcRenderer, {
      channel: "delete-qa-item",
      label: "deleteQaItem",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    restoreQaItems: invokeWithFallback(ipcRenderer, {
      channel: "restore-qa-items",
      label: "restoreQaItems",
      fallback: (error) => ({ success: false, error: error.message }),
    }),

    getQaWindowStatus: invokeWithFallback(ipcRenderer, {
      channel: "qa-window-get-status",
      label: "getQaWindowStatus",
      fallback: () => ({ isOpen: true, count: 0 }),
    }),

    ...Object.fromEntries(
      Object.entries(PLAIN_ACTIONS).map(([label, channel]) => [
        label,
        invokeWithFallback(ipcRenderer, {
          channel,
          label,
          fallback: (error) => ({ success: false, error: error.message }),
        }),
      ]),
    ),

    copyToClipboard: invokeWithFallback(ipcRenderer, {
      channel: "copy-to-clipboard",
      label: "copyToClipboard",
      fallback: (error) => ({ success: false, error: error.message }),
    }),
  };
}

module.exports = {
  createInvokeActions,
};
