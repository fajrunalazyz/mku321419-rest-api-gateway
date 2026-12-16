'use strict';

/**
 * Service Katalog Produk (publik, tanpa JWT).
 * Pemilik entitas: Produk, Kategori (kategori disimpan sebagai atribut teks).
 *
 * Endpoint:
 *  GET    /produk        200
 *  POST   /produk        201 | 400
 *  GET    /produk/:id    200 | 404
 *  PUT    /produk/:id    200 | 400 | 404
 *  DELETE /produk/:id    204 | 404
 */

const express = require('express');
const config = require('../../shared/config');
const { createObservability } = require('../../shared/obs');
const { installErrorHandlers } = require('../../shared/http');

const app = express();
const obs = createObservability('katalog');
app.use(express.json());
app.use(obs.middleware);

// Penyimpanan in-memory (cukup untuk tujuan tugas).
const produk = new Map();
let seq = 0;
const nextId = () => `P${String(++seq).padStart(3, '0')}`;

function seed() {
  [
    { nama: 'Keyboard Mekanik 87 Key', harga: 450000, stok: 25, kategori: 'aksesoris' },
    { nama: 'Mouse Nirkabel Ergonomis', harga: 185000, stok: 40, kategori: 'aksesoris' },
    { nama: 'Monitor 24 Inci IPS', harga: 1650000, stok: 10, kategori: 'monitor' },
  ].forEach((p) => { const id = nextId(); produk.set(id, { id, ...p }); });
}
seed();

/** Validasi body produk. Mengembalikan daftar galat (kosong = valid). */
function validate(b, { partial = false } = {}) {
  const errors = [];
  if (!b || typeof b !== 'object') return ['body harus berupa objek JSON'];
  const need = (k) => !partial && b[k] === undefined;
  if (need('nama') || (b.nama !== undefined && (typeof b.nama !== 'string' || !b.nama.trim()))) errors.push('nama wajib berupa string tidak kosong');
  if (need('harga') || (b.harga !== undefined && (!Number.isInteger(b.harga) || b.harga < 0))) errors.push('harga wajib berupa bilangan bulat >= 0');
  if (need('stok') || (b.stok !== undefined && (!Number.isInteger(b.stok) || b.stok < 0))) errors.push('stok wajib berupa bilangan bulat >= 0');
  if (b.kategori !== undefined && typeof b.kategori !== 'string') errors.push('kategori harus berupa string');
  return errors;
}

app.get('/health', (req, res) => res.json({ service: 'katalog', status: 'ok' }));
app.get('/metrics', obs.metricsHandler);

app.get('/produk', (req, res) => {
  let list = [...produk.values()];
  if (req.query.kategori) list = list.filter((p) => p.kategori === req.query.kategori);
  res.status(200).json({ data: list, total: list.length });
});

app.post('/produk', (req, res) => {
  const errors = validate(req.body);
  if (errors.length) return res.status(400).json({ error: 'validation_error', message: 'Data produk tidak valid', details: errors });
  const { nama, harga, stok, kategori = 'umum' } = req.body;
  const id = nextId();
  const baru = { id, nama: nama.trim(), harga, stok, kategori };
  produk.set(id, baru);
  res.status(201).location(`/produk/${id}`).json(baru);
});

app.get('/produk/:id', (req, res) => {
  const p = produk.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'not_found', message: `Produk ${req.params.id} tidak ditemukan` });
  res.status(200).json(p);
});

app.put('/produk/:id', (req, res) => {
  const p = produk.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'not_found', message: `Produk ${req.params.id} tidak ditemukan` });
  const errors = validate(req.body);
  if (errors.length) return res.status(400).json({ error: 'validation_error', message: 'Data produk tidak valid', details: errors });
  const { nama, harga, stok, kategori = p.kategori } = req.body;
  const updated = { id: p.id, nama: nama.trim(), harga, stok, kategori };
  produk.set(p.id, updated);
  res.status(200).json(updated);
});

app.delete('/produk/:id', (req, res) => {
  if (!produk.delete(req.params.id)) return res.status(404).json({ error: 'not_found', message: `Produk ${req.params.id} tidak ditemukan` });
  res.status(204).end();
});

installErrorHandlers(app);

const port = config.PORTS.katalog;
if (require.main === module) {
  app.listen(port, '127.0.0.1', () => console.log(`[katalog] mendengarkan di :${port}`));
}
module.exports = app;
