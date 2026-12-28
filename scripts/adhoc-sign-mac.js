'use strict';

// electron-builder afterPack hook. With no Apple certificate the packed .app
// would be unsigned, which Apple Silicon reports as "damaged". Ad-hoc signing
// (free, no Apple account) makes it a normal "unidentified developer" app that
// users can allow in System Settings. Skipped when a real certificate is set.
//
// macOS ties Screen Recording and the other permissions to the signature, and an ad-hoc one is different
// in every build. MAC_SIGN_IDENTITY names a self-made certificate that keeps it the same (docs/SIGNING.md).
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function adhocSignMac(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (process.env.CSC_LINK) return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const entitlements = path.join(context.packager.projectDir, 'build', 'entitlements.mac.plist');
  execFileSync('codesign', ['--force', '--deep', '--sign', process.env.MAC_SIGN_IDENTITY || '-', '--entitlements', entitlements, app], { stdio: 'inherit' });
  console.log(`[adhoc-sign] ${app} (${process.env.MAC_SIGN_IDENTITY || 'ad-hoc: users must allow permissions again'})`);
};
