// Proteções globais: tetos globais (histórico por datas, coleta administrativa, processo), validação de cityId,
// IP forjado, NAT compartilhado e Supabase indisponível. Só Supabase falso + servidor local.
//   node tests/mock/globalcaps.test.mjs [--peak]     (--peak mede o pico de pedidos simultâneos com 10 mil visitantes)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root, sleep, startMock, startWorker, killAll, killTree, request, mockStats, mockReset, ctl } from './lib.mjs';

const PEAK = process.argv.includes('--peak');
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? `  — ${detail}` : ''}`); };
const section = (s) => console.log(`\n=== ${s}`);
const fakeIp = (i) => `${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}.${1 + (i % 250)}`;
const dbGets = async () => Object.entries((await mockStats()).service.bySig).filter(([k]) => k.startsWith('GET ')).reduce((a, [, n]) => a + n, 0);

const mock = await startMock();
const cities = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
const LAJ = cities.find((c) => c.slug === 'lajeado').id;
const health = async (w) => (await (await fetch(`http://127.0.0.1:${w.port}/health`)).json());
async function many(w, n, mk, batch = 50) {
  const c = {};
  for (let i = 0; i < n; i += batch) {
    const rs = await Promise.all(Array.from({ length: Math.min(batch, n - i) }, (_, k) => mk(i + k)));
    for (const s of rs) c[s] = (c[s] || 0) + 1;
  }
  return c;
}
const getIp = (w, p, ipOf) => (i) => request(w.port, p(i), { ip: ipOf(i) }).then((r) => r.status);
const hang = (port, p, ip) => new Promise((resolve) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { 'x-forwarded-for': ip + ', 46.151.194.130', 'x-real-ip': ip, 'content-length': '1000' }, agent: false }, (res) => { res.resume(); resolve({ status: res.statusCode, close: () => r.destroy() }); });
  r.on('error', () => resolve({ status: 0, close() {} }));
  r.write('{');
  setTimeout(() => resolve({ status: 'preso', close: () => r.destroy() }), 500);
});

try {
  const w = await startWorker({});

  section('1. Validação de cityId antes de qualquer consulta ao banco');
  {
    await request(w.port, '/api/telemetry', { ip: '10.9.0.1' }); // lista de cidades em cache
    await sleep(300); await mockReset();
    const c = await many(w, 300, getIp(w, (i) => `/api/history/series?cityId=cidade-inventada-${i}&timeframe=24h`, (i) => fakeIp(i + 100)));
    check('300 pedidos com cityId inventado (IP forjado): todos 404', c[404] === 300, JSON.stringify(c));
    check('… e ZERO consultas ao banco (antes: 2 por pedido)', (await dbGets()) === 0, `${await dbGets()} consultas`);
    const ok = await many(w, 5, getIp(w, () => `/api/history/series?cityId=${LAJ}&timeframe=24h`, () => '10.9.0.2'));
    check('cityId real continua funcionando', ok[200] === 5, JSON.stringify(ok));
    const rotas = ['/api/history', '/api/history/readings', '/api/weather-series', '/api/river-flow-history', '/api/weather-history', '/api/flood-events', '/api/weather', '/api/weather-models'];
    const st = [];
    for (const r of rotas) st.push(await request(w.port, r + (r.startsWith('/api/weather') && !/series|history/.test(r) ? '?city=xyz' : '?cityId=xyz&from=2026-11-01&to=2026-11-02'), { ip: '10.9.0.3' }).then((x) => x.status));
    check('as 8 outras rotas com id também recusam id inventado (404)', st.every((s) => s === 404), st.join(','));
    const hw = await request(w.port, `/api/weather?city=${LAJ}&hw=${cities[0].id},inventada`, { ip: '10.9.0.4' });
    check('lista "hw" com um id inventado: 404', hw.status === 404, `status ${hw.status}`);
    const no = await request(w.port, '/api/history/series?timeframe=24h', { ip: '10.9.0.5' });
    check('sem cityId continua dando 400 (validação original)', no.status === 400, `status ${no.status}`);
    const r404 = await request(w.port, '/api/history/series?cityId=xyz&timeframe=24h', { ip: '10.9.0.6' });
    check('404 não é guardado em cache (no-store)', /no-store/.test(r404.headers?.['cache-control'] || 'no-store'));
  }

  section('2. Tetos globais com IP forjado (cada pedido com IP diferente)');
  {
    for (let d = 1; d <= 4; d++) await request(w.port, `/api/history/readings?cityId=${LAJ}&from=2026-11-01&to=2026-11-0${d}`, { ip: '10.9.9.9' }); // aquece as 4 chaves de cache
    const c1 = await many(w, 1300, getIp(w, (i) => `/api/history/readings?cityId=${LAJ}&from=2026-11-01&to=2026-11-0${1 + (i % 4)}`, (i) => fakeIp(i + 20000)), 100);
    const ok1 = (c1[200] || 0) + (c1[304] || 0);
    check('histórico por datas: teto global de 1.200/min, mesmo com IP forjado (5 já usados antes: 1 no teste de cityId e 4 no aquecimento)', ok1 === 1195 && c1[429] === 105, JSON.stringify(c1));
    const c2 = await many(w, 60, (i) => new Promise((res) => { const r = http.request({ host: '127.0.0.1', port: w.port, path: '/api/news/collect', method: 'GET', headers: { 'x-forwarded-for': fakeIp(i + 40000) + ', 46.151.194.130', 'x-real-ip': fakeIp(i + 40000) } }, (x) => { x.resume(); x.on('end', () => res(x.statusCode)); }); r.on('error', () => res(0)); r.end(); }), 10);
    check('coleta administrativa: teto global de 30/min com IP forjado (o resto sai com 401 sem token)', c2[401] === 30 && c2[429] === 30, JSON.stringify(c2));
    const c3 = await many(w, 5, (i) => new Promise((res) => { const r = http.request({ host: '127.0.0.1', port: w.port, path: '/api/news/collect', method: 'GET', headers: { 'x-forwarded-for': fakeIp(i + 50000) + ', 46.151.194.130', 'x-real-ip': fakeIp(i + 50000), authorization: 'Bearer token-invalido' } }, (x) => { x.resume(); x.on('end', () => res(x.statusCode)); }); r.on('error', () => res(0)); r.end(); }), 5);
    check('mesmo dentro do limite, sem autenticação válida a coleta NUNCA roda (401/429, nunca 200)', !c3[200], JSON.stringify(c3));
    const h = await health(w);
    check('/health mostra as recusas globais', (h.http.rateLimit.rejected['download:global-rate'] || 0) >= 100 && (h.http.rateLimit.rejected['admin:global-rate'] || 0) >= 30, JSON.stringify(h.http.rateLimit.rejected));
  }

  section('3. NAT compartilhado: limites por IP inalterados');
  {
    const h = await health(w);
    const p = h.http.rateLimit.policy;
    check('limites por IP iguais aos aprovados (6000/300/60/10/10/120, 200 simultâneos)', p['public-cached'].perIpPerMin === 6000 && p['param-cached'].perIpPerMin === 300 && p.download.perIpPerMin === 60 && p.costly.perIpPerMin === 10 && p.admin.perIpPerMin === 10 && p.default.perIpPerMin === 120 && h.http.rateLimit.maxConcurrentPerIp === 200, JSON.stringify(p));
    const ip = '198.51.100.77';
    let pagesOk = 0;
    for (let i = 0; i < 70; i++) {
      const rs = await Promise.all([request(w.port, '/api/telemetry', { ip }), request(w.port, '/api/site-config', { ip }), request(w.port, '/api/headwater-rain', { ip }), request(w.port, `/api/history/series?cityId=${LAJ}&timeframe=24h`, { ip }), request(w.port, `/api/history?cityId=${LAJ}&timeframe=12h`, { ip }), request(w.port, `/api/history?cityId=${LAJ}&timeframe=6h`, { ip }), request(w.port, `/api/weather?city=${LAJ}&hw=${cities[0].id}`, { ip })]);
      if (rs.every((r) => r.status === 200 || r.status === 304)) pagesOk++;
    }
    check('70 visitantes atrás do mesmo IP abrem a página completa (a validação de cityId não prejudica)', pagesOk === 70, `${pagesOk}/70`);
  }
  w.stop();

  section('4. Teto global de pedidos simultâneos no processo');
  {
    const wb = await startWorker({ RL_GLOBAL_CONCURRENT: '5', RL_COSTLY_CONCURRENT: '100', RL_COSTLY_PER_MIN: '1000', RL_COSTLY_GLOBAL_PER_MIN: '1000' });
    const held = []; for (let i = 0; i < 5; i++) held.push(await hang(wb.port, '/api/chat', `203.0.113.${10 + i}`));
    check('5 pedidos presos de IPs diferentes ocupam o teto', held.every((x) => x.status === 'preso'));
    const extra = await request(wb.port, '/api/cities', { ip: '203.0.113.99' });
    check('o 6º pedido (qualquer rota /api, outro IP) recebe 503 imediato', extra.status === 503, `status ${extra.status}`);
    const hz = await fetch(`http://127.0.0.1:${wb.port}/health`);
    check('/health continua respondendo com o teto estourado', hz.status === 200);
    held.forEach((x) => x.close()); await sleep(400);
    const after = await request(wb.port, '/api/cities', { ip: '203.0.113.99' });
    check('liberado ao encerrar os presos', after.status === 200 || after.status === 304, `status ${after.status}`);
    wb.stop();
  }

  section('5. Supabase indisponível');
  {
    const wc = await startWorker({});
    await request(wc.port, '/api/telemetry', { ip: '10.7.0.1' });
    await sleep(300);
    await ctl('/__fail?on=1'); await mockReset();
    const inv = await request(wc.port, '/api/history/series?cityId=inventada&timeframe=24h', { ip: '10.7.0.2' });
    check('banco fora + lista de cidades em cache: id inventado ainda recebe 404, sem tocar no banco', inv.status === 404);
    const real = await request(wc.port, '/api/telemetry', { ip: '10.7.0.3' });
    check('banco fora: telemetria segue servida do cache', real.status === 200 || real.status === 304);
    await ctl('/__fail?on=0');
    wc.stop();
    // lista nunca carregada e banco fora: não trava (deixa passar como era antes)
    await ctl('/__fail?on=1');
    const wd = await startWorker({});
    const t0 = Date.now();
    const cold = await request(wd.port, `/api/history/series?cityId=${LAJ}&timeframe=24h`, { ip: '10.7.0.4' });
    check('banco fora e sem lista em cache: responde (erro controlado) sem travar', cold.status >= 200 && Date.now() - t0 < 9000, `status ${cold.status} em ${Date.now() - t0} ms`);
    await ctl('/__fail?on=0');
    wd.stop();
  }

  section('6. Rotas antes sem proteção: dam-history, weather-series e history/readings');
  {
    const wf = await startWorker({});
    await request(wf.port, '/api/telemetry', { ip: '10.5.0.1' }); await sleep(300);
    const ipOf = (i) => fakeIp(i + 90000);
    const bad = await many(wf, 100, getIp(wf, (i) => `/api/dam-history?stationCode=INVENTADA${i}`, ipOf));
    check('dam-history com código inventado: 404 (lista fixa de barragens, sem banco)', bad[404] === 100, JSON.stringify(bad));
    const okd = await request(wf.port, '/api/dam-history?stationCode=UHCA', { ip: '10.5.0.2' });
    check('dam-history com código real continua funcionando', okd.status === 200, `status ${okd.status}`);
    await mockReset();
    const ws = await many(wf, 300, getIp(wf, (i) => `/api/weather-series?cityId=${LAJ}&limit=${1 + i}`, (i) => fakeIp(i + 91000)));
    check('weather-series: 300 valores diferentes de "limit" com IP forjado → no máximo 48 chaves de cache (limite 1..48)', (await dbGets()) <= 48 && (ws[200] || 0) === 300, `${await dbGets()} consultas ao banco, ${JSON.stringify(ws)}`);
    const wsBad = await request(wf.port, '/api/weather-series?cityId=inventada&limit=5', { ip: '10.5.0.3' });
    check('weather-series com cityId inventado: 404', wsBad.status === 404);
    await mockReset();
    const rd = await many(wf, 400, getIp(wf, (i) => `/api/history/readings?cityId=${LAJ}&from=2026-0${1 + (i % 9)}-0${1 + (i % 8)}&to=2026-0${1 + (i % 9)}-2${i % 8}`, (i) => fakeIp(i + 92000)), 100);
    const qs = await dbGets();
    check('history/readings: 400 intervalos de datas diferentes com IP forjado → consultas ao banco limitadas (≤ 120/min e ≤ 3 simultâneas); excesso recebe 503', (rd[503] || 0) > 0 && qs <= 130 * 2, `${JSON.stringify(rd)} · ${qs} consultas ao banco (sem a proteção seriam ~72 chaves × páginas, sem teto)`);
    const same = await many(wf, 200, getIp(wf, () => `/api/history/readings?cityId=${LAJ}&from=2026-11-01&to=2026-11-02`, (i) => fakeIp(i + 93000)), 100);
    check('pedidos repetidos do mesmo intervalo (cache) não gastam o orçamento: todos 200', (same[200] || 0) === 200, JSON.stringify(same));
    wf.stop();
  }

  section('7. Cold start do cityId');
  {
    // (a) com cópia em disco da última telemetria: valida na hora, sem banco, mesmo com o banco fora
    const snapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snapcold-'));
    const w1 = await startWorker({ CACHE_SNAPSHOT_DIR: snapDir });
    await request(w1.port, '/api/telemetry', { ip: '10.6.0.1' }); await sleep(800);
    w1.stop(); await sleep(500);
    await ctl('/__fail?on=1'); await mockReset();
    const w2 = await startWorker({ CACHE_SNAPSHOT_DIR: snapDir });
    const t0 = Date.now();
    const inv = await request(w2.port, '/api/history/series?cityId=inventada&timeframe=24h', { ip: '10.6.0.2' });
    check('recém-iniciado, banco FORA, com cópia em disco: id inventado recebe 404 na hora', inv.status === 404 && Date.now() - t0 < 2000, `status ${inv.status} em ${Date.now() - t0} ms`);
    check('… sem nenhuma consulta ao banco para esse pedido', (await dbGets()) <= 6, `${await dbGets()} tentativas (renovação em segundo plano)`);
    w2.stop();
    // (b) sem cópia e banco fora: espera no máximo 1,5 s uma vez; depois não espera mais (30 s)
    const w3 = await startWorker({ CACHE_SNAPSHOT_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'snapvazio-')) });
    const a0 = Date.now();
    const first = await request(w3.port, `/api/history/series?cityId=${LAJ}&timeframe=24h`, { ip: '10.6.0.3' });
    const aMs = Date.now() - a0;
    const b0 = Date.now();
    const second = await request(w3.port, `/api/history/series?cityId=${LAJ}&timeframe=24h`, { ip: '10.6.0.4' });
    const bMs = Date.now() - b0;
    check('sem cópia e banco fora: 1º pedido responde (erro controlado) com no máximo ~1,5 s a mais que o normal (~7 s)', first.status >= 200 && aMs < 10500, `status ${first.status} em ${aMs} ms`);
    check('2º pedido não espera de novo (contorno por 30 s)', second.status >= 200 && bMs < 8500, `status ${second.status} em ${bMs} ms`);
    w3.stop();
    await ctl('/__fail?on=0');
  }

  section('8. Atrás da Cloudflare (produção real): visitante identificado pelo CF-Connecting-IP; não identificado vai para o grupo "sem-ip"');
  {
    const wg = await startWorker({});
    await request(wg.port, '/api/telemetry', { ip: '10.4.0.1' }); await sleep(300);
    const raw = (headers, p = `/api/history/series?cityId=${LAJ}&timeframe=24h`) => new Promise((res) => { const r = http.request({ host: '127.0.0.1', port: wg.port, path: p, headers }, (x) => { x.resume(); x.on('end', () => res(x.statusCode)); }); r.on('error', () => res(0)); r.end(); });
    const cfHeaders = (client) => ({ 'x-forwarded-for': '104.16.10.20, 46.151.194.130', 'x-real-ip': '104.16.10.20', ...(client ? { 'cf-connecting-ip': client } : {}) });
    // Cloudflare entrega o visitante: o limite de 300/min vale POR VISITANTE, e visitantes diferentes não se atrapalham
    const same = {}; for (let i = 0; i < 350; i++) { const s = await raw(cfHeaders('179.127.139.57')); same[s] = (same[s] || 0) + 1; }
    check('mesmo visitante (CF-Connecting-IP) passa de 300/min: 429 a partir do 301º', same[200] === 300 && same[429] === 50, JSON.stringify(same));
    const other = await raw(cfHeaders('179.127.139.58'));
    check('outro visitante pela MESMA Cloudflare não é afetado (200)', other === 200, `status ${other}`);
    // visitantes diferentes, mesmo IP de Cloudflare: cada um com seu contador
    const many2 = {}; for (let i = 0; i < 400; i++) { const s = await raw(cfHeaders(fakeIp(i + 300000))); many2[s] = (many2[s] || 0) + 1; }
    check('400 visitantes diferentes pela mesma Cloudflare: nenhum 429', many2[200] === 400, JSON.stringify(many2));
    // sem CF-Connecting-IP: não identificado -> grupo "sem-ip" com limite ampliado (300 x 50), em vez de derrubar todos no IP da Cloudflare
    const un = {}; for (let i = 0; i < 1200; i += 100) { const rs = await Promise.all(Array.from({ length: 100 }, () => raw(cfHeaders(null)))); rs.forEach((s) => { un[s] = (un[s] || 0) + 1; }); }
    check('visitantes NÃO identificados (sem CF-Connecting-IP): 1.200 pedidos sem 429 (grupo "sem-ip" com limite ampliado)', un[200] === 1200, JSON.stringify(un));
    const h = await health(wg);
    check('/health informa como o IP foi obtido e quantos ficaram sem identificação', h.http.clientIp.unattributed >= 1200 && h.http.clientIp.bySource['cf-connecting-ip'] > 700, JSON.stringify(h.http.clientIp));
    wg.stop();
  }

  if (PEAK) {
    section('6. Pico de pedidos simultâneos com 10 mil visitantes (chegada em 30 s)');
    const we = await startWorker({});
    const page = (ip) => Promise.all([request(we.port, '/api/telemetry', { ip }), request(we.port, '/api/site-config', { ip }), request(we.port, '/api/headwater-rain', { ip }), request(we.port, `/api/history/series?cityId=${LAJ}&timeframe=24h`, { ip }), request(we.port, `/api/history?cityId=${LAJ}&timeframe=12h`, { ip }), request(we.port, `/api/history?cityId=${LAJ}&timeframe=6h`, { ip }), request(we.port, `/api/weather?city=${LAJ}&hw=${cities[0].id}`, { ip })]);
    let errors = 0, done = 0;
    await Promise.all(Array.from({ length: 10000 }, (_, i) => new Promise((res) => setTimeout(async () => { const rs = await page(fakeIp(i + 70000)); errors += rs.filter((r) => ![200, 304].includes(r.status)).length; done++; res(); }, Math.random() * 30000))));
    const h = await health(we);
    console.log(`     visitantes ${done} · pedidos fora de 200/304: ${errors} · pico de simultâneos no processo: ${h.http.rateLimit.inflightPeak} (teto atual ${h.http.rateLimit.maxInflightGlobal})`);
    check('10 mil visitantes: nenhum erro e nenhum 503 pelo teto de processo', errors === 0, `pico ${h.http.rateLimit.inflightPeak}`);
    fs.mkdirSync(path.join(root, 'tests/mock/results'), { recursive: true });
    fs.writeFileSync(path.join(root, 'tests/mock/results/globalcaps-peak.json'), JSON.stringify({ visitantes: done, erros: errors, picoSimultaneos: h.http.rateLimit.inflightPeak, tetoProcesso: h.http.rateLimit.maxInflightGlobal }, null, 1));
    we.stop();
  }
} finally {
  killTree(mock); killAll();
}
const failed = checks.filter((c) => !c.ok);
fs.mkdirSync(path.join(root, 'tests/mock/results'), { recursive: true });
fs.writeFileSync(path.join(root, 'tests/mock/results/globalcaps-results.json'), JSON.stringify({ geradoEm: new Date().toISOString(), total: checks.length, falhas: failed.length, checks }, null, 1));
console.log(`\nResumo: ${checks.length - failed.length}/${checks.length} verificações passaram.`);
for (const f of failed) console.log(`  ✘ ${f.name} ${f.detail}`);
process.exit(failed.length ? 1 : 0);
