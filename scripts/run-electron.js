'use strict';

// Launcher that strips ELECTRON_RUN_AS_NODE before spawning the Electron binary.
// Without this, shells that already export ELECTRON_RUN_AS_NODE=1 (some IDE
// terminals do) cause `electron .` to start in pure-Node mode — no window, and
// `require('electron')` returns a path string instead of the Electron API.

const { spawn } = require('child_process');
require('./build-preload').build();
const electronBinary = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const rawArgs = process.argv.slice(2);
const isSilent = rawArgs.includes('--silent') || rawArgs.includes('--detached');
const passThroughArgs = rawArgs.filter((arg) => arg !== '--silent' && arg !== '--detached');

const args = ['.', ...passThroughArgs];
const child = spawn(electronBinary, args, {
  stdio: isSilent ? 'ignore' : 'inherit',
  detached: isSilent,
  windowsHide: isSilent,
  env
});

if (isSilent) {
  child.unref();
  process.exit(0);
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});

child.on('error', (err) => {
  console.error('[run-electron] Failed to spawn Electron:', err.message);
  process.exit(1);
});
