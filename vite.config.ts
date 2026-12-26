import { fileURLToPath, URL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function versionPlugin(buildId: string): Plugin {
  const payload = JSON.stringify({ buildId });
  return {
    name: 'build-version',
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(payload);
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: payload,
      });
    },
  };
}

const now = new Date();
const pad = (n: number) => String(n).padStart(2, '0');
const buildId = now.toISOString().replace(/[T:]/g, '-').slice(0, 19);
const buildLabel = `${now.getFullYear()}年${pad(now.getMonth() + 1)}月${pad(now.getDate())}日 ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

export default defineConfig({
  plugins: [react(), tailwindcss(), versionPlugin(buildId)],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  server: {
    headers: {
      'Access-Control-Allow-Origin': '*',
    },
  },
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
    __BUILD_LABEL__: JSON.stringify(buildLabel),
  },
});
