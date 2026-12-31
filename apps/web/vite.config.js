import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** After the build: give sw.js the file list, then write .br/.gz copies for the API to serve. */
function pwaAndCompress() {
  let out;
  return {
    name: 'pwa-compress',
    apply: 'build',
    configResolved: (c) => { out = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      const files = ['/', '/manifest.webmanifest', ...fs.readdirSync(path.join(out, 'assets')).map((f) => `/assets/${f}`)];
      const sw = path.join(out, 'sw.js');
      fs.writeFileSync(sw, `self.__PRECACHE = ${JSON.stringify(files)};\n${fs.readFileSync(sw, 'utf8').replace('__BUILD__', Date.now())}`);
      for (const rel of fs.readdirSync(out, { recursive: true })) {
        const file = path.join(out, rel);
        if (!/\.(js|css|html|svg|json|webmanifest)$/.test(file)) continue;
        const data = fs.readFileSync(file);
        fs.writeFileSync(`${file}.br`, zlib.brotliCompressSync(data));
        fs.writeFileSync(`${file}.gz`, zlib.gzipSync(data));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pwaAndCompress()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000', '/socket.io': { target: 'http://localhost:3000', ws: true } } }, // dev: no CORS setup needed
  // @ckn/shared is a CommonJS workspace package; let Vite bundle it for the browser.
  optimizeDeps: { include: ['@ckn/shared'] },
  build: { commonjsOptions: { include: [/node_modules/, /packages[\\/]shared/] } },
  test: { environment: 'jsdom', globals: true, setupFiles: './src/test/setup.js', css: false, restoreMocks: true },
});
