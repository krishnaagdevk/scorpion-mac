const { ensureOpenCodeReady, resolveOpenCodeCommand } = require('../../../services/ai/opencode-installer');
const fs = require('fs');
const { validateBaseUrl } = require('../../../services/ai/url-policy');
const { parseSavedAnswers } = require('../../../services/ai/saved-answers');
const { isAntigravitySignedIn, setUpAntigravity } = require('../../../services/ai/cli-setup');
const { isAntigravityInstalled } = require('../../../services/ai/antigravity-service');
const { getKeyboardShortcuts } = require('../../../config');

// Secrets never travel to the renderer. It gets a hint ("••••abcd") and sends
// back '' to keep the stored value, new text to replace it, or DELETE to clear.
const CLEAR_SECRET_TOKEN = 'DELETE';

function maskSecret(value) {
  const v = String(value || '').trim();
  return v ? `••••${v.slice(-4)}` : '';
}

function resolveSecret(incoming, current) {
  const next = String(incoming ?? '').trim();
  if (next === CLEAR_SECRET_TOKEN) return '';
  return next === '' ? String(current || '').trim() : next;
}

function registerSettingsIpc({
  ipcMain,
  app,
  getAppEnvironment,
  setAppEnvironment,
  getAppState,
  setAppState,
  getAppStatePath,
  saveApplicationEnvironment,
  saveAppState,
  geminiRuntime,
  windowController,
  sendToRenderer
}) {
  ipcMain.handle('get-settings', () => {
    const appEnvironment = getAppEnvironment();
    const appState = getAppState();
    const geminiApiKey = typeof appState?.geminiApiKey === 'string' ? appState.geminiApiKey : '';
    const openaiCompatibleApiKey = geminiRuntime.getActiveOpenAiCompatibleApiKey?.() || '';
    const geminiKeyList = geminiApiKey.split(',').map((value) => value.trim()).filter(Boolean);

    // Trigger non-blocking background refresh if caches are still empty (never block renderer startup)
    if ((geminiRuntime.getAntigravityModelEntries?.() || []).length === 0) {
      geminiRuntime.refreshAntigravityModels?.().catch(() => {});
    }

    const resolvedOcCmd = resolveOpenCodeCommand();
    const opencodeInstalled = resolvedOcCmd !== 'opencode' && fs.existsSync(resolvedOcCmd);
    if (opencodeInstalled && (geminiRuntime.getOpenCodeModelEntries?.() || []).length === 0) {
      geminiRuntime.refreshOpenCodeModels?.().catch(() => {});
    }

    return {
      aiProvider: geminiRuntime.getActiveAiProvider(),
      aiProviderOrder: geminiRuntime.getAiProviderOrder?.() || [],
      defaultAiProviderOrder: geminiRuntime.getDefaultAiProviderOrder?.() || [],
      geminiApiKey: '',
      geminiApiKeyHint: geminiKeyList.length > 1
        ? `${geminiKeyList.length} keys (${maskSecret(geminiKeyList[0])})`
        : maskSecret(geminiKeyList[0]),
      openaiCompatibleApiKeyHint: maskSecret(openaiCompatibleApiKey),
      hasGeminiApiKeys: geminiKeyList.length > 0,
      geminiModel: geminiRuntime.getActiveGeminiModel(),
      geminiModels: geminiRuntime.getGeminiModels(),
      defaultGeminiModel: geminiRuntime.getDefaultGeminiModel(),
      openaiCompatibleApiKey: '',
      sttProvider: appState?.sttProvider || '',
      sttApiKeyHint: maskSecret(appState?.sttApiKey),
      sttBaseUrl: appState?.sttBaseUrl || '',
      sttModel: appState?.sttModel || '',
      openaiCompatibleBaseUrl: geminiRuntime.getActiveOpenAiCompatibleBaseUrl?.() || '',
      openaiCompatibleModel: geminiRuntime.getActiveOpenAiCompatibleModel?.() || '',
      defaultOpenAiCompatibleBaseUrl: geminiRuntime.getDefaultOpenAiCompatibleBaseUrl?.() || 'https://api.openai.com/v1',
      defaultOpenAiCompatibleModel: geminiRuntime.getDefaultOpenAiCompatibleModel?.() || 'gpt-4o-mini',
      antigravityModel: geminiRuntime.getActiveAntigravityModel?.() || '',
      antigravityModels: geminiRuntime.getAntigravityModels?.() || [],
      antigravityModelEntries: geminiRuntime.getAntigravityModelEntries?.() || [],
      defaultAntigravityModel: geminiRuntime.getDefaultAntigravityModel?.() || '',
      opencodeModel: geminiRuntime.getActiveOpenCodeModel?.() || '',
      opencodeModels: geminiRuntime.getOpenCodeModels?.() || [],
      opencodeModelEntries: geminiRuntime.getOpenCodeModelEntries?.() || [],
      freeOpenCodeModels: geminiRuntime.getFreeOpenCodeModels?.() || [],
      defaultOpenCodeModel: geminiRuntime.getDefaultOpenCodeModel?.() || '',
      opencodeThinking: geminiRuntime.getOpenCodeThinking?.() || 'low',
      modelStatus: Object.fromEntries((geminiRuntime.getModelPool?.() || []).map((e) => [
        `${e.provider}:${e.model}`, e.active ? `${((e.answerMs ?? e.ttftMs) / 1000).toFixed(1)} s`
          : { limit: 'limit reached', failed: 'not answering' }[e.status] || ''
      ])),
      opencodeInstalled,
      ollamaBaseUrl: geminiRuntime.getActiveOllamaBaseUrl(),
      ollamaModel: geminiRuntime.getActiveOllamaModel(),
      defaultOllamaBaseUrl: geminiRuntime.getDefaultOllamaBaseUrl(),
      defaultOllamaModel: geminiRuntime.getDefaultOllamaModel(),
      cliAgentType: geminiRuntime.getActiveCliAgentType?.() || 'codex',
      cliAgentCmd: geminiRuntime.getActiveCliAgentCmd?.() || '',
      cliAgentTypes: geminiRuntime.getCliAgentTypes?.() || ['codex', 'claude-code', 'custom'],
      programmingLanguage: geminiRuntime.getActiveProgrammingLanguage(),
      programmingLanguages: geminiRuntime.getProgrammingLanguages(),
      defaultProgrammingLanguage: geminiRuntime.getDefaultProgrammingLanguage(),
      keyboardShortcuts: getKeyboardShortcuts(),
      hideFromScreenCapture: appEnvironment.hideFromScreenCapture,
      startHidden: appEnvironment.startHidden,
      windowOpacityLevel: windowController.getWindowOpacityLevel(),
      candidateResume: appState?.candidateResume || '',
      jobDescription: appState?.jobDescription || '',
      companyInfo: appState?.companyInfo || '',
      projectDetails: appState?.projectDetails || '',
      savedAnswers: appState?.savedAnswers || '',
      autoCopilotEnabled: Boolean(appState?.autoCopilotEnabled),
      oaModeEnabled: Boolean(appState?.oaModeEnabled),
      wipeHistoryOnExit: Boolean(appState?.wipeHistoryOnExit),
      hasCompletedInitialChecks: Boolean(appState?.hasCompletedInitialChecks),
      hasSeenOnboarding: Boolean(appState?.hasSeenOnboarding),
      themePreference: appState?.themePreference === 'dark' || appState?.themePreference === 'light'
        ? appState.themePreference
        : null
    };
  });

  // Ollama model list is fetched here so the renderer needs no network access (CSP connect-src 'none').
  ipcMain.handle('fetch-ollama-models', async (_event, baseUrl) => {
    try {
      const base = validateBaseUrl(String(baseUrl || '').trim() || 'http://localhost:11434', 'Ollama base URL');
      const response = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`Ollama API returned ${response.status}`);
      const data = await response.json();
      const models = (Array.isArray(data.models) ? data.models : [])
        .map((m) => ({ name: String(m?.name || '') }))
        .filter((m) => m.name);
      return { success: true, models };
    } catch (error) {
      return { success: false, error: error.message, models: [] };
    }
  });

  ipcMain.handle('set-theme-preference', (_event, payload = {}) => {
    try {
      const requestedTheme = typeof payload === 'string'
        ? payload
        : payload?.theme;
      const normalizedTheme = String(requestedTheme || '').trim().toLowerCase();
      const themePreference = normalizedTheme === 'dark' ? 'dark' : 'light';

      const updatedAppState = saveAppState(app, { themePreference });
      setAppState(updatedAppState);

      return { success: true, themePreference };
    } catch (error) {
      console.error('Error saving theme preference:', error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('get-cli-status', async () => {
    const resolvedOcCmd = resolveOpenCodeCommand();
    const antigravity = await isAntigravityInstalled().catch(() => false);
    return {
      antigravity,
      antigravitySignedIn: antigravity && await isAntigravitySignedIn().catch(() => false),
      opencode: resolvedOcCmd !== 'opencode' && fs.existsSync(resolvedOcCmd)
    };
  });

  const cliSetupOptions = {
    onStatus: (status) => sendToRenderer?.('cli-setup-status', status),
    onCliReady: (provider) => geminiRuntime.onCliReady(provider)
  };

  // Installs agy if needed, then opens the browser to choose a Google account if not signed in.
  ipcMain.handle('set-up-antigravity', async () => {
    try {
      return await setUpAntigravity(cliSetupOptions);
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('refresh-antigravity-models', async () => {
    try {
      const result = await geminiRuntime.refreshAntigravityModels?.();
      return { success: true, ...(result || {}) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('ensure-opencode-ready', async () => {
    try {
      const result = await ensureOpenCodeReady({
        onProgress: (status) => {
          if (typeof sendToRenderer === 'function') {
            sendToRenderer('opencode-setup-status', status);
          }
        },
        syncModelsFn: () => geminiRuntime.refreshOpenCodeModels?.()
      });

      const activeModel = geminiRuntime.getActiveOpenCodeModel?.() || geminiRuntime.getDefaultOpenCodeModel?.() || '';
      if (result.success && activeModel) {
        const currentAppState = getAppState?.() || {};
        if (!currentAppState.opencodeModel) {
          const updated = saveAppState(app, { opencodeModel: activeModel });
          setAppState(updated);
        }
        if (geminiRuntime.getActiveAiProvider() === 'opencode') {
          geminiRuntime.initializeOpenCodeService(geminiRuntime.getActiveProgrammingLanguage(), activeModel);
        }
      }

      return {
        ...result,
        entries: geminiRuntime.getOpenCodeModelEntries?.() || [],
        freeModels: geminiRuntime.getFreeOpenCodeModels?.() || [],
        defaultModel: geminiRuntime.getDefaultOpenCodeModel?.() || '',
        activeModel
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('switch-ai-provider', async (_event, providerName) => {
    try {
      const nextAiProvider = geminiRuntime.setActiveAiProvider(providerName);
      const updated = saveAppState(app, { aiProvider: nextAiProvider });
      setAppState(updated);

      if (nextAiProvider === 'opencode') {
        const activeModel = geminiRuntime.getActiveOpenCodeModel?.() || geminiRuntime.getDefaultOpenCodeModel?.() || '';
        geminiRuntime.initializeOpenCodeService(geminiRuntime.getActiveProgrammingLanguage(), activeModel);
        ensureOpenCodeReady({
          syncModelsFn: () => geminiRuntime.refreshOpenCodeModels?.()
        }).then((res) => {
          if (res?.success) {
            const resolvedModel = geminiRuntime.getActiveOpenCodeModel?.() || geminiRuntime.getDefaultOpenCodeModel?.() || '';
            if (resolvedModel && geminiRuntime.getActiveAiProvider() === 'opencode') {
              geminiRuntime.initializeOpenCodeService(geminiRuntime.getActiveProgrammingLanguage(), resolvedModel);
            }
          }
        }).catch(() => {});
      } else {
        geminiRuntime.initializeAiService();
      }

      geminiRuntime.warmUp?.().catch(() => {}); // so the first question to the new provider is not the slow one
      return { success: true, aiProvider: nextAiProvider };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('save-settings', async (_event, settings = {}) => {
    console.log('IPC: save-settings called');

    try {
      // Validate before mutating any runtime state so a bad URL leaves settings untouched.
      if (String(settings.openaiCompatibleBaseUrl || '').trim()) {
        validateBaseUrl(settings.openaiCompatibleBaseUrl, 'OpenAI-compatible base URL');
      }
      if (String(settings.sttBaseUrl || '').trim()) {
        validateBaseUrl(String(settings.sttBaseUrl).trim().replace(/^ws/i, 'http'), 'Speech base URL');
      }
      if (String(settings.ollamaBaseUrl || '').trim()) {
        validateBaseUrl(settings.ollamaBaseUrl, 'Ollama base URL');
      }
      if (String(settings.savedAnswers || '').trim() && !parseSavedAnswers(settings.savedAnswers).length) {
        throw new Error('My Questions & Answers could not be read. Write each one as "Q: ..." and, on the next line, "A: ...".');
      }

      const appEnvironment = getAppEnvironment();
      const currentAppState = getAppState?.() || {};
      const nextAiProvider = geminiRuntime.setActiveAiProvider(settings.aiProvider);
      const nextAiProviderOrder = Array.isArray(settings.aiProviderOrder)
        ? geminiRuntime.setAiProviderOrder?.(settings.aiProviderOrder)
        : geminiRuntime.getAiProviderOrder?.();
      const nextGeminiApiKey = resolveSecret(settings.geminiApiKey, currentAppState?.geminiApiKey);
      const nextOpenAiCompatibleKeyInput = resolveSecret(
        settings.openaiCompatibleApiKey,
        geminiRuntime.getActiveOpenAiCompatibleApiKey?.()
      );
      const nextGeminiModel = geminiRuntime.setActiveGeminiModel(settings.geminiModel);
      const nextOpenAiCompatibleApiKey = geminiRuntime.setActiveOpenAiCompatibleApiKey?.(nextOpenAiCompatibleKeyInput) || '';
      const nextOpenAiCompatibleBaseUrl = geminiRuntime.setActiveOpenAiCompatibleBaseUrl?.(settings.openaiCompatibleBaseUrl) || '';
      const nextOpenAiCompatibleModel = geminiRuntime.setActiveOpenAiCompatibleModel?.(settings.openaiCompatibleModel) || '';
      const nextAntigravityModel = geminiRuntime.setActiveAntigravityModel?.(settings.antigravityModel);
      const nextOpenCodeModel = geminiRuntime.setActiveOpenCodeModel?.(settings.opencodeModel);
      const nextOpenCodeThinking = geminiRuntime.setOpenCodeThinking?.(settings.opencodeThinking) || 'low';
      const nextOllamaBaseUrl = geminiRuntime.setActiveOllamaBaseUrl(settings.ollamaBaseUrl);
      const nextOllamaModel = geminiRuntime.setActiveOllamaModel(settings.ollamaModel);
      const nextCliAgentType = geminiRuntime.setActiveCliAgentType?.(settings.cliAgentType) || 'codex';
      const nextCliAgentCmd = geminiRuntime.setActiveCliAgentCmd?.(settings.cliAgentCmd) || '';
      const nextProgrammingLanguage = geminiRuntime.setActiveProgrammingLanguage(settings.programmingLanguage);
      const nextWindowOpacityLevel = windowController.setWindowOpacityLevel(settings.windowOpacityLevel);

      const updatedEnvironment = saveApplicationEnvironment(app, {
        hideFromScreenCapture: appEnvironment.hideFromScreenCapture,
        startHidden: appEnvironment.startHidden,
        maxScreenshots: appEnvironment.maxScreenshots,
        screenshotDelay: appEnvironment.screenshotDelay,
        nodeEnv: appEnvironment.nodeEnv,
        nodeOptions: appEnvironment.nodeOptions
      });

      const keyState = geminiRuntime.setKeys(nextGeminiApiKey, 0);
      const text = (value, current) => (typeof value === 'string' ? value.trim() : current || '');
      const updatedAppState = saveAppState(app, {
        sttProvider: text(settings.sttProvider, currentAppState.sttProvider),
        // A saved key belongs to its provider; switching provider must not send it elsewhere.
        sttApiKey: resolveSecret(
          settings.sttApiKey,
          text(settings.sttProvider, currentAppState.sttProvider) === (currentAppState.sttProvider || '') ? currentAppState.sttApiKey : ''
        ),
        sttBaseUrl: text(settings.sttBaseUrl, currentAppState.sttBaseUrl),
        sttModel: text(settings.sttModel, currentAppState.sttModel),
        aiProvider: nextAiProvider,
        aiProviderOrder: nextAiProviderOrder,
        geminiApiKey: nextGeminiApiKey,
        geminiApiKeyIndex: keyState.activeApiKeyIndex,
        geminiModel: nextGeminiModel,
        openaiCompatibleApiKey: nextOpenAiCompatibleApiKey,
        openaiCompatibleBaseUrl: nextOpenAiCompatibleBaseUrl,
        openaiCompatibleModel: nextOpenAiCompatibleModel,
        antigravityModel: nextAntigravityModel,
        opencodeModel: nextOpenCodeModel,
        opencodeThinking: nextOpenCodeThinking,
        ollamaBaseUrl: nextOllamaBaseUrl,
        ollamaModel: nextOllamaModel,
        cliAgentType: nextCliAgentType,
        cliAgentCmd: nextCliAgentCmd,
        programmingLanguage: nextProgrammingLanguage,
        windowOpacityLevel: nextWindowOpacityLevel,
        candidateResume: typeof settings.candidateResume === 'string' ? settings.candidateResume.trim() : (currentAppState?.candidateResume || ''),
        jobDescription: typeof settings.jobDescription === 'string' ? settings.jobDescription.trim() : (currentAppState?.jobDescription || ''),
        companyInfo: typeof settings.companyInfo === 'string' ? settings.companyInfo.trim() : (currentAppState?.companyInfo || ''),
        projectDetails: typeof settings.projectDetails === 'string' ? settings.projectDetails.trim() : (currentAppState?.projectDetails || ''),
        savedAnswers: typeof settings.savedAnswers === 'string' ? settings.savedAnswers.trim() : (currentAppState?.savedAnswers || ''),
        autoCopilotEnabled: typeof settings.autoCopilotEnabled === 'boolean' ? settings.autoCopilotEnabled : Boolean(currentAppState?.autoCopilotEnabled),
        oaModeEnabled: typeof settings.oaModeEnabled === 'boolean' ? settings.oaModeEnabled : Boolean(currentAppState?.oaModeEnabled),
        wipeHistoryOnExit: typeof settings.wipeHistoryOnExit === 'boolean' ? settings.wipeHistoryOnExit : Boolean(currentAppState?.wipeHistoryOnExit)
      });

      setAppEnvironment(updatedEnvironment);
      setAppState(updatedAppState);

      console.log('Saved app state to:', getAppStatePath(app));
      console.log('Settings saved to:', updatedEnvironment.envPath);
      console.log('Applied AI provider:', nextAiProvider);
      console.log('Applied programming language:', nextProgrammingLanguage);
      console.log(`Applied window opacity level: ${nextWindowOpacityLevel}/10`);

      if (nextAiProvider === 'auto') {
        geminiRuntime.initializeAiService();
      } else if (nextAiProvider === 'openai-compatible') {
        console.log(`Applied OpenAI-Compatible model: ${nextOpenAiCompatibleModel} at ${nextOpenAiCompatibleBaseUrl}`);
        geminiRuntime.initializeOpenAiCompatibleService?.(
          nextOpenAiCompatibleApiKey,
          nextOpenAiCompatibleBaseUrl,
          nextOpenAiCompatibleModel,
          nextProgrammingLanguage
        );
      } else if (nextAiProvider === 'ollama') {
        console.log(`Applied Ollama model: ${nextOllamaModel} at ${nextOllamaBaseUrl}`);
        geminiRuntime.initializeOllamaService(
          nextOllamaBaseUrl,
          nextOllamaModel,
          nextProgrammingLanguage
        );
      } else if (nextAiProvider === 'antigravity') {
        console.log(`Applied Antigravity AI provider (model: ${nextAntigravityModel})`);
        geminiRuntime.initializeAntigravityService(nextProgrammingLanguage, nextAntigravityModel);
      } else if (nextAiProvider === 'opencode') {
        console.log(`Applied OpenCode AI provider (model: ${nextOpenCodeModel || 'auto'})`);
        geminiRuntime.initializeOpenCodeService(nextProgrammingLanguage, nextOpenCodeModel);
        ensureOpenCodeReady({
          onProgress: (status) => {
            if (typeof sendToRenderer === 'function') {
              sendToRenderer('opencode-setup-status', status);
            }
          },
          syncModelsFn: () => geminiRuntime.refreshOpenCodeModels?.()
        }).then((readyRes) => {
          if (readyRes?.success) {
            const resolvedModel = geminiRuntime.getActiveOpenCodeModel?.() || geminiRuntime.getDefaultOpenCodeModel?.();
            if (resolvedModel) {
              geminiRuntime.initializeOpenCodeService(nextProgrammingLanguage, resolvedModel);
            }
          }
        }).catch(() => {});
      } else if (nextAiProvider === 'codex' || nextAiProvider === 'claude-code') {
        console.log(`Applied CLI agent provider: ${nextCliAgentType}`);
        geminiRuntime.initializeCliAgentService(
          nextCliAgentType || nextAiProvider,
          nextCliAgentCmd,
          nextProgrammingLanguage
        );
      } else {
        console.log(`Applied Gemini API key index: ${keyState.activeApiKeyIndex + 1}/${keyState.geminiApiKeys.length}`);
        geminiRuntime.initializeGeminiService(
          keyState.activeApiKey,
          nextGeminiModel,
          nextProgrammingLanguage
        );
      }

      geminiRuntime.warmUp?.().catch(() => {});
      return { success: true };
    } catch (error) {
      console.error('Error saving settings:', error);
      return { success: false, error: error.message };
    }
  });
}

module.exports = {
  registerSettingsIpc
};
