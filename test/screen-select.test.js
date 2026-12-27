const test = require("node:test");
const assert = require("node:assert");
const { layoutText } = require("../src/main-process/features/window/screen-select");

test("read lines keep their indentation", () => {
  const line = (text, x0) => ({ text: `${text}\n`, bbox: { x0, x1: x0 + text.length * 10 } });
  const blocks = [{ paragraphs: [{ lines: [line("def f(x):", 100), line("return x", 140)] }] }];
  assert.equal(layoutText(blocks), "def f(x):\n    return x");
  assert.equal(layoutText(null), "");
});
