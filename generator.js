/* ============================================================================
   LOGSTREAM 50K :: generator.js  —  the "provided starter" log stream
   Exposes window.LogGenerator, which the terminal app (script.js) consumes:
     - LogGenerator.seed(count): 50,000 historical log lines
     - LogGenerator.next():      one fresh log line (call at 25/sec)
   Pure vanilla, deterministic-ish, zero dependencies.
============================================================================= */
(function () {
  'use strict';

  var LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG'];
  // weighted so the stream looks like a real service log
  var LEVEL_WEIGHTS = { INFO: 0.55, DEBUG: 0.25, WARN: 0.13, ERROR: 0.07 };

  var SERVICES = ['orders-api', 'auth-svc', 'cart-svc', 'payments', 'notify',
                  'search', 'inventory', 'gateway', 'billing', 'media'];

  var MESSAGES = {
    INFO: [
      'request completed in {n}ms',
      'cache hit for key order:{id}',
      'session established user={u}',
      'batch job finished rows={n}',
      'config reloaded in {n}ms',
      'healthcheck ok latency={n}ms',
      'message published topic=events seq={id}'
    ],
    DEBUG: [
      'sql: SELECT * FROM orders WHERE id={id} ({n}ms)',
      'retry backoff {n}ms attempt={a}',
      'serialize payload bytes={n}',
      'route /api/v1/{svc} matched handler',
      'gc pause {n}ms',
      'token claims exp={id}'
    ],
    WARN: [
      'slow query {n}ms exceeds threshold',
      'retrying request attempt={a} after 429',
      'connection pool {a} of 50 in use',
      'deprecated endpoint /v0/{svc} called',
      'disk usage {a} percent on volume vol-{u}'
    ],
    ERROR: [
      'upstream 504 gateway timeout from {svc}',
      'unhandled exception in {svc} code={a}',
      'db connection refused host=db-{u}:5432',
      'payment declined card=****{id} reason=insufficient',
      'panic: index out of range in {svc}.process',
      '504 service unavailable on /checkout'
    ]
  };

  function pick(arr) { return arr[(Math.random() * arr.length) | 0]; }

  function pickLevel() {
    var r = Math.random(), acc = 0;
    for (var i = 0; i < LEVELS.length; i++) {
      acc += LEVEL_WEIGHTS[LEVELS[i]];
      if (r < acc) return LEVELS[i];
    }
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

  // Build the message pool with a template id so filtering by keyword is meaningful
  var seq = 1000;
  function genLine(ts) {
    var level = pickLevel();
    var svc = pick(SERVICES);
    var tpl = pick(MESSAGES[level]);
    seq += 1;
    var line = tpl
      .replace('{n}', String(randInt(800) + 2))
      .replace('{a}', String(randInt(9) + 1))
      .replace('{u}', String(randInt(9000) + 1000))
      .replace('{id}', String(seq + randInt(5000)))
      .replace('{svc}', svc)
      .replace('{svc}', svc);
    return {
      ts: ts,
      time: makeTimestamp(ts, 0),
      level: level,
      service: svc,
      seq: seq,
      message: line,
      // raw display string the terminal will render (pre-joined, no user HTML)
      text: makeTimestamp(ts, 0) + '  [' + level + ']' + ' ' + svc.padEnd(12, ' ') + '  ' + line
    };
  }

  var window_ = {};
  var baseMs = Date.now() - 50000 * 1000; // 50k seconds of history ≈ 13.9 hours

  function seed(count) {
    count = count || 50000;
    var out = new Array(count);
    for (var i = 0; i < count; i++) {
      out[i] = genLine(baseMs + i * 1000 + randInt(900));
    }
    return out;
  }

  // The live stream: next() produces a line "now", 25/sec when ticked by script.js
  var lastMs = Date.now();
  function next() {
    lastMs += 40 + randInt(16); // roughly 25 lines/sec of wall-clock drift
    return genLine(lastMs);
  }

  window.LogGenerator = {
    seed: seed,
    next: next,
    LEVELS: LEVELS,
    SERVICES: SERVICES
  };
})();
