'use strict';

/**
 * Service Pembayaran (terproteksi JWT).
 * Pemilik entitas: Pembayaran (menyimpan pesananId dan snapshot jumlah tagihan).
 *
 * Endpoint:
 *  POST   /pembayaran              201 | 400 | 401 | 403 | 404 | 409 | 502/504
 *  GET    /pembayaran              200 | 401
 *  GET    /pembayaran/:id          200 | 401 | 403 | 404
 *  PUT    /pembayaran/:id/status   200 | 400 | 401 | 403 | 404 | 409 | 502/504
 *  DELETE /pembayaran/:id          204 | 401 | 403 | 404 | 409
 *
 * Dependensi: Pesanan (verifikasi pesanan, pembaruan status pesanan menjadi dibayar).
 */

const express = require('express');
const config = require('../../shared/config');
const { createObservability } = require('../../shared/obs');
const { requireAuth } = require('../../shared/auth');
const { callService, installErrorHandlers } = require('../../shared/http');

const app = express();
const obs = createObservability('pembayaran');
app.use(express.json());
app.use(obs.middleware);

const pembayaran = new Map();
let seq = 0;

const METODE = ['transfer_bank', 'ewallet', 'kartu_kredit'];
const STATUS = ['menunggu', 'berhasil', 'gagal'];

app.get('/health', (req, res) => res.json({ service: 'pembayaran', status: 'ok' }));
app.get('/metrics', obs.metricsHandler);

const auth = requireAuth(obs.recordJwtRejection);
const canAccess = (user, p) => user.role === 'admin' || p.userId === user.id;

function loadOwned(req, res) {
  const p = pembayaran.get(req.params.id);
  if (!p) { res.status(404).json({ error: 'not_found', message: `Pembayaran ${req.params.id} tidak ditemukan` }); return null; }
  if (!canAccess(req.user, p)) { res.status(403).json({ error: 'forbidden', message: 'Pembayaran ini milik pengguna lain' }); return null; }
  return p;
}

const upstream = (res, r, what) =>
  res.status(r.status >= 500 ? 502 : r.status).json({ error: 'upstream_error', message: `Gagal memanggil ${what}`, upstream: r.body });

app.post('/pembayaran', auth, async (req, res) => {
  const { pesananId, metode } = req.body || {};
  const errors = [];
  if (typeof pesananId !== 'string' || !pesananId) errors.push('pesananId wajib berupa string');
  if (!METODE.includes(metode)) errors.push(`metode harus salah satu dari: ${METODE.join(', ')}`);
  if (errors.length) return res.status(400).json({ error: 'validation_error', message: 'Data pembayaran tidak valid', details: errors });

  // Verifikasi ke Service Pesanan; token pengguna diteruskan agar otorisasi kepemilikan tetap berlaku.
  const r = await callService(`${config.url('pesanan')}/pesanan/${encodeURIComponent(pesananId)}`, { headers: obs.outgoingHeaders(req) });
  if (r.status === 404) return res.status(404).json({ error: 'pesanan_not_found', message: `Pesanan ${pesananId} tidak ditemukan` });
  if (r.status === 403) return res.status(403).json({ error: 'forbidden', message: 'Pesanan ini milik pengguna lain' });
  if (r.status !== 200) return upstream(res, r, 'Service Pesanan');
  if (r.body.status !== 'menunggu_pembayaran') {
    return res.status(409).json({ error: 'pesanan_tidak_dapat_dibayar', message: `Status pesanan saat ini: ${r.body.status}` });
  }
  const sudah = [...pembayaran.values()].find((p) => p.pesananId === pesananId && p.status !== 'gagal');
  if (sudah) return res.status(409).json({ error: 'pembayaran_sudah_ada', message: `Pesanan ${pesananId} sudah memiliki pembayaran ${sudah.id}` });

  const id = `B${String(++seq).padStart(4, '0')}`;
  const bayar = {
    id, pesananId, userId: req.user.id, metode, jumlah: r.body.total,
    status: 'menunggu', dibuatPada: new Date().toISOString(),
  };
  pembayaran.set(id, bayar);
  res.status(201).location(`/pembayaran/${id}`).json(bayar);
});

app.get('/pembayaran', auth, (req, res) => {
  const list = [...pembayaran.values()].filter((p) => canAccess(req.user, p));
  res.status(200).json({ data: list, total: list.length });
});

app.get('/pembayaran/:id', auth, (req, res) => {
  const p = loadOwned(req, res);
  if (p) res.status(200).json(p);
});

app.put('/pembayaran/:id/status', auth, async (req, res) => {
  const p = loadOwned(req, res);
  if (!p) return;
  const { status } = req.body || {};
  if (!STATUS.includes(status)) {
    return res.status(400).json({ error: 'validation_error', message: `status harus salah satu dari: ${STATUS.join(', ')}` });
  }
  if (p.status !== 'menunggu') {
    return res.status(409).json({ error: 'transisi_tidak_valid', message: `Pembayaran berstatus ${p.status} dan tidak dapat diubah lagi` });
  }

  if (status === 'berhasil') {
    const r = await callService(`${config.url('pesanan')}/pesanan/${encodeURIComponent(p.pesananId)}/status`, {
      method: 'PUT', headers: obs.outgoingHeaders(req), body: { status: 'dibayar' },
    });
    if (r.status !== 200) return upstream(res, r, 'Service Pesanan');
  }

  p.status = status;
  p.diperbaruiPada = new Date().toISOString();
  res.status(200).json(p);
});

app.delete('/pembayaran/:id', auth, (req, res) => {
  const p = loadOwned(req, res);
  if (!p) return;
  if (p.status === 'berhasil') {
    return res.status(409).json({ error: 'tidak_dapat_dihapus', message: 'Pembayaran yang berhasil tidak dapat dihapus' });
  }
  pembayaran.delete(p.id);
  res.status(204).end();
});

installErrorHandlers(app);

const port = config.PORTS.pembayaran;
if (require.main === module) {
  app.listen(port, '127.0.0.1', () => console.log(`[pembayaran] mendengarkan di :${port}`));
}
module.exports = app;
