"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSuggestResponsePrompt,
  buildAnswerQuestionPrompt,
} = require("../src/services/ai/prompts");

test("long project notes reach the AI from the start", () => {
  const projectDetails = `FIRST-LINE ${"x".repeat(11000)} LAST-LINE`;
  const answer = buildAnswerQuestionPrompt({ question: "q", projectDetails });
  assert.ok(answer.includes("FIRST-LINE") && answer.includes("LAST-LINE"));

  const suggest = buildSuggestResponsePrompt({ projectDetails });
  assert.ok(suggest.includes("FIRST-LINE") && !suggest.includes("LAST-LINE"));
  assert.ok(suggest.includes("x".repeat(3900)));
});
