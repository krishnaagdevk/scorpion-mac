# InterviewNote on macOS: guide for the website

This file is for whoever (person or AI assistant) updates the InterviewNote website, which lives in a
separate project. It says how the Mac app differs from the Windows app.

## The main rule: Alt on Windows is Option on Mac

Every shortcut written as **Alt + ...** for Windows is **Option + ...** on a Mac (the Option key is
marked ⌥). It is the same physical shortcut in the app, only the key's name differs.

- Where the website shows shortcuts to everyone, show both, for example "Alt+Shift+M (Windows) /
  Option+Shift+M (Mac)", or switch the label by the visitor's operating system.
- Do not replace Alt on Windows pages or Windows instructions.

## Shortcuts

These are the defaults. Users can change them in Settings.

| Action | Windows | Mac |
|---|---|---|
| Transcription | Alt+Shift+T | Option+Shift+T |
| Q&A Window | Alt+Shift+Q | Option+Shift+Q |
| Screenshot | Alt+Shift+S | Option+Shift+S |
| Ask AI | Alt+Shift+A | Option+Shift+A |
| Screen AI | Alt+Shift+E | Option+Shift+E |
| Suggest | Alt+Shift+G | Option+Shift+G |
| Notes | Alt+Shift+N | Option+Shift+N |
| Insights | Alt+Shift+I | Option+Shift+I |
| Clear Chat | Alt+Shift+C | Option+Shift+C |
| Hide | Alt+Shift+X | Option+Shift+X |
| Hide / Restore All | Alt+Shift+V | Option+Shift+V |
| Hide / Show Main | Alt+Shift+W | Option+Shift+W |
| Toggle Stealth | Alt+Shift+H | Option+Shift+H |
| Move Window Left | Alt+Shift+Left | Option+Shift+Left |
| Move Window Right | Alt+Shift+Right | Option+Shift+Right |
| Move Window Up | Alt+Shift+Up | Option+Shift+Up |
| Move Window Down | Alt+Shift+Down | Option+Shift+Down |
| Size Preset 1 | Alt+Shift+1 | Option+Shift+1 |
| Size Preset 2 | Alt+Shift+2 | Option+Shift+2 |
| Size Preset 3 | Alt+Shift+3 | Option+Shift+3 |
| Size Preset 4 | Alt+Shift+4 | Option+Shift+4 |
| Ghost / Click-Through | Alt+Shift+P | Option+Shift+P |
| Pointer Stealth | Alt+Shift+M | Option+Shift+M |
| Hidden Select & Copy | Alt+Shift+K | Option+Shift+K |
| Dock to Top | Alt+Shift+D | Option+Shift+D |

## Install and permissions on Mac

- Needs macOS 12 or later. There are separate downloads for Apple Silicon (arm64) and Intel (x64).
- The app is not notarized by Apple, so macOS warns on first launch. On macOS 12: right-click the app,
  choose **Open**, then **Open**. On macOS 13 and later: **System Settings > Privacy & Security >
  Open Anyway**.
- Permissions: **Microphone** (live transcription) and **Screen Recording** (screenshots). Quit and
  reopen the app after allowing Screen Recording.
- Live transcription also needs **Google Chrome**.
- Hearing computer audio on macOS 12 needs the free BlackHole driver. macOS 13 and later do not.

## Do not claim these for Mac

- **Do not say the app is invisible or hidden during screen sharing on a Mac.** Other people can see it
  when the entire screen is shared. In a live screen stream test on macOS 12.7.6, a window with the
  app's capture protection was fully visible. On macOS 15 and later, apps that use Apple's
  ScreenCaptureKit also capture protected windows.
- A screenshot that leaves the app out does not prove a live screen share will.
- Do not promise that the app's own pointer (Option+Shift+M) or the Option+Shift+K selection box is
  hidden from a shared Mac screen. Neither was tested on its own, and both rely on the same protection.
- What Mac users can do: share one window or one browser tab instead of the entire screen.
- Mac builds are less tested than Windows.

Screen-share claims written for Windows must be labelled as Windows only.
