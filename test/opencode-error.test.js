"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("child_process");
const { EventEmitter } = require("events");

// The service takes `spawn` when it loads, so the fake must be in place first.
childProcess.spawn = () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = Object.assign(new EventEmitter(), { end() {} });
  child.kill = () => {};
  setImmediate(() => {
    child.stdout.emit(
      "data",
      '{"type":"error","error":{"message":"Free usage limit reached."}}\n',
    );
    child.emit("close", 1);
  });
  return child;
};

const OpenCodeService = require("../src/services/ai/opencode-service");

test("OpenCode error events become the request error", async () => {
  const service = new OpenCodeService({ modelName: "opencode/big-pickle" });
  await assert.rejects(service.generateText("hi"), /Free usage limit reached/);
});
