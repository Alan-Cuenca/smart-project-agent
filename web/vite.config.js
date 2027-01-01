import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // En desarrollo: `npm run dev` (API) y `npm run dev:web` (interfaz con recarga automática).
  server: { fs: { allow: ['.', '../src/core', '../node_modules'] }, proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false } } },
});
