'use strict';

// Settings that apply the moment they are changed, plus privacy, shortcuts and backup.
const fs = require('fs');
const { SECRET_STATE_KEYS, sanitizeAppState } = require('../../../services/state/app-state');
const { getKeyboardShortcuts, sanitizeShortcutOverrides, setKeyboardShortcutOverrides } = require('../../../config');
const { STT_LANGUAGES } = require('../../../services/stt/language');

const PREFERENCES = [
  'sttLanguage', 'sttVocabulary',
  'localOnly', 'consentReminder', 'sessionRetentionDays', 'wipeHistoryOnExit',
  'phoneCompanion'
];

// Never written to a backup and never read from one. A backup file can come from someone else: an
// address in it would receive the user's keys and questions, and the agent command would be run.
const NOT_IN_BACKUP = new Set([
  ...SECRET_STATE_KEYS, 'cliAgentCmd', 'openaiCompatibleBaseUrl', 'ollamaBaseUrl', 'sttBaseUrl', 'sttProvider',
  'geminiApiKeyIndex', 'antigravityLoginPrompted', 'hasCompletedInitialChecks', 'hasSeenOnboarding',
  'phoneCompanion' // opens a port on the network, so only the user may switch it on
]);
const BACKUP_KIND = 'interviewnote-settings';

const pick = (source, keep) => Object.fromEntries(Object.entries(source || {}).filter(([key]) => keep(key)));

function toBackup(state) {
  return { kind: BACKUP_KIND, version: 1, settings: pick(state, (key) => !NOT_IN_BACKUP.has(key)) };
}

// Values are checked by sanitizeAppState when they are saved; here only the known names pass.
function fromBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error('This file is not a settings backup.');
  }
  if (data?.kind !== BACKUP_KIND || !data.settings || typeof data.settings !== 'object') {
    throw new Error('This file is not a settings backup.');
  }
  const known = sanitizeAppState({});
  return pick(data.settings, (key) => Object.hasOwn(known, key) && !NOT_IN_BACKUP.has(key));
}

function registerPreferencesIpc({
  ipcMain,
  dialog,
  getMainWindow,
  getState,
  saveState, // (patch) => the new state
  applyState, // after an import
  windowController,
  incognito,
  sentLog,
  onLocalOnly,
  onPhoneCompanion = () => {},
  onRetentionChanged,
  wipeAllData
}) {
  const handle = (channel, run) => ipcMain.handle(channel, async (_event, payload) => {
    try {
      return { success: true, ...(await run(payload ?? {})) };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  const current = () => ({
    preferences: pick(getState(), (key) => PREFERENCES.includes(key)),
    incognito: incognito.get(),
    languages: STT_LANGUAGES
  });

  handle('get-preferences', current);

  handle('set-preferences', (patch) => {
    const before = getState();
    const after = saveState(pick(patch, (key) => PREFERENCES.includes(key)));
    if (after.localOnly && !before.localOnly) onLocalOnly();
    if (after.phoneCompanion !== before.phoneCompanion) onPhoneCompanion(after.phoneCompanion);
    if (after.sessionRetentionDays !== before.sessionRetentionDays) onRetentionChanged();
    return current();
  });

  handle('set-incognito', ({ enabled }) => {
    incognito.set(Boolean(enabled));
    return current();
  });

  handle('get-sent-log', () => ({ entries: sentLog.list() }));
  handle('wipe-all-data', () => wipeAllData());

  // --- Shortcuts
  handle('pause-shortcuts', ({ paused }) => {
    // Otherwise pressing a key that is in use would run it instead of reaching the settings field.
    windowController.unregisterShortcuts();
    if (!paused) windowController.registerShortcuts();
  });

  // accelerator '' goes back to the default.
  handle('set-shortcut', ({ id, accelerator = '' }) => {
    const previous = getState().shortcutOverrides || {};
    const { [id]: _old, ...others } = previous;
    const next = accelerator ? { ...others, [id]: accelerator } : others;
    const use = (overrides) => {
      setKeyboardShortcutOverrides(overrides);
      windowController.unregisterShortcuts();
      return windowController.registerShortcuts();
    };
    try {
      if (accelerator && !sanitizeShortcutOverrides(next)[id]) {
        throw new Error('Use Alt or Ctrl together with a letter, number or F key.');
      }
      setKeyboardShortcutOverrides(next);
      const all = getKeyboardShortcuts();
      const mine = all.find((s) => s.id === id);
      const same = mine && all.find((s) => s.id !== id && s.accelerator === mine.accelerator);
      if (!mine) throw new Error('Unknown shortcut.');
      if (same) throw new Error(`${mine.accelerator} is already used for "${same.buttonLabel}".`);
      if (use(next).includes(id)) throw new Error(`The system or another app already uses ${mine.accelerator}.`);
    } catch (error) {
      use(previous);
      throw error;
    }
    saveState({ shortcutOverrides: next });
    return { keyboardShortcuts: getKeyboardShortcuts() };
  });

  // --- Backup
  const filters = [{ name: 'Settings backup', extensions: ['json'] }];

  handle('export-settings', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(getMainWindow(), {
      defaultPath: 'interviewnote-settings.json',
      filters
    });
    if (canceled || !filePath) return { canceled: true };
    fs.writeFileSync(filePath, `${JSON.stringify(toBackup(getState()), null, 2)}\n`, { mode: 0o600 });
    return { filePath };
  });

  handle('import-settings', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(getMainWindow(), { filters, properties: ['openFile'] });
    if (canceled || !filePaths?.[0]) return { canceled: true };
    if (fs.statSync(filePaths[0]).size > 2_000_000) throw new Error('This file is too large to be a settings backup.');
    const wasLocalOnly = getState().localOnly;
    const settings = fromBackup(fs.readFileSync(filePaths[0], 'utf8'));
    // A file may switch protection on, never off.
    if (wasLocalOnly) settings.localOnly = true;
    saveState(settings);
    applyState();
    if (getState().localOnly && !wasLocalOnly) onLocalOnly();
    return { count: Object.keys(settings).length };
  });
}

module.exports = { registerPreferencesIpc, toBackup, fromBackup };
