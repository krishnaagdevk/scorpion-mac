const GeminiService = require('../../../services/ai/gemini-service');
const { validateBaseUrlOrDefault } = require('../../../services/ai/url-policy');
const { guardService, isLocalUrl } = require('../../../services/privacy/outbound');
const OpenAiCompatibleService = require('../../../services/ai/openai-compatible-service');
const OllamaService = require('../../../services/ai/ollama-service');
const AntigravityService = require('../../../services/ai/antigravity-service');
const { fetchAntigravityModels, isAntigravityInstalled, getAgyClient, disposeAgyClient } = require('../../../services/ai/antigravity-service');
const OpenCodeService = require('../../../services/ai/opencode-service');
const { fetchOpenCodeModels, getOpenCodeServer, disposeOpenCodeServer } = require('../../../services/ai/opencode-service');
const { estimateAnswerMs } = require('../../../services/ai/cli-latency-logger');
const { isOpenCodeInstalled } = require('../../../services/ai/opencode-installer');
const { ModelPool } = require('../../../services/ai/model-pool');
const CliAgentService = require('../../../services/ai/cli-agent-service');
const { isCliAgentInstalled } = require('../../../services/ai/cli-agent-service');
const {
  resolveAiProvider,
  getAiProviders,
  getDefaultAiProvider,
  getDefaultAiProviderOrder,
  resolveAiProviderOrder,
  getDefaultOpenAiCompatibleBaseUrl,
  getDefaultOpenAiCompatibleModel,
  getDefaultOllamaBaseUrl,
  getDefaultOllamaModel,
  resolveGeminiModel,
  resolveProgrammingLanguage,
  getGeminiModels,
  getDefaultGeminiModel,
  getProgrammingLanguages,
  getDefaultProgrammingLanguage,
  getCliAgentTypes,
  getDefaultCliAgentType,
  getAntigravityModelEntries,
  getAntigravityModels,
  getDefaultAntigravityModel,
  resolveAntigravityModel,
  getOpenCodeModelEntries,
  getOpenCodeModels,
  getFreeOpenCodeModels,
  getDefaultOpenCodeModel,
  resolveOpenCodeModel,
  resolveThinkingLevel
} = require('../../../config');

const GEMINI_ALL_KEYS_UNAVAILABLE_ERROR_CODE = 'GEMINI_ALL_KEYS_UNAVAILABLE';
const PROVIDER_COOLDOWN_MS = 30_000;
const PROVIDER_COOLDOWN_MAX_MS = 5 * 60_000;
// A used-up plan does not come back in seconds, so do not pay for a failed try on every question.
const WARM_UP_QUESTION = 'Hello, how are you?';
const IDLE_BEFORE_WARM_UP_MS = 10 * 60_000;
const IDLE_BEFORE_SLEEP_MS = 60 * 60_000; // nobody is asking: stop spending their usage allowance
const USAGE_LIMIT_COOLDOWN_MS = 30 * 60_000;
// Auto mode: a model gets about four times its usual first-token time, within these bounds.
const AUTO_FIRST_TOKEN_MIN_MS = 5_000;
const AUTO_FIRST_TOKEN_MAX_MS = 10_000;
const AUTO_MAX_ATTEMPTS = 6;
// A model silent for half as long again as usual gets a backup from the other provider, within these bounds.
const AUTO_BACKUP_MIN_MS = 2_000;
const AUTO_BACKUP_MAX_MS = 3_500;
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const isUsageLimitError = (error) => /usage limit|free-limit/i.test(String(error?.message || error || ''));
// Automatic choices only use low thinking: quick answers matter more than depth here. Antigravity has the
// level in the model name; OpenCode models get it per question. If nothing offers a low level, use what there is.
const preferLowThinking = (list, isLow) => (list.some(isLow) ? list.filter(isLow) : list);
const isLowAntigravityModel = (id) => !/-(medium|high|xhigh|max)$/i.test(id);

// Screen captures go to models that can see them first; text-only ones still get the OCR text, as a last resort.
function seeingFirst(list, idOf = (id) => id) {
  const textOnly = new Set(getOpenCodeModelEntries().filter((m) => m.vision === false).map((m) => m.id));
  return [...list].sort((a, b) => textOnly.has(idOf(a)) - textOnly.has(idOf(b)));
}

function normalizeGeminiApiKeys(keys) {
  const sourceValues = Array.isArray(keys)
    ? keys
    : String(keys ?? '').split(',');
  const seen = new Set();
  const nextKeys = [];

  for (const rawValue of sourceValues) {
    const key = String(rawValue || '').trim();
    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);
    nextKeys.push(key);
  }

  return nextKeys;
}

function buildUniqueCandidateList(primary, list = []) {
  const seen = new Set();
  const result = [];
  for (const item of [primary, ...(Array.isArray(list) ? list : [])]) {
    const normalized = String(item || '').trim();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function createGeminiRuntime(deps = {}) {
  // Each check launches the CLI, so a "yes" is remembered instead of being asked on every failover.
  const installedClis = new Set();
  const rememberInstalled = (check) => async (name) => {
    if (installedClis.has(name)) return true;
    const installed = Boolean(await check(name));
    if (installed) installedClis.add(name);
    return installed;
  };
  const checkAntigravityInstalled = rememberInstalled(deps.isAntigravityInstalled || isAntigravityInstalled);
  const checkOpenCodeInstalled = rememberInstalled(deps.isOpenCodeInstalled || isOpenCodeInstalled);
  const checkCliAgentInstalled = rememberInstalled(deps.isCliAgentInstalled || isCliAgentInstalled);
  const checkOllamaReachable = deps.isOllamaReachable || (async (baseUrl) => {
    try {
      const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(1500) });
      return res.ok;
    } catch (_) {
      return false;
    }
  });
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const providerHealth = new Map();
  const providerQueues = new Map();
  const activeAbortControllers = new Set();
  // { localOnly }, read on every request so a change applies at once.
  const getOutboundPolicy = deps.getOutboundPolicy || (() => ({}));
  const isLocalOnly = () => Boolean(getOutboundPolicy()?.localOnly);

  // Runs on this computer or the user's own network. Ollama also offers "cloud" models, which do not.
  function isLocalProvider(provider) {
    if (provider === 'ollama') return isLocalUrl(activeOllamaBaseUrl) && !/[:-]cloud$/i.test(activeOllamaModel || '');
    return provider === 'openai-compatible' && isLocalUrl(activeOpenAiCompatibleBaseUrl);
  }

  function enqueueProviderTask(provider, task) {
    const previous = providerQueues.get(provider) || Promise.resolve();
    const run = previous.then(() => task(), () => task());
    const tail = run.catch(() => {});
    providerQueues.set(provider, tail);
    tail.finally(() => {
      if (providerQueues.get(provider) === tail) {
        providerQueues.delete(provider);
      }
    });
    return run;
  }

  function cancelActiveRequests() {
    for (const controller of [...activeAbortControllers]) {
      try {
        controller.abort();
      } catch (_) {}
    }
    activeAbortControllers.clear();
    antigravityService?.cancelActiveRequest?.();
    opencodeService?.cancelActiveRequest?.();
    cliAgentService?.cancelActiveRequest?.();
  }

  function isCoolingDown(provider) {
    // A model that answered since then counts for more than an old failure of the whole provider.
    if (provider === 'opencode' && modelPool.candidates().some((c) => c.provider === provider)) return false;
    const health = providerHealth.get(provider);
    return Boolean(health && health.cooldownUntil > now());
  }

  function markProviderSuccess(provider) {
    providerHealth.delete(provider);
  }

  function markProviderFailure(provider, error) {
    const failures = (providerHealth.get(provider)?.failures || 0) + 1;
    providerHealth.set(provider, {
      failures,
      lastError: String(error?.message || error).slice(0, 200),
      lastFailureAt: now(),
      // ponytail: linear backoff capped at 5 min, no per-error-class tuning
      cooldownUntil: now() + (isUsageLimitError(error)
        ? USAGE_LIMIT_COOLDOWN_MS
        : Math.min(PROVIDER_COOLDOWN_MS * failures, PROVIDER_COOLDOWN_MAX_MS))
    });
  }

  function getProviderHealth() {
    const snapshot = {};
    for (const [provider, health] of providerHealth) {
      snapshot[provider] = { ...health, coolingDown: health.cooldownUntil > now() };
    }
    return snapshot;
  }

  let geminiService = null;
  let openaiCompatibleService = null;
  let ollamaService = null;
  let antigravityService = null;
  let opencodeService = null;
  let cliAgentService = null;
  let lastAutoService = null;
  let activeAiProvider = getDefaultAiProvider();
  let aiProviderOrder = getDefaultAiProviderOrder();
  let activeGeminiModel = getDefaultGeminiModel();
  let activeOpenAiCompatibleApiKey = '';
  let activeOpenAiCompatibleBaseUrl = getDefaultOpenAiCompatibleBaseUrl();
  let activeOpenAiCompatibleModel = getDefaultOpenAiCompatibleModel();
  let activeAntigravityModel = getDefaultAntigravityModel();
  let activeOpenCodeModel = getDefaultOpenCodeModel();
  let activeOpenCodeThinking = 'low';
  let activeProgrammingLanguage = getDefaultProgrammingLanguage();
  let activeOllamaBaseUrl = getDefaultOllamaBaseUrl();
  let activeOllamaModel = getDefaultOllamaModel();
  let activeCliAgentType = getDefaultCliAgentType();
  let activeCliAgentCmd = '';
  let geminiApiKeys = [];
  let activeApiKeyIndex = 0;
  let activeKeyIndexChangeHandler = null;

  function notifyActiveKeyIndexChanged(index) {
    if (typeof activeKeyIndexChangeHandler !== 'function') {
      return;
    }

    try {
      activeKeyIndexChangeHandler(index);
    } catch (error) {
      console.error('Failed to persist active Gemini API key index:', error);
    }
  }

  function normalizeKeyIndex(index) {
    if (geminiApiKeys.length === 0) {
      return 0;
    }

    const parsedIndex = Number.parseInt(String(index ?? ''), 10);
    const safeIndex = Number.isFinite(parsedIndex) ? parsedIndex : 0;
    const maxIndex = geminiApiKeys.length - 1;

    return Math.min(Math.max(safeIndex, 0), maxIndex);
  }

  function setActiveApiKeyIndex(index, options = {}) {
    const nextIndex = normalizeKeyIndex(index);
    const shouldNotify = options.notify !== false;
    const changed = nextIndex !== activeApiKeyIndex;
    activeApiKeyIndex = nextIndex;

    if (changed && shouldNotify) {
      notifyActiveKeyIndexChanged(activeApiKeyIndex);
    }

    return activeApiKeyIndex;
  }

  function getActiveApiKey() {
    if (geminiApiKeys.length === 0) {
      return '';
    }

    return geminiApiKeys[activeApiKeyIndex] || '';
  }

  function hasApiKeys() {
    return geminiApiKeys.length > 0;
  }

  function initializeGeminiService(
    apiKey = getActiveApiKey(),
    modelName = activeGeminiModel,
    programmingLanguage = activeProgrammingLanguage
  ) {
    activeGeminiModel = resolveGeminiModel(modelName);
    activeProgrammingLanguage = resolveProgrammingLanguage(programmingLanguage);

    try {
      if (!apiKey) {
        console.error('Gemini API key not configured in app settings');
        geminiService = null;
        return null;
      }

      console.log(
        'Initializing Gemini AI Service with model and language:',
        activeGeminiModel,
        activeProgrammingLanguage
      );

      if (geminiService) {
        geminiService.updateConfiguration({
          apiKey,
          modelName: activeGeminiModel,
          programmingLanguage: activeProgrammingLanguage
        });
      } else {
        geminiService = new GeminiService(apiKey, {
          modelName: activeGeminiModel,
          programmingLanguage: activeProgrammingLanguage
        });
      }

      console.log('Gemini AI Service initialized successfully');
      return geminiService;
    } catch (error) {
      geminiService = null;
      console.error('Failed to initialize Gemini AI Service:', error);
      return null;
    }
  }

  function setKeys(apiKeys, preferredIndex = 0) {
    geminiApiKeys = normalizeGeminiApiKeys(apiKeys);

    if (!hasApiKeys()) {
      setActiveApiKeyIndex(0);
      geminiService = null;
      return {
        geminiApiKeys: [],
        activeApiKeyIndex: 0,
        activeApiKey: ''
      };
    }

    setActiveApiKeyIndex(preferredIndex);

    return {
      geminiApiKeys: [...geminiApiKeys],
      activeApiKeyIndex,
      activeApiKey: getActiveApiKey()
    };
  }

  function getApiKeys() {
    return [...geminiApiKeys];
  }

  function switchToNextKey() {
    if (!hasApiKeys()) {
      return {
        switched: false,
        activeApiKeyIndex,
        activeApiKey: ''
      };
    }

    if (geminiApiKeys.length === 1) {
      return {
        switched: false,
        activeApiKeyIndex,
        activeApiKey: getActiveApiKey()
      };
    }

    const previousIndex = activeApiKeyIndex;
    const nextIndex = (activeApiKeyIndex + 1) % geminiApiKeys.length;
    setActiveApiKeyIndex(nextIndex);

    if (nextIndex === previousIndex) {
      return {
        switched: false,
        activeApiKeyIndex,
        activeApiKey: getActiveApiKey()
      };
    }

    initializeGeminiService(getActiveApiKey(), activeGeminiModel, activeProgrammingLanguage);

    return {
      switched: true,
      activeApiKeyIndex,
      activeApiKey: getActiveApiKey()
    };
  }

  function isSwitchEligibleError(error) {
    if (!error) {
      return false;
    }

    if (geminiService?.isQuotaExhaustedError?.(error)) {
      return true;
    }

    if (geminiService?.isAuthenticationError?.(error)) {
      return true;
    }

    const message = String(error?.message || '').toLowerCase();
    return (
      message.includes('quota exceeded') ||
      message.includes('api key not valid') ||
      message.includes('invalid api key') ||
      message.includes('permission denied') ||
      message.includes('401') ||
      message.includes('403') ||
      message.includes('unauthorized') ||
      message.includes('forbidden')
    );
  }

  function createAllKeysUnavailableError(cause) {
    const allKeysUnavailableError = new Error(
      'All configured Gemini API keys are currently unavailable due to quota or authentication errors.'
    );

    allKeysUnavailableError.code = GEMINI_ALL_KEYS_UNAVAILABLE_ERROR_CODE;
    allKeysUnavailableError.isAllKeysUnavailable = true;
    if (cause) {
      allKeysUnavailableError.cause = cause;
    }

    return allKeysUnavailableError;
  }

  function isAllKeysUnavailableError(error) {
    return Boolean(
      error && (
        error.code === GEMINI_ALL_KEYS_UNAVAILABLE_ERROR_CODE ||
        error.isAllKeysUnavailable === true
      )
    );
  }

  // Every Antigravity model, every free OpenCode model, and whatever OpenCode model the user picked.
  // Other OpenCode models may cost money, so they are never tried on their own.
  async function listPoolModels() {
    const [antigravity, openCode] = await Promise.all([
      checkAntigravityInstalled('antigravity').then((ok) => (ok ? fetchAntigravityModels() : [])).catch(() => []),
      checkOpenCodeInstalled('opencode').then((ok) => (ok ? fetchOpenCodeModels() : null)).catch(() => null)
    ]);
    return [
      ...antigravity.map((m) => ({ provider: 'antigravity', model: m.id })),
      ...(openCode?.models || [])
        .filter((m) => m.isFree || m.id === activeOpenCodeModel)
        .map((m) => ({ provider: 'opencode', model: m.id }))
    ];
  }

  async function probeModel({ provider, model }, prompt) {
    const client = provider === 'antigravity' ? getAgyClient() : getOpenCodeServer();
    await client.start();
    const startedAt = Date.now();
    let ttftMs = null;
    const text = await client.runTurn({
      model, prompt, timeoutMs: 30_000, firstTokenTimeoutMs: 15_000,
      onText: () => { ttftMs ??= Date.now() - startedAt; }
    });
    return { text, ttftMs, answerMs: estimateAnswerMs(ttftMs, Date.now() - startedAt, text.length) };
  }

  const modelPool = deps.modelPool || new ModelPool({ listModels: listPoolModels, probe: probeModel, now });
  const probe = deps.probeModel || probeModel;

  // Run on every launch: asks the models that are due the same question at the same time, and records who
  // answers, how fast, and who has no quota left. Auto then uses the fastest, and OpenCode only models that
  // answer. Each check spends free quota, so a timing is kept for 12 hours (real answers keep updating it).
  // force: ask every model again, for a CLI that was just installed or signed in.
  async function checkModels({ force = false } = {}) {
    if (isLocalOnly() || !['auto', 'antigravity', 'opencode'].includes(activeAiProvider)) return [];
    await modelPool.refreshing?.catch(() => {}); // a check that began earlier may not know a new CLI
    // Models with a saved timing are not asked again, but this new process still has to get warm.
    if (modelPool.candidates().length > 0) warmUp().catch(() => {});
    const verified = await modelPool.refresh({ force });
    for (const { provider } of verified) providerHealth.delete(provider);
    for (const e of modelPool.snapshot()) {
      console.log(`[ModelPool] ${e.provider} ${e.model}: ${e.active ? `answers in ${e.answerMs ?? e.ttftMs} ms` : e.status || 'not checked'}`);
    }
    return modelPool.snapshot();
  }

  // The first call after launch pays for starting the CLI and signing in, so it is spent on a
  // throwaway question: one per provider, never shown, recorded or counted against a model.
  async function warmUp() {
    if (isLocalOnly()) return [];
    if (activeAiProvider === 'opencode') return warmUpOpenCode();
    if (!['auto', 'antigravity'].includes(activeAiProvider)) return []; // no CLI that stays running
    if (activeAiProvider === 'auto' && modelPool.candidates().length === 0) return checkModels();
    const targets = {};
    for (const entry of autoCandidates()) targets[entry.provider] ??= entry;
    targets.antigravity ??= { provider: 'antigravity', model: activeAntigravityModel };
    if (activeAiProvider === 'antigravity') {
      delete targets.opencode;
      targets.antigravity = { provider: 'antigravity', model: activeAntigravityModel };
    }
    return Promise.all(Object.values(targets).map(async ({ provider, model }) => {
      try {
        const { ttftMs } = await probe({ provider, model }, WARM_UP_QUESTION);
        console.log(`[Router] Warmed up ${provider} ${model || 'default'} (${ttftMs}ms)`);
        return provider;
      } catch (err) {
        console.warn(`[Router] Warm-up of ${provider} failed: ${String(err.message).slice(0, 120)}`);
        return null;
      }
    }));
  }

  // Goes the same way as a real question, so a used-up limit or a stuck model is found now, and whichever
  // provider takes over is the one that gets warm. A real question cancels it and never waits behind it.
  let warmUpController = null;
  async function warmUpOpenCode() {
    warmUpController?.abort();
    const controller = warmUpController = new AbortController();
    try {
      return [await executeWithKeyFailover(async (service, meta) => {
        await service.generateText(WARM_UP_QUESTION, { signal: controller.signal });
        console.log(`[Router] Warmed up ${meta.provider} ${meta.modelName || 'default'}`);
        return meta.provider;
      }, { signal: controller.signal, background: true })];
    } catch (err) {
      if (!controller.signal.aborted) console.warn(`[Router] Warm-up failed: ${String(err.message).slice(0, 120)}`);
      return [];
    }
  }

  // Called on a timer. Warm again after a pause, but not all day on an unattended computer.
  let lastQuestionAt = now();
  let lastWarmUpAt = now();
  async function keepWarm() {
    if (isLocalOnly()) return [];
    const idleMs = now() - lastQuestionAt;
    if (idleMs > IDLE_BEFORE_SLEEP_MS) return [];
    modelPool.refreshIfDue(); // a used-up model is tried again here, not by a question of the user
    if (now() - Math.max(lastQuestionAt, lastWarmUpAt) < IDLE_BEFORE_WARM_UP_MS) return [];
    lastWarmUpAt = now();
    return warmUp();
  }

  // The saved pool may still hold slower models from before.
  const autoCandidates = () => preferLowThinking(modelPool.candidates(), (c) => c.provider !== 'antigravity' || isLowAntigravityModel(c.model));

  function autoService(provider, model, thinking = 'low') {
    if (provider === 'antigravity') {
      antigravityService ??= new AntigravityService({ programmingLanguage: activeProgrammingLanguage, modelName: model });
      antigravityService.updateConfiguration({ programmingLanguage: activeProgrammingLanguage, modelName: model });
      return antigravityService;
    }
    opencodeService ??= new OpenCodeService({ programmingLanguage: activeProgrammingLanguage, modelName: model });
    opencodeService.updateConfiguration({ programmingLanguage: activeProgrammingLanguage, modelName: model });
    opencodeService.thinking = thinking;
    return opencodeService;
  }

  // The fastest model answers. If it stays silent, the next model of the other provider is asked as well,
  // and the first one to say something is the answer; the other is stopped before it shows anything.
  // ponytail: only one model per provider at a time, because each provider has one shared service object.
  async function executeWithAutoRouting(operation, signal, vision) {
    const queue = vision ? seeingFirst(autoCandidates(), (c) => c.model) : autoCandidates();
    const running = new Set();
    let speaking = null;
    let attempts = 0;
    let lastError = null;

    const take = (exceptProvider) => {
      if (attempts >= AUTO_MAX_ATTEMPTS) return null;
      // A sibling may just have used up the quota of the whole account.
      const index = queue.findIndex((c) => c.provider !== exceptProvider && !modelPool.isAccountBlocked(c));
      return index < 0 ? null : queue.splice(index, 1)[0];
    };

    const stop = (run) => {
      running.delete(run);
      run.controller.abort();
    };

    // Called with the first words of a model. False: another one was first.
    const claim = (run) => {
      if (speaking) return speaking === run;
      speaking = run;
      for (const other of [...running]) {
        if (other === run) continue;
        stop(other);
        // It was slower than its saved time, so it has to lose rank; it did not fail.
        const { ttftMs, answerMs = ttftMs } = other.candidate;
        const waitedMs = Date.now() - other.startedAt;
        if (waitedMs > ttftMs) modelPool.recordSuccess(other.candidate, waitedMs, waitedMs + answerMs - ttftMs);
      }
      return true;
    };

    const launch = (candidate) => {
      const { provider, model, ttftMs } = candidate;
      attempts += 1;
      const service = autoService(provider, model);
      service.lastFirstTokenMs = null;
      service.lastAnswerMs = null;
      const run = { candidate, service, controller: new AbortController(), startedAt: Date.now(), backedUp: false };
      const view = Object.create(service);
      view.addToHistory = (...args) => service.addToHistory(...args);
      view.generateText = (prompt, options = {}) => service.generateText(prompt, {
        firstTokenTimeoutMs: clamp(ttftMs * 4, AUTO_FIRST_TOKEN_MIN_MS, AUTO_FIRST_TOKEN_MAX_MS),
        ...options,
        signal: AbortSignal.any([signal, run.controller.signal, options.signal].filter(Boolean)),
        onChunk: (chunk) => { if (claim(run)) options.onChunk?.(chunk); }
      });
      const meta = { provider, modelName: model, activeApiKeyIndex: 0, activeApiKey: '', attempt: attempts, totalKeys: 0 };
      running.add(run);
      run.done = (async () => operation(view, meta))().then((result) => ({ run, result }), (error) => ({ run, error }));
    };

    try {
      for (;;) {
        if (signal?.aborted) throw new Error('AI request cancelled');
        if (running.size === 0) {
          const next = take();
          if (!next) break;
          launch(next);
        }
        const only = !speaking && running.size === 1 ? [...running][0] : null;
        let timer;
        const waits = [...running].map((run) => run.done);
        if (only && !only.backedUp) {
          const backupAt = only.startedAt + clamp(only.candidate.ttftMs * 1.5, AUTO_BACKUP_MIN_MS, AUTO_BACKUP_MAX_MS);
          waits.push(new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, backupAt - Date.now())); }));
        }
        const ended = await Promise.race(waits);
        clearTimeout(timer);

        if (!ended) {
          only.backedUp = true;
          const backup = speaking ? null : take(only.candidate.provider);
          if (backup) {
            console.log(`[Router] Auto: ${only.candidate.model} is slow to start, also asking ${backup.model}`);
            launch(backup);
          }
          continue;
        }
        const { run, result } = ended;
        if (!running.has(run)) continue; // stopped because another model spoke first
        running.delete(run);
        const { provider, model } = run.candidate;
        const error = ended.error
          || (typeof result === 'string' && !result.trim() ? new Error(`Model "${model}" returned an empty reply`) : null);
        if (!error) {
          claim(run);
          modelPool.recordSuccess({ provider, model }, run.service.lastFirstTokenMs ?? undefined, run.service.lastAnswerMs ?? undefined);
          lastAutoService = run.service;
          return result;
        }
        if (signal?.aborted || error.message === 'AI request cancelled') throw error;
        if (speaking === run) speaking = null;
        lastError = error;
        modelPool.recordFailure({ provider, model }, error);
        console.warn(`[Router] Auto: ${provider} "${model}" failed (${error.message}). Trying the next model...`);
      }
    } finally {
      for (const run of [...running]) stop(run);
      modelPool.refreshIfDue();
    }
    throw lastError || new Error('No verified AI model is ready yet.');
  }

  async function executeWithAntigravityFailover(operation) {
    const isTestRun = process.env.NODE_ENV === 'test' || process.execArgv.includes('--test') || process.argv.some((arg) => arg.endsWith('.test.js'));
    // Model discovery can take 15 s, so it only blocks when there is no chosen model to try first.
    let canDiscover = getAntigravityModels().length === 0 && !isTestRun;
    if (canDiscover && !activeAntigravityModel) {
      canDiscover = false;
      await refreshAntigravityModels().catch(() => {});
    }

    const tierScore = (id) => {
      if (/-low$/i.test(id)) return 0;
      if (/flash/i.test(id) && !/-(high|xhigh)$/i.test(id)) return 1;
      if (/-medium$/i.test(id)) return 2;
      if (/-(high|xhigh)$/i.test(id)) return 4;
      return 3;
    };

    const orderedModels = () => [...getAntigravityModels()].sort((a, b) => tierScore(a) - tierScore(b));
    const warmDaemonModel = antigravityService?.daemonProcess && !antigravityService.daemonProcess.killed
      ? antigravityService.modelName
      : '';
    const primaryModel = activeAntigravityModel || warmDaemonModel;
    let candidates = buildUniqueCandidateList(primaryModel, orderedModels());
    if (candidates.length === 0) {
      candidates = [''];
    }

    let lastError = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const model = candidates[i];
      const canReuseExisting = Boolean(
        antigravityService &&
        (!model || antigravityService.modelName === model) &&
        antigravityService.programmingLanguage === activeProgrammingLanguage
      );
      const service = canReuseExisting
        ? antigravityService
        : initializeAntigravityService(activeProgrammingLanguage, model);
      if (!service) {
        lastError = new Error('Antigravity service not available. Install the agy CLI and ensure it is in PATH.');
        continue;
      }
      try {
        return await operation(service, {
          provider: 'antigravity',
          modelName: service.modelName || model,
          activeApiKeyIndex: 0,
          activeApiKey: '',
          attempt: i + 1,
          totalKeys: 0
        });
      } catch (error) {
        lastError = error;
        if (error?.message === 'AI request cancelled') {
          throw error;
        }
        console.warn(`[Router] Antigravity model "${model || 'default'}" failed (${error.message}). Trying next candidate...`);
        if (canDiscover) {
          canDiscover = false;
          await refreshAntigravityModels().catch(() => {});
          candidates = [...candidates, ...orderedModels().filter((id) => !candidates.includes(id))];
        }
      }
    }
    throw lastError || new Error('All Antigravity models failed.');
  }

  function openCodeCandidates(vision) {
    const free = getFreeOpenCodeModels();
    const list = buildUniqueCandidateList(activeOpenCodeModel, [
      ...modelPool.candidates().filter((c) => c.provider === 'opencode' && free.includes(c.model)).map((c) => c.model),
      ...free,
      ...(free.length ? [] : getOpenCodeModels()) // the rest can cost money
    ]).filter((model) => !modelPool.isBenched({ provider: 'opencode', model }));
    return vision ? seeingFirst(list) : list;
  }

  async function executeWithOpenCodeFailover(operation, vision) {
    let candidates = openCodeCandidates(vision);
    let listed = getOpenCodeModels().length > 0;
    const discover = async () => {
      if (listed || process.env.NODE_ENV === 'test') return;
      listed = true;
      await refreshOpenCodeModels().catch(() => {});
    };
    if (candidates.length === 0) {
      await discover();
      candidates = openCodeCandidates(vision);
    }
    if (candidates.length === 0) {
      if (activeOpenCodeModel) throw new Error('OpenCode: Free usage limit reached, or no model is answering right now.');
      candidates = [''];
    }

    // Cap OpenCode model fallback attempts to 5 so we don't iterate hundreds of models on network outage
    let lastError = null;
    let limitError = null;
    let timeouts = 0;
    for (let i = 0, attempt = 0; i < candidates.length && attempt < 5; i += 1) {
      const model = candidates[i];
      if (modelPool.isBenched({ provider: 'opencode', model })) continue;
      attempt += 1;
      // Not initializeOpenCodeService: a stand-in model must not replace the user's chosen one.
      const service = autoService('opencode', model, activeOpenCodeThinking);
      // With low thinking a model that stays silent this long is stuck, not thinking.
      const usualMs = modelPool.entries.get(`opencode:${model}`)?.ttftMs || 0;
      service.firstTokenTimeoutMs = activeOpenCodeThinking === 'low' ? Math.min(Math.max(usualMs * 2, 8_000), 12_000) : undefined;
      service.lastFirstTokenMs = null;
      service.lastAnswerMs = null;
      try {
        const result = await operation(service, {
          provider: 'opencode',
          modelName: model,
          activeApiKeyIndex: 0,
          activeApiKey: '',
          attempt,
          totalKeys: 0
        });
        if (model) modelPool.recordSuccess({ provider: 'opencode', model }, service.lastFirstTokenMs ?? undefined, service.lastAnswerMs ?? undefined);
        return result;
      } catch (error) {
        lastError = error;
        if (error?.message === 'AI request cancelled') throw error;
        if (model) modelPool.recordFailure({ provider: 'opencode', model }, error);
        console.warn(`[Router] OpenCode model "${model || 'default'}" failed (${error.message}). Trying next candidate...`);
        if (isUsageLimitError(error)) {
          limitError = error;
          if (!listed) {
            await discover();
            candidates = [...candidates, ...openCodeCandidates(vision).filter((id) => !candidates.includes(id))];
          }
        } else if (/timed out/i.test(String(error?.message || ''))) {
          timeouts += 1;
          if (timeouts === 2) break; // another provider is quicker than a third wait
        }
      }
    }
    // Report the limit even if a stand-in failed last: it keeps OpenCode out of the way until it is lifted,
    // instead of every other question waiting for the stand-in again.
    throw limitError || lastError || new Error('All OpenCode models failed.');
  }

  async function executeWithOllamaFailover(operation) {
    if (!ollamaService) {
      initializeOllamaService();
    }
    if (!ollamaService) {
      throw new Error('Ollama service not available. Check that Ollama is running.');
    }
    return await operation(ollamaService, {
      provider: 'ollama',
      modelName: activeOllamaModel,
      activeApiKeyIndex: 0,
      activeApiKey: '',
      attempt: 1,
      totalKeys: 0
    });
  }

  async function executeWithOpenAiCompatibleFailover(operation) {
    if (!activeOpenAiCompatibleBaseUrl || !activeOpenAiCompatibleModel) {
      throw new Error('OpenAI-Compatible base URL and model name are required.');
    }
    const service = initializeOpenAiCompatibleService(
      activeOpenAiCompatibleApiKey,
      activeOpenAiCompatibleBaseUrl,
      activeOpenAiCompatibleModel,
      activeProgrammingLanguage
    );
    if (!service) {
      throw new Error('OpenAI-Compatible service could not be initialized.');
    }
    return await operation(service, {
      provider: 'openai-compatible',
      modelName: activeOpenAiCompatibleModel,
      activeApiKeyIndex: 0,
      activeApiKey: activeOpenAiCompatibleApiKey,
      attempt: 1,
      totalKeys: 1
    });
  }

  async function executeWithCliAgentFailover(agentType, operation) {
    const service = initializeCliAgentService(agentType, activeCliAgentCmd, activeProgrammingLanguage);
    if (!service) {
      throw new Error(`CLI agent service (${agentType}) not available.`);
    }
    return await operation(service, {
      provider: agentType,
      modelName: agentType,
      activeApiKeyIndex: 0,
      activeApiKey: '',
      attempt: 1,
      totalKeys: 0
    });
  }

  async function executeWithGeminiFailover(operation) {
    if (!hasApiKeys()) {
      throw new Error('No Gemini API key configured. Add it in Settings.');
    }

    const candidateModels = buildUniqueCandidateList(activeGeminiModel, getGeminiModels());
    let lastError = null;

    for (const modelName of candidateModels) {
      const totalKeys = geminiApiKeys.length;
      const startIndex = activeApiKeyIndex;
      let attemptedKeys = 0;
      let lastSwitchEligibleError = null;

      while (attemptedKeys < totalKeys) {
        const activeApiKey = getActiveApiKey();
        if (!activeApiKey) {
          break;
        }

        if (!geminiService || geminiService.apiKey !== activeApiKey || geminiService.modelName !== modelName) {
          initializeGeminiService(activeApiKey, modelName, activeProgrammingLanguage);
        }

        try {
          return await operation(geminiService, {
            provider: 'gemini',
            modelName,
            activeApiKeyIndex,
            activeApiKey,
            attempt: attemptedKeys + 1,
            totalKeys
          });
        } catch (error) {
          lastError = error;
          if (isSwitchEligibleError(error)) {
            lastSwitchEligibleError = error;
            attemptedKeys += 1;

            if (attemptedKeys >= totalKeys) {
              if (activeApiKeyIndex !== startIndex) {
                setActiveApiKeyIndex(startIndex);
                initializeGeminiService(getActiveApiKey(), activeGeminiModel, activeProgrammingLanguage);
              }
              break;
            }

            switchToNextKey();
          } else {
            // Model-level or transient error: break key loop and try next Gemini model
            console.warn(`[Router] Gemini model "${modelName}" failed (${error.message}). Trying next Gemini model...`);
            break;
          }
        }
      }

      if (lastSwitchEligibleError && attemptedKeys >= totalKeys) {
        lastError = createAllKeysUnavailableError(lastSwitchEligibleError);
      }
    }

    throw lastError || createAllKeysUnavailableError(null);
  }

  async function isProviderConfiguredForFallback(provider) {
    if (provider === 'antigravity') {
      return Boolean(await checkAntigravityInstalled('antigravity').catch(() => false));
    }
    if (provider === 'opencode') {
      return Boolean(await checkOpenCodeInstalled('opencode').catch(() => false));
    }
    if (provider === 'gemini') {
      return hasApiKeys();
    }
    if (provider === 'openai-compatible') {
      return Boolean(activeOpenAiCompatibleBaseUrl && activeOpenAiCompatibleModel && (activeOpenAiCompatibleApiKey || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(activeOpenAiCompatibleBaseUrl)));
    }
    if (provider === 'ollama') {
      return Boolean(activeOllamaBaseUrl && activeOllamaModel) && await checkOllamaReachable(activeOllamaBaseUrl);
    }
    if (provider === 'codex' || provider === 'claude-code') {
      return Boolean(await checkCliAgentInstalled(provider).catch(() => false));
    }
    return false;
  }

  async function executeProviderByName(provider, operation, signal, vision) {
    if (provider === 'auto') return executeWithAutoRouting(operation, signal, vision);
    if (provider === 'antigravity') return executeWithAntigravityFailover(operation);
    if (provider === 'opencode') return executeWithOpenCodeFailover(operation, vision);
    if (provider === 'gemini') return executeWithGeminiFailover(operation);
    if (provider === 'openai-compatible') return executeWithOpenAiCompatibleFailover(operation);
    if (provider === 'ollama') return executeWithOllamaFailover(operation);
    if (provider === 'codex' || provider === 'claude-code') return executeWithCliAgentFailover(provider, operation);
    throw new Error(`Unsupported AI provider: ${provider}`);
  }

  async function executeWithKeyFailover(run, options = {}) {
    if (typeof run !== 'function') {
      throw new Error('AI failover operation must be a function.');
    }
    const localOnly = isLocalOnly();
    const operation = (service, meta) => run(guardService(service, (sent) =>
      !options.background && deps.onSend?.({
        kind: 'AI', to: meta?.provider || '', model: meta?.modelName || '', local: isLocalProvider(meta?.provider), ...sent
      })
    ), meta);

    if (!options.background) {
      warmUpController?.abort();
      lastQuestionAt = now();
    }

    const controller = new AbortController();
    activeAbortControllers.add(controller);
    const externalSignal = options?.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    try {
      // Providers that failed recently go last (never skipped), so a dead primary
      // stops costing a full timeout on every request.
      const order = [
        activeAiProvider,
        ...resolveAiProviderOrder(aiProviderOrder).filter((p) => p !== activeAiProvider)
      ];
      const attempts = [
        ...order.filter((p) => !isCoolingDown(p)),
        ...order.filter((p) => isCoolingDown(p))
      ].filter((p) => !localOnly || isLocalProvider(p));

      let primaryError = null;
      let firstError = null;
      for (const provider of attempts) {
        if (controller.signal.aborted) {
          throw new Error('AI request cancelled');
        }
        if (provider !== activeAiProvider && !(await isProviderConfiguredForFallback(provider))) {
          continue;
        }
        try {
          if (provider !== attempts[0]) {
            console.log(`[Router] Failing over to "${provider}"...`);
          }
          const result = await enqueueProviderTask(provider, () => executeProviderByName(provider, operation, controller.signal, options.vision));
          markProviderSuccess(provider);
          return result;
        } catch (error) {
          if (error?.message === 'AI request cancelled' || controller.signal.aborted) {
            throw error;
          }
          // The pool does its own benching, so Auto always stays first in line.
          if (provider !== 'auto') markProviderFailure(provider, error);
          firstError = firstError || error;
          if (provider === activeAiProvider) {
            primaryError = error;
          }
          console.warn(`[Router] Provider "${provider}" failed (${error.message}).`);
        }
      }

      throw primaryError || firstError || new Error(localOnly
        ? 'Local-only mode is on and no model on this computer answered. Start Ollama, or turn local-only mode off in Settings > Privacy.'
        : 'No AI provider available.');
    } finally {
      activeAbortControllers.delete(controller);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  function initializeOpenAiCompatibleService(
    apiKey = activeOpenAiCompatibleApiKey,
    baseUrl = activeOpenAiCompatibleBaseUrl,
    modelName = activeOpenAiCompatibleModel,
    programmingLanguage = activeProgrammingLanguage
  ) {
    activeOpenAiCompatibleApiKey = String(apiKey || '').trim();
    activeOpenAiCompatibleBaseUrl = validateBaseUrlOrDefault(baseUrl, getDefaultOpenAiCompatibleBaseUrl(), 'OpenAI-compatible base URL');
    activeOpenAiCompatibleModel = String(modelName || getDefaultOpenAiCompatibleModel()).trim();
    activeProgrammingLanguage = resolveProgrammingLanguage(programmingLanguage);

    try {
      if (openaiCompatibleService) {
        openaiCompatibleService.updateConfiguration({
          apiKey: activeOpenAiCompatibleApiKey,
          baseUrl: activeOpenAiCompatibleBaseUrl,
          modelName: activeOpenAiCompatibleModel,
          programmingLanguage: activeProgrammingLanguage
        });
      } else {
        openaiCompatibleService = new OpenAiCompatibleService({
          apiKey: activeOpenAiCompatibleApiKey,
          baseUrl: activeOpenAiCompatibleBaseUrl,
          modelName: activeOpenAiCompatibleModel,
          programmingLanguage: activeProgrammingLanguage
        });
      }
      return openaiCompatibleService;
    } catch (error) {
      openaiCompatibleService = null;
      console.error('Failed to initialize OpenAI-Compatible Service:', error);
      return null;
    }
  }

  function initializeOllamaService(
    baseUrl = activeOllamaBaseUrl,
    modelName = activeOllamaModel,
    programmingLanguage = activeProgrammingLanguage
  ) {
    activeOllamaBaseUrl = validateBaseUrlOrDefault(baseUrl, getDefaultOllamaBaseUrl(), 'Ollama base URL');
    activeOllamaModel = String(modelName || getDefaultOllamaModel()).trim();
    activeProgrammingLanguage = resolveProgrammingLanguage(programmingLanguage);

    try {
      console.log(
        'Initializing Ollama AI Service with model and language:',
        activeOllamaModel,
        activeProgrammingLanguage
      );

      if (ollamaService) {
        ollamaService.updateConfiguration({
          baseUrl: activeOllamaBaseUrl,
          modelName: activeOllamaModel,
          programmingLanguage: activeProgrammingLanguage
        });
      } else {
        ollamaService = new OllamaService({
          baseUrl: activeOllamaBaseUrl,
          modelName: activeOllamaModel,
          programmingLanguage: activeProgrammingLanguage
        });
      }

      console.log('Ollama AI Service initialized successfully');
      return ollamaService;
    } catch (error) {
      ollamaService = null;
      console.error('Failed to initialize Ollama AI Service:', error);
      return null;
    }
  }

  function initializeAntigravityService(
    programmingLanguage = activeProgrammingLanguage,
    modelName = activeAntigravityModel
  ) {
    activeProgrammingLanguage = resolveProgrammingLanguage(programmingLanguage);
    activeAntigravityModel = resolveAntigravityModel(modelName);
    try {
      console.log(
        'Initializing Antigravity AI Service with model and language:',
        activeAntigravityModel,
        activeProgrammingLanguage
      );
      if (antigravityService) {
        antigravityService.updateConfiguration({
          programmingLanguage: activeProgrammingLanguage,
          modelName: activeAntigravityModel
        });
      } else {
        antigravityService = new AntigravityService({
          programmingLanguage: activeProgrammingLanguage,
          modelName: activeAntigravityModel
        });
      }
      console.log('Antigravity AI Service initialized successfully');
      return antigravityService;
    } catch (error) {
      antigravityService = null;
      console.error('Failed to initialize Antigravity AI Service:', error);
      return null;
    }
  }

  function initializeOpenCodeService(
    programmingLanguage = activeProgrammingLanguage,
    modelName = activeOpenCodeModel
  ) {
    activeProgrammingLanguage = resolveProgrammingLanguage(programmingLanguage);
    activeOpenCodeModel = resolveOpenCodeModel(modelName);
    try {
      console.log(
        'Initializing OpenCode AI Service with model and language:',
        activeOpenCodeModel || 'default',
        activeProgrammingLanguage
      );
      if (opencodeService) {
        opencodeService.updateConfiguration({
          programmingLanguage: activeProgrammingLanguage,
          modelName: activeOpenCodeModel
        });
      } else {
        opencodeService = new OpenCodeService({
          programmingLanguage: activeProgrammingLanguage,
          modelName: activeOpenCodeModel
        });
      }
      console.log('OpenCode AI Service initialized successfully');
      return opencodeService;
    } catch (error) {
      opencodeService = null;
      console.error('Failed to initialize OpenCode AI Service:', error);
      return null;
    }
  }

  async function refreshAntigravityModels() {
    const entries = await fetchAntigravityModels();
    if (entries.length > 0) {
      const resolved = resolveAntigravityModel(activeAntigravityModel);
      if (resolved && resolved !== activeAntigravityModel) {
        activeAntigravityModel = resolved;
        if (antigravityService) {
          antigravityService.updateConfiguration({ modelName: activeAntigravityModel });
        }
      }
    }
    return {
      models: getAntigravityModels(),
      entries: getAntigravityModelEntries(),
      defaultModel: getDefaultAntigravityModel(),
      activeModel: activeAntigravityModel
    };
  }

  async function refreshOpenCodeModels() {
    const { models, freeModels } = await fetchOpenCodeModels();
    if (models.length > 0) {
      const resolved = resolveOpenCodeModel(activeOpenCodeModel);
      if (resolved && resolved !== activeOpenCodeModel) {
        activeOpenCodeModel = resolved;
        if (opencodeService) {
          opencodeService.updateConfiguration({ modelName: activeOpenCodeModel });
        }
      }
    }
    return {
      models: getOpenCodeModels(),
      freeModels: getFreeOpenCodeModels(),
      entries: getOpenCodeModelEntries(),
      defaultModel: getDefaultOpenCodeModel(),
      activeModel: activeOpenCodeModel
    };
  }

  function initializeCliAgentService(
    agentType = activeCliAgentType,
    customCmd = activeCliAgentCmd,
    programmingLanguage = activeProgrammingLanguage
  ) {
    activeCliAgentType = agentType || getDefaultCliAgentType();
    activeCliAgentCmd = String(customCmd || '');
    activeProgrammingLanguage = resolveProgrammingLanguage(programmingLanguage);

    try {
      console.log(
        'Initializing CLI Agent Service:',
        activeCliAgentType,
        'cmd:',
        activeCliAgentCmd,
        'language:',
        activeProgrammingLanguage
      );

      if (cliAgentService) {
        cliAgentService.updateConfiguration({
          agentType: activeCliAgentType,
          customCmd: activeCliAgentCmd,
          programmingLanguage: activeProgrammingLanguage
        });
      } else {
        cliAgentService = new CliAgentService({
          agentType: activeCliAgentType,
          customCmd: activeCliAgentCmd,
          programmingLanguage: activeProgrammingLanguage
        });
      }

      console.log(`CLI Agent Service (${activeCliAgentType}) initialized successfully`);
      return cliAgentService;
    } catch (error) {
      cliAgentService = null;
      console.error('Failed to initialize CLI Agent Service:', error);
      return null;
    }
  }

  function initializeAutoRouting() {
    const best = autoCandidates()[0];
    return best ? autoService(best.provider, best.model) : initializeAntigravityService();
  }

  // A CLI was just installed or signed in: forget its earlier failures and start using it.
  async function onCliReady(provider) {
    providerHealth.delete(provider);
    await (provider === 'antigravity' ? refreshAntigravityModels() : refreshOpenCodeModels()).catch(() => {});
    if (activeAiProvider === provider) initializeAiService();
    await checkModels({ force: true }).catch((err) => console.warn('[ModelPool] Check failed:', err.message));
  }

  function initializeAiService() {
    if (activeAiProvider === 'auto') return initializeAutoRouting();
    if (activeAiProvider === 'openai-compatible') {
      return initializeOpenAiCompatibleService(
        activeOpenAiCompatibleApiKey,
        activeOpenAiCompatibleBaseUrl,
        activeOpenAiCompatibleModel,
        activeProgrammingLanguage
      );
    }
    if (activeAiProvider === 'ollama') {
      return initializeOllamaService(activeOllamaBaseUrl, activeOllamaModel, activeProgrammingLanguage);
    }
    if (activeAiProvider === 'antigravity') {
      return initializeAntigravityService(activeProgrammingLanguage, activeAntigravityModel);
    }
    if (activeAiProvider === 'opencode') {
      return initializeOpenCodeService(activeProgrammingLanguage, activeOpenCodeModel);
    }
    if (activeAiProvider === 'codex' || activeAiProvider === 'claude-code') {
      return initializeCliAgentService(activeAiProvider, activeCliAgentCmd, activeProgrammingLanguage);
    }
    return initializeGeminiService(getActiveApiKey(), activeGeminiModel, activeProgrammingLanguage);
  }

  function setActiveAiProvider(providerName) {
    const next = resolveAiProvider(providerName);
    // Picking another provider by hand means "try it now", whatever happened to it before.
    if (next !== activeAiProvider) providerHealth.delete(next);
    activeAiProvider = next;
    return activeAiProvider;
  }

  function getActiveAiProvider() {
    return activeAiProvider;
  }

  function setAiProviderOrder(order) {
    aiProviderOrder = resolveAiProviderOrder(order);
    return [...aiProviderOrder];
  }

  function getAiProviderOrder() {
    return [...aiProviderOrder];
  }

  function setActiveOpenAiCompatibleApiKey(apiKey) {
    activeOpenAiCompatibleApiKey = String(apiKey || '').trim();
    return activeOpenAiCompatibleApiKey;
  }

  function getActiveOpenAiCompatibleApiKey() {
    return activeOpenAiCompatibleApiKey;
  }

  function setActiveOpenAiCompatibleBaseUrl(baseUrl) {
    activeOpenAiCompatibleBaseUrl = String(baseUrl || getDefaultOpenAiCompatibleBaseUrl()).trim().replace(/\/+$/, '');
    return activeOpenAiCompatibleBaseUrl;
  }

  function getActiveOpenAiCompatibleBaseUrl() {
    return activeOpenAiCompatibleBaseUrl;
  }

  function setActiveOpenAiCompatibleModel(modelName) {
    activeOpenAiCompatibleModel = String(modelName || getDefaultOpenAiCompatibleModel()).trim();
    return activeOpenAiCompatibleModel;
  }

  function getActiveOpenAiCompatibleModel() {
    return activeOpenAiCompatibleModel;
  }

  function setActiveOllamaBaseUrl(baseUrl) {
    activeOllamaBaseUrl = String(baseUrl || getDefaultOllamaBaseUrl()).replace(/\/+$/, '');
    return activeOllamaBaseUrl;
  }

  function getActiveOllamaBaseUrl() {
    return activeOllamaBaseUrl;
  }

  function setActiveOllamaModel(modelName) {
    activeOllamaModel = String(modelName || getDefaultOllamaModel()).trim();
    return activeOllamaModel;
  }

  function getActiveOllamaModel() {
    return activeOllamaModel;
  }

  function getActiveCliAgentType() {
    return activeCliAgentType;
  }

  function setActiveCliAgentType(type) {
    activeCliAgentType = type || getDefaultCliAgentType();
    return activeCliAgentType;
  }

  function getActiveCliAgentCmd() {
    return activeCliAgentCmd;
  }

  function setActiveCliAgentCmd(cmd) {
    activeCliAgentCmd = String(cmd || '');
    return activeCliAgentCmd;
  }

  function clearHistory() {
    for (const service of [geminiService, openaiCompatibleService, ollamaService, antigravityService, opencodeService, cliAgentService]) {
      service?.clearHistory();
    }
  }

  function dispose() {
    cancelActiveRequests();
    antigravityService?._killDaemon();
    disposeAgyClient();
    disposeOpenCodeServer();
  }

  function getService() {
    if (activeAiProvider === 'auto') return lastAutoService || antigravityService || opencodeService;
    if (activeAiProvider === 'openai-compatible') {
      return openaiCompatibleService;
    }
    if (activeAiProvider === 'ollama') {
      return ollamaService;
    }
    if (activeAiProvider === 'antigravity') {
      return antigravityService;
    }
    if (activeAiProvider === 'opencode') {
      return opencodeService;
    }
    if (activeAiProvider === 'codex' || activeAiProvider === 'claude-code') {
      return cliAgentService;
    }
    return geminiService;
  }

  function getActiveGeminiModel() {
    return activeGeminiModel;
  }

  function getActiveProgrammingLanguage() {
    return activeProgrammingLanguage;
  }

  function setActiveGeminiModel(modelName) {
    activeGeminiModel = resolveGeminiModel(modelName);
    return activeGeminiModel;
  }

  function setActiveProgrammingLanguage(language) {
    activeProgrammingLanguage = resolveProgrammingLanguage(language);
    return activeProgrammingLanguage;
  }

  function setActiveKeyIndexChangeHandler(handler) {
    activeKeyIndexChangeHandler = typeof handler === 'function' ? handler : null;
  }

  return {
    initializeGeminiService,
    initializeOpenAiCompatibleService,
    initializeOllamaService,
    initializeAntigravityService,
    initializeOpenCodeService,
    initializeCliAgentService,
    initializeAiService,
    setKeys,
    getApiKeys,
    hasApiKeys,
    getActiveApiKey,
    getActiveApiKeyIndex: () => activeApiKeyIndex,
    switchToNextKey,
    executeWithKeyFailover,
    cancelActiveRequests,
    getProviderHealth,
    warmUp,
    keepWarm,
    checkModels,
    onCliReady,
    getOpenCodeThinking: () => activeOpenCodeThinking,
    setOpenCodeThinking: (level) => (activeOpenCodeThinking = resolveThinkingLevel(level)),
    loadModelPool: (file) => modelPool.load(file),
    getModelPool: () => modelPool.snapshot(),
    clearHistory,
    dispose,
    isAllKeysUnavailableError,
    setActiveKeyIndexChangeHandler,
    getService,
    getAiProviders,
    getDefaultAiProvider,
    getActiveAiProvider,
    setActiveAiProvider,
    getDefaultAiProviderOrder,
    getAiProviderOrder,
    setAiProviderOrder,
    getDefaultOpenAiCompatibleBaseUrl,
    getDefaultOpenAiCompatibleModel,
    getActiveOpenAiCompatibleApiKey,
    setActiveOpenAiCompatibleApiKey,
    getActiveOpenAiCompatibleBaseUrl,
    setActiveOpenAiCompatibleBaseUrl,
    getActiveOpenAiCompatibleModel,
    setActiveOpenAiCompatibleModel,
    getGeminiModels,
    getDefaultGeminiModel,
    getActiveGeminiModel,
    setActiveGeminiModel,
    getAntigravityModelEntries,
    getAntigravityModels,
    getDefaultAntigravityModel,
    getActiveAntigravityModel: () => activeAntigravityModel,
    setActiveAntigravityModel: (modelName) => {
      activeAntigravityModel = resolveAntigravityModel(modelName);
      return activeAntigravityModel;
    },
    refreshAntigravityModels,
    getOpenCodeModelEntries,
    getOpenCodeModels,
    getFreeOpenCodeModels,
    getDefaultOpenCodeModel,
    getActiveOpenCodeModel: () => activeOpenCodeModel,
    setActiveOpenCodeModel: (modelName) => {
      activeOpenCodeModel = resolveOpenCodeModel(modelName);
      return activeOpenCodeModel;
    },
    refreshOpenCodeModels,
    getDefaultOllamaBaseUrl,
    getDefaultOllamaModel,
    getActiveOllamaBaseUrl,
    setActiveOllamaBaseUrl,
    getActiveOllamaModel,
    setActiveOllamaModel,
    getCliAgentTypes,
    getDefaultCliAgentType,
    getActiveCliAgentType,
    setActiveCliAgentType,
    getActiveCliAgentCmd,
    setActiveCliAgentCmd,
    getProgrammingLanguages,
    getDefaultProgrammingLanguage,
    getActiveProgrammingLanguage,
    setActiveProgrammingLanguage
  };
}

module.exports = {
  GEMINI_ALL_KEYS_UNAVAILABLE_ERROR_CODE,
  createGeminiRuntime
};
