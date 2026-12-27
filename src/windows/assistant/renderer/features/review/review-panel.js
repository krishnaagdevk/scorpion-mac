// The Review tab: how the session went, saved sessions, and practice. Everything is worked out on this
// computer, except the buttons marked "AI".

const byId = (id) => document.getElementById(id);
const REFRESH_MS = 5000;

const minutes = (ms) => {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
};
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const element = (tag, text, className = "") =>
  Object.assign(document.createElement(tag), { textContent: text, className });

export function setupReviewPanel({ api, showFeedback, copyText, formatAnswer, getMicTextSince }) {
  const panel = byId("panel-review");
  const picker = byId("session-picker");
  const output = byId("review-output");
  const outputBody = byId("review-output-body");
  let outputText = "";

  // --- Session report
  function paintReport({ report, qa, transcript }) {
    const fillers = Object.entries(report.fillers)
      .sort((a, b) => b[1] - a[1])
      .map(([word, count]) => `${word} ×${count}`)
      .join(", ");
    const rows = [
      ["Length", minutes(report.durationMs)],
      ["You spoke", report.talkShare === null ? "–" : `${report.talkShare}% of the words`],
      ["Your pace", report.wordsPerMinute ? `${report.wordsPerMinute} words a minute` : "–"],
      ["Longest pause", transcript.length > 1 ? minutes(report.longestPauseMs) : "–"],
      ["Filler words", fillers || (report.myWords ? "none" : "–")],
      ["Questions answered", String(report.questions)],
      ["Average answer time", report.averageAnswerMs ? `${(report.averageAnswerMs / 1000).toFixed(1)} s` : "–"],
    ];
    byId("report-stats").replaceChildren(
      ...rows.map(([name, value]) => {
        const row = document.createElement("div");
        row.append(element("dt", name), element("dd", value));
        return row;
      }),
    );
    byId("report-timeline").replaceChildren(
      ...qa.toSorted((a, b) => a.at - b.at).map((item) => {
        const row = document.createElement("li");
        row.append(
          element("time", clock(item.at)),
          ` ${window.extractQuestionTitle(item.question, item.answer)}`,
        );
        return row;
      }),
    );
    byId("report-transcript").textContent = transcript
      .map((line) => `${clock(line.at)}  ${line.source === "mic" ? "You" : "Them"}: ${line.text}`)
      .join("\n");
    byId("report-empty").hidden = qa.length + transcript.length > 0;
  }

  async function refreshReport() {
    const result = await api.getSession({ id: picker.value });
    if (result.success) paintReport(result.session);
    else showFeedback(result.error, "error");
    byId("session-delete").hidden = !picker.value;
  }
  async function refreshSessions() {
    const chosen = picker.value;
    const { sessions = [] } = await api.listSessions();
    picker.replaceChildren(
      new Option("This session", ""),
      ...sessions.map(
        (s) =>
          new Option(
            `${new Date(s.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}, ${s.questions} questions`,
            s.id,
          ),
      ),
    );
    picker.value = sessions.some((s) => s.id === chosen) ? chosen : "";
  }
  picker.addEventListener("change", refreshReport);
  byId("session-delete").addEventListener("click", async () => {
    await api.deleteSession({ id: picker.value });
    await refreshSessions();
    await refreshReport();
  });

  // --- AI, only when a button is pressed
  function show(text) {
    outputText = text;
    outputBody.innerHTML = formatAnswer(text); // escapes the text first
    output.hidden = false;
    output.scrollIntoView({ block: "nearest" });
  }
  async function askAi(button, payload) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = "Writing…";
    try {
      const result = await api.reviewWithAi(payload);
      if (!result.success) {
        showFeedback(result.error, "error");
        return null;
      }
      return result.text;
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }
  byId("review-ai").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-kind]");
    if (!button) return;
    const text = await askAi(button, { kind: button.dataset.kind, sessionId: picker.value });
    if (text) show(text);
  });
  byId("review-copy").addEventListener("click", async () => {
    try {
      await copyText(outputText);
      showFeedback("Copied", "success");
    } catch (_) {
      showFeedback("Copy failed", "error");
    }
  });
  byId("review-close").addEventListener("click", () => {
    output.hidden = true;
  });

  // --- Practice
  const drill = byId("drill");
  const answer = byId("drill-answer");
  const result = byId("drill-result");
  let cards = [];
  let card = null;
  let askedAt = 0;
  let hints = 0;

  function paintCards(next) {
    if (next?.success === false) return showFeedback(next.error, "error");
    cards = next.cards || [];
    const due = cards.filter((c) => c.due).length;
    byId("practice-due").textContent = `${due} due of ${cards.length}`;
    byId("practice-list").replaceChildren(
      ...cards.map((c) => {
        const row = document.createElement("li");
        const start = element("button", c.question, "practice-question");
        const remove = element("button", "Remove", "settings-like");
        start.type = remove.type = "button";
        start.addEventListener("click", () => open(c));
        remove.setAttribute("aria-label", `Remove: ${c.question}`);
        remove.addEventListener("click", async () => paintCards(await api.deletePractice({ id: c.id })));
        row.append(start, element("span", c.due ? "due" : new Date(c.dueAt).toLocaleDateString()), remove);
        return row;
      }),
    );
  }
  function open(next) {
    card = next;
    hints = 0;
    askedAt = Date.now();
    answer.value = "";
    result.textContent = "";
    byId("drill-question").textContent = card.question;
    byId("drill-ideal").hidden = true;
    drill.hidden = false;
    // Shows the badge, and keeps Auto Copilot from answering for you (renderer.js).
    document.body.classList.add("practising");
    drill.scrollIntoView({ block: "nearest" });
  }
  function close() {
    card = null;
    drill.hidden = true;
    document.body.classList.remove("practising");
  }
  function next() {
    const due = cards.find((c) => c.due && c.id !== card?.id);
    if (due) return open(due);
    close();
    showFeedback("Nothing else is due today", "success");
  }
  byId("practice-start").addEventListener("click", next);
  byId("drill-stop").addEventListener("click", close);
  byId("practice-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const field = byId("practice-new");
    const added = await api.addPractice({ question: field.value });
    if (added.success) field.value = "";
    paintCards(added);
  });

  byId("drill-heard").addEventListener("click", () => {
    const heard = getMicTextSince(askedAt);
    if (heard) answer.value = heard;
    else showFeedback("Nothing heard from your microphone since this question", "error");
  });

  function showIdeal() {
    byId("drill-ideal-body").innerHTML = formatAnswer(card.ideal);
    byId("drill-ideal").hidden = false;
  }
  // Each press gives away a little more.
  byId("drill-hint").addEventListener("click", async () => {
    if (!card.ideal) {
      result.textContent = "Hints come from the ideal answer. Write one with the AI button first.";
      return;
    }
    hints += 1;
    const { missed = [] } = await api.comparePractice({ answer: answer.value, ideal: card.ideal });
    if (hints === 1) result.textContent = `Think about: ${missed.slice(0, 3).join(", ") || "you have the main points"}`;
    else if (hints === 2) result.textContent = `Also mention: ${missed.slice(0, 8).join(", ") || "you have the main points"}`;
    else showIdeal();
  });
  byId("drill-check").addEventListener("click", async () => {
    if (!answer.value.trim()) {
      result.textContent = "Write your answer first, or press \"Use what I said\".";
      return;
    }
    if (!card.ideal) {
      result.textContent = "There is no ideal answer to compare with yet.";
      return;
    }
    const check = await api.comparePractice({ answer: answer.value, ideal: card.ideal });
    result.textContent =
      `You used ${check.percent}% of the key words.` +
      (check.missed.length ? ` Not mentioned: ${check.missed.slice(0, 10).join(", ")}.` : "");
    showIdeal();
  });
  drill.addEventListener("click", async (event) => {
    const button = event.target.closest("button");
    const current = card;
    if (button?.dataset.grade) {
      paintCards(await api.gradePractice({ id: current.id, grade: button.dataset.grade }));
      next();
    }
    if (!button?.dataset.practiceKind) return;
    const kind = button.dataset.practiceKind;
    const text = await askAi(button, { kind, cardId: current.id, answer: answer.value });
    if (!text) return;
    if (kind === "score") return show(text);
    paintCards(await api.listPractice());
    if (card?.id !== current.id) return; // moved on while it was being written
    card.ideal = text;
    showIdeal();
  });

  // --- Fresh numbers when the tab opens, and while it stays open
  async function opened() {
    if (panel.hidden) return;
    await refreshSessions();
    await refreshReport();
    paintCards(await api.listPractice());
  }
  new MutationObserver(opened).observe(panel, { attributeFilter: ["hidden"] });
  setInterval(() => {
    if (!panel.hidden && !picker.value && !document.hidden) refreshReport();
  }, REFRESH_MS);
}
