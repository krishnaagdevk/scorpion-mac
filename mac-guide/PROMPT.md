# Prompt pack for the website laptop

## How to use
1. Copy this whole `mac-guide` folder into the root of the website project on the other laptop.
2. Open Claude Code in that project.
3. Paste **Prompt 1**. When it is done and you like the result locally, paste **Prompt 2**.
4. **Prompt 3** is for later, when the Mac files are uploaded.

---

## Prompt 1: build it

```
Add macOS support to the interviewnote.tech website. Everything you need is in ./mac-guide/:
GUIDE.md (the approved text, Part A and Part B) and images/ (19 annotated screenshots).

First read the site code: index.html, guide.html, styles.css, app.js, chat.js, and whatever
supplies download links to wireDownloadLinks(). The live site when this was written was plain
HTML/CSS/JS with a #downloads section, a #sac-dialog that every Windows download goes through,
and a guide.html with a .toc sidebar. If the code differs, follow the code and tell me.

Build these, reusing the existing classes, variables and fonts (no new libraries):

1. DOWNLOADS SECTION (#downloads)
   - Add a macOS card directly under the Windows card, same .card.download-card style,
     data-os="macos": "macOS 12 or later", with two buttons, "Apple Silicon (M1 and later)"
     data-artifact="mac-arm64" and "Intel" data-artifact="mac-x64", plus the one-line
     "Which file?" help from Part A.
   - Under it, one line linking to mac-guide.html: "See every step with pictures".
   - If a Mac link is not configured, the button stays disabled with "(coming soon)".
     Never point a button at a guessed URL.
   - Visitors on a Mac see the Mac card first; everyone else sees Windows first. Remove the
     "macOS ... coming soon" wording once a Mac link exists, keep it for Linux.

2. BEFORE-YOU-DOWNLOAD DIALOG (new #mac-dialog, same look and behaviour as #sac-dialog)
   - Opens from both Mac buttons. Shows the four points of Part A as numbered .sac-steps,
     the requirements line, a link to mac-guide.html (new tab), then the SAME terms checkbox
     wording as the Windows dialog, Cancel, and "Download for Mac" (disabled until ticked,
     unticked again each time it opens).
   - Point 3 (BlackHole + restart, macOS 12) and point 4 (screen sharing) must be visible
     without expanding or scrolling past anything on a laptop screen.
   - The Windows dialog and Windows download must behave exactly as before.
     Check that the existing selector for #primary-download-btn does not open the Windows
     dialog for a Mac visitor.

3. NEW PAGE mac-guide.html (same header, footer and .toc layout as guide.html)
   - Part A at the top as a summary box, then Part B step by step, using GUIDE.md's wording.
   - Contents: Install, First open, Screenshots permission, Microphone, BlackHole (macOS 12),
     Restart, Sound setup, Ready, Problems.
   - A visible choice "I have macOS 12" / "I have macOS 13 or later". On 13+, hide steps 5-9.
     Default to showing everything. Do NOT try to detect the macOS version from the browser:
     browsers report a frozen version.
   - Move images to assets/mac/. One step = one short instruction + its picture. On desktop,
     number and text above the picture; keep each picture no wider than its real size and
     max 640px (dialog pictures max 360px). Click opens the full image. loading="lazy",
     width/height attributes, and alt text that says what to click.
   - The red circles and numbers are already in the images. Do not draw more on top.
   - Make "Restart your Mac (required)" stand out as a warning box.

4. OTHER TEXT
   - #sharing section and any FAQ/hero text: the site says InterviewNote is hidden from screen
     sharing. That is true only as described for Windows. Add clearly: "On a Mac, others can see
     InterviewNote when you share your entire screen. Share one window or tab instead."
   - Add FAQ entries: Why does my Mac warn me? Why BlackHole and a restart? Which file do I need?
   - Link mac-guide.html from guide.html, the footer Help column, sitemap.xml if present, and
     add it to whatever the chat assistant (chat.js) knows.

RULES
- Do not promise anything GUIDE.md does not say. No "safe", "undetectable" or "invisible" claims
  for Mac. The screenshots are macOS 12; say so on the page, and that newer versions look
  slightly different.
- BlackHole is downloaded from existential.audio only. Do not host or mirror it.
- Do not deploy or push. Run it locally, screenshot desktop (1440px) and mobile (390px) for the
  downloads section, the dialog and the guide, and show me.
```

## Prompt 2: check it

```
Act as a first-time Mac user who is nervous about installing this. Open the local site and go from
the home page to a finished setup, once on "macOS 12" and once on "macOS 13 or later". Report
every place where the next step is unclear, a picture does not match its text, a link is broken,
or something is cut off on mobile. Also confirm the Windows download flow is unchanged and that no
Mac button can download without the terms being ticked. Fix what you find and show me the diff.
```

## Prompt 3: turn the Mac downloads on

```
The Mac files are uploaded. Apple Silicon: <PASTE URL>. Intel: <PASTE URL>.
Wire them to data-artifact="mac-arm64" and "mac-x64" the same way the Windows installer link is
supplied, update the "coming soon" wording, and check both buttons download the right file after
the terms are ticked. Show me before deploying.
```
