'use strict';

/** Panggilan service-ke-service dengan timeout. Mengembalikan { status, body }. */
async function callService(url, { method = 'GET', headers = {}, body, timeoutMs = 3000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text }; }
    return { status: res.status, body: parsed };
  } catch (err) {
    const timedOut = err.name === 'AbortError';
    return { status: timedOut ? 504 : 502, body: { error: timedOut ? 'upstream_timeout' : 'upstream_unreachable', message: err.message } };
  } finally {
    clearTimeout(timer);
  }
}

/** Handler 404 dan galat umum agar semua respons berbentuk JSON seragam. */
function installErrorHandlers(app) {
  app.use((req, res) => res.status(404).json({ error: 'not_found', message: `Rute ${req.method} ${req.path} tidak ada` }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json', message: 'Body bukan JSON yang valid' });
    console.error(err);
    res.status(500).json({ error: 'internal_error', message: 'Terjadi kesalahan pada server' });
  });
}

module.exports = { callService, installErrorHandlers };
