const test = require("node:test");
const assert = require("node:assert/strict");
const {
  registerAssistantIpc,
} = require("../src/main-process/features/assistant/ipc");

const host = (content) => ({ type: "voice-system", content });
const mic = (content) => ({ type: "voice-mic", content });
const ai = (content) => ({ type: "ai-response", content });
const shot = { type: "screenshot", content: "Screenshot", screenshotId: "s1" };

async function bundle(messages) {
  const { buildFilteredAiContextBundle } =
    await import("../src/windows/assistant/renderer/features/ai-context/context-bundle.js");
  return buildFilteredAiContextBundle({
    messages,
    isMessageIncludedForAi: () => true,
    charBudget: 10000,
  });
}

test("latestQuestion is the newest question, not the first of the session", async () => {
  const cases = [
    [[host("ABC?")], "ABC?"],
    [[host("ABC?"), ai("a"), host("PQRST?")], "PQRST?"],
    // the first answer never arrived, or the next question came in before it
    [[host("ABC?"), host("PQRST?")], "PQRST?"],
    [[host("ABC?"), host("PQRST?"), ai("a")], "PQRST?"],
    // what the candidate says while answering is not the question
    [[host("ABC?"), ai("a"), host("PQRST?"), mic("Sure, so")], "PQRST?"],
    // but a question from the mic after the last answer is
    [[host("ABC?"), ai("a"), mic("PQRST?")], "PQRST?"],
    // a new screenshot on its own must not inherit the old spoken question
    [[host("ABC?"), ai("a"), shot], "Screen Solution Analysis"],
    [[], ""],
  ];
  for (const [messages, expected] of cases) {
    assert.equal((await bundle(messages)).latestQuestion, expected);
  }
});

test("ask-ai records the newest question and still sends the whole transcript", async () => {
  const handlers = {};
  let recorded;
  let sent;
  registerAssistantIpc({
    ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
    screenshotManager: { hasScreenshots: () => false },
    sttService: { flushAllSttHistoryBuffers() {} },
    geminiRuntime: {
      getActiveAiProvider: () => "test",
      executeWithKeyFailover: (fn) =>
        fn({
          askAiWithSessionContext: async (args) => {
            sent = args;
            return "answer";
          },
        }),
    },
    sendToRenderer() {},
    qaManager: {
      recordQuestion: ({ question }) => ((recorded = question), "id"),
      appendChunk() {},
      finalizeAnswer() {},
    },
  });

  const payload = await bundle([host("ABC?"), ai("a"), host("PQRST?")]);
  const result = await handlers["ask-ai-with-session-context"](null, payload);

  assert.equal(result.success, true);
  assert.equal(recorded, "PQRST?");
  assert.match(sent.transcriptContext, /ABC\?[\s\S]*PQRST\?/);
});

test("suggest, notes, insights and typed questions end as a card, also when they fail", async () => {
  const actions = {
    "suggest-response": "suggest",
    "generate-meeting-notes": "notes",
    "get-conversation-insights": "insights",
    "answer-question": "manual",
  };
  for (const fails of [false, true]) {
    const handlers = {};
    const cards = [];
    const answer = async () => {
      if (fails) throw new Error("boom");
      return "text";
    };
    registerAssistantIpc({
      ipcMain: { handle: (name, fn) => (handlers[name] = fn) },
      screenshotManager: { hasScreenshots: () => false },
      sttService: { flushAllSttHistoryBuffers() {} },
      geminiRuntime: {
        getActiveAiProvider: () => "test",
        executeWithKeyFailover: (fn) =>
          fn(new Proxy({}, { get: (_t, key) => (key === "modelName" ? "" : answer) })),
      },
      sendToRenderer() {},
      qaManager: {
        recordQuestion: ({ source }) => cards.push({ source }) - 1 + "x",
        appendChunk() {},
        finalizeAnswer: (id, text) => (cards[parseInt(id, 10)].answer = text),
      },
    });
    for (const [channel, source] of Object.entries(actions)) {
      cards.length = 0;
      await handlers[channel](null, { question: "Why?", contextString: "Host: Why?" });
      assert.equal(cards.length, 1, channel);
      assert.equal(cards[0].source, source);
      assert.match(cards[0].answer, fails ? /^Error: / : /^text/, channel);
    }
  }
});
