"use strict";

// Speech language, and the user's own words that recognizers get wrong.

const STT_LANGUAGES = {
  "en-IN": "English (India), also Hinglish",
  "en-US": "English (US)",
  "en-GB": "English (UK)",
  "hi-IN": "Hindi",
  "es-ES": "Spanish",
  "fr-FR": "French",
  "de-DE": "German",
  "pt-BR": "Portuguese (Brazil)",
  "ja-JP": "Japanese",
};
const DEFAULT_STT_LANGUAGE = "en-IN";

const resolveSttLanguage = (value) =>
  Object.hasOwn(STT_LANGUAGES, value) ? value : DEFAULT_STT_LANGUAGE;

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wholeWords = (text) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(text).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu");

// One entry per line: "Kubernetes" fixes the spelling and capitals, "cube nettys = Kubernetes" replaces
// what is heard. Done here, not by the speech service, so it works the same with every one of them.
function createVocabulary(text) {
  const rules = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.split("=").map((part) => part.trim()))
    .filter(([heard, wanted]) => heard && wanted !== "")
    .map(([heard, wanted = heard]) => [wholeWords(heard), wanted])
    .slice(0, 300);
  return (spoken) => rules.reduce((out, [pattern, wanted]) => out.replace(pattern, () => wanted), spoken);
}

module.exports = { STT_LANGUAGES, DEFAULT_STT_LANGUAGE, resolveSttLanguage, createVocabulary };
