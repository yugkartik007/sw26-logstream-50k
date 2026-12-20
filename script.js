/* ============================================================================
   LOGSTREAM 50K :: script.js — zero-jank virtualized terminal

   ARCHITECTURE (README Q1)
   - A FIXED POOL of MAX_ROWS (=59) .log-row nodes is created ONCE. Because the
     pool is constant, `document.querySelectorAll('.log-row').length` is 59 at ALL
     times — even if you zoom the viewport out and it could "need" more rows —
     so the <=60 hard cap can never be exceeded. (Zoom-out only clips the bottom
     of a very tall viewport; it never allocates more nodes.)
   - Rendering = position the pool via transform translateY + fill content with
     textContent (or safe DOM marks for keyword highlights). We REUSE the fixed
     pool; we do NOT create/destroy rows on scroll.
   - The scrollable height comes from a full-height #spacer (filtered.length *
     ROW_H). Only the visible slice is positioned over it.

   STICKY SCROLL (README Q2)
   - A `pinned` flag = "within PIN_PX of the bottom". On every scroll we recompute
     it. Streaming only force-scrolls when pinned, so a user who has scrolled up
     is never yanked back — and the "Jump to Latest" button appears the moment
     they scroll up. That is how the app tells *your* scroll-up from *its own*
     auto-scroll: the auto path sets scrollTop programmatically and pins stays
     true; the user path is a user-originated scroll event that drops pin.
   - "Next Match" scrolls to filtered[matchIndex] * ROW_H because matchIndices are
     computed against the CURRENT filtered (level-filtered) array, so an active
     level filter is already accounted for.
============================================================================= */
'use strict';

(function () {
  /* ---- config -------------------------------------------------------- */
  const ROW_H = 24;          // fixed px row height (predictable scroll math)
  const MAX_ROWS = 59;       // pool size — the hard cap on .log-row nodes
  const OVERSCAN = 5;       // rows rendered above/below the viewport
  const PIN_PX = ROW_H * 2;  // "close enough to bottom" = still pinned
  const STREAM_BPS = 25;     // lines/second

  const $ = (id) => document.getElementById(id);
  const els = {
    total: $('stat-total'), filtered: $('stat-filtered'), dom: $('stat-dom'),
    stream: $('stat-stream'), btnStream: $('btn-stream'),
    levels: $('level-filters'), search: $('search-input'),
    matchCount: $('match-count'), prev: $('btn-match-prev'), next: $('btn-match-next'),
    filterStatus: $('filter-status'),
    viewport: $('viewport'), spacer: $('spacer'), rowLayer: $('row-layer'),
    empty: $('empty-state'), jump: $('btn-jump'), toasts: $('toast-region'),
  };

  /* ---- data ---------------------------------------------------------- */
  const levels = new Set(['INFO', 'WARN', 'ERROR', 'DEBUG']);
  let logs = [];            // every log ever seen (initial + streamed)
  let filtered = [];        // logs passing the CURRENT level+keyword filters
  let matchIdx = [];        // indices INTO `filtered` whose text contains keyword
  let currentMatch = -1;
  let keyword = '';
  let pinned = true;
  let streamPaused = false;
  let streamTick = 0;

  function withLow(l) { l._low = l.text.toLowerCase(); return l; }

  /* ---- fixed pool of rows ------------------------------------------ */
  const pool = [];
  function buildPool() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < MAX_ROWS; i++) {
      const row = document.createElement('div');
      row.className = 'log-row';
      row.style.position = 'absolute';
      row.style.left = '0';
      row.style.right = '0';
      row.style.top = '0';
      row.style.height = ROW_H + 'px';
      row.style.display = 'none';

      const t = document.createElement('span'); t.className = 't';
      const b = document.createElement('span'); b.className = 'lvb';
      const s = document.createElement('span'); s.className = 'svc';
      const m = document.createElement('span'); m.className = 'msg';
      row.append(t, b, s, m);
      els.rowLayer.appendChild(row);
      pool.push({ el: row, t: t, b: b, s: s, m: m });
    }
  }

  function fillRow(slot, log) {
    const lvl = log.level;
    slot.el.className = 'log-row lv-' + lvl.toLowerCase();
    slot.t.textContent = log.time;
    slot.b.textContent = lvl;
    slot.s.textContent = log.service;
    const k = keyword;
    if (k) {
      const pos = log._low.indexOf(k.toLowerCase());
      if (pos >= 0) {
        const pre = document.createTextNode(log.text.slice(0, pos));
        const mark = document.createElement('mark');
        mark.textContent = log.text.slice(pos, pos + k.length);
        const post = document.createTextNode(log.text.slice(pos + k.length));
        slot.m.replaceChildren(pre, mark, post);
      } else {
        slot.m.replaceChildren(document.createTextNode(log.text));
      }
    } else {
      slot.m.replaceChildren(document.createTextNode(log.text));
    }
  }

  /* ---- virtualization ------------------------------------------------ */
  let renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render(); });
  }

  function render() {
    const total = filtered.length;
    const viewH = els.viewport.clientHeight;
    const top = els.viewport.scrollTop;

    els.spacer.style.height = (total * ROW_H) + 'px';
    els.empty.hidden = total !== 0;

    const start = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
    const visible = Math.ceil(viewH / ROW_H) + OVERSCAN * 2;
    const end = Math.min(total, start + visible);
    const activeCount = Math.max(0, end - start); // how many pool rows are live

    for (let i = 0; i < MAX_ROWS; i++) {
      const slot = pool[i];
      const dataIdx = start + i;
      if (dataIdx < end) {
        const log = filtered[dataIdx];
        slot.el.style.display = 'block';
        slot.el.style.transform = 'translateY(' + (dataIdx * ROW_H) + 'px)';
        fillRow(slot, log);
      } else {
        slot.el.style.display = 'none';
      }
    }
    els.dom.textContent = String(activeCount);
    updatePin();
  }

  function updatePin() {
    const maxScroll = els.spacer.offsetHeight - els.viewport.clientHeight;
    pinned = els.viewport.scrollTop >= maxScroll - PIN_PX;
    els.jump.hidden = pinned;
  }

  /* ---- filtering + search ------------------------------------------ */
  function applyFilters() {
    const k = keyword;
    const lower = k ? k.toLowerCase() : '';
    filtered = [];
    matchIdx = [];
    for (let i = 0; i < logs.length; i++) {
      const l = logs[i];
      if (!levels.has(l.level)) continue;
      if (lower && l._low.indexOf(lower) === -1) continue;
      filtered.push(l);
      if (lower) matchIdx.push(filtered.length - 1);
    }
    currentMatch = matchIdx.length ? 0 : -1;
    els.filtered.textContent = fmtNum(filtered.length);
    els.matchCount.textContent = fmtNum(matchIdx.length) + ' MATCH' + (matchIdx.length === 1 ? '' : 'ES');
    els.prev.disabled = els.next.disabled = matchIdx.length === 0;
    updateFilterStatus();
    scheduleRender();
  }

  function updateFilterStatus() {
    const on = [...els.levels.querySelectorAll('input:checked')].map(c => c.dataset.level).join(' · ');
    els.filterStatus.textContent = (on || 'NONE') + (keyword ? ' · “' + keyword + '”' : '');
  }

  function jumpToMatch(delta) {
    if (!matchIdx.length) return;
    currentMatch = (currentMatch + delta + matchIdx.length) % matchIdx.length;
    if (currentMatch < 0) currentMatch = matchIdx.length - 1;
    const target = matchIdx[currentMatch] * ROW_H;
    // center-ish: place the match a few rows from the top
    els.viewport.scrollTop = target - ROW_H * 3;
    scheduleRender();
    const m = matchIdx[currentMatch];
    toast('MATCH ' + (currentMatch + 1) + '/' + matchIdx.length + ' · row ' + fmtNum(m + 1));
  }

  /* ---- streaming ---------------------------------------------------- */
  function startStream() {
    streamTick = setInterval(function () {
      if (streamPaused) return;
      const wasPinned = pinned;
      for (let i = 0; i < STREAM_BPS; i++) {
        const l = withLow(window.LogGenerator.next());
        logs.push(l);
        // append to filtered live if it passes current filters (keeps counts fresh)
        const k = keyword.toLowerCase();
        if (levels.has(l.level) && (!k || l._low.indexOf(k) !== -1)) filtered.push(l);
      }
      els.total.textContent = fmtNum(logs.length);
      els.filtered.textContent = fmtNum(filtered.length);
      // keep the tail visible only if the user is pinned to the bottom
      if (wasPinned && !streamPaused) {
        els.spacer.style.height = (filtered.length * ROW_H) + 'px';
        els.viewport.scrollTop = els.spacer.offsetHeight - els.viewport.clientHeight;
      }
      scheduleRender();
      if (keyword) debouncedRebuildMatches();
    }, 1000);
  }

  let matchTimer = 0;
  function debouncedRebuildMatches() {
    clearTimeout(matchTimer);
    matchTimer = setTimeout(function () {
      const lower = keyword.toLowerCase();
      matchIdx = [];
      for (let i = 0; i < filtered.length; i++) if (filtered[i]._low.indexOf(lower) !== -1) matchIdx.push(i);
      els.matchCount.textContent = fmtNum(matchIdx.length) + ' MATCH' + (matchIdx.length === 1 ? '' : 'ES');
    }, 600);
  }

  /* ---- helpers ------------------------------------------------------ */
  function fmtNum(n) { return n.toLocaleString('en-IN'); }
  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    els.toasts.appendChild(t);
    setTimeout(() => { if (t.parentNode) t.remove(); }, 2200);
  }

  /* ---- boot --------------------------------------------------------- */
  function boot() {
    buildPool();

    // 50,000 initial logs (the "seed")
    logs = window.LogGenerator.seed(50000).map(withLow);
    els.total.textContent = fmtNum(logs.length);

    applyFilters(); // sets filtered + stats + first render

    // start pinned to the LATEST log (terminal convention): size the spacer
    // first so the programmatic scroll lands at the true bottom, then pin
    els.spacer.style.height = (filtered.length * ROW_H) + 'px';
    pinned = true;
    els.viewport.scrollTop = els.spacer.offsetHeight - els.viewport.clientHeight;
    render();

    // streaming
    startStream();
    els.stream.textContent = STREAM_BPS + '/s';

    // controls
    els.btnStream.addEventListener('click', function () {
      streamPaused = !streamPaused;
      els.btnStream.textContent = streamPaused ? '▶ RESUME STREAM' : '⏸ PAUSE STREAM';
      els.btnStream.setAttribute('aria-pressed', String(!streamPaused));
      els.stream.textContent = streamPaused ? 'PAUSED' : STREAM_BPS + '/s';
    });

    let searchTimer = 0;
    els.search.addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        keyword = els.search.value.trim();
        applyFilters();
      }, 300);
    });
    els.search.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { keyword = els.search.value.trim(); applyFilters(); jumpToMatch(1); }
    });

    els.levels.addEventListener('change', function (ev) {
      if (!ev.target.dataset.level) return;
      if (ev.target.checked) levels.add(ev.target.dataset.level);
      else levels.delete(ev.target.dataset.level);
      keyword = els.search.value.trim();
      applyFilters();
    });

    els.prev.addEventListener('click', function () { jumpToMatch(-1); });
    els.next.addEventListener('click', function () { jumpToMatch(1); });
    els.jump.addEventListener('click', function () {
      els.viewport.scrollTop = els.spacer.offsetHeight - els.viewport.clientHeight;
      pinned = true;
      updatePin();
      scheduleRender();
    });

    els.viewport.addEventListener('scroll', function () {
      updatePin();
      scheduleRender();
    });

    window.addEventListener('resize', scheduleRender);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
