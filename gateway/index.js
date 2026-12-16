'use strict';

/**
 * API Gateway: satu-satunya pintu masuk klien.
 *
 * Tanggung jawab:
 *  - Routing berbasis path prefix ke 3 service (/produk, /pesanan, /pembayaran)
 *  - Penerbitan token JWT (POST /auth/login) untuk demo
 *  - Meneruskan header Authorization dan konteks trace (traceparent)
 *  - Menjawab 502/504 bila service hilir tidak dapat dijangkau
 *  - Kolektor span, agregasi metrik, dan dasbor observability (/dashboard)
 *
 * Verifikasi JWT sengaja dilakukan di service terproteksi (defense in depth),
 * bukan di gateway, sehingga service tetap aman walau dipanggil langsung.
 */

const express = require('express');
const path = require('path');
const config = require('../shared/config');
const { createObservability } = require('../shared/obs');
const { signToken } = require('../shared/auth');
const { installErrorHandlers } = require('../shared/http');

const app = express();
const obs = createObservability('gateway');
app.use(obs.middleware);

// ---------- tabel routing ----------
const ROUTES = [
  { prefix: '/produk', service: 'katalog' },
  { prefix: '/pesanan', service: 'pesanan' },
  { prefix: '/pembayaran', service: 'pembayaran' },
];
const UPSTREAM_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS || 5000);
const HOP_BY_HOP = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive', 'upgrade', 'te', 'trailer']);

// ---------- akun demo untuk penerbitan token ----------
const USERS = {
  budi: { password: 'rahasia123', id: 'user-budi', role: 'customer' },
  siti: { password: 'rahasia456', id: 'user-siti', role: 'customer' },
  admin: { password: 'admin123', id: 'user-admin', role: 'admin' },
};

app.get('/health', (req, res) => res.json({ service: 'gateway', status: 'ok' }));
app.get('/metrics', obs.metricsHandler);

app.post('/auth/login', express.json(), (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'validation_error', message: 'username dan password wajib diisi' });
  }
  const u = USERS[username];
  if (!u || u.password !== password) {
    return res.status(401).json({ error: 'invalid_credentials', message: 'Username atau password salah' });
  }
  const token = signToken({ sub: u.id, role: u.role });
  res.status(200).json({ access_token: token, token_type: 'Bearer', expires_in: config.JWT_TTL_SECONDS });
});

// ---------- kolektor trace ----------
const traces = new Map(); // traceId -> { spans: [], firstSeen }
const MAX_TRACES = 300;

app.post('/_collector/spans', express.json(), (req, res) => {
  const s = req.body;
  if (!s || !s.traceId || !s.spanId) return res.status(400).end();
  let t = traces.get(s.traceId);
  if (!t) {
    t = { spans: [], firstSeen: Date.now() };
    traces.set(s.traceId, t);
    if (traces.size > MAX_TRACES) traces.delete(traces.keys().next().value);
  }
  t.spans.push(s);
  res.status(202).end();
});

function summarizeTrace(id, t) {
  const root = t.spans.find((s) => !s.parentId) || t.spans[0];
  const start = Math.min(...t.spans.map((s) => s.startMs));
  const end = Math.max(...t.spans.map((s) => s.startMs + s.durationMs));
  return {
    traceId: id, name: root.name, status: root.status, spanCount: t.spans.length,
    services: [...new Set(t.spans.map((s) => s.service))], startMs: start, durationMs: Math.round((end - start) * 100) / 100,
  };
}

app.get('/dashboard/api/traces', (req, res) => {
  const list = [...traces.entries()].map(([id, t]) => summarizeTrace(id, t)).filter((t) => !t.name.includes('/dashboard'));
  list.sort((a, b) => b.startMs - a.startMs);
  res.json({ data: list.slice(0, 30) });
});

app.get('/dashboard/api/traces/:id', (req, res) => {
  const t = traces.get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found', message: 'Trace tidak ditemukan' });
  const spans = [...t.spans].sort((a, b) => a.startMs - b.startMs);
  res.json({ ...summarizeTrace(req.params.id, t), spans });
});

// ---------- agregasi metrik semua komponen ----------
function parseProm(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const m = /^([a-z_]+)\{(.*)\}\s+([0-9.eE+-]+)$/.exec(line);
    if (!m) continue;
    const labels = {};
    m[2].replace(/(\w+)="([^"]*)"/g, (_, k, v) => { labels[k] = v; return ''; });
    out.push({ name: m[1], labels, value: Number(m[3]) });
  }
  return out;
}

async function scrape(name) {
  const url = name === 'gateway' ? `http://127.0.0.1:${config.PORTS.gateway}` : config.url(name);
  try {
    const r = await fetch(`${url}/metrics`, { signal: AbortSignal.timeout(2000) });
    return { name, up: true, samples: parseProm(await r.text()) };
  } catch {
    return { name, up: false, samples: [] };
  }
}

function summarizeMetrics({ name, up, samples }) {
  const sum = (metric, pred = () => true) => samples.filter((s) => s.name === metric && pred(s.labels)).reduce((a, s) => a + s.value, 0);
  const count = sum('http_request_duration_seconds_count');
  const total = sum('http_request_duration_seconds_sum');
  return {
    service: name, up,
    requestsTotal: sum('http_requests_total'),
    durationCount: count,
    avgLatencyMs: count ? Math.round((total / count) * 1000 * 100) / 100 : 0,
    inFlight: sum('http_requests_in_flight'),
    errors4xx: sum('http_errors_total', (l) => l.class === '4xx'),
    errors5xx: sum('http_errors_total', (l) => l.class === '5xx'),
    jwt: {
      token_missing: sum('jwt_rejections_total', (l) => l.reason === 'token_missing'),
      token_expired: sum('jwt_rejections_total', (l) => l.reason === 'token_expired'),
      token_invalid: sum('jwt_rejections_total', (l) => l.reason === 'token_invalid'),
    },
    byRoute: samples.filter((s) => s.name === 'http_requests_total')
      .map((s) => ({ method: s.labels.method, route: s.labels.route, status: Number(s.labels.status), count: s.value }))
      .sort((a, b) => b.count - a.count),
  };
}

app.get('/dashboard/api/metrics', async (req, res) => {
  const all = await Promise.all(['gateway', 'katalog', 'pesanan', 'pembayaran'].map(scrape));
  res.json({ generatedAt: new Date().toISOString(), services: all.map(summarizeMetrics) });
});

app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'dashboard.html')));

// ---------- reverse proxy ----------
function resolve(pathname) {
  return ROUTES.find((r) => pathname === r.prefix || pathname.startsWith(r.prefix + '/'));
}

app.use(express.raw({ type: () => true, limit: '1mb' }));

app.use(async (req, res, next) => {
  const route = resolve(req.path);
  if (!route) return next();
  req.routeLabel = `${route.prefix}/* -> ${route.service}`; // label rute untuk metrik dan trace

  const target = config.url(route.service) + req.originalUrl;
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP_BY_HOP.has(k)) headers[k] = v;
  headers['traceparent'] = `00-${req.trace.traceId}-${req.trace.spanId}-01`;
  headers['x-forwarded-for'] = req.ip;
  headers['x-forwarded-by'] = 'api-gateway';

  const hasBody = !['GET', 'HEAD'].includes(req.method) && Buffer.isBuffer(req.body) && req.body.length > 0;

  try {
    const up = await fetch(target, {
      method: req.method, headers, body: hasBody ? req.body : undefined,
      redirect: 'manual', signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    res.status(up.status);
    for (const h of ['content-type', 'location', 'www-authenticate']) {
      const v = up.headers.get(h);
      if (v) res.set(h, v);
    }
    res.set('x-served-by', route.service);
    res.send(Buffer.from(await up.arrayBuffer()));
  } catch (err) {
    const timeout = err.name === 'TimeoutError' || err.name === 'AbortError';
    res.status(timeout ? 504 : 502).json({
      error: timeout ? 'gateway_timeout' : 'bad_gateway',
      message: timeout ? `Service ${route.service} tidak menjawab tepat waktu` : `Service ${route.service} tidak dapat dijangkau`,
    });
  }
});

installErrorHandlers(app);

const port = config.PORTS.gateway;
if (require.main === module) {
  app.listen(port, '127.0.0.1', () => console.log(`[gateway] mendengarkan di :${port}`));
}
module.exports = app;
