'use strict';

// electron-builder afterPack hook. Turns off the developer switches in the packed program: without this
// anyone can run their own code inside InterviewNote.exe (ELECTRON_RUN_AS_NODE, NODE_OPTIONS) or attach a
// debugger to it (--inspect). Runs before signing, because it changes the program file.
const { execFileSync } = require('child_process');
const path = require('path');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');

const FUSES = {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false
};

function programPath({ electronPlatformName, appOutDir, packager }) {
  const name = packager.appInfo.productFilename;
  if (electronPlatformName === 'darwin') return path.join(appOutDir, `${name}.app`);
  return path.join(appOutDir, electronPlatformName === 'win32' ? `${name}.exe` : packager.executableName);
}

// The small program that sends the Mac's sound through BlackHole on macOS 12 (services/system/mac-setup.js).
function buildAudioHelper({ appOutDir, packager, arch }) {
  const cpu = { 1: 'x86_64', 3: 'arm64' }[arch]; // electron-builder's Arch
  const resources = path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources');
  try {
    execFileSync('swiftc', [
      '-O', '-suppress-warnings', '-target', `${cpu}-apple-macos12.0`,
      '-o', path.join(resources, 'mac-audio-route'),
      path.join(__dirname, 'mac-audio-route.swift')
    ], { stdio: 'inherit' });
  } catch (error) {
    // Only macOS 12 misses it, so the build goes on.
    console.warn(`[audio-helper] NOT built, macOS 12 users must set up sound by hand: ${error.message}`);
  }
}

exports.default = async function hardenElectron(context) {
  await flipFuses(programPath(context), FUSES);
  if (context.electronPlatformName === 'darwin') buildAudioHelper(context);
  await require('./adhoc-sign-mac').default(context); // macOS: sign after the change
};
