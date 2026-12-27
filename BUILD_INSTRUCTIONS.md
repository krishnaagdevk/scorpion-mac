# Build & Packaging Instructions — Sidenote

This guide explains how to package **Sidenote** into distributable desktop builds for Windows, macOS, and Linux using `electron-builder` and [scripts/run-build.js](./scripts/run-build.js).

---

## Build Configuration Overview

All packaging settings live in [package.json](./package.json) under `"build"`:

| Setting                      | Value                                                                  |
| :--------------------------- | :--------------------------------------------------------------------- |
| **Application Name**         | `Sidenote`                                                             |
| **App ID**                   | `com.sidenote.desktop`                                                 |
| **Publisher Name**           | `Sidenote`                                                             |
| **Windows Portable Output**  | `dist/Sidenote.exe`                                                    |
| **Windows Installer Output** | `dist/Sidenote-Setup.exe` (NSIS, selectable install directory)         |
| **macOS Outputs**            | `dist/` (`.dmg`, `.zip`)                                               |
| **Linux Output**             | `dist/` (`AppImage`)                                                   |
| **Primary Icons**            | `assets/icon.ico` (Windows), `assets/icon.png` (macOS / Linux)    |

### Why Builds Use `scripts/run-build.js`

Running `npm run build` invokes [scripts/run-build.js](./scripts/run-build.js), which:

1. Clears `ELECTRON_RUN_AS_NODE` from the environment so Electron helper binaries behave correctly during packaging.
2. Detects your host platform (`win32`, `darwin`, `linux`) or accepts shorthand flags (`win`, `mac`, `linux`).
3. Spawns `electron-builder` directly via Node without relying on shell shims.

---

## Prerequisites

1. **Node.js 22.12+** and **npm**
2. Installed dependencies:
   ```bash
   npm ci
   ```
3. Application icon assets present in [assets/](./assets/):
   - `assets/icon.ico` (for Windows portable `.exe` and NSIS installer)
   - `assets/icon.png` (for macOS and Linux packages)
4. Verify the app runs cleanly and passes tests before packaging:
   ```bash
   npm test
   npm start
   ```

---

## Build Commands

### Windows Portable Executable (`dist/Sidenote.exe`)

Single portable executable requiring no installation wizard:

```bash
npm run build:win
```

_(On Windows, `npm run build` also defaults to the portable Windows target.)_

### Windows Installer (`dist/Sidenote-Setup.exe`)

Builds an NSIS installer with customizable install directory, desktop shortcut, and Start Menu entry:

```bash
npm run build:installer
```

### macOS & Linux Packages

```bash
# macOS (.dmg and .zip) for this Mac's chip
npm run build:mac

# macOS .dmg files for both Intel and Apple Silicon
npm run build:mac:all

# Linux (AppImage)
npm run build:linux
```

_(Platform cross-compilation constraints of `electron-builder` apply—for best results, package macOS builds on macOS.)_

---

## Credential & Privacy Safety in Packaged Builds

- **No `.env` or API Keys Bundled**: By design, [package.json](./package.json) does **not** copy `.env` into `extraResources`. Never embed personal API keys inside a distributable archive.
- **OS-Encrypted Local Storage**: When users enter Gemini or custom endpoint keys inside the packaged app's **Settings** UI, Sidenote encrypts them per user and per machine using Electron's `safeStorage`.
- **Local Pre-Flight Checks**: Built-in environment and readiness diagnostics let users confirm their local audio devices, AI CLI/API setup, and screen-share isolation flags before launching sessions.

---

## Customizing Application Icons

If you update Sidenote's branding icon:

1. Save a high-resolution square PNG (**256×256**, required for the `.ico`) at `assets/icon.png`.
2. Generate `assets/icon.ico` directly using the included helper:
   ```bash
   node scripts/png-to-ico.js assets/icon.png assets/icon.ico
   ```
3. Rebuild with `npm run build:win` or `npm run build:installer`.

See [assets/README.md](./assets/README.md) for more details.

---

## Verification & Troubleshooting

### Verify Portable Build Locally

```bash
./dist/Sidenote.exe
```

Confirm that:

- The overlay window launches cleanly (`InterviewNote` in Windows Task Manager).
- Settings, speech transcription, and your configured AI provider initialize as expected.
- No developer `.env` file or personal keys were packaged inside `dist/win-unpacked/resources/`.

### Upgrading from Scorpion

- Saved settings, keys and history stay in `%APPDATA%\scorpion` (the folder used before the rename to Sidenote).
- The new app ID (`com.sidenote.desktop`) installs beside an old Scorpion install. Uninstall the old Scorpion install after switching.

### Common Issues

- **`EBUSY` / File Lock Errors in `dist/` on Windows**: Close any running `Sidenote.exe` instance before rebuilding, or clean `dist/` first:
  ```powershell
  Remove-Item -Recurse -Force dist
  npm run build:win
  ```
- **Icon Not Updating After Replacement**: Make sure both `assets/icon.png` and `assets/icon.ico` are updated (Windows Explorer may cache thumbnail previews until restarted or moved).
- **Missing `electron-builder` Binary**: Run `npm ci` to ensure `devDependencies` are installed.
