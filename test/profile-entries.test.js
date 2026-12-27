"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseProjects, formatProjects, parseAnswers, formatAnswers } = require("../src/services/ai/profile-entries");
const { excerptForQuestion } = require("../src/services/ai/profile-excerpt");

test("text written before there were tiles is kept whole", () => {
  assert.deepEqual(parseProjects("My notes\n\nProject: 3 months, 2 people"), [
    { title: "", text: "My notes\n\nProject: 3 months, 2 people" },
  ]);
  assert.deepEqual(parseProjects("Project 1: Atlas\r\nmaps\n## Project - Bolt\nfast"), [
    { title: "Atlas", text: "maps" },
    { title: "Bolt", text: "fast" },
  ]);
  assert.deepEqual(parseAnswers("notes\nQ: One?\nQ: Two?\nA: 2"), [
    { title: "", text: "notes" },
    { title: "One?", text: "" },
    { title: "Two?", text: "2" },
  ]);
  assert.deepEqual([parseProjects(""), parseAnswers(undefined)], [[], []]);
});

test("entries survive being saved and read again", () => {
  const projects = [{ title: "", text: "old notes" }, { title: "Atlas", text: "a\n\n- b" }, { title: "Bolt", text: "c" }];
  assert.deepEqual(parseProjects(formatProjects(projects)), projects);
  const answers = [{ title: "", text: "notes" }, { title: "Pick one\nA. Paris\nB. Rome", text: "B\n\nA: really" }, { title: "Open?", text: "" }];
  assert.deepEqual(parseAnswers(formatAnswers(answers)), answers);
});

test("a later part of a long project comes with that project's name", () => {
  const filler = (name) => Array.from({ length: 30 }, (_, i) => `${name} fact ${i} about its everyday running.\n`).join("");
  const text = formatProjects([
    { title: "Atlas", text: filler("first") },
    { title: "Bolt", text: `${filler("second")}\nWe chose Redis for sessions.\n\n${filler("third")}` },
  ]);
  const out = excerptForQuestion(text, 1800, ["Why Redis?"]);
  assert.match(out, /skipped \.\.\.\]\n### Project: Bolt\n[^#]*Redis for sessions/);
  assert.ok(out.length <= 1800);
  assert.ok(excerptForQuestion(text, 1800, ["Tell me about Bolt"]).includes("### Project: Bolt\nsecond fact 0"));
});
