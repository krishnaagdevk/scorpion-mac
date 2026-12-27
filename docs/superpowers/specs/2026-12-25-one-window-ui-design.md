# One-window UI

**Why:** two overlay windows were hard to follow; the main one was crowded with controls.

**Design:** one window. A slim bar on top (timer, Listen, Screenshot, Ask AI, Hide, fold, ⋯ menu) and
a dark panel with a thin yellow border below it, with two tabs:

- **Answers**: the former Q&A window. Suggest, Notes, Insights and Screen AI results are cards here too.
- **Transcript**: the live conversation and screenshots.

Everything else is in the ⋯ menu. `Alt+Shift+Q` folds the panel away so only the bar stays; a new
question, the menu, Settings, Checks or the paywall unfolds it. All shortcuts keep their keys.

**Approaches:** two docked windows (always out of step), an iframe or WebContentsView (two pages to keep
in sync), or one page (chosen: it moves, fades and hides as one).

**Where:** `renderer.html`, `layout.css`, `renderer/features/layout/panel.js` in `src/windows/assistant`;
the Answers script and styles stay in `src/windows/qa-history`; `qa-manager.js` owns open/folded.
