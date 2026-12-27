const {
  WINDOW_DEFAULT_WIDTH,
  WINDOW_DEFAULT_HEIGHT,
  WINDOW_MIN_WIDTH,
  WINDOW_MIN_HEIGHT,
  WINDOW_PRESET_WIDTH,
  WINDOW_PRESET_HEIGHT,
  WINDOW_OPACITY_LEVEL_MIN,
  WINDOW_OPACITY_LEVEL_MAX,
  DEFAULT_WINDOW_OPACITY_LEVEL,
  STEALTH_WINDOW_OPACITY
} = require('./window-constants');
const { getKeyboardShortcutAccelerator } = require('../../../config');

function createWindowController({
  app,
  screen,
  globalShortcut,
  createAssistantWindow,
  getAppEnvironment,
  emitSttDebug,
  sendToRenderer,
  onTakeStealthScreenshot,
  onToggleQaWindow,
  onHiddenSelect,
  isPanelOpen = () => true,
  getSecondaryWindows,
  onMainWindowClosed = () => {},
  createScreenPointer = () => null
}) {
  let mainWindow = null;
  let isVisible = true;
  let autoHideTimer = null;
  let isRecoveryReloadInProgress = false;
  let allWindowsHidden = false;
  let savedWindowStates = { main: null, companions: [] };
  let lastRecoveryReloadAt = 0;
  let activeWindowOpacityLevel = DEFAULT_WINDOW_OPACITY_LEVEL;
  let clickThroughEnabled = false;
  let pointerMode = 'system'; // 'system' (default: the normal pointer) | 'stealth' (the app's own) | 'hidden' (none)
  let pointerOnWholeScreen = false;
  const screenPointer = createScreenPointer((active) => {
    pointerOnWholeScreen = active;
    sendPointerMode();
  });
  let isPanicActive = false;
  // Phone mode: the answers are on the phone, so nothing of the app may show on this screen.
  let phoneMode = false;
  let screenShareShieldActive = false;
  let savedOpacityBeforeShield = DEFAULT_WINDOW_OPACITY_LEVEL;

  const RECOVERY_RELOAD_COOLDOWN_MS = 5000;

  function getCompanionWindows() {
    if (typeof getSecondaryWindows === 'function') {
      const list = getSecondaryWindows();
      if (Array.isArray(list)) {
        return list.filter((win) => win && !win.isDestroyed());
      }
    }
    return [];
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function clampWindowOpacityLevel(level) {
    const parsedLevel = Number.parseInt(String(level ?? ''), 10);

    if (!Number.isFinite(parsedLevel)) {
      return DEFAULT_WINDOW_OPACITY_LEVEL;
    }

    return clamp(parsedLevel, WINDOW_OPACITY_LEVEL_MIN, WINDOW_OPACITY_LEVEL_MAX);
  }

  function setWindowOpacityLevel(level) {
    activeWindowOpacityLevel = clampWindowOpacityLevel(level);
    applyWindowOpacity();
    return activeWindowOpacityLevel;
  }

  function getWindowOpacityLevel() {
    return activeWindowOpacityLevel;
  }

  function getWindowOpacityFromLevel(level) {
    return clampWindowOpacityLevel(level) / 10;
  }

  function getVisibleWindowOpacity() {
    return getWindowOpacityFromLevel(activeWindowOpacityLevel);
  }

  function getStealthWindowOpacity() {
    return Math.min(getVisibleWindowOpacity(), STEALTH_WINDOW_OPACITY);
  }

  function getCurrentWindowOpacity() {
    if (phoneMode) {
      return 0;
    }
    if (isPanicActive) {
      return 0.01;
    }
    return isVisible ? getVisibleWindowOpacity() : getStealthWindowOpacity();
  }

  function applyWindowOpacity() {
    const opacity = getCurrentWindowOpacity();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setOpacity(opacity);
    }

    const companionWindows = getCompanionWindows();
    for (const win of companionWindows) {
      try {
        win.setOpacity(opacity);
      } catch (err) {
        // window may have been closed
      }
    }
  }

  function recoverMainWindowVisibility(reason, { reload = false } = {}) {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }

    console.warn(`Window recovery triggered: ${reason}`);
    if (typeof emitSttDebug === 'function') {
      emitSttDebug({
        level: 'error',
        event: 'window-recovery',
        message: reason
      });
    }

    try {
      if (autoHideTimer) {
        clearTimeout(autoHideTimer);
        autoHideTimer = null;
      }

      isVisible = true;
      mainWindow.setOpacity(phoneMode ? 0 : getVisibleWindowOpacity());
      if (!mainWindow.isVisible()) {
        if (typeof mainWindow.showInactive === 'function') {
          mainWindow.showInactive();
        } else {
          mainWindow.show();
        }
      }
      sendToRenderer('set-stealth-mode', false);
    } catch (error) {
      console.error('Window visibility recovery failed:', error);
    }

    if (!reload || !mainWindow.webContents || mainWindow.webContents.isDestroyed()) {
      return;
    }

    const now = Date.now();
    if (isRecoveryReloadInProgress || now - lastRecoveryReloadAt < RECOVERY_RELOAD_COOLDOWN_MS) {
      return;
    }

    isRecoveryReloadInProgress = true;
    lastRecoveryReloadAt = now;
    try {
      mainWindow.webContents.reload();
      if (typeof emitSttDebug === 'function') {
        emitSttDebug({
          event: 'window-reload',
          message: 'Triggered guarded renderer reload'
        });
      }
    } catch (error) {
      console.error('Window recovery reload failed:', error);
      isRecoveryReloadInProgress = false;
      return;
    }

    setTimeout(() => {
      isRecoveryReloadInProgress = false;
    }, 1500);
  }

  function attachWindowRecoveryHandlers() {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }

    mainWindow.on('unresponsive', () => {
      console.error('Main window became unresponsive');
      recoverMainWindowVisibility('window-unresponsive', { reload: true });
    });

    const contents = mainWindow.webContents;
    if (!contents || contents.isDestroyed()) {
      return;
    }

    contents.on('render-process-gone', (_event, details) => {
      console.error('Renderer process gone:', details);
      recoverMainWindowVisibility('render-process-gone', { reload: true });
    });

    contents.on('unresponsive', () => {
      console.error('WebContents became unresponsive');
      recoverMainWindowVisibility('webcontents-unresponsive', { reload: true });
    });

    contents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      console.error('WebContents did-fail-load:', {
        errorCode,
        errorDescription,
        validatedURL,
        isMainFrame
      });
      recoverMainWindowVisibility('did-fail-load', { reload: !!isMainFrame });
    });

    contents.on('did-finish-load', () => {
      isRecoveryReloadInProgress = false;
      try {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (typeof mainWindow.setIgnoreMouseEvents === 'function') {
            mainWindow.setIgnoreMouseEvents(clickThroughEnabled || phoneMode, { forward: true });
          }
          mainWindow.webContents.send('set-pointer-visibility', getPointerStatus());
        }
      } catch (err) {}
    });
  }

  function createWindow({ launchHidden = false } = {}) {
    const appEnvironment = getAppEnvironment();
    mainWindow = createAssistantWindow({
      app,
      screen,
      defaultWidth: WINDOW_DEFAULT_WIDTH,
      defaultHeight: WINDOW_DEFAULT_HEIGHT,
      minWidth: WINDOW_MIN_WIDTH,
      minHeight: WINDOW_MIN_HEIGHT,
      hideFromScreenCapture: appEnvironment.hideFromScreenCapture,
      onPermissionPrompt: () => setPointerMode('system'),
      initialOpacity: launchHidden ? getStealthWindowOpacity() : getVisibleWindowOpacity(),
      launchHidden,
      nodeEnv: appEnvironment.nodeEnv
    });

    attachWindowRecoveryHandlers();
    mainWindow.on('closed', onMainWindowClosed);
    isVisible = !launchHidden;
    return mainWindow;
  }

  function getMainWindow() {
    return mainWindow;
  }

  function getSafeWindowBounds(nextBounds = {}) {
    const currentBounds = mainWindow ? mainWindow.getBounds() : {
      x: 0,
      y: 0,
      width: WINDOW_DEFAULT_WIDTH,
      height: WINDOW_DEFAULT_HEIGHT
    };

    const rawBounds = {
      x: Number.isFinite(nextBounds.x) ? Math.round(nextBounds.x) : currentBounds.x,
      y: Number.isFinite(nextBounds.y) ? Math.round(nextBounds.y) : currentBounds.y,
      width: Number.isFinite(nextBounds.width) ? Math.round(nextBounds.width) : currentBounds.width,
      height: Number.isFinite(nextBounds.height) ? Math.round(nextBounds.height) : currentBounds.height
    };

    const display = screen.getDisplayMatching(rawBounds);
    const workArea = display && display.workArea ? display.workArea : screen.getPrimaryDisplay().workArea;

    const width = clamp(rawBounds.width, WINDOW_MIN_WIDTH, workArea.width);
    const height = clamp(rawBounds.height, WINDOW_MIN_HEIGHT, workArea.height);
    const x = clamp(rawBounds.x, workArea.x, workArea.x + workArea.width - width);
    const y = clamp(rawBounds.y, workArea.y, workArea.y + workArea.height - height);

    return { x, y, width, height };
  }

  function setWindowBounds(nextBounds) {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { error: 'Main window not available' };
    }

    const safeBounds = getSafeWindowBounds(nextBounds);
    mainWindow.setBounds(safeBounds, false);
    return mainWindow.getBounds();
  }

  function getWindowBounds() {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { error: 'Main window not available' };
    }

    return mainWindow.getBounds();
  }

  // Fully transparent instead of hidden: a hidden page is slowed down, and it is still listening.
  function setPhoneMode(enabled) {
    phoneMode = Boolean(enabled);
    if (phoneMode) mainWindow?.blur?.();
    screenPointer?.set(pointerMode === 'stealth' && !phoneMode);
    applyMouseIgnoreState(clickThroughEnabled);
    if (phoneMode) applyWindowOpacity();
    else markVisible();
    return { success: true, phoneMode };
  }

  function toggleStealthMode() {
    if (phoneMode) return setPhoneMode(false);
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }

    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }

    const stealthModeEnabled = isVisible;
    isVisible = !stealthModeEnabled;
    if (isVisible && !mainWindow.isVisible()) {
      mainWindow.showInactive();
    }
    const companionWindows = getCompanionWindows();
    for (const win of companionWindows) {
      if (isVisible && !win.isVisible()) {
        try {
          win.showInactive();
        } catch (err) {}
      }
    }
    applyWindowOpacity();
    sendToRenderer('set-stealth-mode', stealthModeEnabled);
  }

  function applyMouseIgnoreState(wanted) {
    const ignored = wanted || phoneMode;
    if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.setIgnoreMouseEvents === 'function') {
      try {
        mainWindow.setIgnoreMouseEvents(ignored, { forward: true });
      } catch (err) {
        console.error('Failed to set ignore mouse events on mainWindow:', err);
      }
    }

    for (const win of getCompanionWindows()) {
      try {
        if (typeof win.setIgnoreMouseEvents === 'function') {
          win.setIgnoreMouseEvents(ignored, { forward: true });
        }
      } catch (err) {
        // window may have been closed
      }
    }
  }

  function emergencyHide(options = {}) {
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }

    if (!mainWindow || mainWindow.isDestroyed()) {
      return { success: false, error: 'Main window not available' };
    }

    // Toggle panic mode if already panicked and not forced
    if (isPanicActive && options.force !== true) {
      isPanicActive = false;
      isVisible = true;
      applyWindowOpacity();
      applyMouseIgnoreState(clickThroughEnabled);
      sendToRenderer('set-stealth-mode', false);
      sendToRenderer('set-panic-mode', false);
      return { success: true, isPanicActive: false };
    }

    isPanicActive = true;
    applyWindowOpacity();
    applyMouseIgnoreState(true);
    sendToRenderer('emergency-clear');
    sendToRenderer('set-panic-mode', true);

    if (options.autoRestore === true) {
      autoHideTimer = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          isPanicActive = false;
          isVisible = true;
          applyWindowOpacity();
          applyMouseIgnoreState(clickThroughEnabled);
          sendToRenderer('set-stealth-mode', false);
          sendToRenderer('set-panic-mode', false);
        }
        autoHideTimer = null;
      }, 2000);
    }

    return { success: true, isPanicActive: true };
  }

  function toggleAllWindowsVisibility() {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { success: false, error: 'Main window not available' };
    }

    const companionWindows = getCompanionWindows();

    if (!allWindowsHidden) {
      savedWindowStates = {
        main: {
          wasVisible: typeof mainWindow.isVisible === 'function' ? mainWindow.isVisible() : true,
          bounds: typeof mainWindow.getBounds === 'function' ? mainWindow.getBounds() : null
        },
        companions: companionWindows.map((win) => ({
          win,
          wasVisible: typeof win.isVisible === 'function' ? win.isVisible() : false,
          bounds: typeof win.getBounds === 'function' ? win.getBounds() : null
        }))
      };

      if (typeof mainWindow.hide === 'function') {
        mainWindow.hide();
      } else {
        mainWindow.setOpacity(0);
      }

      for (const entry of savedWindowStates.companions) {
        try {
          if (entry.wasVisible) {
            if (typeof entry.win.hide === 'function') {
              entry.win.hide();
            } else {
              entry.win.setOpacity(0);
            }
          }
        } catch (err) {}
      }

      allWindowsHidden = true;
      isVisible = false;
      sendToRenderer('set-all-windows-hidden', true);
      return { success: true, hidden: true };
    }

    // The main window keeps its own bounds while hidden (its panel may open or fold meanwhile).
    // Restore all windows to their exact previous visibility, bounds, opacity, and mouse state
    if (savedWindowStates.main?.wasVisible !== false) {
      if (typeof mainWindow.showInactive === 'function') {
        mainWindow.showInactive();
      }
      if (typeof mainWindow.setIgnoreMouseEvents === 'function') {
        try {
          mainWindow.setIgnoreMouseEvents(clickThroughEnabled || phoneMode, { forward: true });
        } catch (err) {}
      }
    }

    for (const entry of savedWindowStates.companions) {
      try {
        if (!entry.win || entry.win.isDestroyed() || !entry.wasVisible) continue;
        if (entry.bounds && typeof entry.win.setBounds === 'function') {
          entry.win.setBounds(entry.bounds, false);
        }
        if (typeof entry.win.showInactive === 'function') {
          entry.win.showInactive();
        }
        if (typeof entry.win.setIgnoreMouseEvents === 'function') {
          entry.win.setIgnoreMouseEvents(clickThroughEnabled || phoneMode, { forward: true });
        }
      } catch (err) {}
    }

    allWindowsHidden = false;
    isVisible = true;
    applyWindowOpacity();
    sendToRenderer('set-all-windows-hidden', false);
    return { success: true, hidden: false };
  }

  function toggleMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed() || allWindowsHidden) {
      return { success: false };
    }

    if (mainWindow.isVisible()) {
      mainWindow.hide();
      return { success: true, hidden: true };
    }

    mainWindow.showInactive();
    applyMouseIgnoreState(clickThroughEnabled);
    applyWindowOpacity();
    return { success: true, hidden: false };
  }

  function areAllWindowsHidden() {
    return allWindowsHidden;
  }

  function isPanicModeActive() {
    return isPanicActive;
  }

  function toggleScreenShareShield(enable) {
    const shouldEnable = typeof enable === 'boolean' ? enable : !screenShareShieldActive;
    screenShareShieldActive = shouldEnable;
    if (screenShareShieldActive) {
      savedOpacityBeforeShield = activeWindowOpacityLevel;
      setWindowOpacityLevel(2); // Level 2 = 0.20 opacity (ultra stealth)
      setClickThrough(true);
    } else {
      setWindowOpacityLevel(savedOpacityBeforeShield || DEFAULT_WINDOW_OPACITY_LEVEL);
      setClickThrough(false);
    }
    sendToRenderer('set-screen-share-shield', screenShareShieldActive);
    return { success: true, screenShareShieldActive };
  }

  function isScreenShareShieldActive() {
    return screenShareShieldActive;
  }

  function moveToPosition(position) {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }

    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    const windowBounds = mainWindow.getBounds();

    let x;
    let y;

    switch (position) {
      case 'left':
        x = 20;
        y = windowBounds.y;
        break;
      case 'right':
        x = width - windowBounds.width - 20;
        y = windowBounds.y;
        break;
      case 'top':
        x = Math.floor((width - windowBounds.width) / 2);
        y = 40;
        break;
      case 'bottom':
        x = Math.floor((width - windowBounds.width) / 2);
        y = height - windowBounds.height - 40;
        break;
      default:
        return;
    }

    mainWindow.setPosition(x, y);
  }

  function clampWindowSizePreset(preset) {
    const parsedPreset = Number.parseInt(String(preset ?? ''), 10);
    if (!Number.isFinite(parsedPreset)) {
      return 1;
    }

    return clamp(parsedPreset, 1, 4);
  }

  function getWindowSizeScaleForPreset(preset) {
    const clampedPreset = clampWindowSizePreset(preset);
    return 1 + ((clampedPreset - 1) * 0.25);
  }

  function setWindowSizePreset(preset) {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { error: 'Main window not available' };
    }
    if (!isPanelOpen()) return mainWindow.getBounds(); // only the bar is showing; it fits its buttons

    const clampedPreset = clampWindowSizePreset(preset);
    const scale = getWindowSizeScaleForPreset(clampedPreset);
    const currentBounds = mainWindow.getBounds();

    const width = Math.round(WINDOW_PRESET_WIDTH * scale);
    const height = Math.round(WINDOW_PRESET_HEIGHT * scale);

    const centerX = currentBounds.x + Math.round(currentBounds.width / 2);
    const centerY = currentBounds.y + Math.round(currentBounds.height / 2);

    const nextBounds = getSafeWindowBounds({
      x: centerX - Math.round(width / 2),
      y: centerY - Math.round(height / 2),
      width,
      height
    });

    mainWindow.setBounds(nextBounds, false);
    return {
      ...mainWindow.getBounds(),
      preset: clampedPreset
    };
  }

  function setClickThrough(enabled) {
    clickThroughEnabled = Boolean(enabled);
    applyMouseIgnoreState(clickThroughEnabled);

    const companionWindows = getCompanionWindows();
    sendToRenderer('set-click-through-mode', clickThroughEnabled);
    for (const win of companionWindows) {
      try {
        if (win.webContents && !win.webContents.isDestroyed()) {
          win.webContents.send('set-click-through-mode', clickThroughEnabled);
        }
      } catch (err) {}
    }

    return { success: true, clickThroughEnabled };
  }

  function toggleClickThrough() {
    return setClickThrough(!clickThroughEnabled);
  }

  function isClickThroughEnabled() {
    return clickThroughEnabled;
  }

  function getPointerMode() {
    return pointerMode;
  }

  function getPointerStatus() {
    return {
      mode: pointerMode,
      isStealth: pointerMode === 'stealth',
      isHidden: pointerMode === 'hidden',
      isSystem: pointerMode === 'system',
      wholeScreen: pointerOnWholeScreen
    };
  }

  function setPointerMode(mode) {
    const validModes = ['stealth', 'hidden', 'system'];
    if (validModes.includes(mode)) {
      pointerMode = mode;
    } else {
      pointerMode = 'system';
    }

    screenPointer?.set(pointerMode === 'stealth' && !phoneMode);
    sendPointerMode();
    return { success: true, mode: pointerMode };
  }

  function sendPointerMode() {
    const payload = getPointerStatus();
    sendToRenderer('set-pointer-visibility', payload);

    const companionWindows = getCompanionWindows();
    for (const win of companionWindows) {
      try {
        if (win.webContents && !win.webContents.isDestroyed()) {
          win.webContents.send('set-pointer-visibility', payload);
        }
      } catch (err) {}
    }
  }

  function togglePointerVisibility() {
    // Between the app's own pointer (hidden on share) and the normal Windows pointer.
    const nextMode = pointerMode === 'stealth' ? 'system' : 'stealth';
    return setPointerMode(nextMode);
  }

  function dockToTop() {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { error: 'Main window not available' };
    }
    const { width } = screen.getPrimaryDisplay().workAreaSize;
    const windowBounds = mainWindow.getBounds();
    const x = Math.floor((width - windowBounds.width) / 2);
    const y = 16;
    mainWindow.setPosition(x, y);
    return { success: true, x, y };
  }

  // Returns the ids whose keys Windows or another app already uses.
  function registerShortcuts() {
    const failed = [];
    const registerShortcut = (shortcutId, handler) => {
      const accelerator = getKeyboardShortcutAccelerator(shortcutId);
      const isRegistered = globalShortcut.register(accelerator, handler);
      if (!isRegistered) {
        failed.push(shortcutId);
        console.warn(`Failed to register shortcut "${shortcutId}" (${accelerator})`);
      }
    };

    registerShortcut('toggleStealth', () => {
      toggleStealthMode();
    });

    registerShortcut('takeScreenshot', async () => {
      if (typeof onTakeStealthScreenshot === 'function') {
        await onTakeStealthScreenshot();
      }
    });

    registerShortcut('askAi', async () => {
      if (typeof emitSttDebug === 'function') {
        emitSttDebug({
          event: 'shortcut-ask-ai',
          message: 'Global Ask AI shortcut triggered'
        });
      }
      sendToRenderer('trigger-ask-ai');
    });

    registerShortcut('screenAi', async () => {
      if (typeof emitSttDebug === 'function') {
        emitSttDebug({
          event: 'shortcut-screen-ai',
          message: 'Global Screen AI shortcut triggered'
        });
      }
      sendToRenderer('trigger-screen-ai');
    });

    registerShortcut('emergencyHide', () => {
      emergencyHide();
    });

    registerShortcut('toggleAllWindows', () => {
      toggleAllWindowsVisibility();
    });

    registerShortcut('toggleMainWindow', () => {
      toggleMainWindow();
    });

    registerShortcut('toggleTranscription', () => {
      if (typeof emitSttDebug === 'function') {
        emitSttDebug({
          event: 'shortcut-toggle',
          message: 'Global transcription shortcut triggered'
        });
      }
      sendToRenderer('toggle-voice-recognition');
    });

    registerShortcut('toggleQaWindow', () => {
      if (typeof onToggleQaWindow === 'function') {
        onToggleQaWindow();
      }
    });

    registerShortcut('moveWindowLeft', () => {
      moveToPosition('left');
    });

    registerShortcut('moveWindowRight', () => {
      moveToPosition('right');
    });

    registerShortcut('moveWindowUp', () => {
      moveToPosition('top');
    });

    registerShortcut('moveWindowDown', () => {
      moveToPosition('bottom');
    });

    registerShortcut('windowSizePreset1', () => {
      setWindowSizePreset(1);
    });

    registerShortcut('windowSizePreset2', () => {
      setWindowSizePreset(2);
    });

    registerShortcut('windowSizePreset3', () => {
      setWindowSizePreset(3);
    });

    registerShortcut('windowSizePreset4', () => {
      setWindowSizePreset(4);
    });

    registerShortcut('toggleClickThrough', () => {
      toggleClickThrough();
    });

    // Also register alternative aliases (Control+Alt+P / CommandOrControl+Alt+P) for ghost mode
    const ghostAliases = ['Control+Alt+P', 'CommandOrControl+Alt+P'];
    for (const alias of ghostAliases) {
      try {
        globalShortcut.register(alias, () => {
          toggleClickThrough();
        });
      } catch (err) {}
    }

    registerShortcut('togglePointerVisibility', () => {
      togglePointerVisibility();
    });

    // Also register alternative aliases for stealth pointer toggle
    const pointerAliases = ['Control+Alt+M', 'CommandOrControl+Alt+M'];
    for (const alias of pointerAliases) {
      try {
        globalShortcut.register(alias, () => {
          togglePointerVisibility();
        });
      } catch (err) {}
    }

    registerShortcut('hiddenSelect', () => {
      onHiddenSelect?.();
    });

    registerShortcut('dockToTop', () => {
      dockToTop();
    });
    return failed;
  }

  function unregisterShortcuts() {
    globalShortcut.unregisterAll();
  }

  function hasWindow() {
    return !!mainWindow && !mainWindow.isDestroyed();
  }

  function markVisible() {
    isVisible = true;
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.showInactive();
    }
    applyWindowOpacity();
  }

  return {
    applyWindowOpacity,
    areAllWindowsHidden,
    clampWindowOpacityLevel,
    createWindow,
    dockToTop,
    emergencyHide,
    getCurrentWindowOpacity,
    getMainWindow,
    getWindowBounds,
    getWindowOpacityLevel,
    hasWindow,
    isClickThroughEnabled,
    isPanicModeActive,
    isScreenShareShieldActive,
    getPointerMode,
    getPointerStatus,
    stopScreenPointer: () => screenPointer?.stop(),
    markVisible,
    registerShortcuts,
    setClickThrough,
    setPhoneMode,
    isPhoneMode: () => phoneMode,
    setPointerMode,
    setWindowSizePreset,
    setWindowBounds,
    setWindowOpacityLevel,
    toggleAllWindowsVisibility,
    toggleClickThrough,
    toggleMainWindow,
    togglePanicMode: emergencyHide,
    togglePointerVisibility,
    toggleScreenShareShield,
    toggleStealthMode,
    unregisterShortcuts
  };
}

module.exports = {
  createWindowController
};
