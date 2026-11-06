// Testes da Fase 1 (servidor): contagem de consultas ao banco, cache, memória, compressão e latência.
// Usa SOMENTE o Supabase falso em 127.0.0.1: nenhuma fonte externa e nenhuma conexão com produção.
//   node tests/mock/phase1.test.mjs            (precisa de: npm run mock:build  -> para os testes de arquivos estáticos)
//   node tests/mock/phase1.test.mjs --quick    (sem a carga de 10 mil visitantes)
import { spawn, spawnSync, execSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MOCK_PORT = 54321;
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
const QUICK = process.argv.includes('--quick');
const LOAD_ONLY = process.argv.includes('--load-only');
const procs = new Set();
const results = { startedAt: new Date().toISOString(), checks: [], measurements: {} };

// ------------------------------------------------------------------ utilidades
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (n, d = 0) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d });
function check(name, ok, detail = '') {
  results.checks.push({ name, ok: !!ok, detail });
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? `  — ${detail}` : ''}`);
}
const section = (t) => console.log(`\n=== ${t}`);

function killTree(p) {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${p.pid} /T /F`, { stdio: 'ignore' });
    else process.kill(-p.pid, 'SIGKILL');
  } catch { /* já encerrado */ }
  procs.delete(p);
}
function start(args, env) {
  const p = spawn('npx', args, { cwd: root, shell: true, windowsHide: true, detached: process.platform !== 'win32', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.logs = '';
  p.stdout.on('data', (d) => { p.logs += d; });
  p.stderr.on('data', (d) => { p.logs += d; });
  procs.add(p);
  return p;
}
async function waitFor(url, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* ainda subindo */ }
    await sleep(250);
  }
  throw new Error(`Timeout esperando ${url}`);
}

function spawnSyncTsx(file, env) {
  return spawnSync('npx', ['tsx', file], { cwd: root, shell: true, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60000 });
}
const ctl = (p) => fetch(`${MOCK_URL}${p}`).then((r) => r.json());
const mockStats = () => ctl('/__stats');
const mockReset = () => ctl('/__reset');
const PROBE = 'GET river_levels?select=id,recorded_at,level';
// Consultas de leitura do servidor ao banco. Soma por tipo de consulta (todas contadas no mesmo instante,
// quando chegam ao falso) e, por padrão, desconta a verificação periódica de versão (1 consulta leve).
function reads(stats, { ignoreProbe = true } = {}) {
  const b = stats.service;
  const total = Object.entries(b.bySig).filter(([k]) => k.startsWith('GET ')).reduce((a, [, n]) => a + n, 0);
  return total - (ignoreProbe ? b.bySig[PROBE] || 0 : 0);
}
const sig = (stats, s) => stats.service.bySig[s] || 0;

const BASE_ENV = {
  MOCK_MODE: '1',
  SUPABASE_URL: MOCK_URL,
  SUPABASE_SERVICE_ROLE_KEY: 'service-key-test',
  VERSION_POLL_MS: '500'
};
let nextPort = 3210;
async function startWorker(extra = {}, { baseline = false } = {}) {
  const port = nextPort++;
  const entry = baseline ? 'node_modules/.cache/baseline-worker/src/index.ts' : 'river-updater/src/index.ts';
  const snap = extra.CACHE_SNAPSHOT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'));
  const p = start(['tsx', entry], { ...BASE_ENV, PORT: String(port), CACHE_SNAPSHOT_DIR: snap, ...extra });
  await waitFor(`http://127.0.0.1:${port}/health`);
  const w = { port, proc: p, snap, base: `http://127.0.0.1:${port}` };
  w.stop = () => killTree(p);
  return w;
}

function pidOfPort(port) {
  if (process.platform === 'win32') {
    const out = execSync(`powershell -NoProfile -Command "(Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -First 1).OwningProcess"`, { encoding: 'utf8' }).trim();
    return Number(out);
  }
  return Number(execSync(`lsof -t -i:${port} -sTCP:LISTEN | head -1`, { encoding: 'utf8' }).trim());
}
function procInfo(pid) {
  if (process.platform === 'win32') {
    const out = execSync(`powershell -NoProfile -Command "$p=Get-Process -Id ${pid}; '{0} {1}' -f $p.WorkingSet64,$p.CPU"`, { encoding: 'utf8' }).trim().split(/\s+/);
    return { rssMB: Number(out[0]) / 1048576, cpuSec: Number(String(out[1]).replace(',', '.')) };
  }
  const out = execSync(`ps -o rss=,cputime= -p ${pid}`, { encoding: 'utf8' }).trim().split(/\s+/);
  return { rssMB: Number(out[0]) / 1024, cpuSec: 0 };
}

// --- cliente HTTP bruto (sem descompressão automática) com conexões reutilizadas
const agent = new http.Agent({ keepAlive: true, maxSockets: 1200 });
let ipSeq = 1;
const uniqueIp = () => { const n = ipSeq++; return `172.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`; };
// Recusas na hora de CONECTAR (ECONNREFUSED) vêm do limite de conexões novas simultâneas do sistema operacional
// deste computador de teste (um servidor TCP vazio, sem código nosso, aceita só ~23% de 1.000 conexões simultâneas
// no Windows). O navegador de um visitante tenta de novo; o cliente de teste também, e as tentativas são contadas.
let connectRetries = 0;
function hitOnce(port, urlPath, ip, enc, headers) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, agent, headers: { 'accept-encoding': enc, 'x-forwarded-for': ip + ', 46.151.194.130', 'x-real-ip': ip, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, ms: performance.now() - t0, bytes: chunks.reduce((a, c) => a + c.length, 0), body: Buffer.concat(chunks), headers: res.headers }));
    });
    req.on('error', (e) => resolve({ status: 0, ms: performance.now() - t0, bytes: 0, body: Buffer.alloc(0), headers: {}, error: e.message, code: e.code }));
    req.end();
  });
}
async function hit(port, urlPath, { ip, enc = 'identity', headers = {} } = {}) {
  ip ||= uniqueIp(); // cada acesso simulado vem de um IP diferente (o limite por IP continua ativo no servidor)
  const t0 = performance.now();
  let r;
  for (let attempt = 0; attempt < 6; attempt++) {
    r = await hitOnce(port, urlPath, ip, enc, headers);
    if (r.code !== 'ECONNREFUSED') break;
    connectRetries++;
    await sleep(25 + Math.random() * 75);
  }
  r.ms = performance.now() - t0;
  return r;
}
const getJson = async (w, p, opts) => {
  const r = await hit(w.port, p, opts);
  let json = null; try { json = JSON.parse(r.body.toString('utf8')); } catch { /* não é JSON */ }
  return { ...r, json };
};
async function pool(tasks, concurrency) {
  const out = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (next < tasks.length) { const i = next++; out[i] = await tasks[i](); }
  }));
  return out;
}
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0; };
const summarize = (rs) => {
  const ms = rs.map((r) => r.ms);
  return { requests: rs.length, errors: rs.filter((r) => r.status !== 200 && r.status !== 304).length, p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99), max: Math.max(...ms), bytes: rs.reduce((a, r) => a + r.bytes, 0) };
};

// ------------------------------------------------------------------ roteiro
async function main() {
  // Supabase falso (aborta se já houver outro na porta: os números ficariam misturados)
  const already = await fetch(`${MOCK_URL}/__stats`).then(() => true).catch(() => false);
  if (already) throw new Error(`A porta ${MOCK_PORT} já está em uso por outro Supabase falso. Encerre-o e rode de novo.`);
  const mockProc = start(['node', 'tests/mock/mock-supabase.mjs'], { MOCK_PORT: String(MOCK_PORT) });
  await waitFor(`${MOCK_URL}/__stats`);
  const tel0 = await (async () => {
    // pega ids das cidades direto do falso (chave de serviço)
    const r = await fetch(`${MOCK_URL}/rest/v1/cities?select=id,slug,flood_level&order=ordem.asc`, { headers: { apikey: 'service-key-test' } });
    return r.json();
  })();
  const city = (slug) => tel0.find((c) => c.slug === slug);
  const LAJ = city('lajeado').id, EST = city('estrela').id, ENC = city('encantado').id;
  await mockReset();
  const slugs = tel0.map((c) => c.id);
  const seriesUrl = (id, tf = '24h') => `/api/history/series?cityId=${id}&timeframe=${tf}`;

  async function runLoadTests() {
    section('T8 · 10.000 visitantes simultâneos (cada um com um IP diferente), servidor recém-iniciado');
    await ctl('/__delay?ms=5');
    const wl = await startWorker({ VERSION_POLL_MS: '5000' });
    await getJson(wl, '/health');
    const pid = pidOfPort(wl.port);
    const idle = procInfo(pid);
    await mockReset();
    const V = 10000;
    const ipOf = (i) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
    const visitorPlan = (i) => {
      const id = slugs[i % slugs.length];
      return [
        ['telemetria', '/api/telemetry'],
        ['configuração', '/api/site-config'],
        ['gráfico 12h', `/api/history?cityId=${id}&timeframe=12h`],
        ['gráfico 6h', `/api/history?cityId=${id}&timeframe=6h`],
        ['gráfico dia', seriesUrl(id)],
        ['clima', `/api/weather?city=${id}&hw=${EST},${ENC}`],
        ['chuva cabeceiras', '/api/headwater-rain']
      ];
    };
    // A) chegada: todos os visitantes pedem tudo de uma vez (1.000 conexões simultâneas)
    const tasks = [];
    for (let i = 0; i < V; i++) for (const [name, p] of visitorPlan(i)) tasks.push(async () => ({ name, ...(await hit(wl.port, p, { ip: ipOf(i), enc: 'br' })) }));
    const cpu0 = procInfo(pid).cpuSec;
    const t0 = performance.now();
    const rsA = await pool(tasks, 1000);
    const secsA = (performance.now() - t0) / 1000;
    const stA = await mockStats();
    const infoA = procInfo(pid);
    const sumA = summarize(rsA);
    const byName = {};
    for (const r of rsA) (byName[r.name] ||= []).push(r.ms);
    const errHist = {};
    rsA.filter((r) => r.status !== 200).forEach((r) => { const k = r.status || r.error; errHist[k] = (errHist[k] || 0) + 1; });
    if (Object.keys(errHist).length) console.log('        erros por tipo:', JSON.stringify(errHist));
    console.log(`        tentativas de reconexão do cliente (recusas na hora de conectar, limite do Windows de teste): ${connectRetries}`);
    console.log(`     A) chegada: ${fmt(V)} visitantes × 7 pedidos = ${fmt(tasks.length)} pedidos em ${fmt(secsA, 1)} s (${fmt(tasks.length / secsA)} pedidos/s)`);
    console.log(`        latência p50 ${fmt(sumA.p50, 1)} ms · p95 ${fmt(sumA.p95, 1)} ms · p99 ${fmt(sumA.p99, 1)} ms · máx ${fmt(sumA.max)} ms · erros ${sumA.errors} · dados enviados ${fmt(sumA.bytes / 1048576, 1)} MB`);
    console.log(`        consultas ao banco no total: ${fmt(reads(stA))} (para ${fmt(tasks.length)} pedidos)  ·  CPU do servidor ${fmt(infoA.cpuSec - cpu0, 1)} s  ·  memória ${fmt(idle.rssMB)} → ${fmt(infoA.rssMB)} MB`);
    await sleep(8000);
    const infoIdle = procInfo(pid);
    console.log(`        memória 8 s depois da carga: ${fmt(infoIdle.rssMB)} MB`);
    results.measurements.rssAfterIdleMB = infoIdle.rssMB;
    check(`10.000 visitantes: nenhum erro e consultas ao banco < 150 (${reads(stA)})`, sumA.errors === 0 && reads(stA) < 150);
    results.measurements.loadArrival = { connectRetries, visitors: V, requests: tasks.length, seconds: secsA, reqPerSec: tasks.length / secsA, ...sumA, dbReads: reads(stA), cpuSec: infoA.cpuSec - cpu0, rssIdleMB: idle.rssMB, rssAfterMB: infoA.rssMB, perEndpointP99: Object.fromEntries(Object.entries(byName).map(([k, v]) => [k, pct(v, 99)])) };

    // B) regime contínuo: 10 mil visitantes buscando a telemetria ao longo de 20 s (3x mais rápido que 1 por minuto)
    await mockReset();
    const stepMs = 20000 / V;
    const rsB = [];
    const tB0 = performance.now();
    await Promise.all(Array.from({ length: V }, async (_, i) => {
      await sleep(i * stepMs);
      rsB.push(await hit(wl.port, '/api/telemetry', { ip: ipOf(i), enc: 'br' }));
    }));
    const secsB = (performance.now() - tB0) / 1000;
    const stB = await mockStats();
    const sumB = summarize(rsB);
    const errB = {};
    rsB.filter((r) => r.status !== 200).forEach((r) => { const k = r.status || r.error; errB[k] = (errB[k] || 0) + 1; });
    if (Object.keys(errB).length) console.log('        erros por tipo:', JSON.stringify(errB));
    console.log(`     B) regime contínuo: ${fmt(V)} buscas em ${fmt(secsB, 1)} s (${fmt(V / secsB)} pedidos/s; o real seria ~167/s)  ·  p50 ${fmt(sumB.p50, 1)} ms · p99 ${fmt(sumB.p99, 1)} ms · erros ${sumB.errors}`);
    check(`regime contínuo: banco recebeu só ${reads(stB)} consulta(s) (sem contar a verificação de versão)`, sumB.errors === 0 && reads(stB) <= 10);
    results.measurements.loadSteady = { visitors: V, seconds: secsB, reqPerSec: V / secsB, ...sumB, dbReads: reads(stB), probes: stB.service.bySig[PROBE] || 0 };

    // C) leitura nova no meio de uma carga: todos pedem o gráfico logo depois
    await mockReset();
    await ctl('/__tick?n=1');
    await sleep(6000); // espera a verificação de versão (5 s neste teste)
    await mockReset();
    const rsC = await pool(Array.from({ length: 5000 }, (_, i) => () => hit(wl.port, seriesUrl(slugs[i % slugs.length]), { ip: ipOf(i), enc: 'br' })), 800);
    const stC = await mockStats();
    console.log(`     C) leitura nova + 5.000 visitantes pedindo o gráfico das 25 cidades: ${sig(stC, 'GET river_levels?select=recorded_at,level,source_origin')} consulta(s) ao banco (1 por cidade)  ·  erros ${summarize(rsC).errors}`);
    check('leitura nova com 5.000 visitantes: no máximo 1 recarga por cidade (25)', sig(stC, 'GET river_levels?select=recorded_at,level,source_origin') <= 25, `${sig(stC, 'GET river_levels?select=recorded_at,level,source_origin')} recarga(s)`);
    results.measurements.loadNewReading = { visitors: 5000, reloads: sig(stC, 'GET river_levels?select=recorded_at,level,source_origin') };
    wl.stop();
    await ctl('/__delay?ms=0');
    }

  if (LOAD_ONLY) { await runLoadTests(); killTree(mockProc); return; }

  // =============================================================== T0 regressão
  section('T0 · Respostas dos endpoints EXISTENTES: servidor original x servidor novo (mesmos dados)');
  {
    const wOld = await startWorker({}, { baseline: true });
    const wNew = await startWorker({});
    const days = (n) => new Date(Date.now() - n * 86400000 - 3 * 3600000).toISOString().slice(0, 10);
    const urls = [
      '/api/telemetry', '/api/cities', '/api/news', '/api/alerts',
      ...['6h', '12h', '24h', '7d', '30d', 'all'].map((t) => `/api/history?cityId=${LAJ}&timeframe=${t}`),
      `/api/history?cityId=${EST}&timeframe=24h`,
      `/api/history/readings?cityId=${LAJ}&from=${days(2)}&to=${days(0)}`,
      `/api/history/readings?cityId=${ENC}&from=${days(1)}&to=${days(0)}`,
      `/api/weather?city=${LAJ}&hw=${EST},${ENC}`,
      `/api/weather-history?cityId=${LAJ}`,
      `/api/river-flow-history?cityId=${LAJ}`,
      '/api/dam-history?stationCode=UHCA',
      `/api/flood-events?cityId=${LAJ}`,
      '/api/headwater-rain',
      '/api/history', '/api/history?cityId=' // erros de validação
    ];
    // Campos NOVOS e opcionais acrescentados depois (fonte real da leitura, aviso de fonte alternativa, régua compartilhada, estado do
    // enriquecimento). A comparação confere que NADA ALÉM deles mudou nas respostas dos endpoints existentes.
    const NEW_FIELDS = ['reading_source', 'reading_fallback', 'shared_gauge', 'reading_time_confirmed', 'checked_at', 'measured_at', 'enrichment', 'enrichedAt'];
    const dropNew = (c) => { if (c && typeof c === 'object' && !Array.isArray(c)) { const k = { ...c }; for (const f of NEW_FIELDS) delete k[f]; return k; } return c; };
    const strip = (u, j) => {
      if (Array.isArray(j)) return j.map(dropNew);
      if (j && typeof j === 'object') { const c = { ...j }; delete c.cachedAt; delete c.expiresAt; if (Array.isArray(c.cities)) c.cities = c.cities.map(dropNew); return c; }
      return j;
    };
    let same = 0; const diffs = [];
    for (const u of urls) {
      const [a, b] = await Promise.all([getJson(wOld, u), getJson(wNew, u)]);
      const sa = JSON.stringify(strip(u, a.json)), sb = JSON.stringify(strip(u, b.json));
      if (a.status === b.status && sa === sb) same++; else diffs.push(`${u} (status ${a.status} x ${b.status})`);
    }
    check(`${same}/${urls.length} respostas idênticas (status e corpo)`, diffs.length === 0, diffs.join(' | '));
    results.measurements.regression = { urls: urls.length, identical: same };
    wOld.stop(); wNew.stop();
    await sleep(500);
  }

  // =============================================================== T1 endpoints novos
  section('T1 · Os três endpoints novos');
  let w = await startWorker({});
  {
    const s24 = await getJson(w, `/api/history/series?cityId=${LAJ}&timeframe=24h`);
    const ascending = s24.json.every((r, i, a) => i === 0 || a[i - 1].recorded_at <= r.recorded_at);
    const tel = await getJson(w, '/api/telemetry');
    const lajTel = tel.json.cities.find((c) => c.id === LAJ);
    check('série 24h: 200, em ordem cronológica, só recorded_at e level', s24.status === 200 && ascending && Object.keys(s24.json[0]).sort().join() === 'level,recorded_at', `${s24.json.length} pontos`);
    check('série 24h: último ponto = leitura atual da telemetria', s24.json.at(-1).recorded_at === lajTel.last_updated);
    const s7 = await getJson(w, `/api/history/series?cityId=${LAJ}&timeframe=7d`);
    check('série 7d traz todo o período disponível (3 dias de teste)', s7.json.length > 800, `${s7.json.length} pontos`);
    check('timeframe inválido -> 400', (await getJson(w, `/api/history/series?cityId=${LAJ}&timeframe=zzz`)).status === 400);
    // Antes: 400 (formato). Agora o id é conferido com a lista de cidades em cache antes de qualquer validação: 404, sem tocar no banco
    check('cityId inválido -> 404 (id não existe na lista de cidades, sem consulta ao banco)', (await getJson(w, '/api/history/series?cityId=a%20b&timeframe=24h')).status === 404);
    const ws = await getJson(w, `/api/weather-series?cityId=${LAJ}&limit=24`);
    check('série de clima: 24 leituras, ordem cronológica, colunas completas', ws.status === 200 && ws.json.length === 24 && ws.json[0].temperature !== undefined && ws.json[0].recorded_at < ws.json[23].recorded_at);
    check('série de clima: limit respeitado', (await getJson(w, `/api/weather-series?cityId=${LAJ}&limit=5`)).json.length === 5);
    const cfg = await getJson(w, '/api/site-config');
    check('configuração pública: site_settings + layout + câmeras', cfg.status === 200 && cfg.json.site_settings?.id === 'default' && Array.isArray(cfg.json.layout) && cfg.json.cameras.length === 1);
  }
  w.stop(); await sleep(400);

  // =============================================================== T2 single-flight
  section('T2 · Single-flight: 2.000 acessos simultâneos ao MESMO dado, cache vazio (banco com 80 ms de atraso)');
  const herdCases = [
    ['telemetria', '/api/telemetry'],
    ['gráfico (series)', `/api/history/series?cityId=${LAJ}&timeframe=24h`],
    ['gráfico (history)', `/api/history?cityId=${LAJ}&timeframe=24h`],
    ['aba Histórico (readings)', `/api/history/readings?cityId=${LAJ}&from=${new Date(Date.now() - 86400000).toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`],
    ['eventos de cheia', `/api/flood-events?cityId=${LAJ}`],
    ['configuração do site', '/api/site-config'],
    ['clima (série)', `/api/weather-series?cityId=${LAJ}&limit=24`],
    ['clima (pacote /api/weather)', `/api/weather?city=${LAJ}&hw=${EST},${ENC}`]
  ];
  results.measurements.herd = [];
  for (const label of ['ORIGINAL', 'NOVO']) {
    console.log(`  -- servidor ${label}`);
    await ctl('/__delay?ms=80');
    // O teste de rebanho dispara 2.000 acessos simultâneos de IPs diferentes ao mesmo dado: o teto GLOBAL de histórico por datas
    // (proteção contra abuso) é elevado só aqui, para medir o single-flight sem interferência. O teto é testado em globalcaps.test.mjs.
    const wk = await startWorker(label === 'ORIGINAL' ? {} : { RL_DOWNLOAD_GLOBAL_PER_MIN: '1000000' }, { baseline: label === 'ORIGINAL' });
    for (const [name, p] of herdCases) {
      if (label === 'ORIGINAL' && /series|site-config|weather-series/.test(p)) continue; // não existem no original
      await mockReset();
      const rs = await pool(Array.from({ length: 2000 }, () => () => hit(wk.port, p)), 2000);
      await sleep(300);
      const st = await mockStats();
      const ok = rs.every((r) => r.status === 200);
      const hist = {}; rs.forEach((r) => { const k = r.status || `erro:${r.error}`; hist[k] = (hist[k] || 0) + 1; });
      console.log(`     ${name.padEnd(30)} consultas ao banco: ${String(reads(st)).padStart(6)}   respostas: ${JSON.stringify(hist)}`);
      results.measurements.herd.push({ servidor: label, caso: name, consultas: reads(st), todas200: ok });
    }
    wk.stop(); await sleep(400);
  }
  await ctl('/__delay?ms=0');
  {
    const novo = results.measurements.herd.filter((h) => h.servidor === 'NOVO');
    const expected = { telemetria: 5, 'gráfico (series)': 1, 'gráfico (history)': 1, 'aba Histórico (readings)': 1, 'eventos de cheia': 2, 'configuração do site': 3, 'clima (série)': 1, 'clima (pacote /api/weather)': 51 };
    for (const h of novo) check(`${h.caso}: ${h.consultas} consulta(s) para 2.000 acessos`, h.consultas === expected[h.caso] && h.todas200, `esperado ${expected[h.caso]}`);
  }

  // =============================================================== T3 + T4 cache, versão
  section('T3/T4 · Cache quente e invalidação só com leitura nova');
  w = await startWorker({ TELEMETRY_TTL_MS: '1500' });
  {
    await getJson(w, '/api/telemetry');
    await Promise.all(slugs.map((id) => getJson(w, seriesUrl(id))));
    await getJson(w, '/api/site-config');
    await mockReset();
    // 20.000 acessos distribuídos entre 25 cidades, séries + telemetria + configuração, tudo já em cache
    const mix = Array.from({ length: 20000 }, (_, i) => () => hit(w.port, i % 7 === 0 ? '/api/telemetry' : i % 7 === 1 ? '/api/site-config' : seriesUrl(slugs[i % slugs.length])));
    const t0 = performance.now();
    const rs = await pool(mix, 400);
    const secs = (performance.now() - t0) / 1000;
    await sleep(100);
    const st = await mockStats();
    const maxRefreshes = Math.ceil(secs / 1.5) + 1; // prazo da telemetria neste teste: 1,5 s (5 consultas por renovação)
    const nonTelemetry = Object.entries(st.service.bySig).filter(([k]) => !/^GET (cities|river_levels|news|alerts|sponsors)\?select=\*$/.test(k) && k !== PROBE);
    check(`20.000 acessos com cache quente: ${reads(st)} consulta(s) ao banco`, reads(st) <= 5 * maxRefreshes && nonTelemetry.length === 0 && rs.every((r) => r.status === 200), `${fmt(20000 / secs)} req/s em ${fmt(secs, 1)} s; só as ${reads(st) / 5} renovações da telemetria (prazo 1,5 s)`);
    check('séries de gráfico NÃO foram recarregadas por causa da renovação da telemetria', sig(st, 'GET river_levels?select=recorded_at,level,source_origin') === 0, 'antes, cada renovação descartava os gráficos');
    results.measurements.warm = { requests: 20000, reqPerSec: 20000 / secs, dbReads: reads(st), probes: st.service.bySig[PROBE] || 0 };
  }
  {
    // sem leitura nova por vários ciclos de verificação
    await mockReset();
    await sleep(3000);
    for (const id of slugs.slice(0, 5)) await getJson(w, seriesUrl(id));
    const st = await mockStats();
    check('3 s sem leitura nova: nenhuma série recarregada', sig(st, 'GET river_levels?select=recorded_at,level,source_origin') === 0, `${st.service.bySig[PROBE] || 0} verificações de versão (1 consulta leve cada)`);
    // leitura nova
    const before = (await getJson(w, seriesUrl(LAJ))).json.at(-1).recorded_at;
    await mockReset();
    await ctl('/__tick?n=1');
    let after = before, waited = 0;
    while (after === before && waited < 5000) { await sleep(100); waited += 100; after = (await getJson(w, seriesUrl(LAJ))).json.at(-1).recorded_at; }
    const st2 = await mockStats();
    check('leitura nova: o gráfico passa a mostrá-la', after !== before, `em ~${waited} ms (verificação a cada 500 ms neste teste; 30 s por padrão)`);
    check('leitura nova: 1 recarga da série para 1 cidade', sig(st2, 'GET river_levels?select=recorded_at,level,source_origin') === 1, `${sig(st2, 'GET river_levels?select=recorded_at,level,source_origin')} consulta(s)`);
    const tel = await getJson(w, '/api/telemetry');
    check('telemetria já reflete o nível da leitura nova', tel.json.cities.find((c) => c.id === LAJ).last_updated === after);
    results.measurements.versioning = { detectMs: waited, serieReloads: sig(st2, 'GET river_levels?select=recorded_at,level,source_origin') };

    // leitura ATRASADA (data mais antiga que a última global): também precisa aparecer, sem esperar 1 h
    const lenBefore = (await getJson(w, seriesUrl(LAJ))).json.length;
    await mockReset();
    await ctl('/__late?slug=lajeado&minutesAgo=2');
    let lenAfter = lenBefore, waitedLate = 0;
    while (lenAfter === lenBefore && waitedLate < 5000) { await sleep(100); waitedLate += 100; lenAfter = (await getJson(w, seriesUrl(LAJ))).json.length; }
    const stLate = await mockStats();
    check('leitura ATRASADA (mais antiga que a última global): aparece no gráfico', lenAfter === lenBefore + 1, `em ~${waitedLate} ms (verificação a cada 500 ms neste teste)`);
    check('leitura atrasada: 1 recarga da série', sig(stLate, 'GET river_levels?select=recorded_at,level,source_origin') === 1);
    results.measurements.lateReading = { detectMs: waitedLate };
  }
  w.stop(); await sleep(400);

  section('T4b · Gancho do ciclo de coleta (verificação periódica DESLIGADA): leitura atrasada e ausência de recarga');
  {
    const r = spawnSyncTsx('tests/mock/hook.test.ts', { ...BASE_ENV, VERSION_POLL_MS: '0', CACHE_SNAPSHOT_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'snap-hook-')) });
    let parsed = {};
    try { parsed = JSON.parse(r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).pop() || '{}'); } catch { /* ignora */ }
    for (const [name, v] of Object.entries(parsed)) if (v && typeof v === 'object' && 'ok' in v) check(name, v.ok, v.detail);
    if (r.status !== 0 && !Object.keys(parsed).length) check('teste do gancho executou', false, String(r.stderr || r.stdout).slice(-300));
    results.measurements.hook = parsed;
  }

  // =============================================================== T5 falhas
  section('T5 · Banco indisponível: o site continua com o último dado válido');
  const snapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-fail-'));
  w = await startWorker({ TELEMETRY_TTL_MS: '1000', CACHE_RETRY_AFTER_FAIL_MS: '800', CACHE_SNAPSHOT_DIR: snapDir });
  {
    const tel1 = (await getJson(w, '/api/telemetry')).json;
    const hist1 = (await getJson(w, seriesUrl(LAJ))).json;
    const cfg1 = (await getJson(w, '/api/site-config')).json;
    await sleep(300);
    await ctl('/__fail?on=1');
    await ctl('/__tick?n=1'); // chega leitura nova, mas o banco está fora
    await sleep(2500); // passa o prazo da telemetria e a verificação de versão falha
    const tel2 = await getJson(w, '/api/telemetry');
    const hist2 = await getJson(w, seriesUrl(LAJ));
    const cfg2 = await getJson(w, '/api/site-config');
    check('telemetria segue 200 com o mesmo conteúdo (nada foi apagado)', tel2.status === 200 && tel2.json.cities.length === tel1.cities.length && tel2.json.cities.find((c) => c.id === LAJ).current_level === tel1.cities.find((c) => c.id === LAJ).current_level);
    check('gráfico já em cache segue 200 com os mesmos pontos', hist2.status === 200 && hist2.json.length === hist1.length);
    check('configuração pública segue 200', cfg2.status === 200 && cfg2.json.site_settings?.id === cfg1.site_settings.id);
    const cold = await getJson(w, seriesUrl(EST, '30d'));
    check('dado que NUNCA esteve em cache e banco fora: erro 500 (sem dado a mostrar)', cold.status === 500, 'esperado: não há último dado válido');
    await ctl('/__fail?on=0');
    let recovered = false;
    const tRec = Date.now();
    for (let i = 0; i < 160 && !recovered; i++) { // o cliente do banco tenta de novo ~7 s e a nova tentativa espera 0,8 s neste teste
      await sleep(250);
      const t = (await getJson(w, '/api/telemetry')).json;
      recovered = t.cities.find((c) => c.id === LAJ).current_level !== tel1.cities.find((c) => c.id === LAJ).current_level;
    }
    const recSecs = (Date.now() - tRec) / 1000;
    check('banco volta: dados novos aparecem sozinhos', recovered, `em ${fmt(recSecs, 1)} s (neste teste: nova tentativa a cada 0,8 s; padrão 15 s)`);
    results.measurements.recoverySeconds = recSecs;
    // falha parcial: só notícias
    const before = (await getJson(w, '/api/telemetry')).json;
    await ctl('/__fail?on=0&tables=news');
    await ctl('/__tick?n=1');
    let part = before;
    for (let i = 0; i < 80; i++) { // o cliente do banco tenta de novo por ~7 s antes de desistir da tabela que falha
      await sleep(250);
      part = (await getJson(w, '/api/telemetry')).json;
      if (part.cities.find((c) => c.id === LAJ).last_updated !== before.cities.find((c) => c.id === LAJ).last_updated) break;
    }
    check('falha só em notícias: cidades atualizam e as notícias anteriores permanecem', part.news.length === before.news.length && part.cities.find((c) => c.id === LAJ).last_updated !== before.cities.find((c) => c.id === LAJ).last_updated);
    await ctl('/__fail?on=0');
    await sleep(500);
  }
  w.stop(); await sleep(400);
  {
    // reinício do servidor com o banco fora do ar: usa a cópia em disco
    await ctl('/__fail?on=1');
    const w2 = await startWorker({ CACHE_SNAPSHOT_DIR: snapDir });
    const t = await getJson(w2, '/api/telemetry');
    const c = await getJson(w2, '/api/site-config');
    check('servidor reiniciado com o banco fora: telemetria vem da cópia em disco', t.status === 200 && t.json.cities?.length === tel0.length);
    check('servidor reiniciado com o banco fora: configuração vem da cópia em disco', c.status === 200 && c.json.site_settings?.id === 'default');
    w2.stop(); await ctl('/__fail?on=0'); await sleep(400);
  }

  // =============================================================== T6 memória
  section('T6 · Teto de memória dos caches');
  {
    const small = await startWorker({ CACHE_MEMORY_SCALE: '0.01' });
    const tfs = ['6h', '12h', '24h', '7d', '30d', 'all'];
    for (const id of slugs) for (const tf of tfs) await getJson(small, seriesUrl(id, tf));
    for (let k = 0; k < 40; k++) {
      const d = new Date(Date.now() - (k + 5) * 86400000).toISOString().slice(0, 10);
      await getJson(small, `/api/history/readings?cityId=${LAJ}&from=${d}&to=${d}`);
    }
    const h = (await getJson(small, '/health')).json;
    const series = h.cache.stores.find((s) => s.name === 'series');
    const readings = h.cache.stores.find((s) => s.name === 'readings');
    check(`séries: 150 combinações pedidas, cache segura só ${series.entries} (teto ${series.maxEntries})`, series.entries <= series.maxEntries && series.evictions > 100, `${series.evictions} descartes`);
    check(`leituras do Histórico: 40 períodos pedidos, cache segura só ${readings.entries} (teto ${readings.maxEntries})`, readings.entries <= readings.maxEntries && readings.evictions > 30);
    results.measurements.memoryCapScaled = { series, readings };
    small.stop(); await sleep(400);

    const full = await startWorker({});
    await getJson(full, '/api/telemetry');
    const pid = pidOfPort(full.port);
    const before = procInfo(pid);
    for (const id of slugs) for (const tf of tfs) { await getJson(full, seriesUrl(id, tf)); await getJson(full, `/api/history?cityId=${id}&timeframe=${tf === 'all' ? '30d' : tf}`); }
    for (const id of slugs) await getJson(full, `/api/weather-series?cityId=${id}&limit=24`);
    const hf = (await getJson(full, '/health')).json;
    const after = procInfo(pid);
    const totalApprox = hf.cache.stores.reduce((a, s) => a + s.approxMB, 0);
    console.log('     caches (entradas / MB estimados / teto MB):', hf.cache.stores.filter((s) => s.entries).map((s) => `${s.name} ${s.entries}/${s.approxMB}/${s.maxMB}`).join(' | '));
    check(`dado completo de 25 cidades em cache: ~${fmt(totalApprox, 1)} MB estimados; processo ${fmt(before.rssMB)} → ${fmt(after.rssMB)} MB`, after.rssMB < 400, 'dentro de 400 MB');
    results.measurements.memoryFull = { stores: hf.cache.stores, rssBeforeMB: before.rssMB, rssAfterMB: after.rssMB, approxCacheMB: totalApprox };
    full.stop(); await sleep(400);
  }

  // =============================================================== T7 compressão
  section('T7 · Compressão, ETag e 304');
  {
    const wc = await startWorker({});
    const tests = [`/api/telemetry`, `/api/history/readings?cityId=${LAJ}&from=${new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`, seriesUrl(LAJ, 'all')];
    results.measurements.compression = [];
    for (const u of tests) {
      const id = await hit(wc.port, u, { enc: 'identity' });
      const gz = await hit(wc.port, u, { enc: 'gzip' });
      const br = await hit(wc.port, u, { enc: 'br' });
      const sameGz = zlib.gunzipSync(gz.body).equals(id.body);
      const sameBr = zlib.brotliDecompressSync(br.body).equals(id.body);
      const label = u.split('?')[0];
      console.log(`     ${label.padEnd(26)} sem compressão ${fmt(id.bytes)} B · gzip ${fmt(gz.bytes)} B (${fmt((1 - gz.bytes / id.bytes) * 100)}% menor) · brotli ${fmt(br.bytes)} B (${fmt((1 - br.bytes / id.bytes) * 100)}% menor)`);
      check(`${label}: gzip e brotli descomprimem para o mesmo conteúdo`, sameGz && sameBr && gz.headers['content-encoding'] === 'gzip' && br.headers['content-encoding'] === 'br' && /Accept-Encoding/i.test(id.headers['vary'] || ''));
      const etag = id.headers['etag'];
      const nm = await hit(wc.port, u, { enc: 'identity', headers: { 'if-none-match': etag } });
      check(`${label}: If-None-Match devolve 304 sem corpo`, nm.status === 304 && nm.bytes === 0);
      results.measurements.compression.push({ url: label, raw: id.bytes, gzip: gz.bytes, br: br.bytes });
    }
    const dist = path.join(root, 'dist');
    const assets = fs.existsSync(path.join(dist, 'assets')) ? fs.readdirSync(path.join(dist, 'assets')).filter((f) => /^index-.*\.js$/.test(f)) : [];
    if (assets.length) {
      const u = `/assets/${assets[0]}`;
      const id = await hit(wc.port, u, { enc: 'identity' });
      const br = await hit(wc.port, u, { enc: 'br' });
      const gz = await hit(wc.port, u, { enc: 'gzip' });
      console.log(`     ${u.padEnd(30)} sem compressão ${fmt(id.bytes / 1024)} KB · gzip ${fmt(gz.bytes / 1024)} KB · brotli ${fmt(br.bytes / 1024)} KB`);
      check('JavaScript do site: comprimido, mesmo conteúdo, cache imutável preservado', zlib.brotliDecompressSync(br.body).equals(id.body) && /immutable/.test(br.headers['cache-control'] || '') && gz.bytes < id.bytes * 0.4);
      const nm = await hit(wc.port, u, { enc: 'br', headers: { 'if-none-match': br.headers['etag'] } });
      check('JavaScript do site: segunda visita recebe 304', nm.status === 304);
      const spa = await hit(wc.port, '/historico/lajeado', { enc: 'gzip' });
      check('página do site (rota do SPA): comprimida e com must-revalidate', spa.status === 200 && spa.headers['content-encoding'] === 'gzip' && /must-revalidate/.test(spa.headers['cache-control'] || ''), `${fmt(spa.bytes)} B`);
      const robots = await hit(wc.port, '/robots.txt', { enc: 'identity' });
      check('arquivos de SEO (robots.txt) continuam servidos', robots.status === 200);
      results.measurements.compression.push({ url: u, raw: id.bytes, gzip: gz.bytes, br: br.bytes });
    } else {
      console.log('     (pasta dist não encontrada: rode "npm run mock:build" para testar os arquivos estáticos)');
    }
    wc.stop(); await sleep(400);
  }

  if (!QUICK) await runLoadTests();

  killTree(mockProc);
}

let failed = false;
try {
  await main();
} catch (e) {
  failed = true;
  console.error('\nERRO NO TESTE:', e);
} finally {
  for (const p of [...procs]) killTree(p);
  const bad = results.checks.filter((c) => !c.ok);
  console.log(`\nResumo: ${results.checks.length - bad.length}/${results.checks.length} verificações passaram.`);
  if (bad.length) { console.log('Falharam:'); bad.forEach((b) => console.log(`  ✘ ${b.name} ${b.detail}`)); }
  fs.mkdirSync(path.join(root, 'tests/mock/results'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tests/mock/results/phase1-results.json'), JSON.stringify(results, null, 2));
  process.exit(failed || bad.length ? 1 : 0);
}
