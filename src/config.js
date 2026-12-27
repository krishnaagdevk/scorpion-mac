// AI provider configuration.
// 'auto' picks the fastest verified Antigravity or OpenCode model for each question.
// Supported providers: 'auto', 'gemini', 'openai-compatible', 'ollama', 'antigravity', 'opencode', 'codex', 'claude-code'.
const AI_PROVIDERS = ['auto', 'gemini', 'openai-compatible', 'ollama', 'antigravity', 'opencode', 'codex', 'claude-code'];
const DEFAULT_AI_PROVIDER = 'auto';
const DEFAULT_AI_PROVIDER_ORDER = ['antigravity', 'openai-compatible', 'gemini', 'opencode', 'ollama', 'codex', 'claude-code'];

const DEFAULT_OPENAI_COMPAT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_OPENAI_COMPAT_MODEL = 'gpt-4o-mini';

// Dynamic Antigravity model cache (populated at runtime via `agy models`).
// Each entry is { id: string, name: string }.
let discoveredAntigravityModels = [];

// Dynamic OpenCode model cache (populated at runtime via `opencode models`).
// Each entry is { id: string, name: string, provider: string, isFree: boolean }.
let discoveredOpenCodeModels = [];

const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
const DEFAULT_OLLAMA_MODEL = 'llama3.2';

// Gemini model configuration.
// The first model in this list is treated as the default model everywhere.
const GEMINI_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.1-pro-preview'
];

// Programming languages suggested in Settings; any other name can be typed there.
// The first one is the default.
const PROGRAMMING_LANGUAGES = [
  'Python',
  'Java',
  'JavaScript',
  'TypeScript',
  'C++',
  'C',
  'C#',
  'Go',
  'Rust',
  'Kotlin',
  'Swift',
  'Ruby',
  'PHP',
  'Scala',
  'Dart',
  'R',
  'SQL',
  'Bash',
  'PowerShell',
  'Perl',
  'Lua',
  'Haskell',
  'Elixir',
  'Objective-C',
  'MATLAB'
];
// The name goes into AI prompts, so it stays short, on one line and free of other symbols.
// The same rule is the `pattern` of the Settings field.
const PROGRAMMING_LANGUAGE_RULE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} +#.\/\-]{0,39}$/u;

// Keyboard shortcuts configuration.
// Edit accelerators here to customize app shortcuts in one place.
const KEYBOARD_SHORTCUTS = [
  {
    id: 'toggleTranscription',
    buttonLabel: 'Transcription',
    description: 'Toggle transcription master control',
    accelerator: 'Alt+Shift+T'
  },
  {
    id: 'toggleQaWindow',
    buttonLabel: 'Q&A Window',
    description: 'Fold the panel away so only the bar stays, or bring it back',
    accelerator: 'Alt+Shift+Q'
  },
  {
    id: 'takeScreenshot',
    buttonLabel: 'Screenshot',
    description: 'Capture screenshot',
    accelerator: 'Alt+Shift+S'
  },
  {
    id: 'askAi',
    buttonLabel: 'Ask AI',
    description: 'Uses only enabled transcript, enabled screenshots, and enabled chat context',
    accelerator: 'Alt+Shift+A'
  },
  {
    id: 'screenAi',
    buttonLabel: 'Screen AI',
    description: 'Analyzes only enabled screenshots selected in chat',
    accelerator: 'Alt+Shift+E'
  },
  {
    id: 'suggest',
    buttonLabel: 'Suggest',
    description: 'Uses only enabled transcript context to suggest what to say next',
    accelerator: 'Alt+Shift+G'
  },
  {
    id: 'notes',
    buttonLabel: 'Notes',
    description: 'Generates notes from only enabled context',
    accelerator: 'Alt+Shift+N'
  },
  {
    id: 'insights',
    buttonLabel: 'Insights',
    description: 'Finds key insights from only enabled context',
    accelerator: 'Alt+Shift+I'
  },
  {
    id: 'clearChat',
    buttonLabel: 'Clear Chat',
    description: 'Starts a fresh chat; its screenshots stay in the Screenshots tab',
    accelerator: 'Alt+Shift+C'
  },
  {
    id: 'emergencyHide',
    buttonLabel: 'Hide',
    description: 'Emergency hide',
    accelerator: 'Alt+Shift+X'
  },
  {
    id: 'toggleAllWindows',
    buttonLabel: 'Hide / Restore All',
    description: 'Hide all windows to view the main screen, or restore them to their previous state',
    accelerator: 'Alt+Shift+V'
  },
  {
    id: 'toggleMainWindow',
    buttonLabel: 'Hide / Show Main',
    description: 'Hide or show the window',
    accelerator: 'Alt+Shift+W'
  },
  {
    id: 'toggleStealth',
    buttonLabel: 'Toggle Stealth',
    description: 'Toggle stealth mode',
    accelerator: 'Alt+Shift+H'
  },
  {
    id: 'moveWindowLeft',
    buttonLabel: 'Move Window Left',
    description: 'Move window to left side',
    accelerator: 'Alt+Shift+Left'
  },
  {
    id: 'moveWindowRight',
    buttonLabel: 'Move Window Right',
    description: 'Move window to right side',
    accelerator: 'Alt+Shift+Right'
  },
  {
    id: 'moveWindowUp',
    buttonLabel: 'Move Window Up',
    description: 'Move window to top',
    accelerator: 'Alt+Shift+Up'
  },
  {
    id: 'moveWindowDown',
    buttonLabel: 'Move Window Down',
    description: 'Move window to bottom',
    accelerator: 'Alt+Shift+Down'
  },
  {
    id: 'windowSizePreset1',
    buttonLabel: 'Size Preset 1',
    description: 'Resize window to minimum size',
    accelerator: 'Alt+Shift+1'
  },
  {
    id: 'windowSizePreset2',
    buttonLabel: 'Size Preset 2',
    description: 'Resize window to +25% from minimum size',
    accelerator: 'Alt+Shift+2'
  },
  {
    id: 'windowSizePreset3',
    buttonLabel: 'Size Preset 3',
    description: 'Resize window to +50% from minimum size',
    accelerator: 'Alt+Shift+3'
  },
  {
    id: 'windowSizePreset4',
    buttonLabel: 'Size Preset 4',
    description: 'Resize window to +75% from minimum size',
    accelerator: 'Alt+Shift+4'
  },
  {
    id: 'toggleClickThrough',
    buttonLabel: 'Ghost / Click-Through',
    description: 'Pass mouse clicks & typing directly to VS Code / Notepad through the overlay without moving or resizing',
    accelerator: 'Alt+Shift+P'
  },
  {
    id: 'togglePointerVisibility',
    buttonLabel: 'Pointer Stealth',
    description: 'Switch between the hidden pointer (whole screen, visible only to you) and the normal mouse pointer',
    accelerator: 'Alt+Shift+M'
  },
  {
    id: 'hiddenSelect',
    buttonLabel: 'Hidden Select & Copy',
    description: process.platform === 'darwin'
      ? 'Drag over any text on screen to copy it'
      : 'Drag over any text on screen to copy it; the box does not show in screen sharing',
    accelerator: 'Alt+Shift+K'
  },
  {
    id: 'dockToTop',
    buttonLabel: 'Dock to Top',
    description: 'Dock HUD to thin top bar above your IDE / code editor',
    accelerator: 'Alt+Shift+D'
  }
];

// AI provider configuration functions
function getAiProviders() {
  return [...AI_PROVIDERS];
}

function getDefaultAiProvider() {
  return DEFAULT_AI_PROVIDER;
}

function getDefaultAiProviderOrder() {
  return [...DEFAULT_AI_PROVIDER_ORDER];
}

function resolveAiProviderOrder(order) {
  const input = Array.isArray(order) ? order : [];
  const seen = new Set();
  const normalized = [];

  for (const item of input) {
    const id = String(item || '').trim().toLowerCase();
    if (DEFAULT_AI_PROVIDER_ORDER.includes(id) && !seen.has(id)) {
      seen.add(id);
      normalized.push(id);
    }
  }

  for (const fallbackId of DEFAULT_AI_PROVIDER_ORDER) {
    if (!seen.has(fallbackId)) {
      seen.add(fallbackId);
      normalized.push(fallbackId);
    }
  }

  return normalized;
}

function getDefaultOpenAiCompatibleBaseUrl() {
  return DEFAULT_OPENAI_COMPAT_BASE_URL;
}

function getDefaultOpenAiCompatibleModel() {
  return DEFAULT_OPENAI_COMPAT_MODEL;
}

function isConfiguredAiProvider(providerName) {
  return AI_PROVIDERS.includes(providerName);
}

function resolveAiProvider(providerName) {
  return isConfiguredAiProvider(providerName) ? providerName : DEFAULT_AI_PROVIDER;
}

function getDefaultOllamaBaseUrl() {
  return DEFAULT_OLLAMA_BASE_URL;
}

function getDefaultOllamaModel() {
  return DEFAULT_OLLAMA_MODEL;
}

// Antigravity model configuration functions (dynamic discovery)
function normalizeDiscoveredModels(models) {
  if (!Array.isArray(models)) {
    return [];
  }
  const seen = new Set();
  const normalized = [];
  for (const entry of models) {
    const id = typeof entry === 'string' ? entry.trim() : String(entry?.id || '').trim();
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const name = typeof entry === 'string' ? id : String(entry?.name || id).trim();
    normalized.push({ id, name });
  }
  return normalized;
}

function setDiscoveredAntigravityModels(models) {
  discoveredAntigravityModels = normalizeDiscoveredModels(models);
  return getAntigravityModels();
}

function getAntigravityModelEntries() {
  return discoveredAntigravityModels.map((entry) => ({ ...entry }));
}

function getAntigravityModels() {
  return discoveredAntigravityModels.map((entry) => entry.id);
}

function getDefaultAntigravityModel() {
  if (discoveredAntigravityModels.length === 0) {
    return '';
  }

  // Prefer fast low-latency models over high/xhigh reasoning models by default
  const preferred =
    discoveredAntigravityModels.find((m) => /-low$/i.test(m.id)) ||
    discoveredAntigravityModels.find((m) => /flash/i.test(m.id) && !/-(high|xhigh)$/i.test(m.id)) ||
    discoveredAntigravityModels.find((m) => /-medium$/i.test(m.id)) ||
    discoveredAntigravityModels.find((m) => !/-(high|xhigh)$/i.test(m.id));

  return (preferred || discoveredAntigravityModels[0])?.id || '';
}

function isConfiguredAntigravityModel(modelName) {
  const normalized = String(modelName || '').trim();
  if (!normalized) {
    return false;
  }
  if (discoveredAntigravityModels.length === 0) {
    return true;
  }
  return discoveredAntigravityModels.some((entry) => entry.id === normalized);
}

function resolveAntigravityModel(modelName) {
  const normalized = String(modelName || '').trim();
  if (!normalized) {
    return getDefaultAntigravityModel();
  }
  if (discoveredAntigravityModels.length === 0) {
    return normalized;
  }
  return isConfiguredAntigravityModel(normalized) ? normalized : getDefaultAntigravityModel();
}

// OpenCode model configuration functions (dynamic discovery + free model detection)
const HIDDEN_OPENCODE_PROVIDERS = new Set(['cloudflare-workers-ai']);
const LOW_THINKING_VARIANTS = ['none', 'minimal', 'low'];
const THINKING_VARIANTS = {
  low: LOW_THINKING_VARIANTS,
  medium: ['medium', 'high'],
  high: ['high', 'xhigh', 'max', 'medium']
};

function resolveThinkingLevel(level) {
  return Object.hasOwn(THINKING_VARIANTS, String(level)) ? level : 'low';
}

// The variant of an OpenCode model for a thinking level; undefined when the model has no such setting.
function pickThinkingVariant(variants, level) {
  return THINKING_VARIANTS[resolveThinkingLevel(level)].find((id) => (variants || []).includes(id));
}

function normalizeDiscoveredOpenCodeModels(models) {
  if (!Array.isArray(models)) {
    return [];
  }
  const seen = new Set();
  const normalized = [];
  for (const entry of models) {
    const id = typeof entry === 'string' ? entry.trim() : String(entry?.id || '').trim();
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const name = typeof entry === 'string' ? id : String(entry?.name || id).trim();
    const provider = typeof entry === 'object' && entry?.provider
      ? String(entry.provider).trim()
      : (id.includes('/') ? id.split('/')[0] : 'opencode');
    if (HIDDEN_OPENCODE_PROVIDERS.has(provider)) continue;
    const isFree = typeof entry === 'object' && typeof entry?.isFree === 'boolean'
      ? entry.isFree
      : (id.startsWith('opencode/') || /(?:^|[-/:])free$/i.test(id));
    normalized.push({ id, name, provider, isFree, ...(entry?.variants?.length && { variants: entry.variants }), ...(typeof entry?.vision === 'boolean' && { vision: entry.vision }) });
  }
  // Sort free models first so free models are prioritized by default
  normalized.sort((a, b) => {
    if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
    const aOpenCode = a.provider === 'opencode' ? 0 : 1;
    const bOpenCode = b.provider === 'opencode' ? 0 : 1;
    if (aOpenCode !== bOpenCode) return aOpenCode - bOpenCode;
    return a.id.localeCompare(b.id);
  });
  return normalized;
}

function setDiscoveredOpenCodeModels(models) {
  discoveredOpenCodeModels = normalizeDiscoveredOpenCodeModels(models);
  return getOpenCodeModels();
}

function getOpenCodeModelEntries() {
  return discoveredOpenCodeModels.map((entry) => ({ ...entry }));
}

function getOpenCodeModels() {
  return discoveredOpenCodeModels.map((entry) => entry.id);
}

function getFreeOpenCodeModels() {
  return discoveredOpenCodeModels.filter((entry) => entry.isFree).map((entry) => entry.id);
}

function getDefaultOpenCodeModel() {
  const free = discoveredOpenCodeModels.find((entry) => entry.isFree && pickThinkingVariant(entry.variants, 'low'))
    || discoveredOpenCodeModels.find((entry) => entry.isFree);
  return free?.id || discoveredOpenCodeModels[0]?.id || '';
}

function isConfiguredOpenCodeModel(modelName) {
  const normalized = String(modelName || '').trim();
  if (!normalized) {
    return false;
  }
  if (discoveredOpenCodeModels.length === 0) {
    return true;
  }
  return discoveredOpenCodeModels.some((entry) => entry.id === normalized);
}

function resolveOpenCodeModel(modelName) {
  const normalized = String(modelName || '').trim();
  if (!normalized) {
    return getDefaultOpenCodeModel();
  }
  if (discoveredOpenCodeModels.length === 0) {
    return normalized;
  }
  return isConfiguredOpenCodeModel(normalized) ? normalized : getDefaultOpenCodeModel();
}

// Gemini model configuration functions
function getGeminiModels() {
  if (!Array.isArray(GEMINI_MODELS) || GEMINI_MODELS.length === 0) {
    throw new Error('Gemini models are not configured. Add at least one model to src/config.js.');
  }

  return [...GEMINI_MODELS];
}

function getDefaultGeminiModel() {
  return getGeminiModels()[0];
}

function isConfiguredGeminiModel(modelName) {
  return getGeminiModels().includes(modelName);
}

function resolveGeminiModel(modelName) {
  return isConfiguredGeminiModel(modelName) ? modelName : getDefaultGeminiModel();
}

// Programming language configuration functions
function getProgrammingLanguages() {
  if (!Array.isArray(PROGRAMMING_LANGUAGES) || PROGRAMMING_LANGUAGES.length === 0) {
    throw new Error('Programming languages are not configured. Add at least one language to src/config.js.');
  }

  return [...PROGRAMMING_LANGUAGES];
}

function getDefaultProgrammingLanguage() {
  return getProgrammingLanguages()[0];
}

// Any valid name is kept, in the usual spelling when it is a suggested one ("ruby" -> "Ruby").
function resolveProgrammingLanguage(languageName) {
  const name = String(languageName ?? '').trim().replace(/\s+/g, ' ');
  if (!PROGRAMMING_LANGUAGE_RULE.test(name)) return getDefaultProgrammingLanguage();
  return PROGRAMMING_LANGUAGES.find((known) => known.toLowerCase() === name.toLowerCase()) || name;
}

// The user's own keys from Settings: { shortcutId: accelerator }.
let shortcutOverrides = {};

// Global shortcuts take the keys away from every other app, so a plain key or Shift alone is refused.
const ACCELERATOR_RULE = /^(?=.*(?:Alt|Control|Super)\+)(?:(?:Alt|Control|Shift|Super)\+){1,4}(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete|Space|Tab)$/;

function setKeyboardShortcutOverrides(overrides) {
  shortcutOverrides = sanitizeShortcutOverrides(overrides);
}

function sanitizeShortcutOverrides(overrides) {
  return Object.fromEntries(Object.entries(overrides && typeof overrides === 'object' ? overrides : {})
    .filter(([id, keys]) => KEYBOARD_SHORTCUTS.some((s) => s.id === id) && ACCELERATOR_RULE.test(keys)));
}

function getKeyboardShortcuts() {
  if (!Array.isArray(KEYBOARD_SHORTCUTS) || KEYBOARD_SHORTCUTS.length === 0) {
    throw new Error('Keyboard shortcuts are not configured. Add at least one shortcut to src/config.js.');
  }

  return KEYBOARD_SHORTCUTS.map((shortcut) => ({
    ...shortcut,
    accelerator: shortcutOverrides[shortcut.id] || shortcut.accelerator,
    isCustom: Boolean(shortcutOverrides[shortcut.id])
  }));
}

function getKeyboardShortcutById(shortcutId) {
  const normalizedId = String(shortcutId || '').trim();
  if (!normalizedId) {
    throw new Error('Shortcut id is required.');
  }

  const shortcut = getKeyboardShortcuts().find((entry) => entry.id === normalizedId);
  if (!shortcut) {
    throw new Error(`Shortcut "${normalizedId}" is not configured in src/config.js.`);
  }

  return shortcut;
}

// CLI agent configuration
const DEFAULT_CLI_AGENT_TYPE = 'codex';
const CLI_AGENT_TYPES = ['codex', 'claude-code', 'custom'];

function getCliAgentTypes() {
  return [...CLI_AGENT_TYPES];
}

function getDefaultCliAgentType() {
  return DEFAULT_CLI_AGENT_TYPE;
}

function getKeyboardShortcutAccelerator(shortcutId) {
  const shortcut = getKeyboardShortcutById(shortcutId);
  const accelerator = String(shortcut.accelerator || '').trim();
  if (!accelerator) {
    throw new Error(`Shortcut "${shortcutId}" is missing an accelerator in src/config.js.`);
  }

  return accelerator;
}

module.exports = {
  pickThinkingVariant,
  resolveThinkingLevel,
  getAiProviders,
  getDefaultAiProvider,
  getDefaultAiProviderOrder,
  resolveAiProviderOrder,
  getDefaultOpenAiCompatibleBaseUrl,
  getDefaultOpenAiCompatibleModel,
  getDefaultOllamaBaseUrl,
  getDefaultOllamaModel,
  isConfiguredAiProvider,
  resolveAiProvider,
  getGeminiModels,
  getDefaultGeminiModel,
  getKeyboardShortcutAccelerator,
  getKeyboardShortcutById,
  getKeyboardShortcuts,
  sanitizeShortcutOverrides,
  setKeyboardShortcutOverrides,
  getDefaultProgrammingLanguage,
  getProgrammingLanguages,
  isConfiguredGeminiModel,
  resolveGeminiModel,
  resolveProgrammingLanguage,
  getCliAgentTypes,
  getDefaultCliAgentType,
  setDiscoveredAntigravityModels,
  getAntigravityModelEntries,
  getAntigravityModels,
  getDefaultAntigravityModel,
  isConfiguredAntigravityModel,
  resolveAntigravityModel,
  setDiscoveredOpenCodeModels,
  getOpenCodeModelEntries,
  getOpenCodeModels,
  getFreeOpenCodeModels,
  getDefaultOpenCodeModel,
  isConfiguredOpenCodeModel,
  resolveOpenCodeModel
};
