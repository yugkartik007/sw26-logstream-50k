# LogStream 50K

A virtualized log viewer built with vanilla HTML, CSS, and JS. Loads 50,000 initial log lines and streams 25 new logs per second while keeping the number of `.log-row` DOM nodes capped under 60.

Live demo: https://yugkartik007.github.io/sw26-logstream-50k/

![Dark mode live stream](screenshots/dark.png)
![Light mode Liquid Glass shell](screenshots/light.png)

Demo video: [Watch on YouTube](https://youtu.be/ZGx4S3cIfCs)

## Features

- **Virtual scrolling:** Renders 50,000+ logs smoothly with fixed 24px row heights and a spacer div, never creating more than 59 `.log-row` elements.
- **Live stream & telemetry dock:** Streams 25 logs/sec from `generator.js`, with a Pause/Resume button, Light/Dark Liquid Glass shell & toggle, bottom telemetry dock (Total/Filtered/DOM node counters), and an `ERR/S` area-fill sparkline.
- **Sticky auto-scroll:** Stays pinned to the latest logs at the bottom, pauses immediately when you scroll up, and shows a "Jump to Latest" button.
- **Filtering & search:** Toggle `INFO`, `WARN`, `ERROR`, and `DEBUG` levels, jump to search with `/` or `Cmd+K`, toggle `.*` for regex search (with invalid-regex error handling), and step through matches with Prev/Next.

## Running locally

Open `index.html` in a browser. No build step needed.

## How virtualization & scroll tracking work (`script.js`)

- **Fixed DOM node pool (`buildPool` and `render`):**
  Instead of creating and destroying DOM elements on scroll, `buildPool()` creates a fixed pool of `MAX_ROWS = 59` `.log-row` divs once at startup. Because the pool size never changes, `document.querySelectorAll('.log-row').length` is always 59 (never above 60, even if you zoom out). On scroll, `render()` calculates `start` and `end` from `scrollTop / ROW_H`, moves the needed pool nodes into place with `transform: translateY(...)`, updates their text using `textContent` (no `innerHTML`), and hides any unused pool nodes.

- **Sticky auto-scroll & filtered Next Match (`updatePin`, `startStream`, `jumpToMatch`):**
  `updatePin()` checks if `scrollTop` is within `PIN_PX` (48px) of the bottom and updates `pinned`. When `startStream()` appends 25 new logs, it only scrolls to the bottom if `pinned` was already true. If you scroll up, `updatePin()` flips `pinned` to false and stops auto-scroll right away while showing the Jump to Latest button.
  For search, `applyFilters()` builds `matchIdx` using indices from the already-filtered `filtered[]` array (after level filters are applied), so `jumpToMatch()` simply jumps straight to `scrollTop = matchIdx[currentMatch] * ROW_H - ROW_H * 3`.

## How I built it

1. Built the synthetic log generator (`generator.js`) to seed 50,000 realistic rows at startup and stream 25 new logs per second.
2. Implemented the virtualized scroller using a fixed 59-node DOM pool and `translateY` positioning so 50,000+ rows scroll without lag.
3. Added sticky bottom auto-scroll (`PIN_PX` threshold), level filters (`INFO`/`WARN`/`ERROR`/`DEBUG`), keyword + regex search with Prev/Next navigation, and the `ERR/S` canvas sparkline.

## Issues & bugs I ran into

- **DOM node count creeping past 60 on zoom-out:** Calculating pool size dynamically from viewport height risked exceeding 60 `.log-row` nodes when zoomed out. Locked `MAX_ROWS = 59` once at startup so the DOM count stays capped regardless of zoom.
- **Invalid regex crashing live search:** Typing an incomplete pattern like `[a-` in regex mode threw a `SyntaxError` and broke filtering. Wrapped regex compilation in `try/catch` and surfaced an inline error message instead.
- **Auto-scroll fighting manual scrolling:** Unconditionally scrolling to bottom on every 25-row tick pulled the user back down while reading older logs; checking `pinned` before appending fixed it cleanly.
