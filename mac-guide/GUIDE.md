# InterviewNote on a Mac: what happens and what to do

This is the text and picture order for the website. Every picture is a real screen from an Intel Mac
on **macOS 12.7.6**, with red circles and step numbers added.

---

## Part A. Shown BEFORE the download (short)

**Before you download, here is what will happen.** All of it is expected.

1. **Your Mac will warn you** that Apple cannot check the app. This happens because InterviewNote is
   not notarized by Apple. You allow it once.
2. **Your Mac will ask for two permissions:** Microphone (to hear you) and Screen Recording
   (for screenshots). You can change either one later.
3. **macOS 12 only:** to hear the other person, you install a free audio driver called **BlackHole**,
   and **you must restart your Mac**. macOS 13 and later do not need it.
4. **Screen sharing:** on a Mac, others **can see** InterviewNote if you share your **entire screen**.
   Share one window or one browser tab instead.

You need: macOS 12 or later, Google Chrome, an internet connection, and your Mac's password.
Time: about 10 minutes, including the restart on macOS 12.

**Which file?** Apple menu > About This Mac. "Chip: Apple M..." means **Apple Silicon**.
"Processor: ... Intel" means **Intel**.

---

## Part B. The full guide

### Step 1. Install the app
Open the downloaded `.dmg` file. Drag **InterviewNote** onto **Applications**.

![Drag InterviewNote onto Applications](images/01-drag-to-applications.webp)

### Step 2. Open it the first time
Open InterviewNote from Applications. This warning appears. Click **OK**. Nothing is wrong.

![Apple cannot check the app: click OK](images/02-first-warning.webp)

Then use **one** of these two ways.

**Way 1: System Preferences.** Apple menu > System Preferences > Security & Privacy > General.
Click the lock (1) and enter your password, then click **Open Anyway** (2).

![Click the lock, then Open Anyway](images/03-open-anyway.webp)

**Way 2: Right-click.** In Applications, hold **Control** and click InterviewNote, then choose **Open**.

![Right-click the app and choose Open](images/04-right-click-open.webp)

The warning now has an **Open** button. Click it.

![Click Open](images/05-confirm-open.webp)

> **macOS 15 and later:** the right-click way no longer works. Use
> System Settings > Privacy & Security > **Open Anyway**.

> **If macOS says the app "is damaged":** open Terminal, paste
> `xattr -cr /Applications/InterviewNote.app`, press Return, then open the app.
> Only do this for the file downloaded from interviewnote.tech.

The first start can take up to a minute. Wait for the window.

### Step 3. Allow screenshots (Screen Recording)
The first time you take a screenshot, macOS asks. Click **Open System Preferences**.

![Screen Recording request](images/06-screen-prompt.webp)

Click the lock (1), then tick **InterviewNote** (2).

![Tick InterviewNote under Screen Recording](images/07-screen-recording-tick.webp)

**Then quit InterviewNote and open it again.** The permission does not work until you do.

### Step 4. Allow the microphone
Press **Listen** the first time. Click **OK**.

![Microphone request: click OK](images/08-mic-prompt.webp)

Clicked "Don't Allow" by mistake? Security & Privacy > Privacy > **Microphone** (1), tick
**InterviewNote** (2).

![Tick InterviewNote under Microphone](images/09-microphone-tick.webp)

---

### Step 5 to 9 are for macOS 12 only
On macOS 13 or later, skip to "You are ready".

**Why BlackHole?** macOS 12 gives apps no way to hear the sound of other apps. BlackHole is a free,
open-source audio driver that passes your Mac's sound to InterviewNote. It is made by Existential
Audio, not by InterviewNote. It needs no change to your Mac's security settings.

### Step 5. Download BlackHole 2ch
Go to <https://existential.audio/blackhole/>. Donating is optional. Choose the **2ch** version.

![BlackHole website](images/10-blackhole-website.webp)

### Step 6. Install it
Open the downloaded `.pkg` file. Note the line circled in red: **a restart is required**. Click
**Continue**.

![Installer welcome: restart is required](images/11-installer-welcome.webp)

Click **Continue** on the licence page, then **Agree**.

![Agree to the licence](images/12-installer-agree.webp)

Click **Install**.

![Click Install](images/13-installer-install.webp)

Enter your Mac password (or use Touch ID) and click **Install Software**. Your password goes to
macOS only.

![Enter your Mac password](images/14-installer-password.webp)

### Step 7. Restart your Mac (required)
When the installer says it finished, close it. Click the **Apple menu** (1) > **Restart** (2).
**Do not skip this.** BlackHole may not show up or work until you restart.

![Apple menu, then Restart](images/15-restart.webp)

### Step 8. Send sound to your speakers and to InterviewNote
Open **Audio MIDI Setup** (press Command + Space and type its name). Click **+** (1), then
**Create Multi-Output Device** (2).

![Create a Multi-Output Device](images/16-create-multi-output.webp)

Tick your speakers or headphones **and BlackHole 2ch** (1). Tick **Drift Correction** for
BlackHole 2ch (2).

![Tick both devices](images/17-tick-both.webp)

*In these pictures the device is named "Speakers + InterviewNote". Yours will be named
"Multi-Output Device". Both work.*

### Step 9. Choose it as the sound output
System Preferences > Sound > **Output** (1), then click your Multi-Output Device (2).
Quit InterviewNote and open it again.

![Choose the Multi-Output Device](images/18-choose-output.webp)

- The volume keys do **not** work with this output. Set the volume inside Zoom, Meet or your player.
- To go back to normal sound, choose **Internal Speakers** in the same list.
- After unplugging headphones or restarting, check this list if InterviewNote stops hearing the call.

---

## You are ready
Press **Listen** (1) to start, or **Screenshot** (2) to show the AI your screen. Read the line at the
bottom (3) before you share your screen.

![The app, ready](images/19-app-ready.webp)

On a Mac keyboard, **Alt** in a shortcut is the **Option** key.

## Common problems

| Problem | Fix |
|---|---|
| "Open Anyway" is not there | Try to open the app once more, then look again. |
| Screenshot shows only your wallpaper, or an error | Tick Screen Recording, then quit and reopen the app. |
| It hears you but not the other person (macOS 12) | Sound output must be the Multi-Output Device. Then reopen the app. |
| BlackHole is not in the list | Restart the Mac. |
| No sound from the speakers | In Audio MIDI Setup, check your speakers are ticked in the Multi-Output Device. |

Only use InterviewNote where AI help is allowed.
