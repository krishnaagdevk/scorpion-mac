// Settings that apply at once (no Save button): speech, privacy, shortcuts, backup.
// Fields say which setting they are with data-pref.

const byId = (id) => document.getElementById(id);
const KEY_NAMES = {
  ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down", Space: "Space",
  Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown",
  Insert: "Insert", Delete: "Delete", Tab: "Tab",
};

// event.code, because Alt and Shift change event.key ("!" for 1).
export function acceleratorFrom(event) {
  const key =
    /^(?:Key|Digit)(.)$/.exec(event.code)?.[1] ||
    (/^F\d+$/.test(event.code) ? event.code : KEY_NAMES[event.code]);
  if (!key) return null;
  return [
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
    event.metaKey && "Super",
    key,
  ].filter(Boolean).join("+");
}

export function setupPreferences({ api, onShortcuts, showFeedback }) {
  const fields = [...document.querySelectorAll("[data-pref]")];
  const incognitoPill = byId("incognito-pill");
  const badge = byId("mode-badge");
  let state = null;

  function paintBadge() {
    badge.textContent = [
      document.body.classList.contains("practising") && "Practice mode",
      state?.incognito && "Incognito",
      state?.preferences.localOnly && "Local only",
    ].filter(Boolean).join(" · ");
  }
  new MutationObserver(paintBadge).observe(document.body, { attributeFilter: ["class"] });

  function apply(next) {
    if (!next?.success) return showFeedback(next?.error || "Could not save this setting", "error");
    state = next;
    for (const field of fields) {
      const value = next.preferences[field.dataset.pref];
      if (field.type === "checkbox") field.checked = value;
      else if (field !== document.activeElement || field.tagName === "SELECT") field.value = String(value);
    }
    incognitoPill.setAttribute("aria-pressed", String(next.incognito));
    paintBadge();
  }

  const save = async (key, value) => apply(await api.setPreferences({ [key]: value }));
  for (const field of fields) {
    field.addEventListener("change", () =>
      save(
        field.dataset.pref,
        field.type === "checkbox"
          ? field.checked
          : "number" in field.dataset
            ? Number(field.value)
            : field.value,
      ),
    );
  }
  incognitoPill.addEventListener("click", async () =>
    apply(await api.setIncognito({ enabled: !state?.incognito })),
  );

  // --- What was sent where
  byId("sent-log").addEventListener("toggle", async (event) => {
    if (!event.target.open) return;
    const { entries = [] } = await api.getSentLog();
    byId("sent-log-rows").replaceChildren(
      ...entries.map((entry) => {
        const row = document.createElement("tr");
        const size =
          entry.kind === "Speech"
            ? "live audio"
            : `${entry.chars.toLocaleString()} characters${entry.images ? `, ${entry.images} image(s)` : ""}`;
        const to = [entry.to, entry.model].filter(Boolean).join(" / ");
        for (const text of [
          new Date(entry.at).toLocaleTimeString(),
          entry.local ? `${to} (this computer or network)` : to,
          size,
        ]) {
          row.insertCell().textContent = text;
        }
        return row;
      }),
    );
    byId("sent-log-empty").hidden = entries.length > 0;
  });

  // --- Erase everything: the second press within 5 seconds does it
  const wipe = byId("wipe-all-btn");
  const wipeLabel = wipe.textContent;
  let armed = null;
  wipe.addEventListener("click", async () => {
    if (!armed) {
      wipe.textContent = "Press again to erase for good";
      armed = setTimeout(() => {
        armed = null;
        wipe.textContent = wipeLabel;
      }, 5000);
      return;
    }
    clearTimeout(armed);
    armed = null;
    wipe.textContent = wipeLabel;
    const result = await api.wipeAllData();
    if (!result.success) return showFeedback(result.error, "error");
    location.reload(); // also drops what only this page has: the transcript and typed answers
  });

  // --- Backup
  byId("export-settings-btn").addEventListener("click", async () => {
    const result = await api.exportSettings();
    if (result.canceled) return;
    showFeedback(result.success ? "Settings exported, without keys" : result.error, result.success ? "success" : "error");
  });
  byId("import-settings-btn").addEventListener("click", async () => {
    const result = await api.importSettings();
    if (result.canceled) return;
    if (!result.success) return showFeedback(result.error, "error");
    location.reload(); // every field and switch reads its value again
  });

  // --- Shortcuts: press the button, then the new keys
  const list = byId("settings-shortcuts-list");
  const note = byId("shortcut-note");
  let capturing = null;
  function stopCapture() {
    if (!capturing) return;
    capturing.button.textContent = capturing.label;
    capturing.button.removeAttribute("aria-pressed");
    capturing = null;
    api.setWindowFocusable?.(false);
    api.pauseShortcuts({ paused: false });
  }
  async function setKeys(id, accelerator) {
    stopCapture();
    const result = await api.setShortcut({ id, accelerator });
    note.textContent = result.success ? "Shortcut saved." : result.error;
    if (result.success) onShortcuts(result);
  }
  list.addEventListener("click", (event) => {
    const reset = event.target.closest(".settings-shortcut-reset");
    if (reset) return setKeys(reset.dataset.id, "");
    const button = event.target.closest(".settings-shortcut-key");
    if (!button) return;
    const again = capturing?.button === button;
    stopCapture();
    if (again) return;
    capturing = { button, label: button.textContent };
    button.textContent = "Press keys…";
    button.setAttribute("aria-pressed", "true");
    note.textContent = "Press the new keys, with Alt or Ctrl. Escape cancels.";
    api.setWindowFocusable?.(true); // the window takes no keys otherwise
    button.focus();
    api.pauseShortcuts({ paused: true });
  });
  list.addEventListener("focusout", (event) => {
    if (event.target === capturing?.button) stopCapture();
  });
  window.addEventListener("blur", stopCapture);
  document.addEventListener(
    "keydown",
    (event) => {
      if (!capturing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        note.textContent = "";
        return stopCapture();
      }
      const keys = acceleratorFrom(event);
      if (keys) setKeys(capturing.button.dataset.id, keys);
    },
    true,
  );

  return {
    async load() {
      const next = await api.getPreferences();
      if (next?.success) {
        byId("setting-stt-language").replaceChildren(
          ...Object.entries(next.languages).map(([code, name]) => new Option(name, code)),
        );
      }
      apply(next);
    },
  };
}
