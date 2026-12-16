'use strict';

/**
 * Observability bersama: 5 metrik format Prometheus + tracing terdistribusi
 * sederhana (header W3C traceparent). Tanpa dependensi eksternal.
 *
 * Lima metrik (butir soal 5):
 *  1. http_requests_total              counter   {service,method,route,status}
 *  2. http_request_duration_seconds    histogram {service,route}
 *  3. http_requests_in_flight          gauge     {service}
 *  4. http_errors_total                counter   {service,class}  class = 4xx | 5xx
 *  5. jwt_rejections_total             counter   {service,reason}
 */

const crypto = require('crypto');
const config = require('./config');

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5];

function createObservability(serviceName) {
  const counters = { requests: new Map(), errors: new Map(), jwt: new Map() };
  const histogram = new Map(); // route -> { buckets[], sum, count }
  let inFlight = 0;

  const inc = (map, key) => map.set(key, (map.get(key) || 0) + 1);
  const labelKey = (obj) => JSON.stringify(obj);

  // ---------- tracing ----------
  function parseTraceparent(h) {
    const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(h || '');
    return m ? { traceId: m[1], parentId: m[2] } : null;
  }

  function sendSpan(span) {
    // Kirim ke kolektor yang berjalan di gateway; kegagalan diabaikan.
    const target = process.env.TRACE_COLLECTOR_URL || `${config.url('gateway')}/_collector/spans`;
    fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(span),
    }).catch(() => {});
  }

  // ---------- middleware ----------
  function middleware(req, res, next) {
    // Endpoint infrastruktur tidak dihitung agar metrik hanya mencerminkan lalu lintas bisnis.
    if (req.path === '/metrics' || req.path === '/health' || req.path.startsWith('/_collector') || req.path.startsWith('/dashboard')) return next();

    const incoming = parseTraceparent(req.headers['traceparent']);
    const traceId = incoming ? incoming.traceId : crypto.randomBytes(16).toString('hex');
    const parentId = incoming ? incoming.parentId : null;
    const spanId = crypto.randomBytes(8).toString('hex');

    req.trace = { traceId, spanId, parentId };
    res.set('x-trace-id', traceId);

    const startedAt = Date.now();
    const t0 = process.hrtime.bigint();
    inFlight++;

    res.on('finish', () => {
      inFlight--;
      const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
      const route = req.routeLabel || (req.route ? (req.baseUrl || '') + req.route.path : 'unmatched');
      const status = res.statusCode;

      inc(counters.requests, labelKey({ method: req.method, route, status }));
      if (status >= 400) inc(counters.errors, labelKey({ class: status >= 500 ? '5xx' : '4xx' }));

      let h = histogram.get(route);
      if (!h) histogram.set(route, (h = { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 }));
      BUCKETS.forEach((le, i) => { if (seconds <= le) h.buckets[i]++; });
      h.sum += seconds;
      h.count++;

      sendSpan({
        traceId, spanId, parentId, service: serviceName,
        name: `${req.method} ${route}`, startMs: startedAt,
        durationMs: Math.round(seconds * 1000 * 100) / 100, status,
      });
    });
    next();
  }

  // Header untuk memanggil service lain sambil meneruskan konteks trace.
  function outgoingHeaders(req, extra = {}) {
    const h = { ...extra };
    if (req.trace) h['traceparent'] = `00-${req.trace.traceId}-${req.trace.spanId}-01`;
    if (req.headers['authorization']) h['authorization'] = req.headers['authorization'];
    return h;
  }

  function recordJwtRejection(reason) { inc(counters.jwt, labelKey({ reason })); }

  // ---------- /metrics (format teks Prometheus) ----------
  function render() {
    const s = serviceName;
    const lines = [];
    const fmt = (extra) => Object.entries({ service: s, ...extra }).map(([k, v]) => `${k}="${v}"`).join(',');

    lines.push('# HELP http_requests_total Jumlah permintaan HTTP.', '# TYPE http_requests_total counter');
    for (const [k, v] of counters.requests) lines.push(`http_requests_total{${fmt(JSON.parse(k))}} ${v}`);

    lines.push('# HELP http_request_duration_seconds Durasi permintaan.', '# TYPE http_request_duration_seconds histogram');
    for (const [route, h] of histogram) {
      BUCKETS.forEach((le, i) => lines.push(`http_request_duration_seconds_bucket{${fmt({ route, le })}} ${h.buckets[i]}`));
      lines.push(`http_request_duration_seconds_bucket{${fmt({ route, le: '+Inf' })}} ${h.count}`);
      lines.push(`http_request_duration_seconds_sum{${fmt({ route })}} ${h.sum.toFixed(6)}`);
      lines.push(`http_request_duration_seconds_count{${fmt({ route })}} ${h.count}`);
    }

    lines.push('# HELP http_requests_in_flight Permintaan yang sedang diproses.', '# TYPE http_requests_in_flight gauge');
    lines.push(`http_requests_in_flight{${fmt({})}} ${inFlight}`);

    lines.push('# HELP http_errors_total Respons berstatus 4xx/5xx.', '# TYPE http_errors_total counter');
    for (const c of ['4xx', '5xx']) {
      lines.push(`http_errors_total{${fmt({ class: c })}} ${counters.errors.get(labelKey({ class: c })) || 0}`);
    }

    lines.push('# HELP jwt_rejections_total Token JWT yang ditolak.', '# TYPE jwt_rejections_total counter');
    for (const r of ['token_missing', 'token_expired', 'token_invalid']) {
      lines.push(`jwt_rejections_total{${fmt({ reason: r })}} ${counters.jwt.get(labelKey({ reason: r })) || 0}`);
    }
    return lines.join('\n') + '\n';
  }

  function metricsHandler(req, res) {
    res.type('text/plain; version=0.0.4').send(render());
  }

  return { middleware, outgoingHeaders, recordJwtRejection, metricsHandler };
}

module.exports = { createObservability };
