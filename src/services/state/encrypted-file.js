"use strict";

// JSON files encrypted with the OS keychain, in the same format as the Q&A history (qa-manager.js).
const fs = require("fs");
const path = require("path");

const PREFIX = "enc:v1:";

function usableStorage(override) {
  try {
    const storage = override || require("electron")?.safeStorage;
    return storage?.isEncryptionAvailable() ? storage : null;
  } catch (_) {
    return null;
  }
}

function readEncrypted(file, safeStorage) {
  let raw = fs.readFileSync(file, "utf8");
  if (raw.startsWith(PREFIX)) {
    const storage = usableStorage(safeStorage);
    if (!storage) throw new Error("The system keychain is not available.");
    raw = storage.decryptString(Buffer.from(raw.slice(PREFIX.length), "base64"));
  }
  return JSON.parse(raw);
}

// Written next to the file and then renamed, so a crash never leaves half a file.
function writeEncrypted(file, data, safeStorage) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const json = JSON.stringify(data);
  const storage = usableStorage(safeStorage);
  const out = storage ? PREFIX + storage.encryptString(json).toString("base64") : json;
  fs.writeFileSync(`${file}.tmp`, out, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

module.exports = { readEncrypted, writeEncrypted };
