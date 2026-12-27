# Assets Directory

This folder stores application icons and visual packaging assets referenced by [package.json](../package.json).

---

## Active Application Icons

| File | Usage | Referenced In |
| :--- | :--- | :--- |
| `icon.ico` | Windows application, portable `.exe`, NSIS installer & uninstaller icon | `build.win.icon`, `build.portable.icon`, `build.nsis.*` in `package.json` |
| `icon.png` | macOS & Linux application package icon | `build.mac.icon`, `build.linux.icon` in `package.json` |

---

## Generating or Updating Icons

Sidenote includes a lightweight PNG-to-ICO converter at [scripts/png-to-ico.js](../scripts/png-to-ico.js):

1. Place a square PNG (RGBA; the source for the `.ico` must be exactly **256×256**) at `assets/icon.png`.
2. Convert it to Windows `.ico` format:
   ```bash
   node scripts/png-to-ico.js assets/icon.png assets/icon.ico
   ```
3. Package the app to embed the updated icon:
   ```bash
   npm run build:win
   ```

For more packaging options, see [BUILD_INSTRUCTIONS.md](../BUILD_INSTRUCTIONS.md).
