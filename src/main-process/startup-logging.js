function logStartupConfiguration({
  appEnvironment,
  appState,
  geminiModels,
  defaultGeminiModel,
  programmingLanguages,
  defaultProgrammingLanguage,
}) {
  if (appEnvironment?.nodeEnv === "production") {
    return;
  }

  const geminiApiKey =
    typeof appState?.geminiApiKey === "string" ? appState.geminiApiKey : "";
  const geminiApiKeyCount = geminiApiKey
    ? geminiApiKey
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean).length
    : 0;

  console.log("Loaded .env from:", appEnvironment.envPath);
  console.log("Startup configuration:");
  console.log(
    `  GEMINI_API_KEY (UI state): ${geminiApiKey ? "present" : "missing"}`,
  );
  console.log(`  GEMINI_API_KEYS configured (UI state): ${geminiApiKeyCount}`);
  console.log(
  );
  console.log(
    `  HIDE_FROM_SCREEN_CAPTURE: ${appEnvironment.hideFromScreenCapture}`,
  );
  console.log(`  MAX_SCREENSHOTS: ${appEnvironment.maxScreenshots}`);
  console.log(`  SCREENSHOT_DELAY: ${appEnvironment.screenshotDelay}`);
  console.log(`  NODE_ENV: ${appEnvironment.nodeEnv}`);
  console.log(`  NODE_OPTIONS: ${appEnvironment.nodeOptions}`);
  console.log(`  Default Gemini model: ${defaultGeminiModel}`);
  console.log(`  Gemini models: ${geminiModels.join(", ")}`);
  console.log(
  );
  console.log(
  );
  console.log(`  Default programming language: ${defaultProgrammingLanguage}`);
  console.log(`  Programming languages: ${programmingLanguages.join(", ")}`);
}

module.exports = {
  logStartupConfiguration,
};
