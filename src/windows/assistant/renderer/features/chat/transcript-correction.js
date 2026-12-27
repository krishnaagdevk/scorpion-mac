// Fixing what was heard: the words of a line, and who said it. The AI gets the corrected text.

export function setupTranscriptCorrection({ list, messageStore, api, onChanged }) {
  const other = { "voice-mic": "voice-system", "voice-system": "voice-mic" };
  const sourceOf = (type) => (type === "voice-system" ? "system" : "mic");

  async function apply(record, { type = record.type, content = record.content }) {
    const before = { source: sourceOf(record.type), text: record.content };
    record.type = type;
    record.content = content;
    onChanged();
    await api.correctTranscript({ ...before, newSource: sourceOf(type), newText: content });
  }

  function edit(message, record) {
    const body = message.querySelector(".message-content");
    if (message.querySelector(".line-editor")) return;
    const field = document.createElement("textarea");
    field.className = "line-editor";
    field.setAttribute("aria-label", "Correct this line");
    field.value = record.content;
    field.rows = Math.min(6, Math.ceil(record.content.length / 60) + 1);
    body.hidden = true;
    body.after(field);
    api.setWindowFocusable?.(true); // the window takes no keys otherwise
    field.focus();

    let open = true;
    const close = (save) => {
      if (!open) return;
      open = false;
      const text = field.value.trim();
      field.remove();
      api.setWindowFocusable?.(false);
      body.hidden = false;
      if (!save || !text || text === record.content) return;
      // The first child is the "Excluded from AI context" note.
      const note = body.querySelector(".ai-excluded-note");
      body.replaceChildren(...(note ? [note] : []), text);
      apply(record, { content: text });
    };
    field.addEventListener("blur", () => close(true));
    field.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close(false);
      if (event.key !== "Enter" || event.shiftKey) return;
      event.preventDefault();
      close(true);
    });
  }

  list.addEventListener("click", (event) => {
    const button = event.target.closest(".line-edit, .line-swap");
    const message = button?.closest(".chat-message");
    const record = message && messageStore.findById(message.dataset.messageId);
    if (!record || !other[record.type]) return;
    if (button.matches(".line-edit")) return edit(message, record);

    const type = other[record.type];
    message.classList.replace(`${record.type}-message`, `${type}-message`);
    message.querySelector(".message-label").textContent = type === "voice-mic" ? "You" : "Host";
    message.querySelector(".message-icon").textContent = type === "voice-mic" ? "🎤" : "🔊";
    apply(record, { type });
  });
}
