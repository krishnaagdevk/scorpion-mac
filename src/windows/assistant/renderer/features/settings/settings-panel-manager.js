import { createEntryTiles } from "./entry-tiles.js";

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function createSettingsPanelManager({
  settingsPanel,
  settingAiProvider,
  geminiSettingsGroup,
  ollamaSettingsGroup,
  antigravitySettingsGroup,
  settingAntigravityModel,
  refreshAntigravityModelsBtn,
  opencodeSettingsGroup,
  settingOpencodeModel,
  syncOpencodeModelsBtn,
  opencodeFreeOnlyToggle,
  opencodeSetupStatus,
  cliAgentSettingsGroup,
  settingCliAgentType,
  settingCliAgentCmd,
  cliAgentCustomGroup,
  settingGeminiKey,
  toggleGeminiKeyVisibilityBtn,
  settingGeminiModel,
  openaiCompatibleSettingsGroup,
  settingOpenAiCompatBaseUrl,
  settingOpenAiCompatKey,
  toggleOpenAiCompatKeyVisibilityBtn,
  settingOpenAiCompatModel,
  aiProviderOrderList,
  settingProgrammingLanguage,
  settingOllamaBaseUrl,
  settingOllamaModel,
  settingOllamaModelSelect,
  fetchOllamaModelsBtn,
  settingWindowOpacity,
  settingWindowOpacityValue,
  settingCandidateResume,
  settingJobDescription,
  settingCompanyInfo,
  settingProjectDetails,
  settingWipeHistoryOnExit,
  applySettingsShortcutConfig,
  showFeedback,
  onSettingsSaved,
}) {
  // --- Unsaved changes: closing never throws away text that was typed or pasted.
  const dirtyText = document.getElementById("settings-dirty-text");
  const discardBtn = document.getElementById("discard-settings-btn");
  let dirty = false;

  function setDirty(next) {
    dirty = next;
    if (dirtyText) dirtyText.textContent = next ? "Unsaved changes" : "";
    discardBtn?.classList.toggle("hidden", !next);
  }

  // --- Profile: how much text each section holds, and how much of it the AI reads.
  const amount = (n) => n.toLocaleString("en-US");

  function updateProfileCounts() {
    settingsPanel
      ?.querySelectorAll("[data-count-for], [data-short-count-for]")
      .forEach((label) => {
        const { countFor, shortCountFor } = label.dataset;
        const field = document.getElementById(countFor || shortCountFor);
        const text = field.value.trim();
        const list = entryLists[field.id];
        const plural = (n, noun) => `${amount(n)} ${noun}${n === 1 ? "" : "s"}`;
        const count = text.length;
        let size = plural(count, "character");
        if (list) {
          const entries = plural(list.tiles.count(), list.noun);
          size = shortCountFor || list.noun === "question" ? entries : `${entries}, ${size}`;
        }
        if (shortCountFor) {
          label.textContent = text ? size : "Empty";
          return;
        }
        if (list && (!text || list.noun === "question")) {
          label.textContent = text ? size : "";
          return;
        }
        // Longer text is narrowed per question: profile-excerpt.js.
        const { aiLimit, quickLimit } = field.dataset;
        label.textContent = !count
          ? "Nothing here yet."
          : count <= Number(quickLimit)
            ? `${size}. The AI always reads all of it.`
            : count <= Number(aiLimit)
              ? `${size}. Ask AI reads all of it; quick answers read the start and the parts that fit the question.`
              : `${size}. For speed, the AI reads the start and the parts that fit each question.`;
      });
  }

  function normalizeWindowOpacityLevel(value) {
    const parsedValue = Number.parseInt(String(value ?? ""), 10);

    if (!Number.isFinite(parsedValue)) {
      return 10;
    }

    return clamp(parsedValue, 1, 10);
  }

  function updateWindowOpacityValueLabel(value) {
    if (!settingWindowOpacityValue) {
      return;
    }

    const opacityLevel = normalizeWindowOpacityLevel(value);
    settingWindowOpacityValue.textContent = `${opacityLevel}/10`;
  }

  function setApiKeyFieldVisibility(
    inputElement,
    toggleButton,
    providerName,
    visible,
  ) {
    if (!inputElement || !toggleButton) {
      return;
    }

    const shouldShow = Boolean(visible);
    inputElement.type = shouldShow ? "text" : "password";
    toggleButton.textContent = shouldShow ? "Hide" : "Show";
    toggleButton.setAttribute("aria-pressed", shouldShow ? "true" : "false");
    toggleButton.setAttribute(
      "aria-label",
      `${shouldShow ? "Hide" : "Show"} ${providerName} API key`,
    );
  }

  function bindApiKeyVisibilityToggle(
    inputElement,
    toggleButton,
    providerName,
  ) {
    if (!inputElement || !toggleButton) {
      return;
    }

    setApiKeyFieldVisibility(inputElement, toggleButton, providerName, false);
    toggleButton.addEventListener("click", () => {
      const nextVisible = inputElement.type !== "text";
      setApiKeyFieldVisibility(
        inputElement,
        toggleButton,
        providerName,
        nextVisible,
      );
    });
  }

  let cachedOpenCodeEntries = [];
  let selectedOpenCodeModel = "";
  let currentProviderOrder = [
    "antigravity",
    "openai-compatible",
    "gemini",
    "opencode",
    "ollama",
    "codex",
    "claude-code",
  ];

  const PROVIDER_DISPLAY_NAMES = {
    antigravity: "Antigravity (agy CLI)",
    "openai-compatible": "OpenAI-Compatible (Groq / Custom)",
    gemini: "Gemini (API Key)",
    opencode: "OpenCode (Free CLI)",
    ollama: "Ollama (Local)",
    codex: "OpenAI Codex CLI",
    "claude-code": "Claude Code CLI",
  };

  function renderProviderOrderList() {
    if (!aiProviderOrderList) {
      return;
    }
    const activeProvider = settingAiProvider ? settingAiProvider.value : "";
    aiProviderOrderList.innerHTML = "";

    currentProviderOrder.forEach((providerId, index) => {
      const row = document.createElement("div");
      row.className = `provider-order-item${providerId === activeProvider ? " is-active" : ""}`;
      row.draggable = true;
      row.dataset.provider = providerId;
      row.dataset.index = String(index);

      const left = document.createElement("div");
      left.className = "provider-order-left";

      const grip = document.createElement("span");
      grip.className = "provider-order-grip";
      grip.textContent = "⋮⋮";

      const rank = document.createElement("span");
      rank.className = "provider-order-rank";
      rank.textContent = `#${index + 1}`;

      const name = document.createElement("span");
      name.className = "provider-order-name";
      name.textContent = PROVIDER_DISPLAY_NAMES[providerId] || providerId;

      left.appendChild(grip);
      left.appendChild(rank);
      left.appendChild(name);

      if (providerId === activeProvider) {
        const badge = document.createElement("span");
        badge.className = "provider-order-badge";
        badge.textContent = "Active";
        left.appendChild(badge);
      }

      const actions = document.createElement("div");
      actions.className = "provider-order-actions";

      if (providerId !== activeProvider) {
        const useBtn = document.createElement("button");
        useBtn.type = "button";
        useBtn.className = "provider-order-btn";
        useBtn.textContent = "Use";
        useBtn.title = "Set as active AI provider";
        useBtn.addEventListener("click", () => {
          if (settingAiProvider) {
            settingAiProvider.value = providerId;
            settingAiProvider.dispatchEvent(new Event("change"));
          }
        });
        actions.appendChild(useBtn);
      }

      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.className = "provider-order-btn";
      upBtn.textContent = "↑";
      upBtn.title = "Move up";
      upBtn.setAttribute("aria-label", `Move ${name.textContent} up`);
      upBtn.disabled = index === 0;
      upBtn.addEventListener("click", () => {
        if (index > 0) {
          const next = [...currentProviderOrder];
          [next[index - 1], next[index]] = [next[index], next[index - 1]];
          currentProviderOrder = next;
          setDirty(true);
          renderProviderOrderList();
        }
      });

      const downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.className = "provider-order-btn";
      downBtn.textContent = "↓";
      downBtn.title = "Move down";
      downBtn.setAttribute("aria-label", `Move ${name.textContent} down`);
      downBtn.disabled = index === currentProviderOrder.length - 1;
      downBtn.addEventListener("click", () => {
        if (index < currentProviderOrder.length - 1) {
          const next = [...currentProviderOrder];
          [next[index], next[index + 1]] = [next[index + 1], next[index]];
          currentProviderOrder = next;
          setDirty(true);
          renderProviderOrderList();
        }
      });

      actions.appendChild(upBtn);
      actions.appendChild(downBtn);
      row.appendChild(left);
      row.appendChild(actions);

      row.addEventListener("dragstart", (e) => {
        e.dataTransfer?.setData("text/plain", String(index));
      });
      row.addEventListener("dragover", (e) => {
        e.preventDefault();
        row.classList.add("is-drag-over");
      });
      row.addEventListener("dragleave", () => {
        row.classList.remove("is-drag-over");
      });
      row.addEventListener("drop", (e) => {
        e.preventDefault();
        row.classList.remove("is-drag-over");
        const fromIndex = Number.parseInt(
          e.dataTransfer?.getData("text/plain") || "",
          10,
        );
        if (!Number.isFinite(fromIndex) || fromIndex === index) return;
        const next = [...currentProviderOrder];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(index, 0, moved);
        currentProviderOrder = next;
        setDirty(true);
        renderProviderOrderList();
      });

      aiProviderOrderList.appendChild(row);
    });
  }

  function updateProviderVisibility(provider) {
    const isGemini = provider === "gemini";
    const isOpenAiCompat = provider === "openai-compatible";
    const isOllama = provider === "ollama";
    const isAntigravity = provider === "antigravity";
    const isOpenCode = provider === "opencode";
    const isCliAgent = provider === "codex" || provider === "claude-code";

    if (geminiSettingsGroup) {
      geminiSettingsGroup.classList.toggle("hidden", !isGemini);
    }
    if (openaiCompatibleSettingsGroup) {
      openaiCompatibleSettingsGroup.classList.toggle("hidden", !isOpenAiCompat);
    }
    if (ollamaSettingsGroup) {
      ollamaSettingsGroup.classList.toggle("hidden", !isOllama);
    }
    if (antigravitySettingsGroup) {
      antigravitySettingsGroup.classList.toggle("hidden", !isAntigravity);
    }
    if (opencodeSettingsGroup) {
      opencodeSettingsGroup.classList.toggle("hidden", !isOpenCode);
    }
    if (cliAgentSettingsGroup) {
      cliAgentSettingsGroup.classList.toggle("hidden", !isCliAgent);
    }
  }

  function updateOpenCodeStatus(status) {
    if (!opencodeSetupStatus || !status) {
      return;
    }
    const stage = String(status.stage || "");
    const message = String(status.message || "").trim();
    if (message) {
      opencodeSetupStatus.textContent = message;
    }
    if (stage === "error") {
      opencodeSetupStatus.style.color = "#f87171";
    } else if (stage === "ready") {
      opencodeSetupStatus.style.color = "#48bb78";
    } else {
      opencodeSetupStatus.style.color = "#60a5fa";
    }
  }

  function bindProviderToggle() {
    if (!settingAiProvider) {
      return;
    }

    settingAiProvider.addEventListener("change", () => {
      const nextProvider = settingAiProvider.value;
      setDirty(true);
      updateProviderVisibility(nextProvider);
      renderProviderOrderList();
      if (
        nextProvider === "antigravity" &&
        settingAntigravityModel &&
        settingAntigravityModel.options.length === 0
      ) {
        refreshAntigravityModels();
      } else if (
        nextProvider === "opencode" &&
        cachedOpenCodeEntries.length === 0
      ) {
        syncOpenCodeModels();
      }
    });
  }

  // Saved secrets are never sent to the renderer; show a hint and keep the field empty.
  function applySecretField(input, hint) {
    if (!input) return;
    if (!input.dataset.emptyPlaceholder) {
      input.dataset.emptyPlaceholder = input.placeholder;
    }
    input.value = "";
    input.placeholder = hint
      ? `Saved (${hint}) - blank keeps it, type DELETE to remove`
      : input.dataset.emptyPlaceholder;
  }

  async function fetchOllamaModels() {
    if (!settingOllamaBaseUrl || !settingOllamaModelSelect) {
      return;
    }

    const baseUrl =
      settingOllamaBaseUrl.value.trim() || "http://localhost:11434";

    try {
      if (fetchOllamaModelsBtn) {
        fetchOllamaModelsBtn.textContent = "...";
        fetchOllamaModelsBtn.disabled = true;
      }

      const result = await window.electronAPI.fetchOllamaModels(baseUrl);
      if (!result?.success) {
        throw new Error(result?.error || "Could not reach Ollama");
      }

      const models = result.models;

      if (models.length === 0) {
        showFeedback?.(
          "No models found. Pull a model first with: ollama pull <model>",
          "error",
        );
        return;
      }

      settingOllamaModelSelect.innerHTML = "";
      models.forEach((model) => {
        const option = document.createElement("option");
        option.value = model.name;
        option.textContent = model.name;
        settingOllamaModelSelect.appendChild(option);
      });

      // Pre-select current model if it's in the list
      const currentModel = settingOllamaModel
        ? settingOllamaModel.value.trim()
        : "";
      const modelNames = models.map((m) => m.name);
      if (currentModel && modelNames.includes(currentModel)) {
        settingOllamaModelSelect.value = currentModel;
      }

      settingOllamaModelSelect.classList.remove("hidden");

      // When user picks from dropdown, update the text input
      settingOllamaModelSelect.addEventListener(
        "change",
        () => {
          if (settingOllamaModel) {
            settingOllamaModel.value = settingOllamaModelSelect.value;
          }
        },
        { once: false },
      );

      showFeedback?.(
        `Found ${models.length} model(s). Select one from the dropdown.`,
        "success",
      );
    } catch (error) {
      console.error("Failed to fetch Ollama models:", error);
      showFeedback?.(
        `Could not reach Ollama at ${baseUrl}. Is it running?`,
        "error",
      );
    } finally {
      if (fetchOllamaModelsBtn) {
        fetchOllamaModelsBtn.textContent = "Fetch";
        fetchOllamaModelsBtn.disabled = false;
      }
    }
  }

  function bindFetchOllamaModels() {
    if (!fetchOllamaModelsBtn) {
      return;
    }

    fetchOllamaModelsBtn.addEventListener("click", () => {
      fetchOllamaModels();
    });
  }

  function populateGeminiModelOptions(models, selectedModel) {
    if (!settingGeminiModel) {
      return;
    }

    settingGeminiModel.innerHTML = "";

    const configuredModels = Array.isArray(models) ? models : [];
    if (configuredModels.length === 0) {
      throw new Error("Gemini models are not configured.");
    }

    configuredModels.forEach((modelName) => {
      const option = document.createElement("option");
      option.value = modelName;
      option.textContent = modelName;
      settingGeminiModel.appendChild(option);
    });

    settingGeminiModel.value = configuredModels.includes(selectedModel)
      ? selectedModel
      : configuredModels[0];
  }

  // Result of the check made at launch: answer time, "limit reached" or "not answering".
  let modelStatus = {};
  const withStatus = (label, provider, id) => {
    const status = modelStatus[`${provider}:${id}`];
    return status ? `${label} - ${status}` : label;
  };

  function populateAntigravityModelOptions(modelsOrEntries, selectedModel) {
    if (!settingAntigravityModel) {
      return;
    }

    settingAntigravityModel.innerHTML = "";
    const items = Array.isArray(modelsOrEntries) ? modelsOrEntries : [];
    if (items.length === 0) {
      const placeholder = document.createElement("option");
      placeholder.value = selectedModel || "";
      placeholder.textContent =
        selectedModel || "No models discovered (click Refresh)";
      settingAntigravityModel.appendChild(placeholder);
      return;
    }

    const ids = [];
    items.forEach((entry) => {
      const id =
        typeof entry === "string" ? entry : String(entry?.id || "").trim();
      const label =
        typeof entry === "string" ? entry : String(entry?.name || id).trim();
      if (!id) return;
      ids.push(id);
      const option = document.createElement("option");
      option.value = id;
      option.textContent = withStatus(label, "antigravity", id);
      settingAntigravityModel.appendChild(option);
    });

    if (ids.length > 0) {
      settingAntigravityModel.value = ids.includes(selectedModel)
        ? selectedModel
        : ids[0];
    }
  }

  function populateOpenCodeModelOptions(entries, selectedModel) {
    if (!settingOpencodeModel) {
      return;
    }

    const list = Array.isArray(entries) ? entries : [];
    cachedOpenCodeEntries = list;
    if (selectedModel) {
      selectedOpenCodeModel = selectedModel;
    }

    settingOpencodeModel.innerHTML = "";
    const freeOnly = Boolean(opencodeFreeOnlyToggle?.checked);
    const freeEntries = list.filter((e) => e.isFree);
    const visible = freeOnly && freeEntries.length > 0 ? freeEntries : list;

    if (visible.length === 0) {
      const placeholder = document.createElement("option");
      placeholder.value = selectedOpenCodeModel || "";
      placeholder.textContent =
        selectedOpenCodeModel || "Syncing OpenCode models...";
      settingOpencodeModel.appendChild(placeholder);
      return;
    }

    const ids = [];
    visible.forEach((entry) => {
      const id = String(entry?.id || "").trim();
      if (!id) return;
      ids.push(id);
      const option = document.createElement("option");
      option.value = id;
      const baseLabel = String(entry?.name || id).trim();
      option.textContent = withStatus(
        entry?.isFree ? `${baseLabel} [Free]` : baseLabel,
        "opencode",
        id,
      );
      settingOpencodeModel.appendChild(option);
    });

    if (ids.length > 0) {
      settingOpencodeModel.value = ids.includes(selectedOpenCodeModel)
        ? selectedOpenCodeModel
        : ids[0];
    }
  }

  async function refreshAntigravityModels() {
    if (!window.electronAPI?.refreshAntigravityModels) {
      return;
    }
    try {
      if (refreshAntigravityModelsBtn) {
        refreshAntigravityModelsBtn.textContent = "...";
        refreshAntigravityModelsBtn.disabled = true;
      }
      const res = await window.electronAPI.refreshAntigravityModels();
      if (res?.success) {
        const entries =
          res.entries && res.entries.length > 0 ? res.entries : res.models;
        populateAntigravityModelOptions(
          entries,
          settingAntigravityModel?.value || res.activeModel || res.defaultModel,
        );
        if (res.models?.length > 0) {
          showFeedback?.(
            `Discovered ${res.models.length} Antigravity model(s).`,
            "success",
          );
        } else {
          showFeedback?.(
            "No Antigravity models found. Is agy CLI signed in?",
            "error",
          );
        }
      }
    } catch (error) {
      console.error("Failed to refresh Antigravity models:", error);
    } finally {
      if (refreshAntigravityModelsBtn) {
        refreshAntigravityModelsBtn.textContent = "Refresh";
        refreshAntigravityModelsBtn.disabled = false;
      }
    }
  }

  // Shows whether the agy CLI exists and offers a one-click install when it does not.
  async function refreshCliStatus() {
    const statusEl = document.getElementById("antigravity-install-status");
    const installBtn = document.getElementById("install-antigravity-cli");
    if (!statusEl || !installBtn || !window.electronAPI?.getCliStatus) {
      return;
    }
    const status = await window.electronAPI.getCliStatus();
    const installed = Boolean(status?.antigravity);
    const signedIn = installed && Boolean(status?.antigravitySignedIn);
    statusEl.textContent = signedIn
      ? "Connected to Antigravity CLI (agy) on this machine. Runs in the background with no API key."
      : installed
        ? "Antigravity CLI (agy) is installed but not signed in."
        : "Antigravity CLI (agy) was not found on this computer.";
    statusEl.style.color = signedIn ? "#48bb78" : "#f59e0b";
    installBtn.textContent = installed
      ? "Sign in to Antigravity"
      : "Install Antigravity CLI";
    installBtn.classList.toggle("hidden", signedIn);
  }

  async function setUpAntigravity() {
    const installBtn = document.getElementById("install-antigravity-cli");
    if (!window.electronAPI?.setUpAntigravity) {
      return;
    }
    try {
      installBtn.disabled = true;
      installBtn.textContent = "Working... check your browser";
      const res = await window.electronAPI.setUpAntigravity();
      if (res?.signedIn) {
        await refreshAntigravityModels();
      } else {
        showFeedback?.(res?.error || "Antigravity setup failed.", "error");
      }
    } catch (error) {
      showFeedback?.(error.message, "error");
    } finally {
      installBtn.disabled = false;
      await refreshCliStatus();
    }
  }

  async function syncOpenCodeModels() {
    if (!window.electronAPI?.ensureOpenCodeReady) {
      return;
    }
    try {
      if (syncOpencodeModelsBtn) {
        syncOpencodeModelsBtn.textContent = "...";
        syncOpencodeModelsBtn.disabled = true;
      }
      updateOpenCodeStatus({
        stage: "checking",
        message: "Checking & syncing OpenCode CLI...",
      });
      const res = await window.electronAPI.ensureOpenCodeReady();
      if (res?.success) {
        const entries = Array.isArray(res.entries) ? res.entries : [];
        populateOpenCodeModelOptions(
          entries,
          settingOpencodeModel?.value || res.activeModel || res.defaultModel,
        );
        const freeCount = Array.isArray(res.freeModels)
          ? res.freeModels.length
          : 0;
        updateOpenCodeStatus({
          stage: "ready",
          message: `OpenCode ready (${freeCount} free / ${entries.length} total models)`,
        });
      } else {
        updateOpenCodeStatus({
          stage: "error",
          message: res?.error || "OpenCode setup failed.",
        });
      }
    } catch (error) {
      console.error("Failed to sync OpenCode:", error);
      updateOpenCodeStatus({ stage: "error", message: error.message });
    } finally {
      if (syncOpencodeModelsBtn) {
        syncOpencodeModelsBtn.textContent = "Sync";
        syncOpencodeModelsBtn.disabled = false;
      }
    }
  }

  function populateProgrammingLanguages(suggestions, currentLanguage) {
    if (!settingProgrammingLanguage) return;
    settingProgrammingLanguage.list?.replaceChildren(
      ...(suggestions || []).map((name) => {
        const option = document.createElement("option");
        option.value = name;
        return option;
      }),
    );
    settingProgrammingLanguage.value = currentLanguage || "";
  }

  // The browser only suggests names matching the text, so select it: typing then replaces it.
  settingProgrammingLanguage?.addEventListener("focus", () =>
    settingProgrammingLanguage.select(),
  );

  const settingSttProvider = document.getElementById("setting-stt-provider");
  const settingSttKey = document.getElementById("setting-stt-key");
  const settingSttBaseUrl = document.getElementById("setting-stt-base-url");
  const settingSttModel = document.getElementById("setting-stt-model");
  const toggleSttKeyVisibilityBtn = document.getElementById("toggle-stt-key-visibility");
  bindApiKeyVisibilityToggle(settingSttKey, toggleSttKeyVisibilityBtn, "speech-to-text");

  async function openSettings() {
    if (!settingsPanel) {
      return;
    }
    // Already open with changes in it: loading again would lose them.
    if (dirty && !settingsPanel.classList.contains("hidden")) return;

    try {
      const settings = await window.electronAPI.getSettings();
      if (settings && !settings.error) {
        applySettingsShortcutConfig?.(settings);

        // AI Provider
        const activeProvider = settings.aiProvider || "gemini";
        if (settingAiProvider) {
          settingAiProvider.value = activeProvider;
        }
        updateProviderVisibility(activeProvider);

        // Gemini settings
        refreshCliStatus();
        applySecretField(settingGeminiKey, settings.geminiApiKeyHint);
        populateGeminiModelOptions(
          settings.geminiModels,
          settings.geminiModel || settings.defaultGeminiModel,
        );

        modelStatus = settings.modelStatus || {};

        // Antigravity settings
        const agEntries =
          Array.isArray(settings.antigravityModelEntries) &&
          settings.antigravityModelEntries.length > 0
            ? settings.antigravityModelEntries
            : settings.antigravityModels;
        populateAntigravityModelOptions(
          agEntries,
          settings.antigravityModel || settings.defaultAntigravityModel,
        );

        // OpenCode settings
        const ocEntries = Array.isArray(settings.opencodeModelEntries)
          ? settings.opencodeModelEntries
          : [];
        populateOpenCodeModelOptions(
          ocEntries,
          settings.opencodeModel || settings.defaultOpenCodeModel,
        );
        const thinkingSelect = document.getElementById(
          "setting-opencode-thinking",
        );
        if (thinkingSelect)
          thinkingSelect.value = settings.opencodeThinking || "low";
        if (settings.opencodeInstalled && ocEntries.length > 0) {
          const freeCount = Array.isArray(settings.freeOpenCodeModels)
            ? settings.freeOpenCodeModels.length
            : 0;
          updateOpenCodeStatus({
            stage: "ready",
            message: `OpenCode CLI connected (${freeCount} free / ${ocEntries.length} total models)`,
          });
        } else if (settings.opencodeInstalled) {
          updateOpenCodeStatus({
            stage: "configuring",
            message: "OpenCode CLI installed. Click Sync to refresh models.",
          });
          if (activeProvider === "opencode") syncOpenCodeModels(); // fills the list while the panel is open
        } else {
          updateOpenCodeStatus({
            stage: "checking",
            message: "OpenCode CLI will auto-install when selected or synced.",
          });
        }

        // OpenAI-Compatible settings
        if (settingOpenAiCompatBaseUrl) {
          settingOpenAiCompatBaseUrl.value =
            settings.openaiCompatibleBaseUrl ||
            settings.defaultOpenAiCompatibleBaseUrl ||
            "https://api.openai.com/v1";
        }
        if (settingOpenAiCompatKey) {
          applySecretField(
            settingOpenAiCompatKey,
            settings.openaiCompatibleApiKeyHint,
          );
        }
        if (settingOpenAiCompatModel) {
          settingOpenAiCompatModel.value =
            settings.openaiCompatibleModel ||
            settings.defaultOpenAiCompatibleModel ||
            "gpt-4o-mini";
        }

        if (
          Array.isArray(settings.aiProviderOrder) &&
          settings.aiProviderOrder.length > 0
        ) {
          currentProviderOrder = [...settings.aiProviderOrder];
        } else if (
          Array.isArray(settings.defaultAiProviderOrder) &&
          settings.defaultAiProviderOrder.length > 0
        ) {
          currentProviderOrder = [...settings.defaultAiProviderOrder];
        }
        renderProviderOrderList();

        // Ollama settings
        if (settingOllamaBaseUrl)
          settingOllamaBaseUrl.value =
            settings.ollamaBaseUrl || "http://localhost:11434";
        if (settingOllamaModel)
          settingOllamaModel.value = settings.ollamaModel || "llama3.2";
        if (settingOllamaModelSelect)
          settingOllamaModelSelect.classList.add("hidden");

        // CLI Agent settings
        if (settingCliAgentType && settings.cliAgentType) {
          settingCliAgentType.value = settings.cliAgentType;
        }
        if (settingCliAgentCmd) {
          settingCliAgentCmd.value = settings.cliAgentCmd || "";
        }
        if (cliAgentCustomGroup && settingCliAgentType) {
          cliAgentCustomGroup.classList.toggle(
            "hidden",
            settingCliAgentType.value !== "custom",
          );
        }

        if (settingSttProvider) settingSttProvider.value = settings.sttProvider || "";
        applySecretField(settingSttKey, settings.sttApiKeyHint);
        if (settingSttBaseUrl) settingSttBaseUrl.value = settings.sttBaseUrl || "";
        if (settingSttModel) settingSttModel.value = settings.sttModel || "";
        populateProgrammingLanguages(
          settings.programmingLanguages,
          settings.programmingLanguage || settings.defaultProgrammingLanguage,
        );
        if (settingWindowOpacity) {
          settingWindowOpacity.value = normalizeWindowOpacityLevel(
            settings.windowOpacityLevel,
          );
        }
        updateWindowOpacityValueLabel(settings.windowOpacityLevel);

        if (settingCandidateResume)
          settingCandidateResume.value = settings.candidateResume || "";
        if (settingJobDescription)
          settingJobDescription.value = settings.jobDescription || "";
        if (settingCompanyInfo)
          settingCompanyInfo.value = settings.companyInfo || "";
        if (settingProjectDetails)
          settingProjectDetails.value = settings.projectDetails || "";
        if (settingSavedAnswers)
          settingSavedAnswers.value = settings.savedAnswers || "";
        if (settingWipeHistoryOnExit)
          settingWipeHistoryOnExit.checked = Boolean(
            settings.wipeHistoryOnExit,
          );
      }
    } catch (error) {
      console.error("Failed to load settings:", error);
    }

    setApiKeyFieldVisibility(
      settingGeminiKey,
      toggleGeminiKeyVisibilityBtn,
      "Gemini",
      false,
    );
    setApiKeyFieldVisibility(
      settingOpenAiCompatKey,
      toggleOpenAiCompatKeyVisibilityBtn,
      "OpenAI-Compatible",
      false,
    );

    Object.values(entryLists).forEach(({ tiles }) => tiles.render());
    updateProfileCounts();
    setDirty(false);
    settingsPanel.classList.remove("hidden");
  }

  function closeSettings() {
    if (dirty) {
      if (dirtyText) dirtyText.textContent = "Save or discard your changes first";
      return;
    }
    if (settingsPanel) {
      settingsPanel.classList.add("hidden");
    }

    setApiKeyFieldVisibility(
      settingGeminiKey,
      toggleGeminiKeyVisibilityBtn,
      "Gemini",
      false,
    );
    setApiKeyFieldVisibility(
      settingOpenAiCompatKey,
      toggleOpenAiCompatKeyVisibilityBtn,
      "OpenAI-Compatible",
      false,
    );
  }

  const settingSavedAnswers = document.getElementById("setting-saved-answers");

  // --- Projects and saved answers, as tiles
  const { parseProjects, formatProjects, parseAnswers, formatAnswers } = window.ProfileEntries;

  function entryList(section, noun, field, options) {
    const pane = settingsPanel.querySelector(`.profile-pane[data-section="${section}"]`);
    let wasDirty = false;
    pane.addEventListener("focusin", (event) => {
      // Before typing in an entry, so Cancel can take back "Unsaved changes".
      if (!event.target.matches(".entry-title, .entry-text")) wasDirty = dirty;
    });
    const tiles = createEntryTiles({
      pane,
      field,
      ...options,
      onChange() {
        wasDirty = true;
        setDirty(true);
        updateProfileCounts();
      },
      onCancel: () => setDirty(wasDirty),
      onError() {
        showFeedback?.(options.incomplete, "error");
        // Saving from another page: show the empty field.
        document.getElementById("settings-radio-profile").checked = true;
        settingsPanel.querySelector(`[name="settings-profile-section"][value="${section}"]`).checked = true;
      },
    });
    return { noun, tiles };
  }

  const entryLists = {
    [settingProjectDetails.id]: entryList("projects", "project", settingProjectDetails, {
      parse: parseProjects,
      format: formatProjects,
      untitled: "Project notes",
      missing: "No details yet",
      incomplete: "Fill in both the project name and the details.",
    }),
    [settingSavedAnswers.id]: entryList("answers", "question", settingSavedAnswers, {
      parse: parseAnswers,
      format: formatAnswers,
      untitled: "Text without a question",
      missing: "No answer yet",
      incomplete: "Fill in both the question and the answer.",
    }),
  };

  async function saveSettings() {
    // An entry that is still open is meant to be saved too.
    if (!Object.values(entryLists).every(({ tiles }) => tiles.commit())) return { success: false };
    try {
      const aiProvider = settingAiProvider ? settingAiProvider.value : "gemini";

      if (aiProvider === "gemini") {
        if (!settingGeminiModel || settingGeminiModel.options.length === 0) {
          throw new Error("Gemini models are not configured.");
        }
      }

      if (
        settingProgrammingLanguage &&
        !settingProgrammingLanguage.checkValidity()
      ) {
        // The field is in the first tab; show it before pointing at it.
        document.getElementById("settings-radio-ai").checked = true;
        settingProgrammingLanguage.reportValidity();
        return { success: false, error: "Enter a valid programming language." };
      }

      const settings = {
        aiProvider,
        aiProviderOrder: [...currentProviderOrder],
        geminiApiKey: settingGeminiKey ? settingGeminiKey.value.trim() : "",
        geminiModel: settingGeminiModel ? settingGeminiModel.value : "",
        openaiCompatibleBaseUrl: settingOpenAiCompatBaseUrl
          ? settingOpenAiCompatBaseUrl.value.trim()
          : "",
        openaiCompatibleApiKey: settingOpenAiCompatKey
          ? settingOpenAiCompatKey.value.trim()
          : "",
        openaiCompatibleModel: settingOpenAiCompatModel
          ? settingOpenAiCompatModel.value.trim()
          : "",
        antigravityModel: settingAntigravityModel
          ? settingAntigravityModel.value
          : "",
        opencodeModel: settingOpencodeModel ? settingOpencodeModel.value : "",
        opencodeThinking:
          document.getElementById("setting-opencode-thinking")?.value || "low",
        ollamaBaseUrl: settingOllamaBaseUrl
          ? settingOllamaBaseUrl.value.trim()
          : "",
        ollamaModel: settingOllamaModel ? settingOllamaModel.value.trim() : "",
        sttProvider: settingSttProvider?.value,
        sttApiKey: settingSttKey?.value.trim(),
        sttBaseUrl: settingSttBaseUrl?.value.trim(),
        sttModel: settingSttModel?.value.trim(),
        cliAgentType: settingCliAgentType ? settingCliAgentType.value : "codex",
        cliAgentCmd: settingCliAgentCmd ? settingCliAgentCmd.value.trim() : "",
        programmingLanguage: settingProgrammingLanguage?.value.trim() || "",
        windowOpacityLevel: normalizeWindowOpacityLevel(
          settingWindowOpacity?.value,
        ),
        candidateResume: settingCandidateResume
          ? settingCandidateResume.value.trim()
          : "",
        jobDescription: settingJobDescription
          ? settingJobDescription.value.trim()
          : "",
        companyInfo: settingCompanyInfo ? settingCompanyInfo.value.trim() : "",
        projectDetails: settingProjectDetails
          ? settingProjectDetails.value.trim()
          : "",
        savedAnswers: settingSavedAnswers?.value.trim() || "",
        wipeHistoryOnExit: settingWipeHistoryOnExit
          ? settingWipeHistoryOnExit.checked
          : false,
      };

      const result = await window.electronAPI.saveSettings(settings);

      if (result.success) {
        showFeedback?.(
          "Settings saved and active now.",
          "success",
        );
        onSettingsSaved?.(settings);
        setDirty(false);
        closeSettings();
        return { success: true, settings };
      } else {
        showFeedback?.(`Failed to save: ${result.error}`, "error");
        return {
          success: false,
          error: result.error || "Failed to save settings",
        };
      }
    } catch (error) {
      console.error("Failed to save settings:", error);
      showFeedback?.("Failed to save settings", "error");
      return {
        success: false,
        error: error.message || "Failed to save settings",
      };
    }
  }

  bindApiKeyVisibilityToggle(
    settingGeminiKey,
    toggleGeminiKeyVisibilityBtn,
    "Gemini",
  );
  bindApiKeyVisibilityToggle(
    settingOpenAiCompatKey,
    toggleOpenAiCompatKeyVisibilityBtn,
    "OpenAI-Compatible",
  );
  settingsPanel?.addEventListener("input", (event) => {
    // Not settings: the pages, the list filter, and a pass code (it has its own button).
    // [data-instant]: saved by preferences.js.
    if (event.target.closest('[type="radio"], #opencode-free-only-toggle, #pass-code-input, [data-instant]')) return;
    setDirty(true);
    if (event.target.matches("textarea")) updateProfileCounts();
  });
  discardBtn?.addEventListener("click", () => {
    setDirty(false);
    closeSettings();
  });
  bindProviderToggle();
  bindFetchOllamaModels();

  document
    .getElementById("install-antigravity-cli")
    ?.addEventListener("click", setUpAntigravity);

  if (refreshAntigravityModelsBtn) {
    refreshAntigravityModelsBtn.addEventListener("click", () => {
      refreshAntigravityModels();
    });
  }

  if (syncOpencodeModelsBtn) {
    syncOpencodeModelsBtn.addEventListener("click", () => {
      syncOpenCodeModels();
    });
  }

  if (opencodeFreeOnlyToggle) {
    opencodeFreeOnlyToggle.addEventListener("change", () => {
      populateOpenCodeModelOptions(
        cachedOpenCodeEntries,
        settingOpencodeModel?.value || selectedOpenCodeModel,
      );
    });
  }

  if (settingCliAgentType) {
    settingCliAgentType.addEventListener("change", () => {
      if (cliAgentCustomGroup) {
        cliAgentCustomGroup.classList.toggle(
          "hidden",
          settingCliAgentType.value !== "custom",
        );
      }
    });
  }

  return {
    normalizeWindowOpacityLevel,
    updateWindowOpacityValueLabel,
    updateOpenCodeStatus,
    openSettings,
    closeSettings,
    saveSettings,
  };
}
