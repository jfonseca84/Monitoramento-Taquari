// /api/flood-events e vazão com a ANA lenta, fora do ar e recuperando, com cache frio e aquecido.
// Servidor real (index.ts) + Supabase falso (escrita persistente) + ANA falsa. npx tsx tests/mock/floods.test.ts
import http from 'node:http';

const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;

// ---------------------------------------------------------------- ANA falsa
const ana = { mode: 'ok' as 'ok' | '500' | '429' | 'slow', delayMs: 4000, hits: 0 };
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url || '/', 'http://x');
  if (!u.pathname.endsWith('/ServiceANA.asmx/DadosHidrometeorologicos')) { res.writeHead(404); return res.end(); }
  ana.hits++;
  if (ana.mode === 'slow') await sleep(ana.delayMs);
  if (ana.mode === '500') { res.writeHead(500); return res.end('erro'); }
  if (ana.mode === '429') { res.writeHead(429, { 'retry-after': '1' }); return res.end('limite'); }
  const now = Date.now();
  const rows: string[] = [];
  for (let t = now; t >= now - 6 * 86400_000; t -= 30 * MIN) {   // a ANA devolve a leitura MAIS NOVA primeiro
    const dt = new Date(t - 3 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    rows.push(`<DadosHidrometereologicos><DataHora>${dt}</DataHora><Nivel>1850.00</Nivel><Vazao>2500.00</Vazao><Chuva>0.60</Chuva></DadosHidrometereologicos>`);
  }
  res.writeHead(200, { 'content-type': 'text/xml' }); res.end(`<DocumentElement>${rows.join('')}</DocumentElement>`);
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
const ANA = `http://127.0.0.1:${(srv.address() as any).port}`;

process.env.MOCK_PERSIST = '1';
// @ts-ignore
const lib = await import('./lib.mjs');
const mock = await lib.startMock();
const MOCK = lib.MOCK_URL;
const dbGet = async (t: string) => (await fetch(`${MOCK}/__db?table=${t}`)).json();
const rest = (method: string, table: string, filter: string, body: any) => fetch(`${MOCK}/rest/v1/${table}${filter ? `?${filter}` : ''}`, { method, headers: { apikey: 'service-key-test', 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(body) });

const cities: any[] = await dbGet('cities');
const LAJ = cities.find((c) => c.slug === 'lajeado');
const STL = (await dbGet('stations')).find((s: any) => s.city_id === LAJ.id);
await rest('PATCH', 'cities', `id=eq.${LAJ.id}`, { estacao_ana: '86879300', flood_level: 18 });
// Uma cheia real no histórico: 10 h acima da cota (18 m), começando há 4 dias
const t0 = Math.floor((Date.now() - 4 * 86400_000) / (5 * MIN)) * 5 * MIN;
const ev: any[] = [];
for (let k = 0; k < 120; k++) ev.push({ station_id: STL.id, city_id: LAJ.id, level: 19 + Math.sin(k / 20) * 1.5, recorded_at: new Date(t0 + k * 5 * MIN).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 });
await rest('POST', 'river_levels', '', ev);
// Estrela: cheia EM CURSO (usada no cenário A1: pico novo no banco com a ANA fora do ar)
const EST = cities.find((c) => c.slug === 'estrela');
const STE = (await dbGet('stations')).find((s: any) => s.city_id === EST.id);
await rest('PATCH', 'cities', `id=eq.${EST.id}`, { estacao_ana: '86879300', flood_level: 18 });
const now0 = Math.floor(Date.now() / (5 * MIN)) * 5 * MIN;
const ongoing: any[] = [];
for (let k = 0; k < 60; k++) ongoing.push({ station_id: STE.id, city_id: EST.id, level: 19.0, recorded_at: new Date(now0 - (59 - k) * 5 * MIN).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'subindo', rate_of_change: 0 });
await rest('POST', 'river_levels', '', ongoing);

const startW = (extra: any = {}) => lib.startWorker({
  ANA_BASE_URL: ANA, ANA_TIMEOUT_MS: '600', ANA_BACKOFF_BASE_MS: '300', FLOOD_ENRICH_WAIT_MS: '1500', FLOOD_PARTIAL_TTL_MS: '1200', FLOOD_EVENTS_TTL_MS: '3000', RIVER_FLOW_TTL_MS: '3000', CACHE_RETRY_AFTER_FAIL_MS: '1000', ...extra
});
const get = (port: number, p: string) => new Promise<{ status: number; cc: string; body: string; ms: number }>((res) => {
  const t = Date.now();
  const r = http.request({ host: '127.0.0.1', port, path: p, headers: { 'accept-encoding': 'identity', 'x-forwarded-for': '198.51.100.9, 46.151.194.130', 'x-real-ip': '198.51.100.9' } }, (x) => {
    const c: Buffer[] = []; x.on('data', (d) => c.push(d)); x.on('end', () => res({ status: x.statusCode || 0, cc: String(x.headers['cache-control'] || ''), body: Buffer.concat(c).toString(), ms: Date.now() - t }));
  });
  r.on('error', () => res({ status: 0, cc: '', body: '', ms: Date.now() - t })); r.end();
});
const events = (r: { body: string }): any[] => { try { const j = JSON.parse(r.body); return Array.isArray(j) ? j : []; } catch { return []; } };
const FE = `/api/flood-events?cityId=${LAJ.id}`;

try {
  console.log('\n=== 12/18. Cache FRIO + ANA lenta (resposta demora mais que o tempo máximo de espera)');
  ana.mode = 'slow'; ana.delayMs = 1200; ana.hits = 0;
  let w = await startW({ ANA_TIMEOUT_MS: '8000' });
  let r = await get(w.port, FE);
  let evs = events(r);
  check('responde 200 dentro do tempo máximo de espera (não fica preso à ANA)', r.status === 200 && r.ms < 4000, `${r.status} em ${r.ms} ms`);
  check('entrega o essencial vindo do banco: episódio com início, pico, fim e nível', evs.length >= 1 && evs[0].startAt && evs[0].peakAt && typeof evs[0].peakLevel === 'number' && typeof evs[0].avgLevel === 'number', JSON.stringify(evs[0] && { s: evs[0].startAt, p: evs[0].peakLevel }));
  check('o enriquecimento incompleto é declarado como PARCIAL (nunca como completo)', evs.every((e) => e.enrichment === 'parcial') && evs.every((e) => e.accumulatedRainMm === undefined && e.avgFlowM3s === undefined));
  check('resposta parcial: Cache-Control curto (30 s), não os 120 s da completa', /max-age=30(,|$)/.test(r.cc), r.cc);
  console.log('     aguardando a ANA lenta terminar em segundo plano…');
  await sleep(8000);
  r = await get(w.port, FE); evs = events(r);
  check('quando a ANA termina em segundo plano, o resultado COMPLETO passa a ser servido do cache (chuva e vazão medidas)', evs.length >= 1 && evs.every((e) => e.enrichment === 'completo') && typeof evs[0].accumulatedRainMm === 'number' && typeof evs[0].avgFlowM3s === 'number', JSON.stringify(evs[0] && { c: evs[0].enrichment, chuva: evs[0].accumulatedRainMm, vazao: evs[0].avgFlowM3s }));
  check('e passa a valer o prazo normal (frescor HTTP 30 s)', /max-age=30(,|$)/.test(r.cc), r.cc);
  w.stop();

  console.log('\n=== 12/18. Cache FRIO + ANA com erro 500 / 429');
  for (const mode of ['500', '429'] as const) {
    ana.mode = mode; ana.hits = 0;
    w = await startW();
    r = await get(w.port, FE); evs = events(r);
    check(`ANA ${mode}: responde 200 rápido com o essencial e marcado parcial`, r.status === 200 && r.ms < 4000 && evs.length >= 1 && evs.every((e) => e.enrichment === 'parcial'), `${r.status} ${r.ms} ms`);
    check(`ANA ${mode}: nenhuma chuva ou vazão inventada, nenhum zero`, evs.every((e) => e.accumulatedRainMm === undefined && e.avgFlowM3s === undefined && e.volumeDischargedBillionM3 === undefined));
    w.stop();
  }

  console.log('\n=== 19. Recuperação: a ANA volta e o resultado fica completo sozinho');
  ana.mode = '500';
  w = await startW();
  r = await get(w.port, FE);
  check('com a ANA fora: parcial', events(r).every((e) => e.enrichment === 'parcial'));
  ana.mode = 'ok';
  await sleep(1800);   // vence os 1,2 s do resultado parcial e o recuo do disjuntor
  await get(w.port, FE);   // serve o parcial velho na hora e renova em segundo plano (atualização sem espera)
  await sleep(1000);
  r = await get(w.port, FE); evs = events(r);
  check('depois da espera do parcial e com a ANA de volta, a consulta seguinte entrega o COMPLETO', evs.length >= 1 && evs.every((e) => e.enrichment === 'completo') && typeof evs[0].accumulatedRainMm === 'number', evs[0] && evs[0].enrichment);
  console.log('\n=== 14/18. Preservação: com o completo em cache, uma falha da ANA não o substitui por parcial');
  await sleep(3200);   // vence os 3 s do completo
  ana.mode = '500';
  await get(w.port, FE);   // dispara a renovação (que vai falhar) em segundo plano
  await sleep(1500);
  r = await get(w.port, FE); evs = events(r);
  check('a chuva e a vazão medidas anteriormente continuam sendo entregues (mesmo evento) e o resultado é declarado PARCIAL, com o horário em que foram calculadas', evs.length >= 1 && evs.every((e) => e.enrichment === 'parcial') && typeof evs[0].accumulatedRainMm === 'number' && typeof evs[0].avgFlowM3s === 'number' && !!evs[0].enrichedAt, evs[0] && JSON.stringify({ e: evs[0].enrichment, c: evs[0].accumulatedRainMm, t: evs[0].enrichedAt }));
  check('sem consultas travadas: respondeu rápido', r.ms < 2000, `${r.ms} ms`);
  w.stop();

  console.log('\n=== 18. Vazão: ANA normal, depois falha — a última leitura válida é preservada');
  ana.mode = 'ok';
  w = await startW();
  const f1 = await get(w.port, '/api/river-flow');
  const flow1 = JSON.parse(f1.body);
  check('vazão com a ANA normal: Lajeado com vazão numérica e horário real da leitura', f1.status === 200 && flow1.length >= 1 && typeof flow1[0].vazaoM3s === 'number' && flow1[0].vazaoM3s > 0 && !!flow1[0].recordedAt, JSON.stringify(flow1[0] && { v: flow1[0].vazaoM3s, t: flow1[0].recordedAt }));
  check('cache compartilhado só com dado válido (30 s, menor que a batida de 60 s)', /max-age=30(,|$)/.test(f1.cc), f1.cc);
  ana.mode = '500';
  await sleep(3300);   // vence o TTL
  await get(w.port, '/api/river-flow');   // dispara a renovação (que vai falhar) em segundo plano
  await sleep(1500);
  const f2 = await get(w.port, '/api/river-flow');
  const flow2 = JSON.parse(f2.body);
  check('ANA fora e cache vencido: a última leitura válida continua (NÃO vira null nem zero)', flow2.length >= 1 && typeof flow2[0].vazaoM3s === 'number' && flow2[0].vazaoM3s === flow1[0].vazaoM3s && flow2[0].recordedAt === flow1[0].recordedAt, JSON.stringify(flow2[0] && { v: flow2[0].vazaoM3s }));
  w.stop();

  console.log('\n=== 12. Vazão com cache FRIO e ANA fora do ar');
  ana.mode = '500';
  w = await startW();
  const f3 = await get(w.port, '/api/river-flow');
  const flow3 = (() => { try { return JSON.parse(f3.body); } catch { return null; } })();
  check('resposta rápida, lista sem nenhuma vazão inventada (vazia = sem dado, não zero)', f3.status === 200 && f3.ms < 6000 && Array.isArray(flow3) && flow3.every((x: any) => x.vazaoM3s === null || x.vazaoM3s === undefined) && !flow3.some((x: any) => x.vazaoM3s === 0), `${f3.status} ${f3.ms} ms ${f3.body.slice(0, 60)}`);
  check('resposta provisória NÃO é guardada pela Cloudflare (no-store)', /no-store/.test(f3.cc), f3.cc);
  ana.mode = 'ok';
  await sleep(1800);
  await get(w.port, '/api/river-flow');
  await sleep(1500);
  const f4 = await get(w.port, '/api/river-flow');
  const flow4 = (() => { try { return JSON.parse(f4.body); } catch { return []; } })();
  check('com a ANA de volta, a próxima consulta já traz a vazão válida', Array.isArray(flow4) && flow4.length >= 1 && typeof flow4[0].vazaoM3s === 'number', f4.body.slice(0, 80));

  console.log('\n=== 18. Histórico de vazão com o banco fora do ar: provisório não vira dado válido');
  await fetch(`${MOCK}/__fail?on=1`);
  const h1 = await get(w.port, `/api/river-flow-history?cityId=${LAJ.id}`);
  check('banco fora (cache frio): resposta vazia SEM cache compartilhado (no-store)', h1.status === 200 && h1.body === '[]' && /no-store/.test(h1.cc), `${h1.status} ${h1.cc}`);
  await fetch(`${MOCK}/__fail?on=0`);
  w.stop();

  console.log('\n=== A1. Cheia EM CURSO: pico novo (21,50 m) no banco, ANA fora do ar, enriquecimento anterior calculado com pico de 19,00 m');
  ana.mode = 'ok';
  w = await startW();
  const FE2 = `/api/flood-events?cityId=${EST.id}`;
  r = await get(w.port, FE2); evs = events(r);
  const before = evs[0];
  check('antes: resultado COMPLETO com pico de 19,00 m e chuva/vazão medidas', evs.length === 1 && before.enrichment === 'completo' && Math.abs(before.peakLevel - 19) < 0.001 && typeof before.accumulatedRainMm === 'number' && !!before.enrichedAt, JSON.stringify({ e: before.enrichment, pico: before.peakLevel, chuva: before.accumulatedRainMm }));
  const more: any[] = [];
  for (let k = 1; k <= 4; k++) more.push({ station_id: STE.id, city_id: EST.id, level: 21.5, recorded_at: new Date(now0 + k * 60_000).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'subindo', rate_of_change: 0 });
  await rest('POST', 'river_levels', '', more);
  ana.mode = '500';
  await sleep(3300);                 // vence os 3 s do completo
  await get(w.port, FE2);            // dispara a renovação (a ANA vai falhar)
  await sleep(1800);
  r = await get(w.port, FE2); evs = events(r);
  const after = evs[0];
  check('o pico entregue é o do BANCO (21,50 m), nunca o antigo (19,00 m)', evs.length === 1 && Math.abs(after.peakLevel - 21.5) < 0.001, `pico=${after && after.peakLevel}`);
  check('o evento continua marcado como PARCIAL (a ANA falhou)', after.enrichment === 'parcial');
  check('a chuva e a vazão anteriores são reaproveitadas só porque são do MESMO evento (mesmo início), com o horário em que foram calculadas', after.startAt === before.startAt && after.accumulatedRainMm === before.accumulatedRainMm && after.avgFlowM3s === before.avgFlowM3s && after.enrichedAt === before.enrichedAt, JSON.stringify({ chuva: after.accumulatedRainMm, enrichedAt: after.enrichedAt }));
  check('o fim/duração acompanham o banco (última leitura nova)', Date.parse(after.endAt) >= now0 + 4 * 60_000 - 1000, after.endAt);
  console.log('\n=== A1b. Um evento NOVO (outro início) não herda o enriquecimento de outro evento');
  const second: any[] = [];
  for (let k = 0; k < 6; k++) second.push({ station_id: STE.id, city_id: EST.id, level: 20.2, recorded_at: new Date(now0 + 400 * 60_000 + k * 5 * 60_000).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'subindo', rate_of_change: 0 });
  await rest('POST', 'river_levels', '', second);       // mais de 6 h sem nenhuma leitura (buraco de coleta): a primeira cheia é encerrada e esta é outra
  await sleep(1300); await get(w.port, FE2); await sleep(1800);
  r = await get(w.port, FE2); evs = events(r);
  const novo = evs.find((e: any) => e.startAt !== before.startAt);
  check('aparece o evento novo, sem chuva/vazão herdadas e marcado parcial', !!novo && novo.enrichment === 'parcial' && novo.accumulatedRainMm === undefined && novo.avgFlowM3s === undefined, JSON.stringify(novo && { s: novo.startAt, c: novo.accumulatedRainMm }));
  check('o evento antigo segue com o enriquecimento dele', evs.some((e: any) => e.startAt === before.startAt && e.accumulatedRainMm === before.accumulatedRainMm));
  ana.mode = 'ok';
  await sleep(1300); await get(w.port, FE2); await sleep(1500);
  r = await get(w.port, FE2); evs = events(r);
  check('com a ANA de volta, todos os eventos ficam COMPLETOS, com o pico do banco', evs.length >= 2 && evs.every((e: any) => e.enrichment === 'completo') && evs.some((e: any) => Math.abs(e.peakLevel - 21.5) < 0.001), JSON.stringify(evs.map((e: any) => e.enrichment)));
  w.stop();
} finally {
  srv.close(); lib.killTree(mock); lib.killAll();
}
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
