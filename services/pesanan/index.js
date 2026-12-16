'use strict';

/**
 * Service Pesanan (terproteksi JWT).
 * Pemilik entitas: Pesanan, ItemPesanan (menyimpan snapshot nama dan harga produk).
 *
 * Endpoint:
 *  POST   /pesanan              201 | 400 | 401 | 404 | 409 | 502/504
 *  GET    /pesanan              200 | 401
 *  GET    /pesanan/:id          200 | 401 | 403 | 404
 *  PUT    /pesanan/:id/status   200 | 400 | 401 | 403 | 404 | 409
 *  DELETE /pesanan/:id          204 | 401 | 403 | 404 | 409
 *
 * Dependensi: Katalog Produk (validasi produk dan stok, pengurangan stok saat dibayar).
 */

const express = require('express');
const config = require('../../shared/config');
const { createObservability } = require('../../shared/obs');
const { requireAuth } = require('../../shared/auth');
const { callService, installErrorHandlers } = require('../../shared/http');

const app = express();
const obs = createObservability('pesanan');
app.use(express.json());
app.use(obs.middleware);

const pesanan = new Map();
let seq = 0;

const STATUS = ['menunggu_pembayaran', 'dibayar', 'dikirim', 'dibatalkan'];
const TRANSISI = {
  menunggu_pembayaran: ['dibayar', 'dibatalkan'],
  dibayar: ['dikirim'],
  dikirim: [],
  dibatalkan: [],
};

app.get('/health', (req, res) => res.json({ service: 'pesanan', status: 'ok' }));
app.get('/metrics', obs.metricsHandler);

const auth = requireAuth(obs.recordJwtRejection);
const canAccess = (user, p) => user.role === 'admin' || p.userId === user.id;

function loadOwned(req, res) {
  const p = pesanan.get(req.params.id);
  if (!p) { res.status(404).json({ error: 'not_found', message: `Pesanan ${req.params.id} tidak ditemukan` }); return null; }
  if (!canAccess(req.user, p)) { res.status(403).json({ error: 'forbidden', message: 'Pesanan ini milik pengguna lain' }); return null; }
  return p;
}

const upstream = (res, r, what) =>
  res.status(r.status >= 500 ? 502 : r.status).json({ error: 'upstream_error', message: `Gagal memanggil ${what}`, upstream: r.body });

app.post('/pesanan', auth, async (req, res) => {
  const { items } = req.body || {};
  const errors = [];
  if (!Array.isArray(items) || items.length === 0) errors.push('items wajib berupa array dan tidak boleh kosong');
  else items.forEach((it, i) => {
    if (!it || typeof it.produkId !== 'string') errors.push(`items[${i}].produkId wajib berupa string`);
    if (!it || !Number.isInteger(it.jumlah) || it.jumlah < 1) errors.push(`items[${i}].jumlah wajib bilangan bulat >= 1`);
  });
  if (errors.length) return res.status(400).json({ error: 'validation_error', message: 'Data pesanan tidak valid', details: errors });

  const resolved = [];
  for (const it of items) {
    const r = await callService(`${config.url('katalog')}/produk/${encodeURIComponent(it.produkId)}`, { headers: obs.outgoingHeaders(req) });
    if (r.status === 404) return res.status(404).json({ error: 'produk_not_found', message: `Produk ${it.produkId} tidak ada di katalog` });
    if (r.status !== 200) return upstream(res, r, 'Service Katalog Produk');
    if (r.body.stok < it.jumlah) {
      return res.status(409).json({ error: 'stok_tidak_cukup', message: `Stok ${r.body.nama} tersisa ${r.body.stok}, diminta ${it.jumlah}` });
    }
    resolved.push({ produkId: r.body.id, nama: r.body.nama, hargaSatuan: r.body.harga, jumlah: it.jumlah, subtotal: r.body.harga * it.jumlah });
  }

  const id = `O${String(++seq).padStart(4, '0')}`;
  const order = {
    id, userId: req.user.id, items: resolved,
    total: resolved.reduce((s, i) => s + i.subtotal, 0),
    status: 'menunggu_pembayaran', dibuatPada: new Date().toISOString(),
  };
  pesanan.set(id, order);
  res.status(201).location(`/pesanan/${id}`).json(order);
});

app.get('/pesanan', auth, (req, res) => {
  const list = [...pesanan.values()].filter((p) => canAccess(req.user, p));
  res.status(200).json({ data: list, total: list.length });
});

app.get('/pesanan/:id', auth, (req, res) => {
  const p = loadOwned(req, res);
  if (p) res.status(200).json(p);
});

app.put('/pesanan/:id/status', auth, async (req, res) => {
  const p = loadOwned(req, res);
  if (!p) return;
  const { status } = req.body || {};
  if (!STATUS.includes(status)) {
    return res.status(400).json({ error: 'validation_error', message: `status harus salah satu dari: ${STATUS.join(', ')}` });
  }
  if (!TRANSISI[p.status].includes(status)) {
    return res.status(409).json({ error: 'transisi_tidak_valid', message: `Status ${p.status} tidak dapat berubah menjadi ${status}` });
  }

  // Saat pesanan dibayar, stok dikurangi di Katalog Produk.
  if (status === 'dibayar') {
    const updates = [];
    for (const it of p.items) {
      const g = await callService(`${config.url('katalog')}/produk/${encodeURIComponent(it.produkId)}`, { headers: obs.outgoingHeaders(req) });
      if (g.status !== 200) return upstream(res, g, 'Service Katalog Produk');
      if (g.body.stok < it.jumlah) {
        return res.status(409).json({ error: 'stok_tidak_cukup', message: `Stok ${g.body.nama} tidak lagi mencukupi` });
      }
      updates.push({ it, produk: g.body });
    }
    for (const { it, produk } of updates) {
      const u = await callService(`${config.url('katalog')}/produk/${encodeURIComponent(it.produkId)}`, {
        method: 'PUT', headers: obs.outgoingHeaders(req),
        body: { nama: produk.nama, harga: produk.harga, stok: produk.stok - it.jumlah, kategori: produk.kategori },
      });
      if (u.status !== 200) return upstream(res, u, 'Service Katalog Produk');
    }
  }

  p.status = status;
  p.diperbaruiPada = new Date().toISOString();
  res.status(200).json(p);
});

app.delete('/pesanan/:id', auth, (req, res) => {
  const p = loadOwned(req, res);
  if (!p) return;
  if (p.status !== 'menunggu_pembayaran' && p.status !== 'dibatalkan') {
    return res.status(409).json({ error: 'tidak_dapat_dihapus', message: 'Hanya pesanan yang belum dibayar yang dapat dihapus' });
  }
  pesanan.delete(p.id);
  res.status(204).end();
});

installErrorHandlers(app);

const port = config.PORTS.pesanan;
if (require.main === module) {
  app.listen(port, '127.0.0.1', () => console.log(`[pesanan] mendengarkan di :${port}`));
}
module.exports = app;
