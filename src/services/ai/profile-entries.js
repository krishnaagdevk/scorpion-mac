// Projects and saved answers are stored as one text each; this reads and writes their entries.
// Classic script, so the settings page (tiles) and the AI prompts share it.
(function () {
  "use strict";

  const QUESTION = /^\s*\**(?:q|ques|question)\s*\d*\s*[:.)]\**\s*/i;
  // Only with a colon: "A. Paris" or "A) Paris" is an option of a multiple-choice question.
  const ANSWER = /^\s*\**(?:a|ans|answer)\s*\d*\s*:\**\s*/i;
  // "### Project: Name", or "Project 2: Name" as people write it. A plain "Project: ..." is just text.
  const PROJECT = /^\s*(?:#+\s*\**project\s*\d*|\**project\s*\d+)\s*[:.)-]\**\s*(?=\S)/i;

  const lines = (text) => String(text || "").split(/\r?\n/);
  const tidy = (entries) =>
    entries
      .map((e) => ({ title: e.title.trim(), text: e.text.trim() }))
      .filter((e) => e.title || e.text);

  // Nothing is dropped: text before the first heading is an entry without a title.
  function parseAnswers(text) {
    const entries = [{ title: "", text: "" }];
    let field = "text";
    for (const line of lines(text)) {
      if (QUESTION.test(line)) {
        entries.push({ title: line.replace(QUESTION, ""), text: "" });
        field = "title";
      } else if (field === "title" && ANSWER.test(line)) {
        entries.at(-1).text = line.replace(ANSWER, "");
        field = "text";
      } else {
        entries.at(-1)[field] += `\n${line}`;
      }
    }
    return tidy(entries);
  }

  function parseProjects(text) {
    const entries = [{ title: "", text: "" }];
    for (const line of lines(text)) {
      if (PROJECT.test(line)) {
        entries.push({ title: line.replace(PROJECT, "").replace(/\*+\s*$/, ""), text: "" });
      } else {
        entries.at(-1).text += `\n${line}`;
      }
    }
    return tidy(entries);
  }

  const join = (entries, format) =>
    entries.map((e) => (e.title ? format(e).trim() : e.text)).join("\n\n");
  const formatAnswers = (entries) =>
    join(entries, (e) => `Q: ${e.title}${e.text ? `\nA: ${e.text}` : ""}`);
  const formatProjects = (entries) =>
    join(entries, (e) => `### Project: ${e.title.replace(/\s+/g, " ")}\n${e.text}`);

  const api = { PROJECT, parseAnswers, formatAnswers, parseProjects, formatProjects };
  if (typeof window !== "undefined") window.ProfileEntries = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
