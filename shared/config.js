'use strict';

// Konfigurasi bersama. Semua nilai dapat diubah lewat environment variable.
module.exports = {
  JWT_SECRET: process.env.JWT_SECRET || 'ganti-rahasia-ini-di-produksi',
  JWT_ISSUER: process.env.JWT_ISSUER || 'ecommerce-gateway',
  JWT_AUDIENCE: process.env.JWT_AUDIENCE || 'ecommerce-services',
  JWT_TTL_SECONDS: Number(process.env.JWT_TTL_SECONDS || 3600),

  PORTS: {
    gateway: Number(process.env.GATEWAY_PORT || 8080),
    katalog: Number(process.env.KATALOG_PORT || 3001),
    pesanan: Number(process.env.PESANAN_PORT || 3002),
    pembayaran: Number(process.env.PEMBAYARAN_PORT || 3003),
  },

  url(name) {
    return process.env[`${name.toUpperCase()}_URL`] || `http://127.0.0.1:${this.PORTS[name]}`;
  },
};
