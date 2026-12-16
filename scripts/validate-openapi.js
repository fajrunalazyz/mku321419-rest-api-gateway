'use strict';

// Memvalidasi seluruh berkas OpenAPI 3.0 di folder openapi/.
const SwaggerParser = require('@apidevtools/swagger-parser');
const fs = require('fs');
const path = require('path');

(async () => {
  const dir = path.join(__dirname, '..', 'openapi');
  let failed = 0;
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.yaml'))) {
    try {
      const api = await SwaggerParser.validate(path.join(dir, f));
      const ops = Object.values(api.paths).reduce((n, p) => n + Object.keys(p).filter((k) => ['get', 'post', 'put', 'delete', 'patch'].includes(k)).length, 0);
      console.log(`OK    ${f}  (OpenAPI ${api.openapi}, ${Object.keys(api.paths).length} path, ${ops} operasi)`);
    } catch (e) {
      failed++;
      console.log(`GAGAL ${f}: ${e.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
})();
