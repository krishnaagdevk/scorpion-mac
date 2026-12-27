const fs = require('fs');
const path = require('path');

const ENCRYPTED_PREFIX = 'enc:v1:';

// Shown in Answers, but not questions the user was asked, so they stay out of later prompts.
const TOOL_SOURCES = new Set(['suggest', 'notes', 'insights']);

function resolveUsableSafeStorage(override) {
  try {
    const storage = override || require('electron')?.safeStorage;
    return storage && storage.isEncryptionAvailable() ? storage : null;
  } catch (_) {
    return null;
  }
}

function createQaManager({ app, safeStorage, sendToMainWindow, isIncognito = () => false }) {
  // Privacy: history is encrypted at rest with the OS keychain when available.
  // Plaintext files from older versions still load and are re-saved encrypted.
  // Asked on every use: the app builds this before Electron is ready, when there is no keychain yet.
  const storage = () => resolveUsableSafeStorage(safeStorage);
  let isPanelOpen = true;
  let qaHistory = [];
  const baseDir = app && typeof app.getPath === 'function'
    ? app.getPath('userData')
    : process.cwd();
  const historyPath = path.join(baseDir, 'cache', 'qa-history.json');

  // Called again once the app is ready: an encrypted file cannot be read before that.
  function loadHistory() {
    try {
      if (!fs.existsSync(historyPath)) return;
      let raw = fs.readFileSync(historyPath, 'utf8');
      const encrypted = raw.startsWith(ENCRYPTED_PREFIX);
      if (encrypted) {
        if (!storage()) return;
        raw = storage().decryptString(Buffer.from(raw.slice(ENCRYPTED_PREFIX.length), 'base64'));
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      qaHistory = parsed;
      if (!encrypted && storage()) persistHistory(); // encrypt a plain file left by the old bug
    } catch (err) {
      console.error('Failed to load qa-history cache:', err.message);
      qaHistory = [];
    }
  }

  function persistHistory() {
    try {
      const cacheDir = path.dirname(historyPath);
      if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
      }
      const json = JSON.stringify(qaHistory.filter((i) => !i.incognito).slice(-100), null, 2);
      const keychain = storage();
      const out = keychain
        ? ENCRYPTED_PREFIX + keychain.encryptString(json).toString('base64')
        : json;
      fs.writeFileSync(historyPath, out, { encoding: 'utf8', mode: 0o600 });
    } catch (err) {
      console.error('Failed to persist qa-history:', err.message);
    }
  }

  // Privacy: drop in-memory history and delete the on-disk copy.
  function wipeHistory() {
    qaHistory = [];
    try {
      fs.rmSync(historyPath, { force: true });
    } catch (err) {
      console.error('Failed to delete qa-history cache:', err.message);
    }
  }

  // Earlier questions and answers of this sitting, so a follow-up is understood whichever model or
  // provider answers it. Lives here because every desktop question path already records into qaHistory.
  let contextSince = Date.now();

  function startNewContext() {
    contextSince = Date.now();
  }

  function getRecentContext() {
    const turns = qaHistory
      .filter((i) => i.status === 'completed' && !TOOL_SOURCES.has(i.source) && i.answer && !i.answer.startsWith('Error:')
        && Date.parse(i.timestamp) >= contextSince)
      .slice(-4);
    if (turns.length === 0) return '';
    const text = turns.map((turn, index) => {
      // The latest answer is kept nearly whole: "now optimise that" needs its code.
      const answer = turn.answer.replace(/\n+---\n\*Model:[^\n]*\*\s*$/, '');
      const question = String(turn.identifiedQuestion || turn.question).slice(-300);
      return `Q: ${question}\nA: ${answer.slice(0, index === turns.length - 1 ? 3000 : 600)}`;
    }).join('\n\n');
    return `Earlier questions and your answers, oldest first (the new one may follow up on them):\n${text}`;
  }

  function send(channel, data) {
    try {
      sendToMainWindow?.(channel, data);
    } catch (_) {}
  }

  // Folds the panel away (only the bar stays) or brings it back. The renderer does the resizing.
  function togglePanel(forceState) {
    isPanelOpen = typeof forceState === 'boolean' ? forceState : !isPanelOpen;
    send('qa-window-status', { isOpen: isPanelOpen });
    return isPanelOpen;
  }

  const askedAt = new Map(); // id -> when it was asked, until it is answered

  function recordQuestion({ question, source = 'voice', sessionSummary = '' }) {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const item = {
      id,
      question: String(question || '').trim(),
      answer: '',
      source,
      hasCode: false,
      sessionSummary,
      timestamp: new Date().toISOString(),
      status: 'evaluating',
      ...(isIncognito() && { incognito: true })
    };

    askedAt.set(id, Date.now());
    qaHistory.push(item);
    if (qaHistory.length > 100) {
      qaHistory = qaHistory.slice(-100);
    }

    persistHistory();

    if (!isPanelOpen) togglePanel(true);
    send('qa-history-item-added', item);
    return id;
  }

  // A newer question took the place of one that had no answer yet, so its card is used again.
  function replaceQuestion(id, question) {
    const item = qaHistory.find(i => i.id === id);
    if (!item || item.status !== 'evaluating') return false;
    item.question = String(question || '').trim();
    askedAt.set(id, Date.now());
    persistHistory();
    return true;
  }

  function appendChunk(id, chunk) {
    const item = qaHistory.find(i => i.id === id);
    if (!item) return;

    item.answer = (item.answer || '') + (chunk || '');
    send('qa-history-answer-chunk', { id, chunk });
  }

  function finalizeAnswer(id, answer) {
    const item = qaHistory.find(i => i.id === id);
    if (!item) return;

    if (askedAt.has(id)) item.totalMs = Date.now() - askedAt.get(id);
    askedAt.delete(id);
    item.answer = answer || item.answer;
    item.status = 'completed';
    item.hasCode = /```/.test(item.answer);

    const aiQMatch = item.answer.match(/(?:\*{0,2}🎯\s*Question:\*{0,2}|🎯\s*Question:?)\s*([^\n\r]+)/i);
    if (aiQMatch && aiQMatch[1] && aiQMatch[1].trim().length > 3) {
      item.identifiedQuestion = aiQMatch[1].trim();
    }

    persistHistory();

    // The panel was opened with the question. If it is folded by now, the user folded it.
    send('qa-history-answer-complete', {
      id,
      answer: item.answer,
      identifiedQuestion: item.identifiedQuestion
    });
  }

  function getHistory() {
    return [...qaHistory];
  }

  function clearHistory() {
    qaHistory = [];
    persistHistory();
    send('qa-history-cleared');
    return { success: true };
  }

  function deleteItem(id) {
    qaHistory = qaHistory.filter(i => String(i.id) !== String(id));
    persistHistory();
    return { success: true };
  }

  function restoreItems(items = []) {
    if (Array.isArray(items) && items.length > 0) {
      const existingIds = new Set(qaHistory.map(i => String(i.id)));
      for (const it of items) {
        if (!existingIds.has(String(it.id))) {
          qaHistory.unshift(it);
          existingIds.add(String(it.id));
        }
      }
      persistHistory();
      return { success: true, count: qaHistory.length };
    }
    return { success: false };
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('toggle-qa-window', (_event, forceState) => {
      return { success: true, isOpen: togglePanel(forceState) };
    });

    ipcMain.handle('get-qa-history', () => {
      return getHistory();
    });

    ipcMain.handle('clear-qa-history', () => {
      return clearHistory();
    });

    ipcMain.handle('delete-qa-item', (_event, id) => {
      return deleteItem(id);
    });

    ipcMain.handle('restore-qa-items', (_event, items) => {
      return restoreItems(items);
    });

    ipcMain.handle('qa-window-get-status', () => {
      return {
        isOpen: isPanelOpen,
        count: qaHistory.length
      };
    });
  }

  loadHistory();
  return {
    loadHistory,
    togglePanel,
    isPanelOpen: () => isPanelOpen,
    getRecentContext,
    startNewContext,
    recordQuestion,
    replaceQuestion,
    appendChunk,
    finalizeAnswer,
    getHistory,
    clearHistory,
    wipeHistory,
    deleteItem,
    restoreItems,
    registerIpc
  };
}

module.exports = {
  createQaManager
};
