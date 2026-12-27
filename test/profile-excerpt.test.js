"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { excerptForQuestion } = require("../src/services/ai/profile-excerpt");
const {
  buildAskAiSessionPrompt,
  buildAnswerQuestionPrompt,
  buildSuggestResponsePrompt,
} = require("../src/services/ai/prompts");

const job = (n, line) =>
  `Company ${n}, Engineer\n${line}\n${`- Handled everyday tickets, reviews and releases for team ${n}.\n`.repeat(5)}\n`;
const resume = [
  "Sam Example, backend engineer\n\n",
  ...Array.from({ length: 24 }, (_, i) =>
    job(i, i === 17 ? "- Cut checkout latency by caching prices in Redis." : i === 21 ? "- Moved the billing service to Kubernetes." : "- Kept the lights on."),
  ),
].join("");

test("short text is sent whole", () => {
  assert.equal(excerptForQuestion("  a\n\nb ", 100, ["x"]), "a\n\nb");
});

test("a long resume gives the start and the part that was asked about, never over the limit", () => {
  assert.ok(resume.length > 8000);
  for (const [question, wanted, other] of [
    ["How have you used caches?", "Company 17, Engineer\n- Cut checkout latency by caching", "Kubernetes"],
    ["What did you run on Kubernetes?", "Moved the billing service to Kubernetes", "Redis"],
  ]) {
    const out = excerptForQuestion(resume, 1200, [question]);
    assert.ok(out.startsWith("Sam Example") && out.includes(wanted) && !out.includes(other), out);
    assert.ok(out.includes("[... skipped ...]") && out.length <= 1200, String(out.length));
  }
});

test("a question that matches nothing gives the start; a follow-up uses the conversation", () => {
  const start = excerptForQuestion(resume, 1200, ["Tell me about yourself"]);
  assert.ok(resume.startsWith(start));
  assert.ok(excerptForQuestion(resume, 1200, ["How did you do that?", "Redis? How did you do that?"]).includes("Redis"));
});

test("text without line breaks is handled", () => {
  const out = excerptForQuestion("x".repeat(9000), 1000, ["x"]);
  assert.ok(out.length >= 800 && out.length <= 1000);
});

test("every kind of answer gets the matching part, and a huge profile does not grow the prompt", () => {
  const huge = { candidateResume: resume.repeat(5), jobDescription: resume, companyInfo: resume, projectDetails: resume.repeat(2) };
  const question = "How did you use Redis?";
  const builds = [
    [buildAskAiSessionPrompt, { transcriptContext: `[Interviewer] ${question}` }, 18000],
    [buildSuggestResponsePrompt, { transcriptContext: `[Interviewer] ${question}` }, 5200],
    [buildAnswerQuestionPrompt, { question }, 13200],
  ];
  for (const [build, input, before] of builds) {
    assert.ok(build({ ...input, candidateResume: resume }).includes("caching prices in Redis"), build.name);
    const added = build({ ...input, ...huge }).length - build(input).length;
    assert.ok(added <= before + 400, `${build.name}: ${added}`); // 400: the section titles
  }
});
