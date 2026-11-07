import http from 'node:http';
import { AddressInfo } from 'node:net';
import { RainGridService, gridAxes, reduceToBlocks, STALE_AFTER_MS, EXPIRE_AFTER_MS } from '../services/rain-grid.service.js';
import { RainRadarService, coverageTiles, parseFrameList } from '../services/rain-radar.service.js';
import { sendRainTile } from '../services/rain-http.js';
import { sendJson } from '../services/http-respond.js';
import { CF_CACHEABLE_PATHS } from '../services/cache-policy.js';
import { classifyRoute } from '../services/ratelimit.service.js';
import { OPEN_METEO_SHARED } from '../collectors/weather.collector.js';

/**
 * Testes da camada de chuva (grade de previsão + radar). Nada aqui chama a internet: o fetch é simulado.
 * Rodar: npm run test:rain  (em river-updater)
 */
let passed = 0, failed = 0;
function check(cond: boolean, name: string, extra = '') {
  if (cond) { console.log(`  [PASS] ${name}`); passed++; } else { console.error(`  [FAIL] ${name} ${extra}`); failed++; }
}
const realFetch = globalThis.fetch;
const png = (n = 1) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n * 16, n)]);

function omResponse(nPoints: number, startIso: string, hours = 120, mm = 0.5) {
  const t0 = new Date(`${startIso}:00-03:00`).getTime();
  const time = Array.from({ length: hours }, (_, i) => new Date(t0 + i * 3600_000 - 3 * 3600_000).toISOString().slice(0, 13) + ':00');
  // horas locais de Brasília: reconstrói o texto "YYYY-MM-DDTHH:00" em UTC-3
  const local = Array.from({ length: hours }, (_, i) => new Date(t0 + i * 3600_000 - 3 * 3600_000).toISOString().slice(0, 16));
  return Array.from({ length: nPoints }, () => ({ hourly: { time: local, precipitation: Array.from({ length: hours }, () => mm) } }));
}

async function main() {
  console.log('\n=== TESTES: CHUVA NA BACIA (grade de previsão + radar) ===\n');

  console.log('1. Desligado por padrão');
  delete process.env.RAIN_GRID_ENABLED; delete process.env.RAIN_RADAR_ENABLED;
  check(RainGridService.getBody().status === 503, 'grade sem RAIN_GRID_ENABLED → 503');
  check(RainRadarService.getList().status === 503 && RainRadarService.getTile({ f: '1', z: '6', x: '1', y: '1' }).status === 503, 'radar sem RAIN_RADAR_ENABLED → 503 (lista e bloco)');
  let calls = 0;
  globalThis.fetch = (async () => { calls++; throw new Error('não deveria chamar'); }) as any;
  await RainGridService.refresh(); await RainRadarService.refresh();
  check(calls === 0, 'desligados: nenhuma chamada externa');

  console.log('\n2. Grade: pontos e blocos de 3 h');
  const { lons, lats } = gridAxes();
  check(lons.length * lats.length === 108, 'a grade tem 108 pontos', `${lons.length}x${lats.length}`);
  const hours = Array.from({ length: 12 }, (_, i) => `2026-11-07T${String(i + 6).padStart(2, '0')}:00`);
  const ser = [Array.from({ length: 12 }, () => 1), Array.from({ length: 12 }, (_, i) => (i === 0 ? 2.5 : 0))];
  const blocks = reduceToBlocks(hours, ser, new Date('2026-11-07T06:00:00-03:00').getTime());
  check(blocks.length === 4 && blocks[0].start === '2026-11-07T06:00:00-03:00', 'blocos alinhados em 06/09/12/15 de Brasília', JSON.stringify(blocks.map((b) => b.start)));
  check(blocks[0].mm10[0] === 30 && blocks[0].mm10[1] === 25, 'soma de 3 h em décimos de mm (3,0 e 2,5)', JSON.stringify(blocks[0].mm10));
  const later = reduceToBlocks(hours, ser, new Date('2026-11-07T12:00:00-03:00').getTime());
  check(later[0].start === '2026-11-07T12:00:00-03:00', 'bloco já terminado não entra', later[0]?.start);

  console.log('\n3. Grade: coleta simulada, cópia válida e validade');
  process.env.RAIN_GRID_ENABLED = 'true';
  check(RainGridService.getBody().status === 503, 'ligada, sem coleta → 503 (sem-dado)');
  let urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    const n = new URL(String(url)).searchParams.get('latitude')!.split(',').length;
    return { ok: true, status: 200, json: async () => omResponse(n, new Date(Date.now() - (Date.now() % (3 * 3600_000)) + 3600_000 * 0).toISOString().slice(0, 13)) } as any;
  }) as any;
  await RainGridService.refresh();
  const ok1 = RainGridService.getBody();
  check(ok1.status === 200 && ok1.body.kind === 'previsao-de-modelo' && ok1.body.source === 'Open-Meteo', 'grade publicada, marcada como previsão de modelo');
  check(urls.length === 11 && urls.every((u) => new URL(u).searchParams.get('latitude')!.split(',').length <= 10), 'consulta em 11 lotes de até 10 pontos', `${urls.length}`);
  check(ok1.body.lons.length === 12 && ok1.body.lats.length === 9 && ok1.body.blocks.every((b: any) => b.mm10.length === 108), 'cada bloco tem 108 valores');
  const sameObj = RainGridService.getBody().body === ok1.body;
  check(sameObj, 'mesmo objeto em cache entre leituras (o ETag não muda sem dado novo)');
  // falha: mantém a última cópia
  globalThis.fetch = (async () => ({ ok: false, status: 500, text: async () => 'erro', headers: { get: () => null } })) as any;
  OPEN_METEO_SHARED.cooldown.until = 0;
  const okBefore = RainGridService.getBody().body;
  // evita esperar o backoff real do teste: reduz as esperas
  (OPEN_METEO_SHARED as any).backoffMs[0] = 1; (OPEN_METEO_SHARED as any).backoffMs[1] = 1;
  await RainGridService.refresh();
  check(RainGridService.getBody().status === 200 && RainGridService.getBody().body === okBefore, 'falha da fonte: continua entregando a última cópia válida');
  OPEN_METEO_SHARED.cooldown.until = 0;
  const now = Date.now();
  check(RainGridService.getBody(now + STALE_AFTER_MS + 60_000).body.stale === true, 'passou do prazo: entrega marcada como desatualizada');
  check(RainGridService.getBody(now + EXPIRE_AFTER_MS + 60_000).status === 503, 'expirada: indisponível (sem dado antigo demais)');
  // lote falho: grade incompleta NÃO é publicada
  RainGridService._setForTest(null);
  let n = 0;
  globalThis.fetch = (async (url: string) => {
    n++;
    if (n === 3) return { ok: false, status: 400, text: async () => 'bad', headers: { get: () => null } } as any;
    const k = new URL(String(url)).searchParams.get('latitude')!.split(',').length;
    return { ok: true, status: 200, json: async () => omResponse(k, new Date(Date.now() - (Date.now() % (3 * 3600_000))).toISOString().slice(0, 13)) } as any;
  }) as any;
  await RainGridService.refresh();
  check(RainGridService.getBody().status === 503, 'grade com lote falho não é publicada (buraco viraria "sem chuva")');

  console.log('\n4. Limite diário da Open-Meteo bloqueia novas chamadas');
  RainGridService._setForTest(null);
  OPEN_METEO_SHARED.blockUntilNextUtcMidnight();
  calls = 0;
  globalThis.fetch = (async () => { calls++; return { ok: true, status: 200, json: async () => [] } as any; }) as any;
  await RainGridService.refresh();
  check(calls === 0 && OPEN_METEO_SHARED.isDailyLimitBlocked(), 'com o limite diário excedido, não chama a fonte');

  console.log('\n5. Radar: lista de quadros');
  check(parseFrameList({ host: 'https://tilecache.rainviewer.com', radar: { past: [{ time: 1700000000, path: '/v2/radar/abc123' }, { time: 1700000600, path: '/v2/radar/def456' }] } })?.frames.length === 2, 'lista válida');
  check(parseFrameList({ host: 'http://evil.example', radar: { past: [{ time: 1, path: '/v2/radar/a' }] } }) === null, 'host que não é https é recusado');
  check(parseFrameList({ host: 'https://x.com', radar: { past: [{ time: 1, path: '/../../etc/passwd' }, { time: 'a', path: '/v2/radar/a' }] } }) === null, 'caminhos/horários inválidos são descartados');
  const tilesList = coverageTiles();
  check(tilesList.length > 0 && tilesList.every((t) => t.z === 6 || t.z === 7), `blocos que cobrem a bacia (${tilesList.length}) só nos zooms 6 e 7`);
  // Lajeado (-29.47, -51.96) precisa estar coberto em z7
  const lajX = Math.floor(((-51.96 + 180) / 360) * 128), lajY = Math.floor(((1 - Math.asinh(Math.tan((-29.47 * Math.PI) / 180)) / Math.PI) / 2) * 128);
  check(tilesList.some((t) => t.z === 7 && t.x === lajX && t.y === lajY), 'o bloco de Lajeado está na cobertura');

  console.log('\n6. Radar: coleta simulada (só quadros completos) e validação rigorosa');
  process.env.RAIN_RADAR_ENABLED = 'true';
  let reqs: string[] = [];
  const fl = { host: 'https://tilecache.rainviewer.com', radar: { past: [{ time: 1700000000, path: '/v2/radar/aaa111' }, { time: 1700000600, path: '/v2/radar/bbb222' }], nowcast: [] } };
  globalThis.fetch = (async (url: string) => {
    reqs.push(String(url));
    if (String(url).includes('weather-maps.json')) return { ok: true, status: 200, json: async () => fl } as any;
    // o quadro bbb222 perde um bloco: não pode ser publicado
    if (String(url).includes('/bbb222/') && String(url).includes('/7/')) return { ok: false, status: 404 } as any;
    return { ok: true, status: 200, arrayBuffer: async () => Uint8Array.from(png(1)).buffer } as any;
  }) as any;
  await RainRadarService.refresh();
  const list = RainRadarService.getList();
  check(list.status === 200 && list.body.frames.length === 1 && list.body.frames[0].time === 1700000000, 'quadro com bloco faltando fica de fora; o completo é publicado', JSON.stringify(list.body.frames));
  check(list.body.kind === 'chuva-observada-radar' && !JSON.stringify(list.body).includes('rainviewer.com/v2'), 'identificada como chuva observada e sem expor o endereço do RainViewer');
  check(list.body.frames[0].tile.startsWith('/api/rain-radar-tile?f=1700000000&z={z}&x={x}&y={y}'), 'o site recebe o endereço do NOSSO bloco');
  const tt = coverageTiles().find((t) => t.z === 6)!;
  check(RainRadarService.getTile({ f: '1700000000', z: String(tt.z), x: String(tt.x), y: String(tt.y) }).status === 200, 'bloco válido → 200');
  const bad = [
    [{ f: 'abc', z: '6', x: '1', y: '1' }, 400], [{ f: '1700000000', z: '6', x: '-1', y: '1' }, 400], [{ f: '1700000000', z: '6', x: '1.5', y: '1' }, 400],
    [{ f: null, z: '6', x: '1', y: '1' }, 400], [{ f: '1700000000', z: '6', x: '1; DROP', y: '1' }, 400],
    [{ f: '999', z: String(tt.z), x: String(tt.x), y: String(tt.y) }, 404], [{ f: '1700000000', z: '5', x: '1', y: '1' }, 404],
    [{ f: '1700000000', z: '6', x: '9999', y: '9999' }, 404], [{ f: '1700000600', z: String(tt.z), x: String(tt.x), y: String(tt.y) }, 404]
  ] as const;
  for (const [q, st] of bad) check(RainRadarService.getTile(q as any).status === st, `bloco inválido ${JSON.stringify(q)} → ${st}`);
  const reqsAfter = reqs.length;
  await RainRadarService.refresh();
  check(reqs.length - reqsAfter <= 1 + coverageTiles().length, 'segunda rodada só busca o que falta (quadro novo / blocos faltantes)', `${reqs.length - reqsAfter}`);
  globalThis.fetch = (async () => { throw new Error('fonte fora do ar'); }) as any;
  await RainRadarService.refresh();
  check(RainRadarService.getList().status === 200, 'fonte fora do ar: mantém a última cópia válida');
  check(RainRadarService.getList(Date.now() + 4 * 3600_000).status === 503, 'expirado: indisponível');

  console.log('\n7. HTTP: ETag, 304, cache e cabeçalhos');
  const forecastBody = { ...(RainGridService.getBody().body ?? {}) };
  RainGridService._setForTest({ generatedAt: 'x', updatedAt: 'x', source: 'Open-Meteo', kind: 'previsao-de-modelo', attribution: 'a', blockHours: 3, lons: [1], lats: [1], blocks: [{ start: '2026-11-07T12:00:00-03:00', mm10: [1] }] });
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://x');
    if (u.pathname === '/api/rain-forecast') { const r = RainGridService.getBody(); void sendJson(req, res, r.body, r.status === 200 ? 'public, max-age=30, stale-if-error=21600' : 'no-store', r.status); return; }
    if (u.pathname === '/api/rain-radar-tile') { const p = u.searchParams; sendRainTile(req, res, { f: p.get('f'), z: p.get('z'), x: p.get('x'), y: p.get('y') }); return; }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = realFetch;
  const f1 = await fetch(`${base}/api/rain-forecast`);
  const etag = f1.headers.get('etag') || '';
  check(f1.status === 200 && !!etag && /public, max-age=\d+, stale-if-error=21600/.test(f1.headers.get('cache-control') || ''), 'previsão: 200 com ETag e Cache-Control público com stale-if-error');
  const f2 = await fetch(`${base}/api/rain-forecast`, { headers: { 'If-None-Match': etag } });
  check(f2.status === 304, 'previsão: If-None-Match → 304 sem corpo');
  const f3 = await fetch(`${base}/api/rain-forecast`, { headers: { Authorization: 'Bearer x' } });
  check((f3.headers.get('cache-control') || '').includes('no-store'), 'com Authorization nunca é guardada em cache compartilhado');
  const tq = `${base}/api/rain-radar-tile?f=1700000000&z=${tt.z}&x=${tt.x}&y=${tt.y}`;
  const t1 = await fetch(tq);
  const tetag = t1.headers.get('etag') || '';
  const buf = Buffer.from(await t1.arrayBuffer());
  check(t1.status === 200 && t1.headers.get('content-type') === 'image/png' && buf.subarray(1, 4).toString() === 'PNG' && !!tetag, 'bloco: 200, image/png, ETag');
  check((await fetch(tq, { headers: { 'If-None-Match': tetag } })).status === 304, 'bloco: If-None-Match → 304');
  check((await fetch(`${base}/api/rain-radar-tile?f=1700000000&z=6&x=1&y=1`)).status === 404, 'bloco fora da cobertura → 404');
  const err = await fetch(`${base}/api/rain-radar-tile?f=zzz&z=6&x=1&y=1`);
  check(err.status === 400 && err.headers.get('cache-control') === 'no-store', 'parâmetro inválido → 400 e nunca guardado em cache');
  server.close();

  console.log('\n8. Cloudflare e limite de acesso');
  for (const p of ['/api/rain-forecast', '/api/rain-radar', '/api/rain-radar-tile']) {
    check(CF_CACHEABLE_PATHS.includes(p), `${p} está na lista do cache público`);
    check(classifyRoute('GET', p) === 'public-cached', `${p} é classificada como leitura pública em cache`);
    check(classifyRoute('POST', p) === 'default', `${p} por POST cai no limite padrão`);
  }

  console.log('\n9. Controles do Open-Meteo reaproveitados');
  check(typeof OPEN_METEO_SHARED.waitForCooldown === 'function' && typeof OPEN_METEO_SHARED.isDailyLimitBlocked === 'function' && OPEN_METEO_SHARED.maxAttempts >= 2, 'a grade usa a pausa em 429, o bloqueio diário e as tentativas do coletor de clima');
  void forecastBody;

  globalThis.fetch = realFetch;
  console.log(`\n=== RESULTADO: ${passed} passaram | ${failed} falharam ===\n`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
