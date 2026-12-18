import { defineConfig } from 'vite';

const backend = process.env.TRACKER_BACKEND_URL ?? 'http://127.0.0.1:4317';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': { target: backend, changeOrigin: false },
      '/events': { target: backend, changeOrigin: false },
      '/mcp': { target: backend, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
