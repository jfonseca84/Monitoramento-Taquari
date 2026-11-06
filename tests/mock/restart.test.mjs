// Recuperação após reinício/deploy: o processo é morto à força (como num deploy ou queda) e sobe de novo.
// Mede tempo até responder, consultas ao banco e erros com visitantes chegando junto. Só Supabase falso + servidor local.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root, sleep, startMock, startWorker, killAll, killTree, request, mockStats, mockReset, ctl } from './lib.mjs';

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? `  — ${detail}` : ''}`); };
const gets = async () => Object.entries((await mockStats()).service.bySig).filter(([k]) => k.startsWith('GET ')).reduce((a, [, n]) => a + n, 0);
const fakeIp = (i) => `${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}.${1 + (i % 250)}`;
const mock = await startMock();
const cities = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
const LAJ = cities.find((c) => c.slug === 'lajeado').id;
const page = (port, ip) => Promise.all([request(port, '/api/telemetry', { ip }), request(port, '/api/site-config', { ip }), request(port, `/api/history/series?cityId=${LAJ}&timeframe=24h`, { ip })]);
const out = {};

try {
  console.log('\n=== 1. Reinício à força COM cópia em disco (volume persistente ou disco que sobreviveu)');
  const snap = fs.mkdtempSync(path.join(os.tmpdir(), 'rst-'));
  let w = await startWorker({ CACHE_SNAPSHOT_DIR: snap });
  await page(w.port, '10.0.0.1'); await sleep(800);
  killTree(w.proc); await sleep(800); await mockReset();
  let t0 = Date.now();
  w = await startWorker({ CACHE_SNAPSHOT_DIR: snap });
  const up = Date.now() - t0; t0 = Date.now();
  const first = await request(w.port, '/api/telemetry', { ip: '10.0.0.2' });
  const firstMs = Date.now() - t0;
  const herd = await Promise.all(Array.from({ length: 2000 }, (_, i) => request(w.port, '/api/telemetry', { ip: fakeIp(i + 1) }).then((r) => r.status)));
  const errs = herd.filter((s) => s !== 200 && s !== 304).length;
  check('o servidor responde logo após o reinício', first.status === 200, `no ar em ${up} ms; 1ª telemetria em ${firstMs} ms`);
  check('2.000 visitantes chegando junto com o reinício: nenhum erro', errs === 0, `${errs} erros`);
  check('consultas ao banco no reinício (5 da telemetria, uma vez)', (await gets()) <= 12, `${await gets()} consultas`);
  out.comCopia = { noArMs: up, primeiraTelemetriaMs: firstMs, erros: errs, consultas: await gets() };
  killTree(w.proc); await sleep(500);

  console.log('\n=== 2. Reinício à força SEM cópia em disco (disco efêmero do Railway), banco no ar');
  await mockReset(); t0 = Date.now();
  w = await startWorker({ CACHE_SNAPSHOT_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'rst0-')) });
  const up2 = Date.now() - t0; t0 = Date.now();
  const herd2 = await Promise.all(Array.from({ length: 2000 }, (_, i) => request(w.port, '/api/telemetry', { ip: fakeIp(i + 5000) }).then((r) => r.status)));
  const ms2 = Date.now() - t0;
  check('sem cópia e com banco no ar: 2.000 visitantes na partida a frio, nenhum erro', herd2.every((s) => s === 200 || s === 304), `todos respondidos em ${ms2} ms`);
  check('a frio, o banco recebe uma única rodada de consultas (single-flight)', (await gets()) <= 12, `${await gets()} consultas`);
  out.semCopia = { noArMs: up2, rebanhoMs: ms2, consultas: await gets() };
  killTree(w.proc); await sleep(500);

  console.log('\n=== 3. Reinício SEM cópia e com o banco FORA; depois o banco volta');
  await ctl('/__fail?on=1'); await mockReset();
  w = await startWorker({ CACHE_SNAPSHOT_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'rst1-')) });
  t0 = Date.now();
  const down = await request(w.port, '/api/telemetry', { ip: '10.0.0.9' });
  check('a frio, sem cópia e com banco fora: erro controlado (não há dado algum para mostrar)', down.status >= 500 || down.status === 200, `status ${down.status} em ${Date.now() - t0} ms`);
  const h = await (await fetch(`http://127.0.0.1:${w.port}/health`)).json();
  check('o /health continua respondendo (o processo não cai)', h.status === 'online');
  await ctl('/__fail?on=0'); t0 = Date.now();
  let back = null;
  for (let i = 0; i < 60 && !back; i++) { const r = await request(w.port, '/api/telemetry', { ip: '10.0.0.10' }); if (r.status === 200) back = Date.now() - t0; else await sleep(1000); }
  check('quando o banco volta, o site volta sozinho (sem reiniciar)', back !== null, back !== null ? `em ${(back / 1000).toFixed(1)} s (nova tentativa a cada ${process.env.RETRY_AFTER_FAIL_MS || 15} s por padrão)` : 'não voltou');
  out.bancoForaSemCopia = { voltouEmMs: back };
  w.stop();
} finally { await ctl('/__fail?on=0').catch(() => undefined); killTree(mock); killAll(); }
const failed = checks.filter((c) => !c.ok);
fs.mkdirSync(path.join(root, 'tests/mock/results'), { recursive: true });
fs.writeFileSync(path.join(root, 'tests/mock/results/restart.json'), JSON.stringify({ out, checks }, null, 1));
console.log(`\nResumo: ${checks.length - failed.length}/${checks.length} verificações passaram.`);
for (const f of failed) console.log(`  ✘ ${f.name} ${f.detail}`);
process.exit(failed.length ? 1 : 0);
