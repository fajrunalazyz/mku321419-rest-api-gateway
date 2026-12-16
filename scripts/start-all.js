'use strict';

// Menjalankan gateway dan 3 service sekaligus. Ctrl+C menghentikan semuanya.
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const entries = [
  ['katalog', 'services/katalog/index.js'],
  ['pesanan', 'services/pesanan/index.js'],
  ['pembayaran', 'services/pembayaran/index.js'],
  ['gateway', 'gateway/index.js'],
];

const children = entries.map(([name, file]) => {
  const child = spawn(process.execPath, [path.join(root, file)], { stdio: 'inherit', env: process.env });
  child.on('exit', (code) => { if (code) console.error(`[${name}] berhenti dengan kode ${code}`); });
  return child;
});

const stop = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
