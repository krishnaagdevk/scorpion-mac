"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSavedAnswersBlock,
  parseSavedAnswers,
} = require("../src/services/ai/saved-answers");
const {
  buildAnswerQuestionPrompt,
  buildSuggestResponsePrompt,
} = require("../src/services/ai/prompts");
const { sanitizeAppState } = require("../src/services/state/app-state");
const {
  registerAssistantIpc,
} = require("../src/main-process/features/assistant/ipc");

test("questions and answers are read as people write them", () => {
  assert.deepEqual(
    parseSavedAnswers(
      "my notes\r\nQ: One?\r\nA: 1\r\n\r\n  second line\r\n\r\nQuestion 2: Pick one\nA. Paris\nB. Rome\nAns: B\n**Q3.** Bold?\n**Answer:** yes\nQ: no answer yet",
    ),
    [
      { question: "One?", answer: "1\n\n  second line" },
      { question: "Pick one\nA. Paris\nB. Rome", answer: "B" },
      { question: "Bold?", answer: "yes" },
    ],
  );
  assert.deepEqual(parseSavedAnswers("just some text"), []);
  assert.equal(buildSavedAnswersBlock("", "x"), "");
  assert.equal(buildSavedAnswersBlock(undefined, "x"), "");
});

test("a short list is sent whole; a long one is narrowed to the closest, best last", () => {
  const short = "Q: What is a mutex?\nA: lock\nQ: Refund period?\nA: 45 days";
  assert.match(buildSavedAnswersBlock(short, "unrelated"), /45 days/);

  const filler = Array.from(
    { length: 200 },
    (_, i) => `Q: Filler topic${i} period\nA: ${"z".repeat(100)}`,
  ).join("\n");
  const block = buildSavedAnswersBlock(
    `Q: What is the refund period?\nA: 45 days\n${filler}`,
    "so tell me, what is your refund period exactly",
  );
  assert.ok(block.endsWith("A: 45 days"));
  assert.ok(block.length < 5000);
  assert.equal(buildSavedAnswersBlock(filler, "kubernetes pods"), "");

  const huge = buildSavedAnswersBlock(
    `Q: Essay?\nA: ${"y".repeat(9000)}`,
    "essay",
  );
  assert.ok(huge.includes("yyy") && huge.length < 5000);
});

test("saved answers survive the trimming of fast prompts and are stored", () => {
  const contextString = `${"old talk ".repeat(3000)}\n\n${buildSavedAnswersBlock("Q: Refund?\nA: 45 days", "refund")}`;
  for (const prompt of [
    buildAnswerQuestionPrompt({ question: "Refund?", contextString }),
    buildSuggestResponsePrompt({ context: "Refund?", contextString }),
  ]) {
    assert.match(prompt, /VERIFIED ANSWERS/);
    assert.match(prompt, /A: 45 days/);
  }
  assert.equal(
    sanitizeAppState({ savedAnswers: " Q: a\nA: b " }).savedAnswers,
    "Q: a\nA: b",
  );
});

test("every way of asking a question includes the saved answers", async () => {
  const handlers = {};
  const contexts = {};
  const service = new Proxy(
    {},
    {
      get:
        (_t, name) =>
        (...args) => {
          contexts[name] = args.at(-1).contextString;
          return "answer";
        },
    },
  );
  let screenshots = false;
  registerAssistantIpc({
    ipcMain: { handle: (name, fn) => (handlers[name] = fn), on() {} },
    screenshotManager: {
      hasScreenshots: () => screenshots,
      buildImagePartsFromScreenshots: async () => ({
        imageParts: [{}],
        entries: [{}],
      }),
    },
    ocrService: { extractTextFromEntries: async () => "refund period" },
    windowController: {},
    geminiRuntime: {
      getActiveAiProvider: () => "auto",
      hasApiKeys: () => true,
      executeWithKeyFailover: async (fn) => fn(service, {}),
    },
    sttService: { flushAllSttHistoryBuffers() {} },
    sendToRenderer() {},
    quitApplication() {},
    getAppState: () => ({ savedAnswers: "Q: Refund period?\nA: 45 days" }),
    qaManager: null,
  });
  const asked = "what is the refund period for yearly plans in Germany?"; // too different to skip the AI
  const ask = { transcriptContext: asked, contextString: "chat" };
  await handlers["ask-ai-with-session-context"]({}, ask);
  screenshots = true;
  await handlers["ask-ai-with-session-context"]({}, ask);
  await handlers["suggest-response"]({}, { context: asked });
  await handlers["answer-question"]({}, { question: asked });
  assert.equal(Object.keys(contexts).length, 4, Object.keys(contexts).join());
  for (const [name, context] of Object.entries(contexts))
    assert.match(context, /A: 45 days$/, name);
  contexts.answerQuestion = "";
  await handlers["ask-follow-up-question"]({}, { question: asked });
  assert.match(contexts.answerQuestion, /A: 45 days$/);

  // The saved question itself: answered at once, without the AI.
  contexts.answerQuestion = "";
  const saved = await handlers["ask-follow-up-question"](
    {},
    { question: "What is the refund period?" },
  );
  assert.equal(saved.answer, "**Say this:** 45 days");
  assert.equal(contexts.answerQuestion, "");
});
