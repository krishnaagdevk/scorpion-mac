// First-run feature tour. Classic script so it also loads under node:test.
(function () {
  "use strict";

  // Short on purpose: one line on what it does, then what to press. The step names are in renderer.html.
  const ONBOARDING_STEPS = [
    {
      title: "Set up live speech",
      body: "Live transcription is free and needs no key.",
      list: [
        "Press Listen in the bar at the top.",
        "Choose who to listen to in the ⋯ menu: Me, Them or both.",
      ],
      shortcutIds: ["toggleTranscription"],
      keys: [],
    },
    {
      title: "Listen and get answers",
      body: "Press Listen in a meeting, lecture or practice interview. Auto Copilot, on by default, answers when it hears a question.",
      list: [
        "Answers tab: the answers. Transcript tab: what was said.",
        "Ask AI answers now, also using the screenshots you kept enabled.",
        "Suggest, in the ⋯ menu, tells you what to say next. It does not read your screen.",
      ],
      shortcutIds: ["askAi", "suggest"],
      keys: [],
    },
    {
      title: "Get an answer from your screen",
      body: "Press Screenshot when a slide, coding problem or document is on screen. The answer comes straight away.",
      list: [
        "It uses the screenshot together with the transcript.",
        "Screen AI, in the ⋯ menu, uses your enabled screenshots alone.",
      ],
      shortcutIds: ["takeScreenshot", "screenAi"],
      keys: [],
    },
    {
      title: "Type a question",
      body: "Open the Transcript tab, type in the box at the bottom and press Enter.",
      list: [
        "Use Screen off: a quick answer from the conversation so far.",
        "Use Screen on: it captures your screen once and answers with it.",
      ],
      shortcutIds: [],
      keys: ["Enter"],
    },
    {
      title: "Several screenshots, one answer",
      body: "For a long question, slide deck or code, capture each part with Screenshot.",
      list: [
        "The Screenshots tab keeps them all until you close the app.",
        "Tick In prompt on the ones the AI should use.",
        "Type a question about them, or just press Ask.",
      ],
      shortcutIds: ["takeScreenshot", "screenAi"],
      keys: [],
    },
    {
      title: "Make the answers yours",
      body: "Open Settings, then Profile. The AI uses what you add there in its answers.",
      list: [
        "Paste your resume and the job description.",
        "Add each project as its own tile.",
        "Save questions you expect, with the answer you want to give.",
      ],
      shortcutIds: [],
      keys: [],
    },
  ];

  function createOnboarding({
    root,
    shortcuts,
    setFocusable,
    inertTargets = [],
    onClose,
  }) {
    const doc = root.ownerDocument;
    const find = (id) => root.querySelector("#" + id);
    const back = find("onb-back");
    const next = find("onb-next");
    const steps = [...root.querySelectorAll("[data-go]")];
    let index = 0;

    function kbd(text) {
      const el = doc.createElement("kbd");
      el.textContent = text;
      return el;
    }

    function render() {
      const step = ONBOARDING_STEPS[index];
      find("onb-progress").textContent =
        "Step " + (index + 1) + " of " + ONBOARDING_STEPS.length;
      find("onb-title").textContent = step.title;
      find("onb-body").textContent = step.body;

      find("onb-list").replaceChildren(
        ...(step.list || []).map((text) => {
          const item = doc.createElement("li");
          item.textContent = text;
          return item;
        }),
      );
      const link = find("onb-link");
      link.hidden = !step.link;
      if (step.link) {
        link.textContent = step.link.label;
        link.href = step.link.url;
      }

      const badges = [];
      step.shortcutIds.forEach((id) => {
        const shortcut = (shortcuts || []).find((item) => item.id === id);
        if (!shortcut) return;
        const badge = doc.createElement("span");
        badge.textContent = shortcut.buttonLabel + " ";
        badge.appendChild(kbd(shortcut.accelerator));
        badges.push(badge);
      });
      step.keys.forEach((key) => badges.push(kbd(key)));
      find("onb-keys").replaceChildren(...badges);

      root.querySelectorAll(".onb-mock [data-step]").forEach((mock) => {
        mock.hidden = mock.dataset.step !== String(index);
      });
      steps.forEach((step) => {
        step.ariaCurrent = step.dataset.go === String(index) ? "step" : null;
      });
      back.disabled = index === 0;
      next.textContent =
        index === ONBOARDING_STEPS.length - 1 ? "Done" : "Next";
    }

    function go(delta) {
      index = Math.min(Math.max(index + delta, 0), ONBOARDING_STEPS.length - 1);
      render();
    }

    // Capture phase + stopPropagation: tauri-bridge.js closes the app on Escape.
    function onKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "ArrowLeft") {
        go(-1);
      } else if (event.key === "ArrowRight") {
        go(1);
      }
    }

    function setInert(value) {
      inertTargets.forEach((target) => {
        if (target) target.inert = value;
      });
    }

    function open() {
      index = 0;
      render();
      root.hidden = false;
      setInert(true);
      doc.addEventListener("keydown", onKeyDown, true);
      Promise.resolve(setFocusable?.(true)).finally(() => next.focus());
    }

    // Skip, Done and Escape all land here, so each counts as seen.
    function close() {
      if (root.hidden) return;
      root.hidden = true;
      setInert(false);
      doc.removeEventListener("keydown", onKeyDown, true);
      setFocusable?.(false);
      onClose?.();
    }

    steps.forEach((step) =>
      step.addEventListener("click", () => go(Number(step.dataset.go) - index)),
    );
    back.addEventListener("click", () => go(-1));
    find("onb-skip").addEventListener("click", close);
    next.addEventListener("click", () =>
      index === ONBOARDING_STEPS.length - 1 ? close() : go(1),
    );

    return { open, close, isOpen: () => !root.hidden };
  }

  const api = { ONBOARDING_STEPS, createOnboarding };
  if (typeof window !== "undefined") window.SidenoteOnboarding = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
