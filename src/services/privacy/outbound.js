"use strict";

// Everything sent to an AI model passes through guardService, which adds a line to the "what was sent
// where" log. The log holds sizes and names, never the text itself.

const { isPrivateHost } = require("../ai/url-policy");

const MAX_LOG = 200;

function createSentLog({ now = Date.now } = {}) {
  let entries = [];
  return {
    add(entry) {
      entries.push({ at: now(), ...entry });
      if (entries.length > MAX_LOG) entries = entries.slice(-MAX_LOG);
    },
    list: () => entries.slice().reverse(),
    clear: () => {
      entries = [];
    },
  };
}

// The services build their prompts themselves and then call this.generateText / generateMultimodal on
// themselves, so replacing those two covers every kind of request of every provider.
function guardService(service, onSend) {
  if (!service || typeof service !== "object") return service;
  const send = {
    generateText(prompt, ...rest) {
      onSend({ chars: prompt.length, images: 0 });
      return service.generateText(prompt, ...rest);
    },
    generateMultimodal(parts, ...rest) {
      onSend({
        chars: parts.reduce((sum, part) => sum + (part?.text?.length || 0), 0),
        images: parts.filter((part) => typeof part?.text !== "string").length,
      });
      return service.generateMultimodal(parts, ...rest);
    },
  };

  return new Proxy(service, {
    get(target, prop, receiver) {
      if (Object.hasOwn(send, prop) && typeof target[prop] === "function") return send[prop];
      return Reflect.get(target, prop, receiver);
    },
  });
}

function isLocalUrl(url) {
  try {
    return isPrivateHost(new URL(String(url).replace(/^ws/i, "http")).hostname);
  } catch (_) {
    return false;
  }
}

module.exports = { createSentLog, guardService, isLocalUrl };
