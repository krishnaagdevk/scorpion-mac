const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('qaApi', {
  getQaHistory: () => ipcRenderer.invoke('get-qa-history'),
  clearQaHistory: () => ipcRenderer.invoke('clear-qa-history'),
  deleteQaItem: (id) => ipcRenderer.invoke('delete-qa-item', id),
  restoreQaItems: (items) => ipcRenderer.invoke('restore-qa-items', items),
  translateCodeSnippet: (payload) => ipcRenderer.invoke('translate-code-snippet', payload),
  askFollowUpQuestion: (payload) => ipcRenderer.invoke('ask-follow-up-question', payload),
  copyToClipboard: (text) => ipcRenderer.invoke('copy-to-clipboard', text),
  toggleAlwaysOnTop: (enabled) => ipcRenderer.invoke('toggle-pin', enabled),
  onQaItemAdded: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('qa-history-item-added', handler);
    return () => ipcRenderer.removeListener('qa-history-item-added', handler);
  },
  onQaAnswerChunk: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('qa-history-answer-chunk', handler);
    return () => ipcRenderer.removeListener('qa-history-answer-chunk', handler);
  },
  onQaAnswerComplete: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('qa-history-answer-complete', handler);
    return () => ipcRenderer.removeListener('qa-history-answer-complete', handler);
  },
  onQaHistoryCleared: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('qa-history-cleared', handler);
    return () => ipcRenderer.removeListener('qa-history-cleared', handler);
  }
});
