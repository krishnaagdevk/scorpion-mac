# Passes (optional paywall) and CLI installers

## How it is switched on or off

The lock is decided **when you build**, not by the user's environment:

| Build | Command | Lock |
| --- | --- | --- |
| Internal (default) | `npm run build:internal` or `npm run build` | Off. App behaves exactly as before. |
| Public | `npm run build:public` (or `build:win:public`) | On. |

The live server and its public key are in `scripts/license-config.js`, so a public build needs no setup.
It stops if `SCORPION_LICENSE_SERVER_URL` or `SCORPION_LICENSE_PUBLIC_KEY` is set to something else:
an app with the wrong key rejects every pass.

**Buy a pass** opens `buyUrl` from `src/services/license/config.json` (https://interviewnote.tech/#pricing).
When testing against your own server it opens that server's `/buy`, unless `SCORPION_LICENSE_BUY_URL` is set.

The build writes these into `src/services/license/config.json`, packages, then restores the file.
In a packaged app, environment variables cannot turn the lock off.

## Test it locally (unpackaged app)

1. In `scorpion-server`: `npm run keys -- --dev`, `npm run db:local`, `npm run dev`
   (`.dev.vars` needs `DEV_TEST_PAYMENTS=1` for the fake payment).
2. In this repo (new terminal), using the PUBLIC KEY printed in step 1:

   ```powershell
   $env:SCORPION_LICENSE_ENFORCED = "true"
   $env:SCORPION_LICENSE_SERVER_URL = "http://localhost:8787"
   $env:SCORPION_LICENSE_PUBLIC_KEY = "<PUBLIC KEY>"
   npm start
   ```
3. The badge shows "Free trial: 20 min left"; it warns at 5 minutes and the paywall appears by itself
   at 0. Press **Buy a pass**, pick a plan, press **Fake a successful payment**, copy the code, paste it
   in the app, press **Unlock**. The badge shows "Pass until ...".
4. Unset `SCORPION_LICENSE_ENFORCED` (or set it to `false`) and restart: no lock.

Useful checks:
- Delete `cache/license.json` and restart: same device id, the trial is not reset.
- To see expiry without waiting, run in `scorpion-server`, then close the app, delete `cache/license.json`
  (the saved trial code stays valid otherwise) and start it again:
  `npx wrangler d1 execute scorpion --local --command "UPDATE trials SET expires_at = 0"`.
- Open `/admin` and turn on **Free mode**, restart the app: it unlocks itself.
- Ban the device id (see `cache/license.json`) in `/admin`, restart: "device blocked".

To go live (Razorpay keys, webhook, test-mode run), follow "Deploy / go live" in `scorpion-server/README.md`.

## Behaviour

- The trial is 20 minutes from the first successful contact with the server, tracked there against a
  hash of the machine id (Windows `MachineGuid`, macOS `IOPlatformUUID`, Linux `/etc/machine-id`).
  It ends on time, even mid-session. If the machine id cannot be read there is no trial.
- Plans and prices come from the server (edited in `/admin`).
- A pass entered while time is left is added after it.
- There are two passes, 1 day (24 hours) and 1 week (7 days), both counted from payment. Only their prices change in `/admin`.
- The trial and a pass both end on time, also mid-session. From an hour before a pass ends the app says so:
  a box when the app is opened, a small bar if it is already running, and the bar again at 10 minutes.
- **Free mode** (`/admin` -> Settings) unlocks everyone who is not banned. An app picks it up at launch, when
  its trial or pass ends, on **Check again**, or at the hourly check. Switched off, free access ends the next
  time the app is started; a session that is already open keeps it until midnight (India time), so nobody is
  cut off mid-interview. An app that cannot reach the server at launch also keeps it until midnight.
  While it stays on, an open app renews its free day in the last two hours, so it never locks at midnight. The
  same switch makes the website show only the free offer and stops all sales; plan prices are kept.
  Meanwhile the app hides the pass line, **Buy / enter code** and **Settings -> Pass**, also for paid passes.
- Offline: an unexpired trial or pass keeps working; a new trial needs the server.
- Locked: AI answers, transcription and the mobile companion's actions are refused.
- A moved-back system clock locks the app until the clock is fixed.
- The computer id under **Settings -> Pass** and on the lock screen is what `/admin` finds a computer by.
- A ban is saved on the computer and cleared only when the server says the device is not banned; a running app re-checks hourly.
- Windows portable builds are named `Sidenote-personal.exe` (internal) and `Sidenote.exe` (public); the installer, mac and linux files follow the same `-personal` rule.
- **Buy / enter code** beside the badge, or **Settings -> Pass**, takes a code while the app is still unlocked.
- Buying: pay on the website (or `<server>/buy`), then paste the code in that box. The first
  computer to use a code keeps it.
- Lost code: open `<server>/recover` and enter the Razorpay payment id.

## Installing missing CLIs

Settings -> Antigravity shows whether `agy` is installed. If not, **Install Antigravity CLI** asks for
confirmation, downloads Google's official installer (`https://antigravity.google/cli/install.ps1` or
`install.sh`, official host only), runs it, then re-checks. Run `agy` once in a terminal to sign in.
OpenCode already installs itself from the **Sync** button in its settings.

## Version kill switch (public builds)

At every launch (and hourly) the app asks `POST /api/v1/app/startup-check` with its version, platform and
device id. The answer also carries ban, free mode and prices; only an older server needs `/api/status` too.
In `/admin` -> **App versions** you set each version to Active, Soft update or Blocked, and set the latest
version, message (`{version}` and `{latest}` are filled in) and download link. No redeploy. A version that is
not listed is active, or gets a soft update when older than the latest version. With no link set, the
website download link for the user's system is used.

- **Active**: nothing shown. **Soft update**: a dismissible banner with a Download button.
- **Blocked**: a full-screen "Update Required" box; AI, transcription and the mobile companion refuse to run.
  A block is saved on the computer, so going offline does not lift it. **Check again** re-asks the server.
- Until the first answer (4 second timeout) the app is locked on "Checking for updates...".
- Server unreachable: allowed for `startupCheck.offlineGraceHours` (default 168) after the last good answer,
  then locked. `0` means the server must answer on every launch. Set in `src/services/license/config.json`
  with `startupCheck.timeoutMs` if you want a different timeout.
- Internal builds (no server URL) never check, so the kill switch applies to public builds only.
