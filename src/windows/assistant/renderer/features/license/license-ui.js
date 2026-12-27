// Pass paywall and trial countdown. Only ever visible when the build has the lock enabled.

const MESSAGES = {
  early:
    "Buy a pass, then paste its code here. It is added after any paid time you still have.",
  none: "Connect to the internet and press Check again to start your free trial, or buy a pass and paste its code here.",
  trialOver: "Your free trial has ended. Buy a pass, then paste its code here.",
  freeOver: "Free access has ended. Buy a pass, then paste its code here.",
  expired: "Your pass has ended. Buy a new one, then paste its code here.",
  banned:
    "This device has been blocked. If you think this is a mistake, contact support with the computer ID below.",
  clock:
    "Your computer's date or time looks wrong. Fix it, then reopen InterviewNote.",
  checking: "Checking for updates...",
  offline:
    "InterviewNote could not reach the server. Connect to the internet, then press Check again.",
};

// Reasons where buying or entering a code cannot help.
const NO_PURCHASE = new Set([
  "banned",
  "clock",
  "update_required",
  "checking",
  "offline",
]);

const WARN_MS = 5 * 60 * 1000;
const PASS_WARN_MS = 60 * 60 * 1000; // a paid pass is announced an hour before it ends,
const PASS_LAST_CALL_MS = 10 * 60 * 1000; // and once more shortly before
const TICK_MS = 5000;

// onUnlocked runs on every status that lets the app be used; the first-run popups wait for it.
export function setupLicenseUi({ windowApi, onUnlocked = () => {} }) {
  const overlay = document.getElementById("license-overlay");
  const message = document.getElementById("license-message");
  const getBtn = document.getElementById("license-get-btn");
  const codeInput = document.getElementById("license-code-input");
  const redeemBtn = document.getElementById("license-redeem-btn");
  const refreshBtn = document.getElementById("license-refresh-btn");
  const errorEl = document.getElementById("license-error");
  const badge = document.getElementById("license-badge");
  const titleEl = document.getElementById("license-title");
  const updateBtn = document.getElementById("license-update-btn");
  const banner = document.getElementById("update-banner");
  const bannerText = document.getElementById("update-banner-text");
  const bannerGet = document.getElementById("update-banner-get");
  const bannerClose = document.getElementById("update-banner-close");
  const openBtn = document.getElementById("license-open-btn");
  const closeBtn = document.getElementById("license-close-btn");
  const quitBtn = document.getElementById("license-quit-btn");

  const computerIds = [
    document.getElementById("license-computer-id"),
    document.getElementById("pass-computer-id"),
  ];
  const passTab = document.getElementById("settings-pass-tab");
  const passStatus = document.getElementById("pass-status");
  const passInput = document.getElementById("pass-code-input");
  const passRedeemBtn = document.getElementById("pass-redeem-btn");
  const passBuyBtn = document.getElementById("pass-buy-btn");
  const passResult = document.getElementById("pass-result");
  const passBanner = document.getElementById("pass-banner");
  const passBannerText = document.getElementById("pass-banner-text");

  if (!overlay || !windowApi?.getLicenseStatus) {
    onUnlocked();
    return;
  }

  let timer = null;
  let openedByUser = false; // the box is open although the app is unlocked
  let current = null;
  let bannerDismissed = false;
  let launched = false; // the first real answer since launch (unlocked or paywall) was shown
  let noticeShown = ""; // which "pass ends soon" notice was already given

  function formatDate(ms) {
    return new Date(ms).toLocaleString([], {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    });
  }

  const minutesLeft = (status) =>
    Math.max(1, Math.ceil((status.expiresAt - Date.now()) / 60000));
  const endsSoon = (status) =>
    status.unlocked &&
    !status.trial &&
    !status.free &&
    status.expiresAt - Date.now() <= PASS_WARN_MS;

  const endsSoonText = (status) => {
    const time = new Date(status.expiresAt).toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
    return `Your pass ends at ${time} (in ${minutesLeft(status)} min). The app will lock then.`;
  };

  // At launch the notice is a box, because there is still time to renew before the interview.
  // Later it is only a small bar, so it never covers the screen in the middle of one.
  function renderEndNotice(status) {
    if (!endsSoon(status)) {
      passBanner.classList.add("hidden");
    } else {
      const lastCall = status.expiresAt - Date.now() <= PASS_LAST_CALL_MS;
      const notice = `${status.expiresAt}:${lastCall}`;
      if (notice !== noticeShown) {
        noticeShown = notice;
        if (launched) {
          passBannerText.textContent = `${endsSoonText(status)} Renew now to keep going without a break.`;
          passBanner.classList.remove("hidden");
        } else {
          openedByUser = true;
        }
      }
    }
    launched = true;
  }

  function renderPassTab(status) {
    const free = Boolean(status.free && status.unlocked);
    passTab.classList.toggle("hidden", free);
    // The panel follows the radio, so leave the Pass tab when it disappears while open.
    const passRadio = document.getElementById("settings-radio-pass");
    if (free && passRadio.checked)
      document.getElementById("settings-radio-ai").checked = true;
    const text = !status.unlocked
      ? "No active pass."
      : status.trial
        ? `Free trial: ${minutesLeft(status)} min left.`
        : endsSoon(status)
          ? endsSoonText(status)
          : `Active until ${formatDate(status.expiresAt)}.`;
    if (passStatus.textContent !== text) passStatus.textContent = text;
  }

  function renderBadge(status) {
    if (!badge) return;
    if (status.free) {
      badge.classList.add("hidden");
      return;
    }
    const left = status.expiresAt - Date.now();
    const minutes = minutesLeft(status);
    let text = endsSoon(status)
      ? `Pass ends in ${minutes} min`
      : `Pass until ${formatDate(status.expiresAt)}`;
    if (status.trial) {
      text =
        left <= WARN_MS
          ? `Free trial ends in ${minutes} min - buy a pass to continue`
          : `Free trial: ${minutes} min left`;
    }
    // Only write on change, so screen readers are not told the same thing on every tick.
    if (badge.textContent !== text) badge.textContent = text;
    const warn = status.trial ? left <= WARN_MS : endsSoon(status);
    badge.classList.toggle("warn", warn);
    badge.classList.toggle("ok", !status.trial && !warn);
    badge.classList.remove("hidden");
  }

  function render(status) {
    current = status;
    if (status?.unlocked) onUnlocked();
    const soft = status?.unlocked && status.update && !status.update.force;
    banner?.classList.toggle("hidden", !soft || bannerDismissed);
    if (soft && bannerText)
      bannerText.textContent = `${status.update.title}: ${status.update.message}`;
    if (bannerGet)
      bannerGet.classList.toggle("hidden", !status?.update?.hasLink);
    if (!status?.enforced) {
      overlay.classList.add("hidden");
      badge?.classList.add("hidden");
      openBtn.classList.add("hidden");
      passTab.classList.add("hidden");
      passBanner.classList.add("hidden");
      return;
    }
    // Expiry happens without any event, so keep asking.
    timer ||= setInterval(
      () =>
        windowApi
          .getLicenseStatus()
          .then(render)
          .catch(() => {}),
      TICK_MS,
    );

    const idText = status.computerId ? `Computer ID: ${status.computerId}` : "";
    for (const el of computerIds)
      if (el.textContent !== idText) el.textContent = idText;
    renderPassTab(status);
    openBtn.classList.toggle("hidden", !status.unlocked || status.free);
    closeBtn.classList.toggle("hidden", !status.unlocked);
    if (status.unlocked) {
      renderBadge(status);
      renderEndNotice(status);
      if (!openedByUser) {
        overlay.classList.add("hidden");
        return;
      }
    } else {
      openedByUser = false;
      if (status.reason !== "checking") launched = true;
      badge?.classList.add("hidden");
      passBanner.classList.add("hidden");
    }

    const forced = status.reason === "update_required";
    const soon = endsSoon(status);
    titleEl.textContent = forced
      ? status.update?.title || "Update Required"
      : soon
        ? "Your pass ends soon"
        : "Unlock InterviewNote";
    closeBtn.textContent = soon ? "Continue for now" : "Close";
    updateBtn.classList.toggle("hidden", !(forced && status.update?.hasLink));
    refreshBtn.classList.toggle("hidden", status.reason === "checking");
    message.textContent = forced
      ? status.update?.message ||
        `Version ${status.update?.currentVersion} is no longer supported. Please update to continue.`
      : soon
        ? `${endsSoonText(status)} If you have an interview coming up, please renew first. The new time is added on top, so you lose nothing.`
        : status.unlocked
          ? MESSAGES.early
          : (status.reason === "expired" && status.trial
              ? MESSAGES.trialOver
              : status.reason === "expired" && status.free
                ? MESSAGES.freeOver
                : MESSAGES[status.reason]) || MESSAGES.none;
    const blocked = !status.unlocked && NO_PURCHASE.has(status.reason);
    getBtn.classList.toggle("hidden", blocked);
    codeInput.classList.toggle("hidden", blocked);
    redeemBtn.classList.toggle("hidden", blocked);
    overlay.classList.remove("hidden");
  }

  function showError(text) {
    errorEl.textContent = text || "";
  }

  function openPassBox() {
    openedByUser = true;
    showError("");
    render(current);
    codeInput.focus();
  }
  openBtn.addEventListener("click", openPassBox);
  document.getElementById("pass-banner-renew").addEventListener("click", () => {
    passBanner.classList.add("hidden");
    openPassBox();
  });
  document
    .getElementById("pass-banner-close")
    .addEventListener("click", () => passBanner.classList.add("hidden"));

  closeBtn.addEventListener("click", () => {
    openedByUser = false;
    render(current);
    openBtn.focus();
  });

  quitBtn?.addEventListener("click", () => {
    if (current?.unlocked) {
      openedByUser = false;
      render(current);
      openBtn.focus();
      return;
    }
    windowApi.closeApp?.();
  });

  async function buy(button, show) {
    show("");
    button.disabled = true;
    try {
      const res = await windowApi.startLicenseGate();
      if (!res?.success) show(res?.error || "Could not open the payment page.");
    } finally {
      button.disabled = false;
    }
  }
  const showPassResult = (text) => {
    passResult.textContent = text || "";
  };
  getBtn.addEventListener("click", () => buy(getBtn, showError));
  passBuyBtn.addEventListener("click", () => buy(passBuyBtn, showPassResult));

  // Re-check without restarting: back online, ban lifted, clock fixed or a free day.
  refreshBtn.addEventListener("click", async () => {
    showError("");
    refreshBtn.disabled = true;
    try {
      const status = await windowApi.refreshLicense();
      render(status);
      if (!status?.unlocked && status?.reason === "banned") {
        showError("Still blocked.");
      }
    } finally {
      refreshBtn.disabled = false;
    }
  });

  async function openUpdate() {
    const res = await windowApi.openUpdatePage?.();
    if (!res?.success)
      showError(res?.error || "Could not open the download page.");
  }
  updateBtn.addEventListener("click", openUpdate);
  bannerGet?.addEventListener("click", openUpdate);
  bannerClose?.addEventListener("click", () => {
    bannerDismissed = true;
    banner.classList.add("hidden");
  });

  async function redeem(input, button, show) {
    show("");
    const code = input.value.trim();
    if (!code) {
      show("Paste your pass code first.");
      return;
    }
    button.disabled = true;
    try {
      const res = await windowApi.redeemLicenseCode(code);
      if (res?.success) {
        input.value = "";
        openedByUser = false;
        render(res.status);
        if (res.status?.unlocked)
          showPassResult(
            `Code accepted. Active until ${formatDate(res.status.expiresAt)}.`,
          );
      } else {
        show(res?.error || "That code did not work.");
      }
    } finally {
      button.disabled = false;
    }
  }
  redeemBtn.addEventListener("click", () =>
    redeem(codeInput, redeemBtn, showError),
  );
  passRedeemBtn.addEventListener("click", () =>
    redeem(passInput, passRedeemBtn, showPassResult),
  );
  [
    [codeInput, redeemBtn],
    [passInput, passRedeemBtn],
  ].forEach(([input, button]) => {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") button.click();
    });
  });

  windowApi.onLicenseStatus?.((status) => render(status));
  windowApi
    .getLicenseStatus()
    .then(render)
    .catch(() => {});
}
