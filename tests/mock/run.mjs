// Atalhos para o ambiente de teste com Supabase falso (funciona no Windows, macOS e Linux).
//   node tests/mock/run.mjs build    compila o site apontando para o Supabase falso
//   node tests/mock/run.mjs worker   sobe o servidor (modo de teste, sem coletores) na porta 3100
// O Supabase falso sobe com: node tests/mock/mock-supabase.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MOCK_URL = process.env.MOCK_URL || 'http://127.0.0.1:54321';
const ANON_KEY = 'anon-key-test';
const SERVICE_KEY = 'service-key-test';

const jobs = {
  build: {
    args: ['vite', 'build'],
    env: { VITE_SUPABASE_URL: MOCK_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY }
  },
  worker: {
    args: ['tsx', 'river-updater/src/index.ts'],
    env: { MOCK_MODE: '1', PORT: process.env.PORT || '3100', SUPABASE_URL: MOCK_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY }
  }
};

const job = jobs[process.argv[2]];
if (!job) {
  console.error('Uso: node tests/mock/run.mjs build|worker');
  process.exit(1);
}
const child = spawn('npx', job.args, { cwd: root, stdio: 'inherit', shell: true, env: { ...process.env, ...job.env } });
child.on('exit', (code) => process.exit(code ?? 0));
