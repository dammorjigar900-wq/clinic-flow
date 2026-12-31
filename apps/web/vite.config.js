import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000', '/socket.io': { target: 'http://localhost:3000', ws: true } } }, // dev: no CORS setup needed
  // @ckn/shared is a CommonJS workspace package; let Vite bundle it for the browser.
  optimizeDeps: { include: ['@ckn/shared'] },
  build: { commonjsOptions: { include: [/node_modules/, /packages[\\/]shared/] } },
  test: { environment: 'jsdom', globals: true, setupFiles: './src/test/setup.js', css: false, restoreMocks: true },
});
