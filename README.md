# LogStream 50K (Lite) — Zero-Jank Virtualized Terminal

**Script Wars 2026 · TASK_04 (MODERATE · 200 pts — CP1 100 + CP2 100)** — pure Vanilla HTML/CSS/JS. No React, no virtualization libs.

A high-performance log inspector: **50,000 initial logs + 25 live logs/second**, rendered with **never more than 60 `.log-row` DOM nodes**, smooth sticky auto-scroll, level filtering, keyword search with highlighted matches, and Next/Previous Match navigation that jumps the virtual viewport directly.

## Run it

Open `index.html` — no build step. `generator.js` is the provided starter log stream; `script.js` is the terminal.

```
index.html · style.css · generator.js · script.js · README.md
```

## Live demo

https://yugkartik007.github.io/sw26-logstream-50k/

## Screenshot

![Terminal mid-search — keyword "504" highlighted, stats bar: TOTAL 51,950 · FILTERED 1,388 · DOM NODES 37 · STREAM 25/s](assets/terminal-search.png)

## Checkpoint coverage

**CP1 — Virtualized List & Hard DOM Cap (100):**
- ✅ Loads 50,000 initial logs and streams 25/sec without freezing the main thread (stream batch is a cheap append + one rAF-render)
- ✅ `document.querySelectorAll('.log-row').length` **≤ 60 at all times** — a **fixed pool of 59** `.log-row` nodes is created once and reused (see Q1)
- ✅ Pause/Resume stream toggle + live stats bar (Total Logs / Filtered Count / Active DOM Nodes)

**CP2 — Sticky Auto-Scroll, Filtering & Jump-to-Match (100):**
- ✅ Smooth auto-scroll when pinned to the bottom; auto-scroll pauses **instantly** on scroll-up and shows a **"Jump to Latest"** button
- ✅ Filter by level (INFO / WARN / ERROR / DEBUG) against historical **and** incoming logs
- ✅ Live keyword search with match count + highlighted matches
- ✅ **Next Match / Previous Match** that scroll the virtual viewport directly to the target row
- ✅ **(Optional) Regex Search (`.*` toggle)** with safe `try/catch` validation and inline `INVALID REGEX` alert (zero console errors)
- ✅ **(Optional) Live Canvas Error-Rate Sparkline (`ERR/S`)** tracking errors/sec over the last 40 seconds

**Also:** XSS-safe rendering (only `textContent` / `mark` nodes — no `innerHTML` with log content), `will-change: transform`, fixed 24px row height for predictable scroll math, zoom-safe cap.

## Judge questions (05_README_QUESTIONS.MD)

### Q1 — How do you update `.log-row` on scroll, and how do you guarantee it never exceeds 60 nodes even if I zoom out?

**I reuse a fixed pool of nodes — I never create/destroy rows on scroll.**

On boot, `buildPool()` creates exactly `MAX_ROWS = 59` `.log-row` elements once and appends them to `#row-layer`. So `document.querySelectorAll('.log-row').length` is **59, permanently**, regardless of scroll position, filter state, or zoom — the cap can never be breached because the DOM node count is a compile-time constant, not a function of the visible slice.

On scroll (or stream tick / filter change), `render()` computes the visible window from `scrollTop`:

```js
const start = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
const visible = Math.ceil(viewH / ROW_H) + OVERSCAN * 2;
const end = Math.min(total, start + visible);
```

It then positions **up to `end - start` pool rows** via `transform: translateY(idx * ROW_H)` and fills each with `textContent` / a `mark` for keyword highlights; the remaining pool rows are hidden. The scrollable length comes from a full-height `#spacer` (`filtered.length * ROW_H`). **Zooming out** makes the viewport taller, so `visible` grows — but it is clamped by the 59-row pool and by `total`, so we never allocate more than 59 `.log-row` nodes; the worst case is that a very tall zoomed-out viewport simply can't show every row simultaneously (the tail clips), not that we exceed the cap.

### Q2 — How does the app tell *your* scroll-up from *its own* auto-scroll, and how does "Next Match" compute the exact `scrollTop` when a level filter is on?

**Sticky vs. user scroll:** a `pinned` flag means "within `2 × ROW_H` of the bottom." On every `scroll` event we recompute it. The stream only force-scrolls **when `pinned` is already true**; a user-originated scroll-up is a scroll event that drops `pinned`, which immediately (a) stops the auto-scroll from yanking them back and (b) reveals the **"Jump to Latest"** button. Clicking Jump restores `scrollTop` to the bottom and re-pins. So "me scrolling up" and "my auto-scroll" are distinguished by *who set the flag*: user scroll is observed; auto-scroll is only ever performed while the observed flag is pinned.

**Next Match under a level filter:** `matchIdx` is always computed against the **current `filtered` array** (the array that already reflects the active level checkboxes + keyword), not the raw `logs`. So when a level filter is on, "matches" only exist among visible rows, and `jumpToMatch(delta)` does:

```js
const target = matchIdx[currentMatch] * ROW_H;
els.viewport.scrollTop = target - ROW_H * 3; // land a few rows above the hit
```

`matchIdx[currentMatch]` is an index *into `filtered`*, so multiplying by the fixed `ROW_H` yields the exact virtual scroll offset — the level filter is fully accounted for because the index space is already filtered.

## Deploy notes (2 minutes)

Public GitHub repo → Netlify Drop / Vercel import → submit via SUBMIT.EXE, challenge "4. LogStream 50K (Lite)", note the XSS-safe rendering + zoom-safe DOM cap.
