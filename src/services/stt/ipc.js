function registerSttIpc({ ipcMain, sttService }) {
  ipcMain.handle("start-voice-recognition", (_event, { source, hasAudioDriver } = {}) => {
    const resolvedSource = source === "system" ? "system" : "mic";
    console.log(`IPC: start-voice-recognition [${resolvedSource}]`);
    sttService.emitSttDebug({
      source: resolvedSource,
      event: "ipc-start",
      message: "Renderer requested source start",
    });
    return sttService.startStream(resolvedSource, { hasAudioDriver: hasAudioDriver === true });
  });

  ipcMain.on("audio-chunk", (_event, payload = {}) => {
    sttService.handleAudioChunk(payload);
  });

  ipcMain.handle("stop-voice-recognition", (_event, { source } = {}) => {
    console.log(`IPC: stop-voice-recognition [${source}]`);
    return sttService.stopVoiceRecognition({ source });
  });

  ipcMain.handle("get-desktop-sources", async () => sttService.getDesktopSources());
}

module.exports = { registerSttIpc };
