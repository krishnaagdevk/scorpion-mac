'use strict';

// electron-builder appxManifestCreated hook. Its template targets a 2016 Windows and cannot
// declare the microphone, so correct both before the Microsoft Store package is made.

const fs = require('fs');

function patchManifest(xml) {
  const out = xml
    .replace(/MinVersion="[^"]*"/, 'MinVersion="10.0.17763.0"')
    .replace(/MaxVersionTested="[^"]*"/, 'MaxVersionTested="10.0.26100.0"')
    .replace('</Capabilities>', '  <DeviceCapability Name="microphone"/>\n  </Capabilities>');
  if (!/10\.0\.17763\.0.*10\.0\.26100\.0/.test(out) || !out.includes('DeviceCapability')) {
    throw new Error('The Store manifest template changed; update scripts/store-manifest.js.');
  }
  return out;
}

exports.default = async (file) =>
  fs.writeFileSync(file, patchManifest(fs.readFileSync(file, 'utf8')));
exports.patchManifest = patchManifest;
