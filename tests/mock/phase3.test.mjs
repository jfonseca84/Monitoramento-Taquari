// Fase 3: simulação de visitantes com o comportamento REAL do site (atualização a cada 60 s com fase sorteada,
// requisições condicionais com ETag, gráfico só quando a leitura muda). Usa só o Supabase falso e o servidor local.
//
//   node tests/mock/phase3.test.mjs --scenario etag|cold|warm|outage|ab  [--visitors 10000] [--arrival 60] [--steady 180]
//
// Cenários:
//   etag    verificações do ETag: estável sem mudança, muda com leitura nova (e com leitura atrasada), conteúdo idêntico
//   cold    10 mil visitantes chegando com o servidor recém-iniciado (cache frio)
//   warm    10 mil visitantes com o cache já aquecido
//   outage  cache aquecido; o Supabase cai no meio, chega leitura nova durante a queda e depois ele volta
//   ab      comparação curta (2 mil visitantes, telemetria renovada a cada 15 s) para medir 200 x 304 útil/redundante
// Cada resposta 200 de atualização é classificada como ÚTIL (conteúdo realmente novo) ou REDUNDANTE (mesmo conteúdo).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as lib from './lib.mjs';
import { root, sleep, fmt, pct, startMock, startWorker, killAll, killTree, ctl, mockStats, mockReset, pidOfPort, procInfo, request, bodyText } from './lib.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : def; };
const SCENARIO = arg('scenario', 'cold');
const PROBE = 'GET river_levels?select=id,recorded_at,level';
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? `  — ${detail}` : ''}`); };

const attempts = (st) => Object.entries(st.service.bySig).filter(([k]) => k.startsWith('GET ')).reduce((a, [, n]) => a + n, 0);

// impressão do CONTEÚDO da telemetria (sem as horas de renovação)
const semCache = new Map();
function semOf(r) {
  if (r.etag && semCache.has(r.etag)) return semCache.get(r.etag);
  let sem = 'ilegível';
  try { const j = JSON.parse(bodyText(r)); sem = crypto.createHash('sha1').update(JSON.stringify([j.cities, j.news, j.alerts, j.sponsors])).digest('hex').slice(0, 12); } catch { /* ignora */ }
  if (r.etag) semCache.set(r.etag, sem);
  return sem;
}

// =================================================================== cenário ETag
async function scenarioEtag(cities) {
  console.log('\n=== ETag: estável sem mudança, muda com leitura nova');
  const w = await startWorker({ TELEMETRY_TTL_MS: '1500', VERSION_POLL_MS: '500' });
  const LAJ = cities.find((c) => c.slug === 'lajeado').id;
  const tel = () => request(w.port, '/api/telemetry', { enc: 'identity' });
  const ser = () => request(w.port, `/api/history/series?cityId=${LAJ}&timeframe=24h`, { enc: 'identity' });
  const t1 = await tel(); const s1 = await ser();
  // várias renovações da telemetria pelo prazo (1,5 s) SEM dado novo
  for (let i = 0; i < 14; i++) { await sleep(500); await tel(); }
  const t2 = await tel(); const s2 = await ser();
  const stats = await (await fetch(`http://127.0.0.1:${w.port}/health`)).json();
  check('telemetria: o ETag NÃO mudou depois de ~4 renovações por prazo sem dado novo', t1.etag === t2.etag, `${t1.etag}`);
  check('telemetria: o conteúdo é idêntico (mesmos bytes) depois das renovações', t1.body.equals(t2.body));
  check('telemetria: pergunta condicional devolve 304 sem corpo', (await request(w.port, '/api/telemetry', { enc: 'identity', etag: t1.etag })).status === 304);
  check('série do gráfico: o ETag NÃO mudou sem dado novo', s1.etag === s2.etag && s1.body.equals(s2.body));
  const refreshes = (stats.cache?.stores || []).length; void refreshes;

  // leitura nova válida
  await ctl('/__tick?n=1');
  let t3 = t2, waited = 0;
  while (t3.etag === t2.etag && waited < 8000) { await sleep(250); waited += 250; t3 = await tel(); }
  const s3 = await ser();
  check('leitura nova: o ETag da telemetria MUDA', t3.etag !== t2.etag, `em ~${waited} ms`);
  check('leitura nova: o conteúdo da telemetria é diferente', semOf(t3) !== semOf(t2));
  // A série cobre uma janela deslizante de 24 h: se o relógio cruzar a fronteira de 5 min entre as duas leituras, o ponto mais
  // antigo sai da janela ao mesmo tempo em que o novo entra (tamanho igual). Por isso o teste confere o que entrou e o que saiu,
  // e não "tamanho + 1". (Causa comprovada: a janela deslizante, não o cache.)
  const pts2 = JSON.parse(s2.body.toString()); const pts3 = JSON.parse(s3.body.toString());
  const keys2 = new Set(pts2.map((p) => p.recorded_at)); const keys3 = new Set(pts3.map((p) => p.recorded_at));
  const entrou = pts3.filter((p) => !keys2.has(p.recorded_at));
  const saiu = pts2.filter((p) => !keys3.has(p.recorded_at));
  check('leitura nova: o ETag da série do gráfico MUDA e o conteúdo traz o ponto novo (exatamente 1 ponto novo; só saem pontos antigos da borda da janela de 24 h)',
    s3.etag !== s2.etag && entrou.length === 1 && entrou[0].recorded_at > pts2[pts2.length - 1].recorded_at && saiu.every((p) => p.recorded_at < pts3[0].recorded_at),
    `entrou ${entrou.length}, saíram ${saiu.length}`);
  check('depois da leitura nova, a pergunta com o ETag antigo recebe 200 (conteúdo novo)', (await request(w.port, '/api/telemetry', { enc: 'identity', etag: t2.etag })).status === 200);
  const t3b = await tel();
  check('leitura nova: estabiliza (o ETag novo permanece igual nas leituras seguintes)', t3b.etag === t3.etag);

  // leitura ATRASADA (mais antiga que a última global): a telemetria mostra a mesma coisa, mas o gráfico muda
  await ctl('/__late?slug=lajeado&minutesAgo=2');
  let s4 = s3; waited = 0;
  while (s4.etag === s3.etag && waited < 8000) { await sleep(250); waited += 250; s4 = await ser(); }
  const t4 = await tel();
  check('leitura atrasada: o ETag da série do gráfico MUDA', s4.etag !== s3.etag, `em ~${waited} ms`);
  check('leitura atrasada: a telemetria (nível atual) continua igual, como deve', t4.etag === t3.etag);
  const gz = await request(w.port, '/api/telemetry', { enc: 'gzip' });
  const br = await request(w.port, '/api/telemetry', { enc: 'br' });
  check('brotli e gzip descomprimem para o mesmo conteúdo do identity', bodyText(gz) === t4.body.toString() && bodyText(br) === t4.body.toString());
  const h = await (await fetch(`http://127.0.0.1:${w.port}/health`)).json();
  console.log(`  /health: ${h.http.total} pedidos, status ${JSON.stringify(h.http.byStatus)}`);
  w.stop();
}

// =================================================================== simulação de visitantes
async function simulate({ label, visitors, arrival, steady, poll = 60, ttl = '300000', prewarm = false, events = [], cities, outage = false }) {
  console.log(`\n=== ${label}: ${fmt(visitors)} visitantes, chegada em ${arrival} s, ${steady} s de atualização a cada ${poll} s, eventos: ${events.map((e) => `${e.name}@+${e.at}s`).join(' ') || 'nenhum'}`);
  const worker = await startWorker({ TELEMETRY_TTL_MS: ttl });
  const pid = pidOfPort(worker.port);
  const port = worker.port;
  const baselineMem = procInfo(pid);

  if (prewarm) {
    const hw = `${cities[0].id},${cities[1].id}`;
    await Promise.all(cities.flatMap((c) => [
      request(port, '/api/telemetry'), request(port, '/api/site-config'), request(port, '/api/headwater-rain'),
      request(port, `/api/history/series?cityId=${c.id}&timeframe=24h`), request(port, `/api/history?cityId=${c.id}&timeframe=12h`),
      request(port, `/api/history?cityId=${c.id}&timeframe=6h`), request(port, `/api/weather?city=${c.id}&hw=${hw}`)
    ]));
    await sleep(1500);
  }
  const mem0 = procInfo(pid);
  await mockReset();
  const st0 = await mockStats();

  const recs = [];
  const T0 = performance.now();
  const now = () => (performance.now() - T0) / 1000;
  const END = arrival + steady;
  async function call(kind, urlPath, v) {
    const r = await request(port, urlPath, v);
    recs.push({ t: now(), kind, status: r.status, ms: r.ms, bytes: r.bytes, hbytes: r.hbytes, empty304: r.status === 304 ? r.bytes === 0 : true });
    return r;
  }
  const ver = (c) => `${c.last_updated}|${c.current_level}`;
  const hw = `${cities[0].id},${cities[1].id}`;
  const pollClass = { useful200: 0, redundant200: 0, s304: 0, other: 0, sameEtagButBody: 0 };
  const usefulTimes = []; // quando uma resposta 200 útil foi vista

  async function visitor(i) {
    const ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
    const city = cities[i % cities.length];
    await sleep(Math.random() * arrival * 1000);
    if (now() >= END) return;
    const tel = await call('chegada', '/api/telemetry', { ip });
    let etag = tel.etag, sem = tel.status === 200 ? semOf(tel) : '', version = '';
    try { version = ver(JSON.parse(bodyText(tel)).cities.find((c) => c.id === city.id)); } catch { /* ignora */ }
    const v = encodeURIComponent(version);
    await Promise.all([
      call('chegada', '/api/site-config', { ip }),
      call('chegada', `/api/history/series?cityId=${city.id}&timeframe=24h&v=${v}`, { ip }),
      call('chegada', `/api/history?cityId=${city.id}&timeframe=12h&v=${v}`, { ip }),
      call('chegada', `/api/history?cityId=${city.id}&timeframe=6h&v=${v}`, { ip }),
      call('chegada', `/api/weather?city=${city.id}&hw=${hw}`, { ip }),
      call('chegada', '/api/headwater-rain', { ip })
    ]);
    await sleep(Math.random() * poll * 1000); // primeiro disparo sorteado dentro do intervalo
    while (now() < END) {
      const r = await call('poll', '/api/telemetry', { ip, etag });
      if (r.status === 304) pollClass.s304++;
      else if (r.status === 200) {
        if (r.etag === etag) pollClass.sameEtagButBody++;
        const ns = semOf(r);
        if (ns !== sem) { pollClass.useful200++; usefulTimes.push(now()); } else pollClass.redundant200++;
        etag = r.etag || etag; sem = ns;
        let nv = version;
        try { nv = ver(JSON.parse(bodyText(r)).cities.find((c) => c.id === city.id)); } catch { /* ignora */ }
        if (nv !== version) {
          version = nv;
          const vv = encodeURIComponent(version);
          await Promise.all([
            call('gráfico', `/api/history/series?cityId=${city.id}&timeframe=24h&v=${vv}`, { ip }),
            call('gráfico', `/api/history?cityId=${city.id}&timeframe=12h&v=${vv}`, { ip }),
            call('gráfico', `/api/history?cityId=${city.id}&timeframe=6h&v=${vv}`, { ip })
          ]);
        }
      } else pollClass.other++;
      await sleep(poll * 1000);
    }
  }

  const evLog = [];
  const evTimers = events.map((e) => setTimeout(async () => {
    const t = now();
    const snap = await mockStats().catch(() => null);
    if (e.kind === 'tick') await ctl('/__tick?n=1');
    if (e.kind === 'fail') await ctl('/__fail?on=1');
    if (e.kind === 'recover') await ctl('/__fail?on=0');
    evLog.push({ ...e, t, attemptsBefore: snap ? attempts(snap) : null, usefulBefore: usefulTimes.length });
  }, (arrival + e.at) * 1000));

  const samples = [];
  const sampler = setInterval(() => { try { samples.push({ t: now(), ...procInfo(pid) }); } catch { /* ignora */ } }, 10000);
  const cpu0 = procInfo(pid).cpuSec;
  await Promise.all(Array.from({ length: visitors }, (_, i) => visitor(i)));
  await sleep(1500);
  clearInterval(sampler); evTimers.forEach(clearTimeout);
  const total = now();
  const end = procInfo(pid);
  const stEnd = await mockStats();
  const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json();

  // ---------- métricas
  const lat = (a) => { const ms = a.map((r) => r.ms).sort((x, y) => x - y); const at = (p) => ms[Math.min(ms.length - 1, Math.floor((p / 100) * ms.length))] ?? 0; return { p50: at(50), p95: at(95), p99: at(99), max: ms.length ? ms[ms.length - 1] : 0 }; }; // sem espalhar o vetor (estoura a pilha com 190 mil itens)
  const errs = recs.filter((r) => ![200, 304].includes(r.status));
  const sum = (a, f) => a.reduce((x, r) => x + f(r), 0);
  const byKind = {};
  for (const k of ['chegada', 'poll', 'gráfico']) {
    const a = recs.filter((r) => r.kind === k);
    byKind[k] = { requests: a.length, s200: a.filter((r) => r.status === 200).length, s304: a.filter((r) => r.status === 304).length, errors: a.filter((r) => ![200, 304].includes(r.status)).length, bodyBytes: sum(a, (r) => r.bytes), headerBytes: sum(a, (r) => r.hbytes), ...lat(a) };
  }
  const steadyRecs = recs.filter((r) => r.t >= arrival);
  const steadyMin = (total - arrival) / 60;
  const steadyBytes = sum(steadyRecs, (r) => r.bytes + r.hbytes);
  const windows = [];
  for (let w = 0; w * 10 < total; w++) {
    const a = recs.filter((r) => r.t >= w * 10 && r.t < (w + 1) * 10);
    if (a.length) windows.push({ from: w * 10, rps: a.length / 10, ...lat(a), mb: sum(a, (r) => r.bytes + r.hbytes) / 1048576 });
  }
  const steadyWin = windows.filter((w) => w.from >= arrival + 10);
  const arrWin = windows.filter((w) => w.from < arrival);
  // quantas versões (ETags) diferentes o servidor serviu para o mesmo conteúdo?
  const bySem = new Map();
  for (const [etag, sem] of semCache) { if (!bySem.has(sem)) bySem.set(sem, new Set()); bySem.get(sem).add(etag); }
  const unstable = [...bySem.values()].reduce((a, set) => a + (set.size - 1), 0); // ETags a mais para o MESMO conteúdo

  const reads = attempts(stEnd), probes = stEnd.service.bySig[PROBE] || 0;
  const result = {
    label, scenario: SCENARIO, visitors, arrivalSeconds: arrival, steadySeconds: steady, pollSeconds: poll, totalSeconds: total,
    requests: recs.length, avgRps: recs.length / total, peakRps10s: windows.reduce((m, w) => Math.max(m, w.rps), 0),
    arrivalAvgRps: arrWin.length ? arrWin.reduce((a, w) => a + w.rps, 0) / arrWin.length : 0, steadyAvgRps: steadyWin.length ? steadyWin.reduce((a, w) => a + w.rps, 0) / steadyWin.length : 0,
    ...lat(recs), errors: errs.length, errorPct: (errs.length / recs.length) * 100, connectRetries: lib.connectRetries,
    byKind, poll: pollClass, empty304Bodies: recs.filter((r) => r.status === 304 && !r.empty304).length,
    bandwidth: { totalMB: sum(recs, (r) => r.bytes + r.hbytes) / 1048576, steadyMBPerMinute: steadyBytes / 1048576 / steadyMin, steadyMBPerHourExtrapolated: (steadyBytes / 1048576 / steadyMin) * 60, arrivalMBPerVisitorKB: sum(byKind.chegada ? recs.filter((r) => r.kind === 'chegada') : [], (r) => r.bytes + r.hbytes) / visitors / 1024 },
    etagVariantsSameContent: unstable, distinctEtags: semCache.size,
    supabase: { attemptsTotal: reads, versionChecks: probes, dataQueries: reads - probes, perMinute: (reads - probes) / (total / 60), byTable: stEnd.service.byTable, writes: stEnd.service.writes, anonReads: stEnd.anon.reads },
    railway: { rssBeforeMB: baselineMem.rssMB, rssPeakMB: Math.max(mem0.rssMB, ...samples.map((s) => s.rssMB)), rssEndMB: end.rssMB, cpuSeconds: end.cpuSec - cpu0, cpuPctOfOneCoreAvg: ((end.cpuSec - cpu0) / total) * 100, health: health.http, cacheStores: health.cache?.stores?.filter((s) => s.entries).map((s) => `${s.name}:${s.entries}(${s.approxMB}MB)`) },
    events: evLog, windows
  };

  console.log(`  Railway (servidor): ${fmt(recs.length)} pedidos em ${fmt(total, 0)} s | média ${fmt(result.avgRps)}/s (chegada ${fmt(result.arrivalAvgRps)}/s, atualização ${fmt(result.steadyAvgRps)}/s), pico ${fmt(result.peakRps10s)}/s`);
  console.log(`     latência p50 ${fmt(result.p50, 1)} · p95 ${fmt(result.p95, 1)} · p99 ${fmt(result.p99, 1)} ms (máx ${fmt(result.max)}) | erros ${errs.length} (${fmt(result.errorPct, 3)}%) | reconexões do cliente ${lib.connectRetries}`);
  console.log(`     CPU ${fmt(result.railway.cpuSeconds, 1)} s (${fmt(result.railway.cpuPctOfOneCoreAvg)}% de 1 núcleo, em média) | memória ${fmt(baselineMem.rssMB)} → pico ${fmt(result.railway.rssPeakMB)} → fim ${fmt(end.rssMB)} MB`);
  for (const [k, v] of Object.entries(byKind)) console.log(`     ${k.padEnd(8)} ${String(v.requests).padStart(7)} | 200: ${v.s200} · 304: ${v.s304} · erros ${v.errors} | p50 ${fmt(v.p50, 1)} · p99 ${fmt(v.p99, 1)} ms | corpo ${fmt(v.bodyBytes / 1048576, 1)} MB + cabeçalhos ${fmt(v.headerBytes / 1048576, 1)} MB`);
  console.log(`  Atualizações: 304 ${pollClass.s304} · 200 ÚTEIS ${pollClass.useful200} · 200 REDUNDANTES ${pollClass.redundant200} · outras ${pollClass.other} | variantes de ETag para o mesmo conteúdo: ${unstable}`);
  console.log(`  Banda: ${fmt(result.bandwidth.steadyMBPerMinute, 2)} MB/min em regime (≈ ${fmt(result.bandwidth.steadyMBPerHourExtrapolated, 0)} MB/h) | chegada ${fmt(result.bandwidth.arrivalMBPerVisitorKB, 1)} KB por visitante | total ${fmt(result.bandwidth.totalMB, 0)} MB`);
  console.log(`  Supabase: ${fmt(reads)} consultas (${fmt(probes)} verificações de versão + ${fmt(reads - probes)} de dados = ${fmt(result.supabase.perMinute, 1)}/min) para ${fmt(recs.length)} pedidos | leituras diretas do navegador: ${stEnd.anon.reads}`);
  fs.mkdirSync(path.join(root, 'tests/mock/results'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tests/mock/results', `phase3-${label}.json`), JSON.stringify(result, null, 2));
  worker.stop();
  return { result, evLog, usefulTimes, recs };
}

// =================================================================== roteiro
async function main() {
  const mock = await startMock();
  const cities = await (await fetch(`${lib.MOCK_URL}/rest/v1/cities?select=id,slug&order=ordem.asc`, { headers: { apikey: 'service-key-test' } })).json();
  const V = Number(arg('visitors', 10000)), ARR = Number(arg('arrival', 60)), STEADY = Number(arg('steady', 180));

  if (SCENARIO === 'etag') await scenarioEtag(cities);

  if (SCENARIO === 'cold' || SCENARIO === 'warm') {
    const { result, evLog, usefulTimes } = await simulate({ label: SCENARIO === 'cold' ? 'cache-frio' : 'cache-aquecido', visitors: V, arrival: ARR, steady: STEADY, prewarm: SCENARIO === 'warm', cities,
      events: [{ name: 'leitura nova 1', kind: 'tick', at: 60 }, { name: 'leitura nova 2', kind: 'tick', at: 120 }] });
    check('nenhum erro', result.errors === 0, `${result.errors}`);
    check('o navegador não consultou o banco', result.supabase.anonReads === 0);
    check('atualizações: nenhum 200 redundante (o 304 cobre o que não mudou)', result.poll.redundant200 === 0, `${result.poll.redundant200} redundantes, ${result.poll.useful200} úteis, ${result.poll.s304} × 304`);
    check('nenhum corpo em respostas 304', result.empty304Bodies === 0);
    check('o mesmo conteúdo nunca recebe ETags diferentes', result.etagVariantsSameContent === 0);
    const seen = evLog.map((e) => { const t = usefulTimes.filter((u) => u >= e.t).sort((a, b) => a - b)[0]; return `${e.name}: 1º visitante viu em ${t ? fmt(t - e.t, 1) + ' s' : 'nunca'}`; });
    console.log('  Depois de leitura nova:', seen.join(' | '));
    check(`banco: ${fmt(result.supabase.dataQueries)} consultas de dados para ${fmt(result.requests)} pedidos`, result.supabase.dataQueries < 1500);
  }

  if (SCENARIO === 'outage') {
    const { result, evLog, usefulTimes, recs } = await simulate({ label: 'banco-fora', visitors: V, arrival: ARR, steady: Math.max(STEADY, 240), prewarm: true, cities,
      events: [{ name: 'Supabase cai', kind: 'fail', at: 40 }, { name: 'leitura nova durante a queda', kind: 'tick', at: 70 }, { name: 'Supabase volta', kind: 'recover', at: 120 }] });
    const down = evLog.find((e) => e.kind === 'fail'), up = evLog.find((e) => e.kind === 'recover'), tickEv = evLog.find((e) => e.kind === 'tick');
    check('nenhum erro para os visitantes durante a queda do banco', result.errors === 0, `${result.errors} erros em ${fmt(result.requests)} pedidos`);
    const during = recs.filter((r) => r.t >= down.t && r.t < up.t);
    check('durante a queda todos os pedidos receberam resposta (200 ou 304)', during.length > 0 && during.every((r) => [200, 304].includes(r.status)), `${fmt(during.length)} pedidos`);
    check('durante a queda ninguém viu conteúdo novo (nenhum dado inventado nem perdido)', !usefulTimes.some((u) => u >= tickEv.t && u < up.t), `${usefulTimes.filter((u) => u >= tickEv.t && u < up.t).length} respostas úteis`);
    const after = usefulTimes.filter((u) => u >= up.t).sort((a, b) => a - b)[0];
    check('depois que o banco volta, a leitura nova aparece sozinha', after !== undefined, after !== undefined ? `1º visitante viu em ${fmt(after - up.t, 1)} s` : 'nunca');
    const stDown = result.events;
    console.log('  eventos:', stDown.map((e) => `${e.name} em ${fmt(e.t, 0)} s`).join(' | '));
  }

  if (SCENARIO === 'ab') {
    const { result } = await simulate({ label: arg('label', 'depois-ab'), visitors: 2000, arrival: 10, steady: 120, ttl: '15000', cities, events: [{ name: 'leitura nova', kind: 'tick', at: 60 }] });
    check('A/B: nenhum 200 redundante nas atualizações', result.poll.redundant200 === 0, `${result.poll.redundant200} redundantes; ${result.poll.s304} × 304; ${result.poll.useful200} úteis`);
  }
  killTree(mock);
}

let failed = false;
try { await main(); } catch (e) { failed = true; console.error('ERRO NO TESTE:', e); } finally { killAll(); }
const bad = checks.filter((c) => !c.ok);
console.log(`\nResumo (${SCENARIO}): ${checks.length - bad.length}/${checks.length} verificações passaram.`);
if (bad.length) bad.forEach((b) => console.log(`  ✘ ${b.name} ${b.detail}`));
fs.mkdirSync(path.join(root, 'tests/mock/results'), { recursive: true });
fs.writeFileSync(path.join(root, 'tests/mock/results', `phase3-checks-${SCENARIO}.json`), JSON.stringify(checks, null, 2));
process.exit(failed || bad.length ? 1 : 0);
