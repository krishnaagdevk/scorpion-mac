const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("screenSelect", {
  done: (area) => ipcRenderer.invoke("screen-select-done", area),
  cancel: () => ipcRenderer.send("screen-select-cancel"),
});
