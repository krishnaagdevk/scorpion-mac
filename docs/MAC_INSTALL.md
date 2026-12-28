# Installing InterviewNote on macOS

InterviewNote for Mac is not notarized by Apple (that needs a paid developer account), so macOS shows a
warning the first time. The app is the same code as the Windows build; you just have to tell macOS
you trust it. It needs **macOS 12 or later**. Use the `.dmg` that matches your Mac
(Apple menu > About This Mac shows the chip or processor):

- `InterviewNote-personal-<version>-arm64.dmg` for Apple Silicon (M1 and later)
- `InterviewNote-personal-<version>-x64.dmg` for Intel

(The public build has no `-personal` in the name. To make both files yourself: `npm ci`, then
`npm run build:mac:all`; they appear in `dist/`.)

## Easiest: one command, every Mac

In Terminal, from the folder with `install-mac.sh`:

```bash
bash install-mac.sh                 # downloads the right file for this Mac
bash install-mac.sh some-file.dmg   # or uses a file you already have
```

It checks the app, puts it in Applications and starts it without the "Apple could not verify" warning, which
on macOS 15 and later (every M4 Mac) cannot be passed with right-click > Open.

## Installed by itself

On its first start InterviewNote installs what is missing: OpenCode, Antigravity (you pick a Google account),
Google Chrome when there is no Chrome, Chromium or Edge, and on macOS 12 the BlackHole audio driver (its
installer asks for your password, then restart the Mac). macOS lets nobody automate its permission
questions: allow the microphone, computer audio and Screen Recording when asked. What happened is written
to `~/Library/Application Support/scorpion/cli-setup.log`.

## By hand

Open the `.dmg` and drag **InterviewNote** into **Applications**.

## First launch — pick one method

**Method 1: System Settings (macOS 13 and later)**
1. Open InterviewNote from Applications. macOS says it can't verify the app. Click **Done**.
2. Open **System Settings → Privacy & Security**, scroll to **Security**.
3. Click **Open Anyway** next to "InterviewNote was blocked", then confirm with your password.

**Method 2: Right-click (macOS 12 and earlier)**
Right-click InterviewNote → **Open** → **Open**.

**Method 3: Terminal (fixes the "InterviewNote is damaged and can't be opened" message)**
```bash
xattr -cr /Applications/InterviewNote.app
```
Then open the app normally.

## Permissions to allow

- **Microphone**: for live transcription.
- **Screen Recording** (System Settings → Privacy & Security → Screen Recording): for screenshots.
  Quit and reopen InterviewNote after enabling it. If it is on but macOS still asks (after an update),
  remove InterviewNote from the list with the minus button and add it again.

- **Computer audio** (macOS 13 and later): for the Host side of the transcription. From macOS 14.2 it is
  listed as **System Audio Recording Only** and does not need Screen Recording.

Live transcription also needs **Google Chrome**, see above.

## iPhone and iPad

Apple does not let an iPhone app listen to other apps or float above them, and the toolkit this app
is built with does not run on iOS. Instead the iPhone shows the live transcript and answers of the
app on your Mac, and can ask questions and take screenshots of the Mac:

1. Connect the iPhone and the Mac to the same Wi-Fi.
2. On the Mac: **Settings > App > iPhone or other phone**, switch it on.
3. Point the iPhone's camera at the QR code and open the link in Safari.

If macOS asks whether InterviewNote may accept incoming connections, choose **Allow**. The code
changes every time the app starts, so scan it again then. The connection is not encrypted: use it on
your own Wi-Fi or the iPhone's hotspot, not on public Wi-Fi.

## Computer audio on macOS 12

macOS 12 has no way for an app to hear other apps. The free [BlackHole](https://existential.audio/blackhole/)
driver adds one. InterviewNote opens its installer on the first start. To do it yourself, from the source folder, run `./setup-mac-audio.sh`; `./setup-mac-audio.sh --undo` puts the
normal output back. By hand:

1. Install **BlackHole 2ch** and restart the Mac.
2. Open **Audio MIDI Setup**, press **+**, choose **Create Multi-Output Device**, and tick your speakers
   or headphones and **BlackHole 2ch**.
3. Choose that device in **System Preferences > Sound > Output**, and restart InterviewNote.

The volume keys do not work with this output.

On speakers the microphone hears the host too. While Host is on, InterviewNote compares the microphone with
the computer's sound and silences what is only the speakers. Speaking over the host works when you are
clearly louder than the speakers, so quiet words said at the same time can be lost. Headphones avoid this.

## Mac limitations

- On macOS 12 computer audio needs an extra driver, see above. macOS 13 and later do not.
- **Other people can see InterviewNote when you share your entire screen.** macOS has no supported way to prevent it.
  Share one window or one browser tab instead.
- The Dock icon is hidden. Quit with the in-app quit shortcut or from Activity Monitor.
- Mac builds are less tested than Windows.

## Privacy

API keys are stored in the macOS Keychain. When you use a cloud AI or speech provider, the
transcripts and screenshots you send go to that provider.
