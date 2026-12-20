(function () {
  'use strict';
  var LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG'];
  var LEVEL_WEIGHTS = { INFO: 0.55, DEBUG: 0.25, WARN: 0.13, ERROR: 0.07 };
  var SERVICES = ['orders-api', 'auth-svc', 'cart-svc', 'payments', 'notify', 'search', 'inventory', 'gateway', 'billing', 'media'];
  var MESSAGES = {
    INFO: ['request completed in {n}ms', 'cache hit for key order:{id}', 'session established user={u}', 'batch job finished rows={n}', 'config reloaded in {n}ms', 'healthcheck ok latency={n}ms', 'message published topic=events seq={id}'],
    DEBUG: ['sql: SELECT * FROM orders WHERE id={id} ({n}ms)', 'retry backoff {n}ms attempt={a}', 'serialize payload bytes={n}', 'route /api/v1/{svc} matched handler', 'gc pause {n}ms', 'token claims exp={id}'],
    WARN: ['slow query {n}ms exceeds threshold', 'retrying request attempt={a} after 429', 'connection pool {a} of 50 in use', 'deprecated endpoint /v0/{svc} called', 'disk usage {a} percent on volume vol-{u}'],
    ERROR: ['upstream 504 gateway timeout from {svc}', 'unhandled exception in {svc} code={a}', 'db connection refused host=db-{u}:5432', 'payment declined card=****{id} reason=insufficient', 'panic: index out of range in {svc}.process', '504 service unavailable on /checkout']
  };
  function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }
  function pickLevel() {
    var r = Math.random(), acc = 0;
    for (var i = 0; i < LEVELS.length; i++) { acc += LEVEL_WEIGHTS[LEVELS[i]]; if (r < acc) return LEVELS[i]; }
    return 'INFO';
  }
  function randInt(max) { return (Math.random() * max) | 0; }
  function makeTimestamp(baseMs, offsetMs) {
    var d = new Date(baseMs + offsetMs);
    function pad(x) { return x < 10 ? '0' + x : '' + x; }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) +
      '.' + ('000' + d.getMilliseconds()).slice(-3);
  }
  var seq = 1000;
  function genLine(ts) {
    var level = pickLevel(), svc = pick(SERVICES), tpl = pick(MESSAGES[level]);
    seq += 1;
    var line = tpl.replace('{n}', String(randInt(800) + 2)).replace('{a}', String(randInt(9) + 1))
      .replace('{u}', String(randInt(9000) + 1000)).replace('{id}', String(seq + randInt(5000)))
      .replace('{svc}', svc).replace('{svc}', svc);
    return { ts: ts, time: makeTimestamp(ts, 0), level: level, service: svc, seq: seq, message: line, text: makeTimestamp(ts, 0) + '  [' + level + '] ' + svc.padEnd(12, ' ') + '  ' + line };
  }
  var baseMs = Date.now() - 50000 * 1000, lastMs = Date.now();
  window.LogGenerator = {
    seed: function (count) { count = count || 50000; var out = new Array(count); for (var i = 0; i < count; i++) out[i] = genLine(baseMs + i * 1000 + randInt(900)); return out; },
    next: function () { lastMs += 40 + randInt(16); return genLine(lastMs); },
    LEVELS: LEVELS, SERVICES: SERVICES
  };
})();

'use strict';

(function () {
  // config
  const ROW_H = 24;          // fixed px row height (predictable scroll math)
  const MAX_ROWS = 59;       // pool size — the hard cap on .log-row nodes
  const OVERSCAN = 5;       // rows rendered above/below the viewport
  const PIN_PX = ROW_H * 2;  // "close enough to bottom" = still pinned
  const STREAM_BPS = 25;     // lines/second

  const $ = (id) => document.getElementById(id);
  const els = {
    total: $('stat-total'), filtered: $('stat-filtered'), dom: $('stat-dom'),
    stream: $('stat-stream'), btnStream: $('btn-stream'),
    statErr: $('stat-err'), errSpark: $('err-spark'),
    levels: $('level-filters'), search: $('search-input'),
    btnRegex: $('btn-regex'), regexErr: $('regex-err'),
    matchCount: $('match-count'), prev: $('btn-match-prev'), next: $('btn-match-next'),
    filterStatus: $('filter-status'),
    viewport: $('viewport'), spacer: $('spacer'), rowLayer: $('row-layer'),
    empty: $('empty-state'), jump: $('btn-jump'), toasts: $('toast-region'),
  };

  // data
  const levels = new Set(['INFO', 'WARN', 'ERROR', 'DEBUG']);
  let logs = [];            // every log ever seen (initial + streamed)
  let filtered = [];        // logs passing the CURRENT level+keyword filters
  let matchIdx = [];        // indices INTO `filtered` whose text contains keyword
  let currentMatch = -1;
  let keyword = '';
  let regexMode = false;
  let compiledRegex = null;
  let regexInvalid = false;
  const SPARK_LEN = 40;
  const errHistory = new Array(SPARK_LEN).fill(0);
  let pinned = true;
  let streamPaused = false;
  let streamTick = 0;

  function withLow(l) { l._low = l.text.toLowerCase(); return l; }

  // fixed pool of rows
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

  function compileSearch() {
    compiledRegex = null;
    regexInvalid = false;
    if (regexMode && keyword) {
      try {
        compiledRegex = new RegExp(keyword, 'i');
      } catch (err) {
        regexInvalid = true;
      }
    }
    if (els.regexErr) els.regexErr.hidden = !regexInvalid;
  }

  function findMatchSpan(log) {
    if (!keyword) return null;
    if (regexMode) {
      if (regexInvalid || !compiledRegex) return null;
      const m = compiledRegex.exec(log.text);
      return m && m[0].length ? { start: m.index, len: m[0].length } : (m ? { start: m.index, len: 0 } : null);
    }
    const pos = log._low.indexOf(keyword.toLowerCase());
    return pos >= 0 ? { start: pos, len: keyword.length } : null;
  }

  function matchesQuery(log) {
    if (!keyword) return true;
    if (regexMode) return !regexInvalid && !!compiledRegex && compiledRegex.test(log.text);
    return log._low.indexOf(keyword.toLowerCase()) !== -1;
  }

  function fillRow(slot, log) {
    const lvl = log.level;
    slot.el.className = 'log-row lv-' + lvl.toLowerCase();
    slot.t.textContent = log.time;
    slot.b.textContent = lvl;
    slot.s.textContent = log.service;
    const span = findMatchSpan(log);
    if (span && span.len > 0) {
      const pre = document.createTextNode(log.text.slice(0, span.start));
      const mark = document.createElement('mark');
      mark.textContent = log.text.slice(span.start, span.start + span.len);
      const post = document.createTextNode(log.text.slice(span.start + span.len));
      slot.m.replaceChildren(pre, mark, post);
    } else {
      slot.m.replaceChildren(document.createTextNode(log.text));
    }
  }

  // virtualization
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

  // filtering + search
  function applyFilters() {
    compileSearch();
    filtered = [];
    matchIdx = [];
    for (let i = 0; i < logs.length; i++) {
      const l = logs[i];
      if (!levels.has(l.level)) continue;
      if (keyword && !matchesQuery(l)) continue;
      filtered.push(l);
      if (keyword && !regexInvalid) matchIdx.push(filtered.length - 1);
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

  // streaming
  function startStream() {
    streamTick = setInterval(function () {
      if (streamPaused) return;
      const wasPinned = pinned;
      let errCount = 0;
      for (let i = 0; i < STREAM_BPS; i++) {
        const l = withLow(window.LogGenerator.next());
        logs.push(l);
        if (l.level === 'ERROR') errCount += 1;
        // append to filtered live if it passes current filters (keeps counts fresh)
        if (levels.has(l.level) && matchesQuery(l)) filtered.push(l);
      }
      errHistory.push(errCount);
      if (errHistory.length > SPARK_LEN) errHistory.shift();
      if (els.statErr) els.statErr.textContent = String(errCount);
      drawSparkline();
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

  function drawSparkline() {
    const c = els.errSpark;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const W = c.width, H = c.height;
    ctx.clearRect(0, 0, W, H);
    const max = Math.max(4, Math.max.apply(null, errHistory));
    const stepX = W / Math.max(1, errHistory.length - 1);
    ctx.strokeStyle = '#FF453A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < errHistory.length; i++) {
      const x = i * stepX;
      const y = H - 3 - (errHistory[i] / max) * (H - 6);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(255, 69, 58, 0.28)');
    grad.addColorStop(1, 'rgba(255, 69, 58, 0.0)');
    ctx.fillStyle = grad;
    ctx.fill();
  }

  let matchTimer = 0;
  function debouncedRebuildMatches() {
    clearTimeout(matchTimer);
    matchTimer = setTimeout(function () {
      if (regexInvalid) { matchIdx = []; els.matchCount.textContent = '0 MATCHES'; return; }
      matchIdx = [];
      for (let i = 0; i < filtered.length; i++) if (matchesQuery(filtered[i])) matchIdx.push(i);
      els.matchCount.textContent = fmtNum(matchIdx.length) + ' MATCH' + (matchIdx.length === 1 ? '' : 'ES');
    }, 600);
  }

  // helpers
  function fmtNum(n) { return n.toLocaleString('en-IN'); }
  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    els.toasts.appendChild(t);
    setTimeout(() => { if (t.parentNode) t.remove(); }, 2200);
  }

  // boot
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
    if (els.btnRegex) {
      els.btnRegex.addEventListener('click', function () {
        regexMode = !regexMode;
        els.btnRegex.setAttribute('aria-pressed', String(regexMode));
        els.search.placeholder = regexMode
          ? 'Regex search… (e.g. 504|timeout, db-\\d+)'
          : 'Keyword search… (e.g. 504, timeout, orders)';
        keyword = els.search.value.trim();
        applyFilters();
      });
    }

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

    // Light / Dark glass toggle + quick search shortcut (/)
    const themeBtn = $('theme-toggle');
    function applyTheme(light) {
      document.documentElement.dataset.theme = light ? 'light' : '';
      if (themeBtn) themeBtn.setAttribute('aria-checked', String(!light));
      try { localStorage.setItem('logstream.theme.v1', light ? 'light' : 'dark'); } catch (e) {}
    }
    try { if (localStorage.getItem('logstream.theme.v1') === 'light') applyTheme(true); } catch (e) {}
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        applyTheme(document.documentElement.dataset.theme !== 'light');
      });
    }
    document.addEventListener('keydown', function (ev) {
      if ((ev.key === '/' || ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k')) &&
          document.activeElement !== els.search) {
        ev.preventDefault();
        els.search.focus();
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
