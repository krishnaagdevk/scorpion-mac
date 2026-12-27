"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  formatAnswerContent,
} = require("../src/windows/qa-history/answer-formatter");

const card = (text, status) =>
  formatAnswerContent(text, status).match(
    /class="say-quote">"([\s\S]*?)"<\/div>/,
  )?.[1];
const REST = "\n\n**Key Insights:**\n- It is written in Rust";
const ANSWER = "uv is a fast Python package manager.";

test("the quick answer is found however the model labels it", () => {
  for (const text of [
    `**💬 /btw Quick Answer:**\n\n${ANSWER}${REST}`,
    `**💬 /btw Quick Answer:**\n\n**Say this:** "${ANSWER}"${REST}`,
    `**💬 /btw Quick Answer:** ${ANSWER}${REST}`,
    `/btw: ${ANSWER}${REST}`,
    `**Quick Answer:**\n**Say this:** "${ANSWER}"${REST}`,
    `**Quick Answer:** ${ANSWER}${REST}`,
    `**Say this:** "${ANSWER}"\n**Key Insights:**\n- Rust`,
    `**Say this (Direct answer):**\r\n\r\n${ANSWER}\r\n\r\n- Rust`,
    `**Say this**: ${ANSWER}`,
    `🎙️ Say this: ${ANSWER}`,
    `## Say this\n${ANSWER}${REST}`,
    `**🎯 Question:** What is uv?\n**Say this:** ${ANSWER}${REST}`,
    `**🎯 Question:** What is uv? **Say this:** ${ANSWER}${REST}`,
    `**🎯 Question:** What is uv?\n${ANSWER}\n\n---\n*Model: x*`,
    `${ANSWER}${REST}`,
    `- ${ANSWER}\n- It is written in Rust`,
    `**Definition:** ${ANSWER}`,
  ]) {
    assert.equal(card(text), ANSWER, text);
  }
});

test("the quick answer is complete and keeps its own formatting", () => {
  assert.equal(card(`**Say this:** "line one\nline two"${REST}`), "line one line two");
  assert.equal(card("**Say this:** no full stop\n- bullet"), "no full stop");
  assert.equal(
    card(`**Say this:** **uv** is <fast>${REST}`),
    '<strong class="keyword-highlight">uv</strong> is &lt;fast&gt;',
  );
  const html = formatAnswerContent(`${ANSWER}${REST}`);
  assert.equal(html.split(ANSWER).length, 2, "shown once, not repeated below");
  assert.match(html, /It is written in Rust/);
});

test("errors, bare code and half-streamed labels are not offered as something to say", () => {
  assert.equal(card("Error: no API key"), undefined);
  assert.equal(card("```js\nlet a = 1;\n```\n**Complexity:** Time: O(1)"), undefined);
  assert.equal(card("**Quick An", "evaluating"), undefined);
  assert.equal(card("**💬 /btw Quick Answer:**\n\n", "evaluating"), undefined);
  assert.equal(card('**Say this:** "uv is', "evaluating"), "uv is");
});

test("the window keeps taking clicks after being hidden or covered", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/windows/assistant/window.js"),
    "utf8",
  );
  assert.doesNotMatch(source, /backgroundThrottling:\s*false/);
});
