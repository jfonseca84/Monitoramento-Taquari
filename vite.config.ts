import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, Plugin } from 'vite';
import dotenv from 'dotenv';
import { askHydrologicalAssistant } from './src/server/geminiService';

dotenv.config();

function geminiApiPlugin(): Plugin {
  return {
    name: 'gemini-api-plugin',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/api/chat' || req.url === '/api/gemini/chat') {
          if (req.method === 'POST') {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', async () => {
              try {
                const { question, context } = JSON.parse(body || '{}');
                const answer = await askHydrologicalAssistant(question, context);
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ text: answer }));
              } catch (err: any) {
                res.statusCode = 500;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ error: err?.message || 'Erro no processamento da IA' }));
              }
            });
            return;
          }
        }
        next();
      });
    }
  };
}

export default defineConfig(() => {
  return {
    build: { sourcemap: false }, // sem mapas de código no site publicado
    plugins: [react(), tailwindcss(), geminiApiPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      // Só em desenvolvimento: DEV_API_TARGET=http://localhost:3100 (worker local) ou https://<site publicado> manda /api/* para lá
      // (o /api/chat continua sendo atendido pelo plugin acima).
      proxy: process.env.DEV_API_TARGET
        ? { '^/api/(?!chat|gemini/chat).*': { target: process.env.DEV_API_TARGET, changeOrigin: true, secure: true } }
        : undefined,
      allowedHosts: true as true,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

