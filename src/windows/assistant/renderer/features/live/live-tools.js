// The "now" strip, and the card buttons that need more than a copy.

const byId = (id) => document.getElementById(id);
const oneLine = (text) => String(text || "").replace(/[*_`#>]/g, "").trim();

export function setupLiveTools({ api, qaApi, showFeedback, copyText }) {
  const items = new Map(); // id -> answer, as the Answers tab has it
  const feed = byId("qa-feed");
  const strip = byId("now-strip");
  const sayThis = (item) =>
    oneLine(
      window.QaAnswerFormatter.extractQuickAnswer(item?.answer || "", item?.status).text,
    );

  async function copy(text) {
    if (!text) return showFeedback("Nothing to copy yet", "error");
    try {
      await copyText(text);
      showFeedback("Copied", "success");
    } catch (_) {
      showFeedback("Copy failed", "error");
    }
  }

  // --- The strip: the newest question and what to say, seen from the other tabs too
  let newestId = null;
  function paintStrip() {
    const item = items.get(newestId);
    strip.hidden = !item || !byId("panel-answers").hidden;
    if (strip.hidden) return;
    byId("now-question").textContent = window.extractQuestionTitle(item.question, item.answer);
    byId("now-say").textContent =
      sayThis(item) ||
      (item.status === "completed" ? oneLine(item.answer).slice(0, 300) : "Answer is being written…");
  }
  byId("now-copy").addEventListener("click", () => copy(sayThis(items.get(newestId))));
  new MutationObserver(paintStrip).observe(byId("panel-answers"), {
    attributeFilter: ["hidden"],
  });

  qaApi.getQaHistory().then((history) => {
    for (const item of history || []) if (!items.has(item.id)) items.set(item.id, item);
  });
  qaApi.onQaItemAdded((item) => {
    items.set(item.id, { ...item });
    newestId = item.id;
    paintStrip();
  });
  qaApi.onQaAnswerChunk(({ id, chunk }) => {
    const item = items.get(id);
    if (!item) return;
    item.answer = (item.answer || "") + (chunk || "");
    if (id === newestId) paintStrip();
  });
  qaApi.onQaAnswerComplete(({ id, answer }) => {
    const item = items.get(id);
    if (!item) return;
    Object.assign(item, { answer: answer || item.answer, status: "completed" });
    if (id === newestId) paintStrip();
  });
  qaApi.onQaHistoryCleared(() => {
    items.clear();
    newestId = null;
    paintStrip();
  });

  feed.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-live]");
    const item = items.get(button?.closest(".qa-card")?.dataset.id);
    if (!item) return;
    if (button.dataset.live === "copy") copy(sayThis(item));
    if (button.dataset.live === "practice") {
      const result = await api.addPractice({
        question: window.extractQuestionTitle(item.question, item.answer),
        ideal: window.stripModelAttribution(item.answer || ""),
      });
      showFeedback(
        result.success ? "Added to practice (Review tab)" : result.error,
        result.success ? "success" : "error",
      );
    }
  });
}
