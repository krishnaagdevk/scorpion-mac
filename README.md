# Sidenote

**An AI-powered Technical Interview Prep & Meeting Co-Pilot for developers.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./package.json)
[![Electron](https://img.shields.io/badge/Electron-28-47848F.svg?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933.svg?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Repository](https://img.shields.io/badge/GitHub-krishnaagdevk%2FScorpion-181717.svg?logo=github)](https://github.com/krishnaagdevk/Scorpion)

---

## Overview

**Sidenote** is a lightweight desktop co-pilot designed to keep software engineers focused and organized during **mock technical interviews, coding practice, study sessions, and live team meetings**. Instead of juggling multiple browser tabs or losing editor context, Sidenote brings live speech transcription, structured technical explanations, screen-context analysis, and session note-taking together in a calm, distraction-free workspace alongside your IDE.

### Key Pillars

- **Stay in Flow**: Dockable, compact glass overlay with optional click-through mode so you can keep typing in VS Code or your editor without constant Alt-Tabbing.
- **Structured Technical Clarity**: Streams clear coding and architecture breakdowns with complexity summaries, edge-case callouts, and multi-language translation—not vague walls of text.
- **Meeting & Prep Productivity**: Real-time transcription merges spoken questions smoothly into context for one-click **Suggest**, **Notes**, and **Insights**, or exports directly to Markdown.
- **Privacy-First Local Architecture**: API keys are encrypted at rest with OS-backed credential storage (`safeStorage`), remote/LAN mobile sync is opt-in and token-protected, and optional screen-share window isolation keeps your private notes out of shared presentations.

---

## Features

### 1. Live Speech Transcription & Meeting Insights
- **Dual-Channel Audio Capture**: Capture microphone input, desktop/system audio, or both simultaneously with a 16 kHz Web Audio processing pipeline and clean utterance merging.
- **Cloud + Offline Speech Engines**:
  - **Google Chrome speech recognition** for the microphone and computer audio: English, Hindi and Hinglish, free, needs internet.
- **One-Click Conversation Aids**:
  - **Suggest (`Alt+Shift+G`)**: Concise, speakable talking points grounded in recent transcript context.
  - **Notes (`Alt+Shift+N`)**: Structured summary notes generated from selected context.
  - **Insights (`Alt+Shift+I`)**: Actionable takeaways, follow-ups, and key observations.

### 2. Interview Q&A Companion Window (`Alt+Shift+Q`)
- **Two Dedicated Views**:
  - **Flashcard Mode**: Fast-scanning layout highlighting key points and clean solutions.
  - **Full Teleprompter Mode**: Expanded view for in-depth technical walkthroughs and review.
- **Pinned Summary Strip**: Surfaces **Time Complexity**, **Space Complexity**, and key **Pitfalls / Edge Cases** directly above solution code blocks.
- **Clarifying & Follow-Up Question Chips**: Automatically surfaces relevant clarifying questions and likely follow-up prompts for deeper practice.
- **One-Click Language Re-Translation**: Translate coding solutions between **Python**, **Java**, **C++**, **TypeScript**, and **Go** (plus default language preferences for JavaScript, Rust, C#, and Kotlin).
- **Search, Filter & Export**: Filter by `All`, `Code & OA`, or `Interviewer Qs`, search across recorded answers, undo/recall cleared items, or export the full session to **Markdown (`.md`)**.

### 3. Screen Context & Interactive Chat
- **Selective Screenshot Context (`Alt+Shift+S`)**: Capture reference diagrams, coding prompts, or error logs into the session feed and toggle exactly which screenshots or transcript turns are shared with the AI.
- **Hybrid OCR & Visual Reasoning**: Combines local OCR extraction (`eng.traineddata` / Windows OCR service) with multimodal **Ask AI (`Alt+Shift+A`)** and **Screen AI (`Alt+Shift+E`)**.
- **Parallel Quick Side-Questions (`/btw`)**: Prefix a composer message with `/btw` to ask a fast, inline side question without interrupting your main study thread.
- **Incremental Streaming & Request Control**: Smooth, frame-paced Markdown rendering with on-demand **Cancel / Stop** controls and request timeouts.

### 4. Multi-Provider AI Engine with Resilient Failover
Configure your preferred AI backend—or let Sidenote automatically fall back across providers if a rate limit or network issue occurs:
**`auto`** *(Default on new installs)* picks the fastest verified Antigravity or OpenCode model for each question and moves to the next one if it fails. Only free OpenCode models are used, plus the one selected in Settings.

The others can be chosen by hand, and are the fallback order:

1. **`antigravity`** — Local Antigravity CLI (`agy`), kept running in the background; zero API key required when signed in locally.
2. **`openai-compatible`** — Any OpenAI-compatible HTTP endpoint.
3. **`gemini`** — Google Gemini API with multi-key comma-separated rotation (`gemini-2.5-flash-lite`, `gemini-3-flash-preview`, `gemini-3.1-flash-lite-preview`, `gemini-3.1-pro-preview`).
4. **`opencode`** — Local OpenCode CLI with model discovery and caching.
5. **`ollama`** — Fully local LLMs via Ollama (`http://localhost:11434`, default `llama3.2`, with live model fetching).
6. **`codex`** — OpenAI Codex CLI (`codex`).
7. **`claude-code`** — Claude Code CLI (`claude`) or custom local CLI command.

### 5. Answers, Review & Practice
- **"Now" strip**: the current question and what to say, seen from the other tabs too.
- **Saved answers first**: a question that matches one saved in the profile is answered at once, without an AI call.
- **Review tab**: talk share, pace, pauses, filler words and a timeline, worked out on this computer. A study plan, cheat sheet or follow-up email is one AI request, made only when its button is pressed.
- **Practice**: a question bank with spaced repetition, and your answer compared with the ideal one.
- **Transcript corrections**: fix a line or who said it; the AI gets the corrected text.

### 6. Workspace Ergonomics & Privacy Controls
- **Local only** (Settings > App): questions, screenshots and sound go only to this computer or your own network. Pass and update checks still go online.
- **Incognito, "What was sent where", session retention (off by default) and Erase all**.
- **Settings backup** without API keys, server addresses or agent commands.
- **Screen-Share Privacy Isolation (`HIDE_FROM_SCREEN_CAPTURE=true`)**: Uses OS display-affinity APIs (`WDA_EXCLUDEFROMCAPTURE` on Windows 10 2004+) so your personal study notes and co-pilot overlay stay out of shared video-call windows. **Not on macOS**: there the window is visible when the entire screen is shared, so share one window or tab. Note: full monitor/hardware recording or browser permission prompts depend on your OS and conferencing tool; use responsibly.
- **Non-Focus-Stealing Interaction**: Overlay windows avoid stealing keyboard focus from your editor until you explicitly click an editable field, shortcut control, or text composer.
- **Pass-Through & Dock Modes**: Toggle click-through pass-through (`Alt+Shift+P`) to edit code underneath the overlay, dock to a slim top bar (`Alt+Shift+D`), adjust opacity (`1/10`–`10/10`), or resize and nudge with presets.
- **Encrypted Local Storage**: Credentials saved through the Settings panel use Electron `safeStorage` OS encryption rather than plaintext config files, and packaged builds never bundle `.env` files.
- **Pre-Flight Readiness & Local Diagnostics**: Built-in environment audit and system readiness checks verify audio, OCR, AI CLI availability, and privacy settings before a session starts.
- **Opt-In Mobile Companion Server**: Disabled by default for security; set `SCORPION_ENABLE_MOBILE_SERVER=true` to serve a bearer-token-authenticated companion web view on port `7823`.

---

## Quick Start

### Prerequisites
- **Node.js 22.12+** (with `npm`)
- **Windows 10 / 11** or **macOS 12+** (Intel or Apple Silicon; see [docs/MAC_INSTALL.md](./docs/MAC_INSTALL.md)). Linux builds are also configured.
- An **iPhone** cannot run the app itself, but can show it: Settings > App > iPhone or other phone.
- At least one AI source:
  - Local **Antigravity CLI (`agy`)**, **OpenCode (`opencode`)**, **Codex**, or **Claude Code**, or
  - **Ollama** running locally, or
  - A **Gemini** / OpenAI-compatible API key entered in Settings
- **Google Chrome** and an internet connection for live transcription (audio is sent to Google).

### Installation & Running

```bash
git clone https://github.com/krishnaagdevk/Scorpion.git
cd Scorpion
npm ci
npm start
```

Available npm scripts:

| Command | Purpose |
| :--- | :--- |
| `npm start` | Launch Sidenote desktop app |
| `npm run dev` | Launch with development logging/mode flags |
| `npm run start:hidden` | Launch minimized in background mode |
| `npm test` | Run automated Node test suite across `test/*.test.js` |
| `npm run build` | Build portable release for the current OS (`dist/Sidenote.exe` on Windows) |
| `npm run build:win` | Build portable Windows executable (`dist/Sidenote.exe`) |
| `npm run build:installer` | Build Windows NSIS installer (`dist/Sidenote-Setup.exe`) |
| `npm run build:mac` | Build macOS `.dmg` / `.zip` for this Mac's chip |
| `npm run build:mac:all` | Build `.dmg` files for both Intel and Apple Silicon Macs |
| `npm run build:linux` | Build Linux `AppImage` package |

See [BUILD_INSTRUCTIONS.md](./BUILD_INSTRUCTIONS.md) for detailed packaging instructions.

---

## Configuration

### In-App Settings (Recommended)
Open **Settings** from the overlay toolbar:
- **AI Models**: Choose AI provider (`antigravity`, `codex`, `claude-code`, `gemini`, `ollama`), select or fetch models, add Gemini API keys, and set your default programming language (pick a suggestion or type any language).
- **Profile**: What the AI should know about you, and saved answers.
- **App**: Window opacity, privacy, backup and keyboard shortcuts.

Speech setup: [SETUP-VOSK.md](./SETUP-VOSK.md).

API keys entered in Settings are encrypted at rest via `safeStorage`.

### Optional Environment Overrides (`.env`)
Copy `.env.example` to `.env` if you want to customize runtime behavior flags during local runs:

```env
HIDE_FROM_SCREEN_CAPTURE=true
START_HIDDEN=false
MAX_SCREENSHOTS=50
SCREENSHOT_DELAY=1000
NODE_ENV=production
NODE_OPTIONS=--max-old-space-size=4096
```

Do not store API keys in `.env`; manage credentials in the in-app Settings panel.
To enable the opt-in mobile companion (off by default), use Settings > App > iPhone or other phone, or set `SCORPION_ENABLE_MOBILE_SERVER=true` before starting (this computer only, unless `SCORPION_MOBILE_ALLOW_LAN=true` too).

---

## Keyboard Shortcuts

The defaults are in [src/config.js](./src/config.js). Change them in Settings > App > Keyboard shortcuts:

| Shortcut | Action | Description |
| :--- | :--- | :--- |
| `Alt+Shift+T` | **Transcription** | Toggle transcription master control |
| `Alt+Shift+Q` | **Q&A Window** | Open or toggle the Interview Q&A Companion window |
| `Alt+Shift+S` | **Screenshot** | Capture a screen reference into session context |
| `Alt+Shift+A` | **Ask AI** | Query AI using enabled transcript, screenshots, and chat context |
| `Alt+Shift+E` | **Screen AI** | Analyze enabled screenshots in chat |
| `Alt+Shift+G` | **Suggest** | Suggest a concise response based on enabled transcript context |
| `Alt+Shift+N` | **Notes** | Generate structured notes from enabled context |
| `Alt+Shift+I` | **Insights** | Extract key takeaways and insights from enabled context |
| `Alt+Shift+C` | **Clear Chat** | Clear chat messages, screenshots, and AI history |
| `Alt+Shift+P` | **Pass-Through Mode** | Forward mouse clicks and typing directly to apps underneath the overlay |
| `Alt+Shift+D` | **Dock to Top** | Dock overlay into a slim top bar above your IDE or editor |
| `Alt+Shift+M` | **Toggle Pointer Mode** | Switch between the normal mouse pointer (default) and the hidden pointer (whole screen) |
| `Alt+Shift+H` | **Toggle Privacy / Opacity** | Toggle compact privacy opacity state |
| `Alt+Shift+V` | **Hide / Restore All** | Hide all workspace windows cleanly or restore previous positions |
| `Alt+Shift+W` | **Hide / Show Main** | Hide or show only the main window; the Q&A window stays |
| `Alt+Shift+X` | **Quick Hide** | Minimize / clear workspace view immediately |
| `Alt+Shift+Left/Right/Up/Down` | **Move Window** | Nudge overlay position smoothly around your screen |
| `Alt+Shift+1` – `Alt+Shift+4` | **Size Presets** | Switch between minimum, +25%, +50%, and +75% window sizes |

---

## Project Architecture

```text
Scorpion/
├── assets/                          # Application icons & packaging media
├── docs/                            # Design & implementation notes
├── scripts/                         # Electron launcher, build runner, icon & model helpers
├── src/
│   ├── main.js                      # Electron entrypoint
│   ├── config.js                    # Single source of truth for shortcuts, providers & defaults
│   ├── bootstrap/
│   │   └── environment.js           # Safe runtime env normalization
│   ├── main-process/
│   │   ├── start-application.js     # Lifecycle, services & window coordination
│   │   ├── startup-logging.js       # Startup diagnostics & log utilities
│   │   ├── features/
│   │   │   ├── assistant/           # AI failover runtime, screenshot manager & IPC
│   │   │   ├── mobile-server/       # Opt-in localhost/LAN companion server
│   │   │   ├── qa-history/          # Live Q&A companion state & manager
│   │   │   ├── settings/            # Settings & readiness IPC handlers
│   │   │   └── window/              # Window layout, opacity, dock & pass-through control
│   │   └── shared/                  # Safe IPC emitters & stream forwarders
│   ├── services/
│   │   ├── ai/                      # Antigravity, OpenCode, Gemini, Ollama, OpenAI-compatible, CLI agents, prompts & latency logger
│   │   ├── stt/                     # Chrome speech bridge, STT service & utterance history
│   │   ├── ocr/                     # Local text extraction helper
│   │   ├── state/                   # Encrypted settings persistence (safeStorage)
│   │   ├── system/                  # Pre-flight system readiness checks
│   │   └── telemetry/               # Local privacy audit & session latency telemetry
│   └── windows/
│       ├── assistant/               # Main co-pilot UI, preload bridge & modular renderer features
│       ├── qa-history/              # Q&A Companion UI, formatter & teleprompter views
│       └── common/                  # Input-only focus & shared pointer helper
└── test/                            # Automated Node tests (ai-services, security, stt, ocr, etc.)
```

For a detailed module-by-module map, see [CODEBASE_INDEX.md](./CODEBASE_INDEX.md) and [notes.md](./notes.md).

---

## Responsible Use

Sidenote is built to support **learning, technical interview preparation, mock practice, developer workflow efficiency, and personal meeting productivity**. Please use it transparently and responsibly:
- Obtain consent before recording or transcribing meetings with other participants.
- Respect company policies, educational honor codes, and platform assessment rules—do not use automated assistance where external aids are prohibited.
- Keep your personal API keys and session exports secured locally.

---

## Contributing & License

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before submitting a pull request.

Licensed under the **MIT License** (see [package.json](./package.json)).
