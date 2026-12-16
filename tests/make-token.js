'use strict';

// Pembuat token untuk pengujian. Pemakaian:
//   node tests/make-token.js --expired          token yang exp-nya sudah lewat
//   node tests/make-token.js --bad-signature    token dengan tanda tangan salah
//   node tests/make-token.js --alg-none         token tanpa tanda tangan (alg=none)
const jwt = require('jsonwebtoken');
const config = require('../shared/config');

const mode = process.argv[2];
const base = { sub: 'user-budi', role: 'customer' };
const opts = { issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE };

if (mode === '--expired') {
  // Diterbitkan 2 jam lalu, berlaku 1 jam -> kedaluwarsa 1 jam lalu.
  const iat = Math.floor(Date.now() / 1000) - 7200;
  process.stdout.write(jwt.sign({ ...base, iat }, config.JWT_SECRET, { algorithm: 'HS256', expiresIn: 3600, ...opts }));
} else if (mode === '--bad-signature') {
  process.stdout.write(jwt.sign(base, 'rahasia-yang-salah', { algorithm: 'HS256', expiresIn: 3600, ...opts }));
} else if (mode === '--alg-none') {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  process.stdout.write(`${b64({ alg: 'none', typ: 'JWT' })}.${b64({ ...base, iss: opts.issuer, aud: opts.audience, iat: now, exp: now + 3600 })}.`);
} else {
  console.error('Mode tidak dikenal. Gunakan --expired | --bad-signature | --alg-none');
  process.exit(1);
}
