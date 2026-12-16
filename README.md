# E-Commerce API Gateway (MKU321419)

Proyek rancangan kontrak REST API dan API Gateway untuk 3 service: **Katalog Produk**, **Pesanan**, **Pembayaran**.
Mencakup 5 endpoint per service (OpenAPI 3.0), API Gateway sebagai satu-satunya pintu masuk, JWT pada 2 service
terproteksi, 5 metrik observability, tracing antar service, dan 8 skenario integration test.

## Arsitektur

```
Klien ──> API Gateway :8080 ──> Katalog    :3001   (publik)
              │            ├──> Pesanan    :3002   (JWT)   ──> Katalog
              │            └──> Pembayaran :3003   (JWT)   ──> Pesanan ──> Katalog
              └── /auth/login, /metrics, /dashboard, kolektor trace
```

| Prefix di gateway | Service | JWT |
|---|---|---|
| `/produk` | Katalog Produk | tidak |
| `/pesanan` | Pesanan | ya |
| `/pembayaran` | Pembayaran | ya |

## Menjalankan

Prasyarat: Node.js 20 atau lebih baru.

```bash
npm install
cp .env.example .env     # ubah JWT_SECRET, lalu: export $(grep -v '^#' .env | xargs)
npm start                # menjalankan gateway dan 3 service
```

Di terminal lain:

```bash
npm test                    # 8 skenario wajib + skenario tambahan (curl)
npm run validate:openapi    # validasi 3 berkas OpenAPI
```

Dasbor observability: <http://localhost:8080/dashboard>

Akun demo (untuk `POST /auth/login`): `budi / rahasia123`, `siti / rahasia456` (customer), `admin / admin123` (admin).

## Endpoint

**Katalog Produk** (publik): `GET /produk`, `POST /produk`, `GET /produk/{id}`, `PUT /produk/{id}`, `DELETE /produk/{id}`

**Pesanan** (JWT): `POST /pesanan`, `GET /pesanan`, `GET /pesanan/{id}`, `PUT /pesanan/{id}/status`, `DELETE /pesanan/{id}`

**Pembayaran** (JWT): `POST /pembayaran`, `GET /pembayaran`, `GET /pembayaran/{id}`, `PUT /pembayaran/{id}/status`, `DELETE /pembayaran/{id}`

Kontrak lengkap (method, status code, skema JSON) ada di folder `openapi/`.

## Struktur

```
gateway/      API Gateway, kolektor trace, dasbor
services/     katalog, pesanan, pembayaran
shared/       config, verifikasi JWT, metrik dan tracing
openapi/      katalog.yaml, pesanan.yaml, pembayaran.yaml
tests/        run-integration.sh, make-token.js, demo-transcript.sh, results/
docs/         hasil uji, transkrip curl, snapshot metrik dan trace, tangkapan dasbor
```

## Catatan

Data disimpan in-memory (hilang saat restart), cocok untuk tujuan tugas. JWT memakai HS256 dengan secret bersama;
untuk produksi gunakan RS256 dengan JWKS, TLS antar komponen, dan penyimpanan trace/metrik yang persisten.
