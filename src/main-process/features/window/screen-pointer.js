const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const COMPILE =
  "$ErrorActionPreference='Stop'; Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Core -TypeDefinition $env:SCREEN_POINTER_SOURCE;";

// Starts screen-pointer.cs. Through cmd: Windows ends a direct child together with a killed app,
// and then nothing would put the normal pointer back.
function runHelper(call) {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const powershell = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return spawn(
    path.join(root, 'System32', 'cmd.exe'),
    ['/d', '/s', '/c', `""${powershell}" -NoProfile -NonInteractive -Command "${COMPILE} ${call}""`],
    {
      windowsHide: true,
      windowsVerbatimArguments: true,
      env: {
        ...process.env,
        SCREEN_POINTER_SOURCE: fs.readFileSync(path.join(__dirname, 'screen-pointer.cs'), 'utf8')
      }
    }
  );
}

// macOS: the script goes in as text, because osascript cannot read files inside the packaged app.
function runMacHelper(hideFromCapture) {
  const source = fs.readFileSync(path.join(__dirname, 'screen-pointer-mac.js'), 'utf8');
  return spawn('/usr/bin/osascript', [
    '-l', 'JavaScript', '-e', source, String(process.pid), String(hideFromCapture)
  ]);
}

const HELPERS = {
  win32: {
    start: (hideFromCapture) => runHelper(`[ScreenPointer]::Run(${process.pid}, $${hideFromCapture})`),
    stop: (child) => child.stdin.end(), // it puts the normal pointer back first
    restore: () => runHelper('[ScreenPointer]::Restore()').on('error', () => {})
  },
  darwin: {
    start: runMacHelper,
    stop: (child) => child.kill(), // macOS puts the normal pointer back
    restore: () => {}
  }
};

// Draws the app's pointer over the whole screen (Windows and macOS). onChange(active) tells when it does;
// until then, or if it cannot, the page draws the pointer inside the window only.
function createScreenPointer({ onChange, isHiddenFromCapture = () => true, helper = HELPERS[process.platform] }) {
  let child = null;

  function stop() {
    const old = child;
    child = null;
    if (old) helper.stop(old);
    return old;
  }

  function start() {
    if (child || !helper) return;
    const current = helper.start(Boolean(isHiddenFromCapture()));
    child = current;
    current.stdin.on('error', () => {});
    current.on('error', (error) => console.warn('Screen pointer failed:', error.message));
    current.stderr.on('data', (data) => console.warn('Screen pointer:', String(data).trim()));
    current.stdout.on('data', (data) => {
      if (child === current && String(data).includes('ready')) onChange(true);
    });
    current.on('close', () => {
      if (child !== current) return;
      // Ended by itself or by someone else: it may not have put the normal pointer back.
      child = null;
      onChange(false);
      helper.restore();
    });
  }

  return {
    set(on) {
      if (on) return start();
      if (stop()) onChange(false);
    },
    stop
  };
}

module.exports = { createScreenPointer };
