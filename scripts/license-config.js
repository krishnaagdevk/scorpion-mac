'use strict';

// Decides at BUILD time whether the app ships with the pass lock.
//   internal (default): lock off, app behaves as always.
//   public:             lock on, for the live server below.
// Returns a function that restores the original config.json.

const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'src', 'services', 'license', 'config.json');

// The live server and its PUBLIC key (safe to commit; the secret signing key stays on the server).
// A build with any other key rejects every pass and trial, so a different one stops the build.
// Changing the server's SIGNING_KEY means changing this too, and locks out every older build.
const LIVE_SERVER = {
  serverUrl: 'https://scorpion-server.goldyagarwal81.workers.dev',
  publicKey: 'MCowBQYDK2VwAyEAwOvhFydI0btWZWMVScxnjB8KDKv7ZJ6+0cfGZYbjAto='
};

function applyLicenseConfig(mode = 'internal', env = process.env) {
  const original = fs.readFileSync(CONFIG_PATH, 'utf8');
  const config = JSON.parse(original);

  if (mode === 'public') {
    for (const [name, expected] of [
      ['SCORPION_LICENSE_SERVER_URL', LIVE_SERVER.serverUrl],
      ['SCORPION_LICENSE_PUBLIC_KEY', LIVE_SERVER.publicKey]
    ]) {
      if (env[name] && env[name].trim().replace(/\/+$/, '') !== expected) {
        throw new Error(`${name} does not match the live server, so passes would not work. Unset it, or update LIVE_SERVER in scripts/license-config.js.`);
      }
    }
    Object.assign(config, { enforced: true, ...LIVE_SERVER });
  } else if (mode === 'internal') {
    Object.assign(config, { enforced: false });
  } else {
    throw new Error(`Unknown license mode "${mode}" (use public or internal).`);
  }

  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`[license] building "${mode}" (lock ${config.enforced ? 'ON' : 'OFF'})`);
  return () => fs.writeFileSync(CONFIG_PATH, original);
}

// electron-builder overrides so personal (internal) and public builds never share a file name.
function artifactNameArgs(mode) {
  const tag = mode === 'internal' ? '-personal' : '';
  return [
    `-c.portable.artifactName=InterviewNote${tag}.exe`,
    `-c.nsis.artifactName=InterviewNote${tag}-Setup.exe`,
    `-c.mac.artifactName=InterviewNote${tag}-\${version}-\${arch}.\${ext}`,
    `-c.linux.artifactName=InterviewNote${tag}-\${version}.\${ext}`
  ];
}

module.exports = { applyLicenseConfig, artifactNameArgs, CONFIG_PATH };
