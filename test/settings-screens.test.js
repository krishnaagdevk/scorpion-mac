const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (file) => fs.readFileSync(path.join(__dirname, "../src", file), "utf8");

test("Profile only promises that the AI reads all of a text when it does", () => {
  const { PROFILE_LIMITS, MAX_PROJECT_CHARS } = require("../src/services/ai/prompts");
  const html = read("windows/assistant/renderer.html");
  const { askAi, typed, suggest } = PROFILE_LIMITS;
  // Left for the projects next to the longest resume.
  const projects = (l) => Math.min(MAX_PROJECT_CHARS, l.resumeAndProjects - l.resume);
  const field = [askAi.field, Math.min(typed.field, suggest.field)];
  for (const [id, [all, quick]] of Object.entries({
    "setting-candidate-resume": [askAi.resume, Math.min(typed.resume, suggest.resume)],
    "setting-job-description": field,
    "setting-company-info": field,
    "setting-project-details": [projects(askAi), Math.min(projects(typed), projects(suggest))],
  })) {
    const tag = html.match(new RegExp(`<textarea\\s+id="${id}"[^>]*>`))[0].replace(/\s+/g, " ");
    assert.ok(tag.includes(`data-ai-limit="${all}" data-quick-limit="${quick}"`), `${id} ${all} ${quick}`);
  }
});

test("both drawn pointers are the same size", () => {
  const shrink = Number(read("main-process/features/window/screen-pointer.cs").match(/POINTER_SHRINK = ([\d.]+)f/)[1]);
  const css = read("windows/assistant/styles.css").match(/\.stealth-virtual-cursor \{[^}]*\}/)[0];
  assert.equal(Number(css.match(/width: (\d+)px/)[1]), Math.round(22 / shrink));
  assert.equal(Number(css.match(/height: (\d+)px/)[1]), Math.round(26 / shrink));
});
