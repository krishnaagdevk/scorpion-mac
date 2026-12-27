'use strict';

// electron-builder afterPack hook. Turns off the developer switches in the packed program: without this
// anyone can run their own code inside InterviewNote.exe (ELECTRON_RUN_AS_NODE, NODE_OPTIONS) or attach a
// debugger to it (--inspect). Runs before signing, because it changes the program file.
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

exports.default = async function hardenElectron(context) {
  await flipFuses(programPath(context), FUSES);
  await require('./adhoc-sign-mac').default(context); // macOS: sign after the change
};
