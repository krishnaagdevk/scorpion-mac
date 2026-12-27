// Use Screen chat questions: capture one screenshot, then make sure Ask AI answers it.
(function () {
  "use strict";
  function createUseScreenAsk({
    capture,
    askAi,
    isAskAiBusy,
    waitForAskAiIdle,
    answerWithoutScreen,
    notify,
    getClearCount,
  }) {
    let capturing = 0; // counter: a skipped 2nd capture must not unflag the 1st
    let waiting = false;
    let clearCountAtAsk = 0;

    async function ask(text) {
      const startCount = getClearCount();
      capturing += 1;
      let shot = null;
      try {
        shot = await capture();
      } catch (_) {
        shot = null;
      } finally {
        capturing -= 1;
      }
      if (typeof shot !== "string") {
        // null = capture already running, { error } = failed
        notify("Screen not captured - answering from text only", "error");
        return answerWithoutScreen(text);
      }
      clearCountAtAsk = startCount;
      // ponytail: one waiter; Ask AI builds its context when it starts, so it covers every question queued meanwhile
      if (waiting) return;
      waiting = true;
      try {
        while (isAskAiBusy()) await waitForAskAiIdle();
      } finally {
        waiting = false;
      }
      if (getClearCount() !== clearCountAtAsk) return; // Clear Chat while pending: drop it
      return askAi();
    }
    return { ask, isCapturing: () => capturing > 0 };
  }
  const api = { createUseScreenAsk };
  if (typeof window !== "undefined") window.SidenoteUseScreen = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
