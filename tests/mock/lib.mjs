// Utilidades compartilhadas pelos testes que sobem o Supabase falso e o servidor (Windows, macOS e Linux).
import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const MOCK_PORT = 54321;
export const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const fmt = (n, d = 0) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d });
export const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0; };

const procs = new Set();
export function killTree(p) {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: 'ignore' });
    else process.kill(-p.pid, 'SIGKILL');
  } catch { /* já encerrado */ }
  procs.delete(p);
}
export function killAll() { for (const p of [...procs]) killTree(p); }

export function start(args, env) {
  const p = spawn('npx', args, { cwd: root, shell: true, windowsHide: true, detached: process.platform !== 'win32', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.logs = '';
  p.stdout.on('data', (d) => { p.logs += d; });
  p.stderr.on('data', (d) => { p.logs += d; });
  procs.add(p);
  return p;
}

export async function waitFor(url, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* ainda subindo */ }
    await sleep(250);
  }
  throw new Error(`Timeout esperando ${url}`);
}

export const ctl = (p) => fetch(`${MOCK_URL}${p}`).then((r) => r.json());
export const mockStats = () => ctl('/__stats');
export const mockReset = () => ctl('/__reset');

export async function startMock() {
  const already = await fetch(`${MOCK_URL}/__stats`).then(() => true).catch(() => false);
  if (already) throw new Error(`A porta ${MOCK_PORT} já está em uso por outro Supabase falso. Encerre-o e rode de novo.`);
  const p = start(['node', 'tests/mock/mock-supabase.mjs'], { MOCK_PORT: String(MOCK_PORT) });
  await waitFor(`${MOCK_URL}/__stats`);
  return p;
}

let nextPort = 3400;
export async function startWorker(extra = {}) {
  const port = nextPort++;
  const snap = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'));
  const env = { MOCK_MODE: '1', SUPABASE_URL: MOCK_URL, SUPABASE_SERVICE_ROLE_KEY: 'service-key-test', VERSION_POLL_MS: '5000', PORT: String(port), CACHE_SNAPSHOT_DIR: snap, ...extra };
  const p = start(['tsx', process.env.WORKER_ENTRY || 'river-updater/src/index.ts'], env);
  await waitFor(`http://127.0.0.1:${port}/health`);
  return { port, proc: p, stop: () => killTree(p) };
}

export function pidOfPort(port) {
  if (process.platform === 'win32') {
    return Number(execSync(`powershell -NoProfile -Command "(Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -First 1).OwningProcess"`, { encoding: 'utf8' }).trim());
  }
  return Number(execSync(`lsof -t -i:${port} -sTCP:LISTEN | head -1`, { encoding: 'utf8' }).trim());
}
export function procInfo(pid) {
  if (process.platform === 'win32') {
    const out = execSync(`powershell -NoProfile -Command "$p=Get-Process -Id ${pid}; '{0} {1}' -f $p.WorkingSet64,$p.CPU"`, { encoding: 'utf8' }).trim().split(/\s+/);
    return { rssMB: Number(out[0]) / 1048576, cpuSec: Number(String(out[1]).replace(',', '.')) };
  }
  const out = execSync(`ps -o rss=,cputime= -p ${pid}`, { encoding: 'utf8' }).trim().split(/\s+/);
  return { rssMB: Number(out[0]) / 1024, cpuSec: 0 };
}

// --- cliente HTTP bruto com conexões reutilizadas, IP próprio por visitante e suporte a If-None-Match
export const agent = new http.Agent({ keepAlive: true, maxSockets: 1000 });
export let connectRetries = 0;
function once(port, urlPath, ip, headers) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, agent, headers: { 'x-forwarded-for': ip + ', 46.151.194.130', 'x-real-ip': ip, ...headers } }, (res) => {
      let bytes = 0;
      const chunks = [];
      res.on('data', (c) => { bytes += c.length; chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, ms: performance.now() - t0, bytes, hbytes: res.rawHeaders.reduce((a, h) => a + h.length + 2, 0) + 17, body: Buffer.concat(chunks), etag: res.headers['etag'], encoding: res.headers['content-encoding'], headers: res.headers }));
    });
    // Recusas na hora de CONECTAR vêm do limite de conexões novas simultâneas do sistema operacional de teste (Windows)
    req.on('error', (e) => resolve({ status: 0, ms: performance.now() - t0, bytes: 0, body: Buffer.alloc(0), error: e.message, code: e.code }));
    req.end();
  });
}
let ipSeq = 1;
const uniqueIp = () => { const n = ipSeq++; return `172.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`; };
export async function request(port, urlPath, { ip, enc = 'br', etag } = {}) {
  ip ||= uniqueIp();
  const headers = { 'accept-encoding': enc };
  if (etag) headers['if-none-match'] = etag;
  const t0 = performance.now();
  let r;
  for (let i = 0; i < 6; i++) {
    r = await once(port, urlPath, ip, headers);
    if (r.code !== 'ECONNREFUSED') break;
    connectRetries++;
    await sleep(25 + Math.random() * 75);
  }
  r.ms = performance.now() - t0;
  return r;
}

/** Texto do corpo, descomprimindo brotli/gzip quando o servidor comprimiu. */
export function bodyText(r) {
  let b = r.body;
  if (r.encoding === 'br') b = zlib.brotliDecompressSync(b);
  else if (r.encoding === 'gzip') b = zlib.gunzipSync(b);
  return b.toString('utf8');
}
