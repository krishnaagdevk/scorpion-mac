const test = require("node:test");
const assert = require("node:assert/strict");
const { createSentLog, guardService, isLocalUrl } = require("../src/services/privacy/outbound");

test("every request is sent as it is and logged once, without its text", async () => {
  const sent = [];
  const log = createSentLog();
  class Service {
    ask(q) { return this.generateText(`Q: ${q}`, { signal: 1 }); }
    look(q) { return this.generateMultimodal([{ text: q }, { inlineData: {} }]); }
    generateText(prompt, options) { sent.push([prompt, options]); return "a"; }
    generateMultimodal(parts) { return this.generateText(parts[0].text); } // as some providers do
  }
  const guarded = guardService(new Service(), (e) => log.add(e));
  assert.equal(await guarded.ask("jane@acme.io?"), "a");
  await guarded.look("hello");
  assert.deepEqual(sent[0], ["Q: jane@acme.io?", { signal: 1 }]);
  assert.equal(sent[1][0], "hello");
  assert.equal(log.list().length, 2);
  assert.deepEqual([log.list()[0].images, log.list()[0].chars], [1, 5]);
  assert.ok(!JSON.stringify(log.list()).includes("hello"));
});

test("local means this computer or a private network", () => {
  for (const url of ["http://localhost:11434", "http://127.0.0.1:1", "ws://192.168.1.5/x"]) assert.equal(isLocalUrl(url), true, url);
  for (const url of ["https://api.openai.com/v1", "https://localhost.evil.com", "", undefined]) assert.equal(isLocalUrl(url), false, String(url));
});
