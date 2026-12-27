// The one window: a bar on top, a panel below it. Handles the tabs, the ⋯ menu and folding the
// panel away. The main process owns whether the panel is open (new questions reopen it).

const EDGE = 6; // .glass-container padding
const byId = (id) => document.getElementById(id);
const isShown = (el) => !el.hidden && !el.classList.contains("hidden");

// Display scaling can report a size a pixel off the one that was set. Taking that over would make
// the window grow a little on every fold.
const sameSize = (a, b) =>
  Math.abs(a.width - b.width) <= 2 && Math.abs(a.height - b.height) <= 2;

export function setupPanel({ windowApi, qaApi }) {
  const app = byId("app");
  const bar = byId("control-bar");
  const foldBtn = byId("qa-window-pill");
  const moreBtn = byId("more-btn");
  const menu = byId("more-menu");

  // --- Tabs
  const names = ["answers", "transcript", "screenshots", "review"];
  const tabs = names.map((name) => byId(`tab-${name}`));
  const panels = names.map((name) => byId(`panel-${name}`));
  function selectTab(index) {
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => selectTab(i));
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const step = event.key === "ArrowRight" ? 1 : tabs.length - 1;
      const next = (i + step) % tabs.length;
      selectTab(next);
      tabs[next].focus();
    });
  });

  // --- ⋯ menu
  function setMenu(open) {
    menu.hidden = !open;
    moreBtn.setAttribute("aria-expanded", String(open));
  }
  moreBtn.addEventListener("click", () => setMenu(menu.hidden));
  menu.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    // Switches stay open so several can be set in one go.
    const isSwitch = button?.matches(
      ".source-toggle, #auto-copilot-pill, #oa-mode-pill, #theme-toggle-btn, #pin-btn, #incognito-pill",
    );
    if (button && !isSwitch) setMenu(false);
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.target.closest("#more-menu, #more-btn")) setMenu(false);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || menu.hidden) return;
      event.preventDefault();
      event.stopPropagation(); // Escape elsewhere closes the app (tauri-bridge.js)
      setMenu(false);
      moreBtn.focus();
    },
    true,
  );

  byId("panel-close-btn").addEventListener("click", () =>
    byId("close-app-btn").click(),
  );

  // --- Folding
  let open = true;
  let fullSize = null;
  let foldShift = 0; // how far the left edge moved in when folding
  let queue = Promise.resolve();

  async function fitWindow() {
    const bounds = await windowApi.getWindowBounds();
    if (!bounds || bounds.error) return;
    const folded = app.classList.contains("hud-collapsed");
    if (!open) {
      if (!folded) {
        if (bounds.height > 200 && !sameSize(bounds, fullSize || {}))
          fullSize = { width: bounds.width, height: bounds.height };
        app.classList.add("hud-collapsed");
      }
      const rect = bar.getBoundingClientRect();
      const width = Math.ceil(rect.width) + EDGE * 2;
      const height = Math.ceil(rect.height) + EDGE * 2;
      if (sameSize(bounds, { width, height })) return;
      const shift = Math.round(rect.left - EDGE);
      if (!folded) foldShift = shift;
      await windowApi.setWindowBounds({
        x: bounds.x + shift,
        y: bounds.y,
        width,
        height,
      });
    } else if (folded) {
      const { width, height } = fullSize || {
        width: Math.max(520, Math.round(screen.availWidth * 0.75)),
        height: Math.max(360, Math.round(screen.availHeight * 0.72)),
      };
      await windowApi.setWindowBounds({
        x: bounds.x - foldShift,
        y: bounds.y,
        width,
        height,
      });
      app.classList.remove("hud-collapsed");
    }
  }
  const requestFit = () => {
    queue = queue
      .then(fitWindow)
      .catch((error) => console.error("Fitting the window failed:", error));
  };

  function setOpen(next) {
    open = next;
    foldBtn.setAttribute("aria-expanded", String(open));
    if (!open) setMenu(false);
    requestFit();
  }
  windowApi.onQaWindowStatus((status) => setOpen(Boolean(status?.isOpen)));
  windowApi.getQaWindowStatus().then((status) => {
    if (status?.isOpen === false) setOpen(false); // the page was reloaded while folded
  });
  foldBtn.addEventListener("click", () => {
    unfoldedFor = null;
    windowApi.toggleQaWindow();
  });
  // The bar's own width changes (timer past 100 minutes, Listen / Pause).
  new ResizeObserver(() => {
    if (!open) requestFit();
  }).observe(bar);

  // --- Menu, settings, paywall, checks... need more room than the bar: unfold for them, and fold
  // again once they are gone. Folding by hand still works while one is open.
  const layers = [
    "more-menu",
    "settings-panel",
    "close-confirmation-dialog",
    "system-checks-modal",
    "license-overlay",
    "onboarding",
  ].map(byId);
  let shown = new Set(layers.filter(isShown));
  let unfoldedFor = null; // layers that were already there when it unfolded by itself
  let foldTimer = null;
  const observer = new MutationObserver(() => {
    const now = new Set(layers.filter(isShown));
    const isNew = [...now].some((layer) => !shown.has(layer));
    if (isNew && !open) {
      unfoldedFor = shown;
      windowApi.toggleQaWindow(true);
    }
    shown = now;
    clearTimeout(foldTimer);
    // A moment's wait: "Settings" closes the menu just before the settings open.
    foldTimer = setTimeout(() => {
      if (!unfoldedFor || [...shown].some((layer) => !unfoldedFor.has(layer)))
        return;
      unfoldedFor = null;
      windowApi.toggleQaWindow(false);
    }, 400);
  });
  layers.forEach((layer) =>
    observer.observe(layer, { attributeFilter: ["class", "hidden"] }),
  );

  qaApi?.onQaItemAdded(() => {
    unfoldedFor = null; // the answer is what the panel is open for now
    // Someone typing in the transcript, or practising, stays there: the "now" strip shows the answer.
    if (
      !document.activeElement?.closest?.("#chat-composer") &&
      !document.body.classList.contains("practising")
    )
      selectTab(0);
  });
}
