// Screenshots tab: every capture until the app closes, also those from before "Clear transcript".
// "In prompt" is the same switch as − / + on the screenshot in the transcript.
export function setupScreenshotGallery({ windowApi, isInPrompt, setInPrompt, onCountChanged, ask, answerNow, showFeedback }) {
  const byId = (id) => document.getElementById(id);
  const panel = byId("panel-screenshots");
  const grid = byId("shots-grid");
  const viewer = byId("shot-viewer");
  const image = byId("shot-image");
  const input = byId("shots-input");
  const summary = byId("shots-summary");
  const tiles = new Map(); // id -> { shot, card, check }
  let openId = null;
  let syncing = null;
  let again = false;

  const timeOf = (shot) =>
    new Date(shot.timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const ids = () => [...tiles.keys()];

  function el(tag, className, text = "") {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function addTile(shot) {
    const name = `Screenshot, ${timeOf(shot)}`;
    const card = el("article", "shot-tile");
    const open = el("button", "shot-open");
    open.type = "button";
    open.setAttribute("aria-label", `View ${name}`);
    open.addEventListener("click", () => view(shot.id));
    const thumb = el("img", "");
    thumb.alt = "";
    open.append(thumb);
    windowApi.getScreenshotImage({ id: shot.id }).then((url) => {
      if (url) thumb.src = url;
    });
    const footer = el("footer", "");
    const label = el("label", "shot-check");
    const check = el("input", "");
    check.type = "checkbox";
    check.setAttribute("aria-label", `${name}: use in prompt`);
    check.addEventListener("change", () => setInPrompt(shot.id, check.checked));
    label.append(check, "In prompt");
    const remove = el("button", "shot-delete", "Delete");
    remove.type = "button";
    remove.setAttribute("aria-label", `Delete ${name}`);
    remove.addEventListener("click", () => removeShot(shot.id));
    footer.append(label, remove);
    card.append(open, el("time", "", timeOf(shot)), footer);
    grid.prepend(card); // newest first
    tiles.set(shot.id, { shot, card, check });
  }

  function dropTile(id) {
    tiles.get(id)?.card.remove();
    tiles.delete(id);
    if (openId === id) closeViewer();
  }

  // Only the marks; runs on every change in the transcript.
  function refresh() {
    let used = 0;
    for (const [id, { card, check }] of tiles) {
      check.checked = isInPrompt(id);
      card.classList.toggle("in-prompt", check.checked);
      if (check.checked) used += 1;
    }
    const total = tiles.size;
    const text = total ? `${total} screenshot${total === 1 ? "" : "s"}, ${used} in the prompt` : "";
    if (summary.textContent !== text) summary.textContent = text;
    byId("shots-empty").hidden = total > 0;
    byId("shots-ask-bar").hidden = !total;
    byId("shots-send").disabled = !used;
    input.placeholder = used
      ? `Ask about ${used === 1 ? "this screenshot" : `these ${used}`}, or just press Ask`
      : "Tick “In prompt” on a screenshot to ask about it";
    if (openId) byId("shot-use").checked = isInPrompt(openId);
  }

  // The main process owns the files, so the list always comes from there.
  async function load() {
    const list = await windowApi.listScreenshots();
    if (!Array.isArray(list)) return;
    const known = new Set(list.map((shot) => shot.id));
    ids().filter((id) => !known.has(id)).forEach(dropTile);
    list.filter((shot) => !tiles.has(shot.id)).forEach(addTile);
    refresh();
  }
  function sync() {
    if (panel.hidden) return Promise.resolve();
    if (syncing) again = true;
    syncing ||= load()
      .catch((error) => console.error("Loading the screenshots failed:", error))
      .finally(() => {
        syncing = null;
        if (again) {
          again = false;
          sync();
        }
      });
    return syncing;
  }

  async function removeShot(id) {
    const result = await windowApi.deleteScreenshot({ id });
    if (!result?.success) {
      showFeedback("Could not delete the screenshot", "error");
      return;
    }
    if (isInPrompt(id)) setInPrompt(id, false);
    dropTile(id);
    onCountChanged(result.count);
    refresh();
    (grid.querySelector("button") || byId("tab-screenshots")).focus();
  }

  // --- One screenshot at full size
  function view(id) {
    const { shot } = tiles.get(id);
    openId = id;
    image.removeAttribute("src");
    image.alt = `Screenshot taken at ${timeOf(shot)}`;
    byId("shot-time").textContent = timeOf(shot);
    viewer.classList.remove("zoomed");
    panel.classList.add("viewing");
    windowApi.getScreenshotImage({ id, full: true }).then((url) => {
      if (openId === id && url) image.src = url;
    });
    const at = ids().indexOf(id);
    byId("shot-newer").disabled = at === tiles.size - 1;
    byId("shot-older").disabled = at === 0;
    refresh();
  }
  function step(delta) {
    const next = ids()[ids().indexOf(openId) + delta];
    if (next) view(next);
  }
  function closeViewer() {
    const id = openId;
    openId = null;
    image.removeAttribute("src");
    panel.classList.remove("viewing");
    tiles.get(id)?.card.querySelector("button").focus();
  }
  byId("shot-back").addEventListener("click", closeViewer);
  byId("shot-newer").addEventListener("click", () => step(1));
  byId("shot-older").addEventListener("click", () => step(-1));
  byId("shot-delete").addEventListener("click", () => removeShot(openId));
  byId("shot-use").addEventListener("change", (event) => setInPrompt(openId, event.target.checked));
  byId("shot-zoom").addEventListener("click", () => viewer.classList.toggle("zoomed"));

  // --- Asking about the ones in the prompt
  function send() {
    if (byId("shots-send").disabled) return;
    const text = input.value.trim();
    input.value = "";
    if (text) ask(text);
    else answerNow();
  }
  byId("shots-send").addEventListener("click", send);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) send();
  });

  new MutationObserver(sync).observe(panel, { attributeFilter: ["hidden"] });
  refresh();
  return { sync, refresh };
}
