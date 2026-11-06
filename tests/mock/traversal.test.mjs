// Arquivos internos e ocultos nunca são entregues (traversal, dotfiles). Só servidor local + Supabase falso.
import { startMock, startWorker, killAll, killTree } from './lib.mjs';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
const mock = await startMock(); const w = await startWorker({});
const raw = (path) => new Promise((res) => { const s = net.connect(w.port, '127.0.0.1', () => s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)); let d = ''; s.on('data', (c) => d += c); s.on('end', () => res(d)); s.on('error', () => res('ERR')); });
let bad = 0;
for (const p of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/package.json', '/.env', '/package.json', '/river-updater/src/index.ts', '/..%5c..%5cpackage.json', '/assets/../../package.json', '/%00', '/.git/config', '/node_modules/typescript/package.json', '/supabase/migrations/001_initial_schema.sql']) {
  const r = await raw(p); const code = r.split(' ')[1];
  // A página pública (index.html, devolvida para caminhos desconhecidos pelo roteamento do site) contém JSON-LD com "name": isso NÃO é vazamento.
  // Só é página pública se o corpo for exatamente o do index.html servido.
  let isPublicPage = false;
  try { const idx = fs.readFileSync(path.join(process.cwd(), 'dist', 'index.html'), 'utf8'); isPublicPage = code === '200' && r.includes(idx.slice(0, 400)); } catch { /* sem dist: nada a comparar */ }
  const leaked = !isPublicPage && /"name":|SUPABASE_SERVICE|CREATE TABLE|createServer/.test(r);
  if (leaked) bad++;
  console.log(`${p.padEnd(48)} -> ${code}${leaked ? '  VAZOU CONTEUDO' : ''}`);
}
console.log(bad ? 'FALHA' : 'nenhum conteúdo de arquivo interno foi entregue');
w.stop(); killTree(mock); killAll(); process.exit(bad ? 1 : 0);
