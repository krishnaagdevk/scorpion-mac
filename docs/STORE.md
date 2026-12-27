# Microsoft Store

Microsoft signs Store packages itself, so there is no certificate to buy and no SmartScreen warning
for people who install from the Store. The `.exe` downloads on the website stay unsigned.

## First time

1. Register as an individual developer (free) at https://storedeveloper.microsoft.com and reserve the
   name **InterviewNote**. If it is taken, the app needs another name.
2. In Partner Center open the app -> Product identity, and copy the three values into `build.appx`
   in `package.json`, replacing the placeholders:

   | Partner Center                              | `package.json`         |
   | ------------------------------------------- | ---------------------- |
   | Package/Identity/Name                       | `identityName`         |
   | Package/Identity/Publisher (`CN=...`)       | `publisher`            |
   | Package/Properties/PublisherDisplayName     | `publisherDisplayName` |

## Every release

1. Raise `version` in `package.json`.
2. Run `npm run build:store`. It makes `dist/InterviewNote-Store.appx`, the paid edition with the
   licence lock on. "AppX is not signed" in the output is expected.
3. Upload that file in Partner Center and submit.

## What the listing must say

Policies: https://learn.microsoft.com/windows/apps/publish/store-policies

- At the very start of the description: the app needs other software (Node.js, OpenCode, Google
  Antigravity, Chrome or Edge) and downloads Node.js, OpenCode and Antigravity on first launch.
- Its windows are hidden from screen capture and the taskbar by default.
- It has a 20-minute trial, then needs a pass bought outside the Store.
- A privacy policy link: which audio, screenshots and text are sent, and to whom.
- `runFullTrust`: "Electron desktop app; needs global shortcuts, screenshots and helper programs."

## Risks in review

- Silent installs on first launch may be rejected. The fix would be to ask the user first.
- Hiding from screen capture may be questioned. Describe it plainly and do not leave it out.
