'use strict';

const jwt = require('jsonwebtoken');
const config = require('./config');

/**
 * Middleware verifikasi JWT untuk service terproteksi (Pesanan, Pembayaran).
 *
 * Langkah verifikasi (butir soal 4):
 *  1. Ambil token dari header "Authorization: Bearer <token>".
 *  2. jwt.verify() menghitung ulang tanda tangan HMAC-SHA256 atas
 *     base64url(header) + "." + base64url(payload) memakai secret bersama,
 *     lalu membandingkannya dengan bagian ketiga token.
 *  3. Hanya algoritma HS256 yang diterima (mencegah serangan alg=none).
 *  4. Klaim exp dibandingkan dengan waktu sekarang; iss dan aud dicocokkan.
 *  5. Gagal di langkah mana pun -> 401 Unauthorized dengan kode galat spesifik.
 */
function requireAuth(onReject) {
  return function authMiddleware(req, res, next) {
    const header = req.headers['authorization'] || '';
    const [scheme, token] = header.split(' ');

    if (!token || !/^Bearer$/i.test(scheme)) {
      return reject(req, res, 'token_missing', 'Header Authorization: Bearer <token> wajib disertakan', onReject);
    }

    try {
      const claims = jwt.verify(token, config.JWT_SECRET, {
        algorithms: ['HS256'],
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
      });
      req.user = { id: claims.sub, role: claims.role || 'customer', claims };
      req.token = token;
      return next();
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return reject(req, res, 'token_expired', 'Token sudah kedaluwarsa (klaim exp terlewati)', onReject);
      }
      return reject(req, res, 'token_invalid', 'Token tidak valid: ' + err.message, onReject);
    }
  };
}

function reject(req, res, code, message, onReject) {
  if (onReject) onReject(code);
  res.set('WWW-Authenticate', `Bearer error="${code}"`);
  return res.status(401).json({ error: code, message });
}

function signToken({ sub, role }, options = {}) {
  return jwt.sign({ role }, config.JWT_SECRET, {
    algorithm: 'HS256',
    subject: sub,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
    expiresIn: options.expiresIn !== undefined ? options.expiresIn : config.JWT_TTL_SECONDS,
    ...(options.noTimestamp ? { noTimestamp: true } : {}),
  });
}

module.exports = { requireAuth, signToken };
