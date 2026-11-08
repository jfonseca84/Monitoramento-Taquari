import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { decodeGrib2, sampleBilinear } from '../services/grib2.js';
import { encodePng } from '../services/png-encode.js';
import { FailoverController } from '../services/rain-failover.js';
import { RainGridService } from '../services/rain-grid.service.js';
import { RainRadarService, coverageTiles } from '../services/rain-radar.service.js';
import { renderTile, decodeMergeFrame, MERGE_RAMP, parseListing, fileNameFor } from '../services/rain-merge.provider.js';
import { OPEN_METEO_SHARED } from '../collectors/weather.collector.js';

/**
 * Testes das FONTES ALTERNATIVAS da camada de chuva (ECMWF para a previsão, MERGE/INPE para a chuva observada) e da troca de fonte.
 * Nada aqui chama a internet: o fetch é simulado, e o relógio é controlado. Rodar: npm run test:rain-alt (em river-updater)
 */
let passed = 0, failed = 0;
function check(cond: boolean, name: string, extra = '') {
  if (cond) { console.log(`  [PASS] ${name}`); passed++; } else { console.error(`  [FAIL] ${name} ${extra}`); failed++; }
}
const HERE = path.dirname(fileURLToPath(import.meta.url));
const fx = (n: string) => fs.readFileSync(path.join(HERE, 'fixtures', n));

// ---------- relógio controlado ----------
const realNow = Date.now.bind(Date);
let offset = 0;
Date.now = () => realNow() + offset;
const advance = (ms: number) => { offset += ms; };

// ---------- GRIB2 sintético (campo constante, empacotamento simples com 0 bit: só o valor de referência) ----------
interface GribOpts { category: number; number: number; refMs: number; endMs?: number; ni: number; nj: number; lat1: number; lon1: number; di: number; jPositive: boolean; value: number }
function buildGrib2(o: GribOpts): Buffer {
  const u32 = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; };
    const sm32 = (deg: number) => u32(deg < 0 ? 0x80000000 | Math.round(-deg * 1e6) : Math.round(deg * 1e6));
  const d = new Date(o.refMs);
  // seção 1: oitavos 6-7 centro, 8-9 subcentro, 10 tabela, 11 local, 12 significado, 13-14 ano ...
  const s1b = Buffer.alloc(21); s1b.writeUInt32BE(21, 0); s1b[4] = 1; s1b.writeUInt16BE(98, 5); s1b[9] = 4; s1b[11] = 1; s1b.writeUInt16BE(d.getUTCFullYear(), 12);
  s1b[14] = d.getUTCMonth() + 1; s1b[15] = d.getUTCDate(); s1b[16] = d.getUTCHours(); s1b[17] = d.getUTCMinutes(); s1b[18] = d.getUTCSeconds();
  const s3 = Buffer.alloc(72); s3.writeUInt32BE(72, 0); s3[4] = 3; s3.writeUInt32BE(o.ni * o.nj, 6); s3.writeUInt16BE(0, 12); s3[14] = 6;
  s3.writeUInt32BE(o.ni, 30); s3.writeUInt32BE(o.nj, 34);
  sm32(o.lat1).copy(s3, 46); u32(Math.round(o.lon1 * 1e6)).copy(s3, 50);
  sm32(o.jPositive ? o.lat1 + (o.nj - 1) * o.di : o.lat1 - (o.nj - 1) * o.di).copy(s3, 55); u32(Math.round(((o.lon1 + (o.ni - 1) * o.di) % 360) * 1e6)).copy(s3, 59);
  u32(Math.round(o.di * 1e6)).copy(s3, 63); u32(Math.round(o.di * 1e6)).copy(s3, 67); s3[71] = o.jPositive ? 0x40 : 0;
  let s4: Buffer;
  if (o.endMs !== undefined) {
    const e = new Date(o.endMs);
    s4 = Buffer.alloc(58); s4.writeUInt32BE(58, 0); s4[4] = 4; s4.writeUInt16BE(8, 7); s4[9] = o.category; s4[10] = o.number;
    s4.writeUInt16BE(e.getUTCFullYear(), 34); s4[36] = e.getUTCMonth() + 1; s4[37] = e.getUTCDate(); s4[38] = e.getUTCHours(); s4[39] = e.getUTCMinutes(); s4[40] = e.getUTCSeconds();
  } else {
    s4 = Buffer.alloc(34); s4.writeUInt32BE(34, 0); s4[4] = 4; s4.writeUInt16BE(0, 7); s4[9] = o.category; s4[10] = o.number;
  }
  const s5 = Buffer.alloc(21); s5.writeUInt32BE(21, 0); s5[4] = 5; s5.writeUInt32BE(o.ni * o.nj, 5); s5.writeUInt16BE(0, 9); s5.writeFloatBE(o.value, 11); s5[19] = 0; // 0 bit
  const s6 = Buffer.from([0, 0, 0, 6, 6, 255]);
  const s7 = Buffer.from([0, 0, 0, 5, 7]);
  const body = Buffer.concat([s1b, s3, s4, s5, s6, s7]);
  const head = Buffer.alloc(16); head.write('GRIB', 0, 'latin1'); head[6] = 0; head[7] = 2; head.writeBigUInt64BE(BigInt(16 + body.length + 4), 8);
  return Buffer.concat([head, body, Buffer.from('7777')]);
}

// ---------- respostas simuladas ----------
const resp = (status: number, body: Buffer | string | object = '', headers: Record<string, string> = {}) => {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return {
    ok: status >= 200 && status < 300, status, headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
    text: async () => buf.toString('utf8'), json: async () => JSON.parse(buf.toString('utf8')), arrayBuffer: async () => Uint8Array.from(buf).buffer
  } as any;
};
const pngStub = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

const SIX_H = 6 * 3600_000;
const latestRun = () => Math.floor(Date.now() / SIX_H) * SIX_H - SIX_H; // rodada do ECMWF já publicada
const pad2 = (n: number) => String(n).padStart(2, '0');

interface World {
  omMode: 'ok' | 'down';            // Open-Meteo
  ecmwfMode: 'ok' | 'down' | 'bad-unit' | 'missing-step' | 'bad-grid';
  rvMode: 'ok' | 'down' | 'old-frames';   // RainViewer
  mergeMode: 'ok' | 'down' | 'bad-values' | 'old-files';
  count: { om: number; ecmwf: number; rv: number; merge: number };
  log: string[];
}
const world: World = { omMode: 'ok', ecmwfMode: 'ok', rvMode: 'ok', mergeMode: 'ok', count: { om: 0, ecmwf: 0, rv: 0, merge: 0 }, log: [] };
const resetCounts = () => { world.count = { om: 0, ecmwf: 0, rv: 0, merge: 0 }; };

function omBody(nPoints: number) {
  const base = Math.floor((Date.now() - 3 * 3600_000) / (24 * 3600_000)) * 24 * 3600_000; // meia-noite de hoje em Brasília, lida como UTC
  const hours = 120;
  const local = Array.from({ length: hours }, (_, i) => new Date(base + i * 3600_000).toISOString().slice(0, 16));
  return Array.from({ length: nPoints }, () => ({ hourly: { time: local, precipitation: Array.from({ length: hours }, () => 0.5) } }));
}

// tp acumulado (m) em cada passo: 0,2 mm por hora, com um salto de 2 mm no passo 30
const tpAt = (step: number) => 0.0002 * step + (step >= 30 ? 0.002 : 0);
const EXPECT_BLOCK_MM10 = (step: number) => Math.round((tpAt(step) - tpAt(step - 3)) * 1000 * 10);

function ecmwfGrib(runMs: number, step: number): Buffer {
  const bad = world.ecmwfMode === 'bad-grid';
  return buildGrib2({
    category: 1, number: 193, refMs: runMs, endMs: runMs + step * 3600_000, ni: bad ? 720 : 1440, nj: bad ? 361 : 721, lat1: 90, lon1: 180, di: bad ? 0.5 : 0.25, jPositive: false,
    value: world.ecmwfMode === 'bad-unit' ? tpAt(step) * 1000 + 50 : tpAt(step)
  });
}

const mergeHours = (): number[] => {
  const now = Date.now();
  const newest = Math.floor((now - 4 * 3600_000) / 3600_000) * 3600_000; // atraso típico ~4 h
  const shift = world.mergeMode === 'old-files' ? 30 * 3600_000 : 0;
  return Array.from({ length: 12 }, (_, i) => newest - shift - (11 - i) * 3600_000);
};

function rvList() {
  const nowS = Math.floor(Date.now() / 1000);
  const age = world.rvMode === 'old-frames' ? 3 * 3600 : 0;
  const newest = Math.floor((nowS - age) / 600) * 600;
  return { host: 'https://tilecache.rainviewer.com', radar: { past: Array.from({ length: 12 }, (_, i) => ({ time: newest - (11 - i) * 600, path: `/v2/radar/f${i}` })), nowcast: [] } };
}

globalThis.fetch = (async (url: any, init?: any) => {
  const u = String(url);
  if (u.includes('open-meteo.com')) {
    world.count.om++;
    if (world.omMode === 'down') return resp(503, 'unavailable');
    return resp(200, omBody(new URL(u).searchParams.get('latitude')!.split(',').length));
  }
  if (u.includes('data.ecmwf.int')) {
    world.count.ecmwf++;
    if (world.ecmwfMode === 'down') throw new Error('ECONNRESET');
    const m = u.match(/\/forecasts\/(\d{8})\/(\d{2})z\/ifs\/0p25\/oper\/(\d{8})(\d{2})0000-(\d+)h-oper-fc\.(index|grib2)$/);
    if (!m) return resp(404);
    const runMs = Date.UTC(Number(m[1].slice(0, 4)), Number(m[1].slice(4, 6)) - 1, Number(m[1].slice(6, 8)), Number(m[2]));
    const step = Number(m[5]);
    if (runMs > latestRun()) return resp(404); // rodada ainda não publicada
    if (world.ecmwfMode === 'missing-step' && step === 60) return resp(404);
    const g = ecmwfGrib(runMs, step);
    if (m[6] === 'index') {
      if ((init?.method || 'GET') === 'HEAD') return resp(200);
      return resp(200, `${JSON.stringify({ param: '2t', levtype: 'sfc', step: String(step), _offset: 0, _length: 1000 })}\n${JSON.stringify({ param: 'tp', levtype: 'sfc', step: String(step), _offset: 1000, _length: g.length })}\n`);
    }
    const file = Buffer.concat([Buffer.alloc(1000, 7), g, Buffer.alloc(500, 9)]);
    const rg = String(init?.headers?.Range || '').match(/bytes=(\d+)-(\d+)/);
    return rg ? resp(206, file.subarray(Number(rg[1]), Number(rg[2]) + 1)) : resp(200, file);
  }
  if (u.includes('api.rainviewer.com') || u.includes('tilecache.rainviewer.com')) {
    world.count.rv++;
    if (world.rvMode === 'down') return resp(500, 'down');
    if (u.includes('weather-maps.json')) return resp(200, rvList());
    return resp(200, pngStub);
  }
  if (u.includes('ftp.cptec.inpe.br')) {
    world.count.merge++;
    if (world.mergeMode === 'down') return resp(503);
    const hours = mergeHours();
    if (u.endsWith('/')) {
      const dayKey = u.match(/HOURLY\/(\d{4})\/(\d{2})\/(\d{2})\/$/);
      const names = hours.filter((h) => { const d = new Date(h); return dayKey && d.getUTCFullYear() === Number(dayKey[1]) && d.getUTCMonth() + 1 === Number(dayKey[2]) && d.getUTCDate() === Number(dayKey[3]); }).map((h) => `<a href="${fileNameFor(h)}">${fileNameFor(h)}</a>`);
      return resp(200, `<html>${names.join('\n')}</html>`);
    }
    const f = u.match(/MERGE_CPTEC_(\d{4})(\d{2})(\d{2})(\d{2})\.grib2$/);
    if (!f) return resp(404);
    const t = Date.UTC(Number(f[1]), Number(f[2]) - 1, Number(f[3]), Number(f[4]));
    if (!hours.includes(t)) return resp(404);
    const newest = hours[hours.length - 1];
    const value = world.mergeMode === 'bad-values' && t === newest ? 900 : 2.5;
    return resp(200, buildGrib2({ category: 15, number: 5, refMs: t, ni: 493, nj: 701, lat1: -56.95, lon1: 277.85, di: 0.1, jPositive: true, value }));
  }
  throw new Error(`requisição inesperada: ${u}`);
}) as any;

function resetEnv() {
  for (const k of ['RAIN_GRID_ENABLED', 'RAIN_RADAR_ENABLED', 'RAIN_GRID_ECMWF_ENABLED', 'RAIN_RADAR_MERGE_ENABLED', 'RAIN_GRID_OPENMETEO_ENABLED', 'RAIN_RADAR_RAINVIEWER_ENABLED']) delete process.env[k];
}
function resetState() {
  RainGridService._setForTest(null); RainGridService._resetFailoverForTest();
  RainRadarService._setForTest(null); RainRadarService._resetFailoverForTest();
  world.omMode = 'ok'; world.ecmwfMode = 'ok'; world.rvMode = 'ok'; world.mergeMode = 'ok'; resetCounts();
  OPEN_METEO_SHARED.cooldown.until = 0;
}
// as esperas do coletor da Open-Meteo viram quase nada no teste
const bo = (OPEN_METEO_SHARED as any).backoffMs; for (let i = 0; i < bo.length; i++) bo[i] = 1;

async function decodePngAlpha(png: Buffer): Promise<{ w: number; h: number; px: (x: number, y: number) => number[] }> {
  let p = 8, w = 0, h = 0; const idat: Buffer[] = [];
  while (p < png.length) {
    const len = png.readUInt32BE(p), type = png.subarray(p + 4, p + 8).toString('latin1'), data = png.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); }
    if (type === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  return { w, h, px: (x, y) => Array.from(raw.subarray(y * (w * 4 + 1) + 1 + x * 4, y * (w * 4 + 1) + 1 + x * 4 + 4)) };
}

async function main() {
  console.log('\n=== TESTES: FONTES ALTERNATIVAS DA CHUVA (ECMWF e MERGE) E TROCA DE FONTE ===\n');
  const oracle = JSON.parse(fx('oracle.json').toString());

  console.log('1. Decodificador GRIB2 contra o ecCodes (arquivos reais)');
  {
    const merge = await decodeGrib2(fx('merge_2026110717.grib2'), { select: (m) => m.category === 15 && m.number === 5 });
    check(merge.length === 1 && merge[0].ni === 493 && merge[0].nj === 701, 'MERGE (template 5.3, 2 mensagens no arquivo): só o campo pedido é decodificado', JSON.stringify(merge.map((m) => [m.ni, m.nj])));
    const m0 = merge[0];
    check(oracle.merge.idx.every((i: number, k: number) => m0.values[i] === Math.fround(oracle.merge.val[k])), 'MERGE: 302 valores sorteados idênticos ao ecCodes');
    check(Math.abs(m0.values.reduce((a, b) => a + b, 0) - oracle.merge.sum) < 1, `MERGE: soma do campo confere (${oracle.merge.sum.toFixed(1)})`);
    check(new Date(m0.refTimeMs).toISOString() === '2026-11-07T17:00:00.000Z', 'MERGE: horário do campo = fim do acúmulo (17 UTC)');
    const ecm = await decodeGrib2(fx('ecmwf_tp_step3.grib2'), { select: (m) => m.category === 1 && m.number === 193 });
    const e0 = ecm[0];
    check(ecm.length === 1 && e0.ni === 1440 && e0.nj === 721 && e0.lat1 === 90 && !e0.jPositive, 'ECMWF (template 5.42 CCSDS): grade 1440x721, norte→sul');
    check(oracle.ecmwf.idx.every((i: number, k: number) => e0.values[i] === Math.fround(oracle.ecmwf.val[k])), 'ECMWF: 302 valores sorteados idênticos ao ecCodes');
    check(Math.abs(e0.values.reduce((a, b) => a + b, 0) - oracle.ecmwf.sum) < 0.5, 'ECMWF: soma do campo confere');
    check(new Date(e0.endTimeMs).getTime() - e0.refTimeMs === 3 * 3600_000, 'ECMWF: fim do intervalo = rodada + 3 h');
    const tol = (a: number, b: number) => Math.abs(a - b) < 1e-5;
    check(oracle.merge.points.every((p: any) => tol(sampleBilinear(m0, p.lat, p.lon), p.v)), 'MERGE: interpolação bilinear nos pontos da bacia confere com a referência independente');
    check(oracle.ecmwf.points.every((p: any) => tol(sampleBilinear(e0, p.lat, p.lon), p.v)), 'ECMWF: interpolação com longitude negativa (-52°) confere com a referência independente');
    check(Number.isNaN(sampleBilinear(m0, 40, -52)) && Number.isNaN(sampleBilinear(m0, -29, 10)), 'ponto fora da grade → NaN (nunca um valor inventado)');
    const bad = Buffer.from(fx('merge_2026110717.grib2')); bad[bad.length - 1] = 0;
    let threw = false; try { await decodeGrib2(bad); } catch { threw = true; }
    check(threw, 'arquivo truncado/corrompido → erro (não publica)');
    let threw2 = false; try { await decodeGrib2(fx('merge_2026110717.grib2')); } catch { threw2 = true; }
    check(threw2, 'sem filtro, a 2ª mensagem do MERGE (com valores ausentes) é recusada em vez de decodificada errado');
  }

  console.log('\n2. Codificador PNG');
  {
    const rgba = new Uint8Array(4 * 4 * 4); rgba.set([10, 20, 30, 40], (1 * 4 + 2) * 4);
    const png = encodePng(rgba, 4, 4);
    const d = await decodePngAlpha(png);
    check(png.subarray(1, 4).toString() === 'PNG' && d.w === 4 && d.h === 4 && d.px(2, 1).join() === '10,20,30,40' && d.px(0, 0).join() === '0,0,0,0', 'PNG gerado volta igual ao decodificar');
  }

  console.log('\n3. Controle de troca de fonte (falhas consecutivas, cooldown, recuperação)');
  {
    const c = new FailoverController({ name: 't', failAfter: 2, recoverAfter: 2, probeBaseMs: 1000, probeMaxMs: 4000 });
    const av = { primary: true, alternate: true };
    c.reportPrimary(false, av, 0);
    check(c.effectiveMode(av) === 'primary', 'uma falha isolada NÃO troca de fonte');
    c.reportPrimary(true, av, 10);
    c.reportPrimary(false, av, 20);
    check(c.effectiveMode(av) === 'primary', 'falhas não consecutivas (sucesso no meio) zeram a contagem');
    c.reportPrimary(false, av, 30);
    check(c.effectiveMode(av) === 'alternate', '2 falhas consecutivas → alternativa');
    check(!c.plan(av, 500).runPrimary && c.plan(av, 1030).runPrimary, 'com a alternativa ativa, a principal só é sondada depois do intervalo');
    c.reportPrimary(false, av, 1030);
    check(!c.plan(av, 2500).runPrimary && c.plan(av, 3030).runPrimary, 'sonda que falha dobra o intervalo (1 s → 2 s)');
    c.reportPrimary(false, av, 3030); c.reportPrimary(false, av, 7100); c.reportPrimary(false, av, 11200);
    check(!c.plan(av, 11200 + 3900).runPrimary && c.plan(av, 11200 + 4000).runPrimary, 'o intervalo tem teto (4 s)');
    c.reportPrimary(true, av, 20000);
    check(c.effectiveMode(av) === 'alternate', 'uma sonda boa só NÃO volta para a principal (histerese)');
    c.reportPrimary(false, av, 22000);
    c.reportPrimary(true, av, 30000); c.reportPrimary(true, av, 31000);
    check(c.effectiveMode(av) === 'primary', '2 sondas boas consecutivas → volta para a principal');
    check(c.state(av).switches === 1 && c.state(av).events.length === 2, 'registra 1 troca e os 2 eventos (ida e volta)');
    const d = new FailoverController({ name: 't', failAfter: 1, recoverAfter: 1, probeBaseMs: 1, probeMaxMs: 1 });
    d.reportPrimary(false, { primary: true, alternate: false }, 0); d.reportPrimary(false, { primary: true, alternate: false }, 1);
    check(d.effectiveMode({ primary: true, alternate: false }) === 'primary', 'alternativa desabilitada: nunca troca');
    check(d.effectiveMode({ primary: false, alternate: true }) === 'alternate' && !d.plan({ primary: false, alternate: true }).runPrimary, 'principal desabilitada e alternativa ligada: usa a alternativa direto, sem sondar a principal');
  }

  console.log('\n4. Previsão: Open-Meteo saudável → ECMWF não é tocado');
  resetEnv(); resetState();
  process.env.RAIN_GRID_ENABLED = 'true'; process.env.RAIN_GRID_ECMWF_ENABLED = 'true';
  await RainGridService.refresh(); await RainGridService.refresh(); await RainGridService.refresh();
  {
    const b = RainGridService.getBody();
    check(b.status === 200 && b.body.provider === 'open-meteo' && b.body.fallback === false && b.body.source === 'Open-Meteo', 'fonte principal identificada (open-meteo, fallback=false)');
    check(world.count.ecmwf === 0, 'NENHUMA requisição ao ECMWF com a Open-Meteo saudável (3 rodadas)', `ecmwf=${world.count.ecmwf}`);
    check(b.body.lons.length * b.body.lats.length === 108, 'grade de 108 pontos (formato que o site já consome)');
  }

  console.log('\n5. Previsão: Open-Meteo cai, ECMWF assume, e a volta é controlada');
  world.omMode = 'down'; resetCounts();
  await RainGridService.refresh(); // 1ª falha
  {
    const st = RainGridService.getStats() as any;
    check(st.failover.mode === 'primary' && st.failover.consecutiveFailures === 1, 'após 1 falha continua na principal (sem troca imediata)');
    check(world.count.ecmwf === 0, 'e o ECMWF ainda não foi consultado', `ecmwf=${world.count.ecmwf}`);
    check(RainGridService.getBody().body.provider === 'open-meteo', 'continua entregando a última cópia válida da Open-Meteo');
  }
  const omBefore = world.count.om;
  await RainGridService.refresh(); // 2ª falha → troca
  {
    const st = RainGridService.getStats() as any;
    check(st.failover.mode === 'alternate' && st.failover.switches === 1, '2 falhas consecutivas → troca para o ECMWF');
    const b = RainGridService.getBody();
    check(b.status === 200 && b.body.provider === 'ecmwf' && b.body.fallback === true && b.body.source === 'ECMWF IFS', 'resposta identifica a fonte alternativa (ecmwf, fallback=true)');
    check(/ALTERNATIVA/.test(b.body.attribution) && /Open-Meteo/.test(b.body.attribution) && /ECMWF/.test(b.body.attribution), 'atribuição diz que é alternativa, qual e por quê');
    check(b.body.kind === 'previsao-de-modelo' && b.body.blockHours === 3 && b.body.lons.length * b.body.lats.length === 108, 'mesmo formato: previsão de modelo, blocos de 3 h, 108 pontos');
    const starts = b.body.blocks.map((x: any) => new Date(x.start).getTime());
    check(b.body.blocks.length >= 30 && starts.every((t: number) => (t / 3600_000) % 3 === 0) && starts.every((t: number, i: number) => i === 0 || t - starts[i - 1] === 3 * 3600_000), `blocos contíguos e alinhados a 3 h de Brasília (${b.body.blocks.length})`);
    check(b.body.blocks.every((x: any) => x.mm10.length === 108 && x.mm10.every((v: number) => Number.isInteger(v) && v >= 0)), 'valores em décimos de mm, inteiros e não negativos');
    check(starts[0] + 3 * 3600_000 > Date.now(), 'só blocos que ainda não terminaram');
    const run = new Date(b.body.modelRun).getTime();
    const wantStep = (iso: string) => Math.round((new Date(iso).getTime() + 3 * 3600_000 - run) / 3600_000); // passo (h) que TERMINA o bloco
    const ok = b.body.blocks.every((x: any) => x.mm10.every((v: number) => v === EXPECT_BLOCK_MM10(wantStep(x.start))));
    check(ok, 'conversão m→mm e diferença entre passos acumulados corretas (inclusive o salto de 2 mm no passo 30)');
    check(world.count.om - omBefore > 0 && world.count.om - omBefore <= 40, 'a Open-Meteo ainda foi tentada na rodada de troca (no máximo as tentativas normais)', `om=${world.count.om - omBefore}`);
  }
  // com a alternativa ativa e a mesma rodada: só consultas leves
  resetCounts();
  await RainGridService.refresh();
  check(world.count.ecmwf <= 2, 'rodada igual do ECMWF: no máximo 1-2 HEAD, nada é baixado de novo', `ecmwf=${world.count.ecmwf}`);
  check(world.count.om === 0, 'sonda da Open-Meteo respeita o intervalo (não é consultada a cada rodada)', `om=${world.count.om}`);

  console.log('\n6. Previsão: recuperação da Open-Meteo (histerese)');
  world.omMode = 'ok'; resetCounts();
  advance(3 * 3600_000 + 1000);
  await RainGridService.refresh(); // sonda 1
  check((RainGridService.getStats() as any).failover.mode === 'alternate' && RainGridService.getBody().body.provider === 'ecmwf', '1 sonda boa: ainda na alternativa');
  advance(3 * 3600_000 + 1000);
  await RainGridService.refresh(); // sonda 2
  {
    const b = RainGridService.getBody();
    check((RainGridService.getStats() as any).failover.mode === 'primary' && b.body.provider === 'open-meteo' && b.body.fallback === false, '2 sondas boas: volta para a Open-Meteo e deixa de dizer "alternativa"');
    resetCounts(); advance(3 * 3600_000); await RainGridService.refresh();
    check(world.count.ecmwf === 0, 'de volta à principal: o ECMWF deixa de ser consultado', `ecmwf=${world.count.ecmwf}`);
  }

  console.log('\n7. Previsão: falha simultânea e dados inválidos');
  resetEnv(); resetState();
  process.env.RAIN_GRID_ENABLED = 'true'; process.env.RAIN_GRID_ECMWF_ENABLED = 'true';
  await RainGridService.refresh(); // cópia boa da Open-Meteo
  world.omMode = 'down'; world.ecmwfMode = 'down';
  await RainGridService.refresh(); await RainGridService.refresh(); await RainGridService.refresh();
  {
    const b = RainGridService.getBody();
    check(b.status === 200 && b.body.provider === 'open-meteo', 'ambas fora: continua entregando a última cópia válida (identificada)');
    check(b.body.stale === false || b.body.stale === true, 'cópia marcada com `stale` conforme a idade');
    advance(5 * 3600_000);
    check(RainGridService.getBody().body.stale === true, 'cópia com mais de 4 h é marcada desatualizada');
    advance(8 * 3600_000);
    const e = RainGridService.getBody();
    check(e.status === 503 && e.body.reason === 'expirado', 'passadas 12 h sem nenhuma fonte: 503 "expirado" (nada inventado)');
    resetCounts();
    await RainGridService.refresh();
    check(world.count.om <= 40 && world.count.ecmwf <= 6, 'com tudo fora, o consumo por rodada continua limitado', `om=${world.count.om} ecmwf=${world.count.ecmwf}`);
  }
  for (const mode of ['bad-unit', 'missing-step', 'bad-grid'] as const) {
    resetState(); world.omMode = 'down'; world.ecmwfMode = mode;
    await RainGridService.refresh(); await RainGridService.refresh();
    check(RainGridService.getBody().status === 503, `ECMWF com dado inválido (${mode}): não é publicado`);
  }
  resetState(); world.omMode = 'down'; world.ecmwfMode = 'ok';
  {
    // nenhuma rodada recente: nada publicado
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: any, i: any) => (String(u).includes('data.ecmwf.int') ? resp(404) : (real as any)(u, i))) as any;
    await RainGridService.refresh(); await RainGridService.refresh();
    check(RainGridService.getBody().status === 503, 'ECMWF sem rodada recente: não publica nada');
    globalThis.fetch = real;
  }

  console.log('\n8. Previsão: variáveis de ativação por fornecedor');
  resetEnv(); resetState();
  process.env.RAIN_GRID_ENABLED = 'true'; // ECMWF NÃO habilitado
  world.omMode = 'down';
  await RainGridService.refresh(); await RainGridService.refresh(); await RainGridService.refresh();
  check(world.count.ecmwf === 0 && (RainGridService.getStats() as any).failover.mode === 'primary', 'sem RAIN_GRID_ECMWF_ENABLED a alternativa nunca é usada, mesmo com a principal fora');
  resetEnv(); resetState();
  process.env.RAIN_GRID_ENABLED = 'true'; process.env.RAIN_GRID_ECMWF_ENABLED = 'true'; process.env.RAIN_GRID_OPENMETEO_ENABLED = 'false';
  await RainGridService.refresh();
  {
    const b = RainGridService.getBody();
    check(world.count.om === 0, 'Open-Meteo desabilitada por variável: nenhuma requisição a ela');
    check(b.status === 200 && b.body.provider === 'ecmwf' && b.body.fallback === true, 'só o ECMWF habilitado: serve o ECMWF, sempre identificado como alternativa');
  }
  resetEnv(); resetState();
  check(RainGridService.getBody().status === 503, 'tudo desligado (sem RAIN_GRID_ENABLED) → 503');

  console.log('\n9. Chuva observada: RainViewer saudável → MERGE não é tocado');
  resetEnv(); resetState();
  process.env.RAIN_RADAR_ENABLED = 'true'; process.env.RAIN_RADAR_MERGE_ENABLED = 'true';
  await RainRadarService.refresh(); await RainRadarService.refresh(); await RainRadarService.refresh();
  {
    const l = RainRadarService.getList();
    check(l.status === 200 && l.body.kind === 'chuva-observada-radar' && l.body.provider === 'rainviewer' && l.body.fallback === false && l.body.source === 'RainViewer', 'radar identificado (chuva-observada-radar, fallback=false)');
    check(world.count.merge === 0, 'NENHUMA requisição ao MERGE com o RainViewer saudável (3 rodadas)', `merge=${world.count.merge}`);
    check(l.body.frames[0].tile.startsWith('/api/rain-radar-tile?f=') && !l.body.frames[0].tile.includes('p=merge'), 'endereços dos blocos do radar inalterados');
  }

  console.log('\n10. Chuva observada: RainViewer cai, MERGE assume');
  world.rvMode = 'down'; resetCounts();
  await RainRadarService.refresh(); await RainRadarService.refresh();
  check((RainRadarService.getStats() as any).failover.mode === 'primary' && world.count.merge === 0, '2 falhas (de 3 toleradas): ainda na principal, MERGE intocado');
  await RainRadarService.refresh();
  {
    const st = RainRadarService.getStats() as any;
    check(st.failover.mode === 'alternate', '3 falhas consecutivas → MERGE');
    const l = RainRadarService.getList();
    check(l.status === 200 && l.body.provider === 'merge' && l.body.fallback === true && l.body.kind === 'estimativa-satelite-pluviometros' && l.body.source === 'MERGE/CPTEC-INPE', 'lista identifica ESTIMATIVA por satélite (não radar), alternativa');
    check(/NÃO é radar|não é radar/i.test(l.body.attribution) && /atraso/.test(l.body.attribution) && /RainViewer/.test(l.body.attribution), 'atribuição: não é radar, tem atraso, radar indisponível');
    check(l.body.accumulationHours === 1 && l.body.typicalDelayMinutes === 240 && Array.isArray(l.body.legend) && l.body.legend.length === MERGE_RAMP.length, 'traz acúmulo (1 h), atraso típico e legenda em mm/h');
    check(l.body.frames.length === 12 && l.body.frames.every((f: any) => f.tile.startsWith('/api/rain-radar-tile?p=merge&f=')), '12 quadros, com endereços que dizem p=merge');
    const newest = l.body.frames[l.body.frames.length - 1].time;
    const delayH = (Date.now() / 1000 - newest) / 3600;
    check(delayH >= 3.9 && delayH <= 5.1, `o quadro mais novo tem o atraso esperado (~4 h): ${delayH.toFixed(1)} h`);
    const t0 = coverageTiles()[0];
    const tile = RainRadarService.getTile({ f: String(newest), z: String(t0.z), x: String(t0.x), y: String(t0.y), p: 'merge' });
    check(tile.status === 200 && tile.buf!.subarray(1, 4).toString() === 'PNG', 'bloco da estimativa: PNG válido');
    check(RainRadarService.getTile({ f: String(newest), z: String(t0.z), x: String(t0.x), y: String(t0.y), p: 'x' }).status === 400, 'p desconhecido → 400');
    check(RainRadarService.getTile({ f: String(newest), z: String(t0.z), x: String(t0.x), y: String(t0.y) }).status === 404, 'sem p, o horário do quadro do MERGE não existe no RainViewer → 404 (um bloco nunca é entregue no lugar do outro)');
    check(RainRadarService.getTile({ f: '123', z: String(t0.z), x: String(t0.x), y: String(t0.y), p: 'merge' }).status === 404, 'quadro que não existe → 404');
    const img = await decodePngAlpha(renderTile(await decodeMergeFrame(buildGrib2({ category: 15, number: 5, refMs: Math.floor(Date.now() / 3600_000) * 3600_000, ni: 493, nj: 701, lat1: -56.95, lon1: 277.85, di: 0.1, jPositive: true, value: 2.5 }), Math.floor(Date.now() / 3600_000) * 3600_000), t0.z, t0.x, t0.y));
    const mid = img.px(128, 128);
    check(mid.join() === MERGE_RAMP.find((r) => r.min === 2.5)!.rgba.join(), `2,5 mm/h é desenhado com a cor da rampa (${mid.join(',')})`);
  }
  resetCounts();
  await RainRadarService.refresh();
  check(world.count.merge === 0, 'com o MERGE recém-coletado, a rodada seguinte não o consulta de novo (arquivos saem de hora em hora)', `merge=${world.count.merge}`);
  check(world.count.rv <= 1, 'sonda do RainViewer respeita o intervalo', `rv=${world.count.rv}`);

  console.log('\n11. Chuva observada: recuperação do RainViewer (histerese) e consumo');
  world.rvMode = 'ok'; resetCounts();
  advance(31 * 60_000);
  await RainRadarService.refresh();
  check((RainRadarService.getStats() as any).failover.mode === 'alternate' && RainRadarService.getList().body.provider === 'merge', '1 sonda boa: continua no MERGE');
  advance(31 * 60_000);
  await RainRadarService.refresh();
  {
    const l = RainRadarService.getList();
    check((RainRadarService.getStats() as any).failover.mode === 'primary' && l.body.provider === 'rainviewer' && l.body.fallback === false, '2 sondas boas: volta ao RainViewer e deixa de dizer "estimativa"');
    resetCounts(); advance(11 * 60_000); await RainRadarService.refresh();
    check(world.count.merge === 0, 'de volta à principal: o MERGE deixa de ser consultado', `merge=${world.count.merge}`);
  }

  console.log('\n12. Chuva observada: quadros velhos, falha simultânea e dados inválidos');
  resetEnv(); resetState();
  process.env.RAIN_RADAR_ENABLED = 'true'; process.env.RAIN_RADAR_MERGE_ENABLED = 'true';
  world.rvMode = 'old-frames';
  await RainRadarService.refresh(); await RainRadarService.refresh(); await RainRadarService.refresh();
  check((RainRadarService.getStats() as any).failover.mode === 'alternate' && RainRadarService.getList().body.provider === 'merge', 'RainViewer "no ar" mas com quadros de 3 h atrás = parou de fornecer dados → MERGE');
  resetState(); world.rvMode = 'down'; world.mergeMode = 'down';
  await RainRadarService.refresh(); await RainRadarService.refresh(); await RainRadarService.refresh();
  check(RainRadarService.getList().status === 503, 'ambas fora e sem cópia anterior: 503 (nada inventado)');
  resetState(); world.rvMode = 'ok'; await RainRadarService.refresh();
  world.rvMode = 'down'; world.mergeMode = 'down'; resetCounts();
  await RainRadarService.refresh(); await RainRadarService.refresh(); await RainRadarService.refresh();
  {
    const l = RainRadarService.getList();
    check(l.status === 200 && l.body.provider === 'rainviewer', 'ambas fora com cópia anterior do RainViewer: continua entregando a cópia (identificada)');
    check(world.count.rv <= 10 && world.count.merge <= 8, 'consumo limitado com tudo fora', `rv=${world.count.rv} merge=${world.count.merge}`);
    advance(4 * 3600_000);
    check(RainRadarService.getList().status === 503, 'cópia com mais de 3 h expira (503)');
  }
  for (const mode of ['bad-values', 'old-files'] as const) {
    resetState(); world.rvMode = 'down'; world.mergeMode = mode;
    await RainRadarService.refresh(); await RainRadarService.refresh(); await RainRadarService.refresh();
    check(RainRadarService.getList().status === 503, `MERGE com dado inválido (${mode}): não é publicado`);
  }
  resetState(); world.rvMode = 'ok';
  resetEnv(); process.env.RAIN_RADAR_ENABLED = 'true'; // MERGE não habilitado
  world.rvMode = 'down'; resetCounts();
  await RainRadarService.refresh(); await RainRadarService.refresh(); await RainRadarService.refresh(); await RainRadarService.refresh();
  check(world.count.merge === 0 && (RainRadarService.getStats() as any).failover.mode === 'primary', 'sem RAIN_RADAR_MERGE_ENABLED a alternativa nunca é usada');
  resetEnv(); resetState();
  process.env.RAIN_RADAR_ENABLED = 'true'; process.env.RAIN_RADAR_MERGE_ENABLED = 'true'; process.env.RAIN_RADAR_RAINVIEWER_ENABLED = 'false';
  await RainRadarService.refresh();
  check(world.count.rv === 0 && RainRadarService.getList().body.provider === 'merge' && RainRadarService.getList().body.fallback === true, 'RainViewer desabilitado por variável: nenhuma requisição a ele; MERGE sempre identificado como alternativa');
  check(parseListing('<a href="MERGE_CPTEC_2026110717.grib2">x</a><a href="MERGE_CPTEC_2026110716.grib2">') .length === 2, 'listagem da pasta do MERGE lida corretamente');

  console.log('\n13. Configuração segura das variáveis (nunca deixar uma modalidade sem fonte por engano)');
  resetEnv(); resetState();
  process.env.RAIN_GRID_ENABLED = 'true'; process.env.RAIN_GRID_OPENMETEO_ENABLED = 'false'; // sem alternativa habilitada
  await RainGridService.refresh();
  {
    const st = RainGridService.getStats() as any;
    check(world.count.om > 0 && RainGridService.getBody().status === 200 && RainGridService.getBody().body.provider === 'open-meteo', 'RAIN_GRID_OPENMETEO_ENABLED=false SEM ECMWF habilitado é ignorado: a Open-Meteo continua ligada');
    check(/ignorado/.test(st.warning || '') && st.failover.primaryEnabled === true, 'e o aviso aparece em getStats().warning', st.warning || '');
  }
  resetEnv(); resetState();
  process.env.RAIN_RADAR_ENABLED = 'true'; process.env.RAIN_RADAR_RAINVIEWER_ENABLED = 'false';
  await RainRadarService.refresh();
  {
    const st = RainRadarService.getStats() as any;
    check(world.count.rv > 0 && world.count.merge === 0 && RainRadarService.getList().body.provider === 'rainviewer', 'RAIN_RADAR_RAINVIEWER_ENABLED=false SEM MERGE habilitado é ignorado: o RainViewer continua ligado');
    check(/ignorado/.test(st.warning || ''), 'e o aviso aparece em getStats().warning', st.warning || '');
  }
  resetEnv(); resetState();
  process.env.RAIN_GRID_ENABLED = 'true'; process.env.RAIN_RADAR_ENABLED = 'true'; // sem nenhuma variável de fornecedor
  await RainGridService.refresh(); await RainRadarService.refresh();
  check(world.count.om > 0 && world.count.rv > 0 && world.count.ecmwf === 0 && world.count.merge === 0, 'sem variáveis de fornecedor: principais ligadas, alternativas desligadas (padrão)');
  check(RainGridService.getBody().body.provider === 'open-meteo' && RainRadarService.getList().body.provider === 'rainviewer', 'e é isso que o site recebe');

  console.log('\n14. Partida a frio com a principal fora, e escolha entre cópias');
  resetEnv(); resetState();
  process.env.RAIN_GRID_ENABLED = 'true'; process.env.RAIN_GRID_ECMWF_ENABLED = 'true';
  process.env.RAIN_RADAR_ENABLED = 'true'; process.env.RAIN_RADAR_MERGE_ENABLED = 'true';
  world.omMode = 'down'; world.rvMode = 'down';
  await RainGridService.refresh(); await RainRadarService.refresh();
  {
    const g = RainGridService.getBody(), l = RainRadarService.getList();
    check((RainGridService.getStats() as any).failover.mode === 'primary' && (RainRadarService.getStats() as any).failover.mode === 'primary', 'sem nenhuma cópia, a 1ª falha NÃO troca o modo (a troca continua exigindo falhas consecutivas)');
    check(g.status === 200 && g.body.provider === 'ecmwf' && g.body.fallback === true && l.status === 200 && l.body.provider === 'merge' && l.body.fallback === true, 'mas a alternativa é buscada uma vez para o site não ficar vazio, sempre identificada como alternativa');
    const before = world.count.ecmwf;
    await RainGridService.refresh(); // 2ª falha: troca; a rodada do ECMWF é a mesma
    check((RainGridService.getStats() as any).failover.mode === 'alternate' && world.count.ecmwf - before <= 4, 'a 2ª falha faz a troca formal, sem baixar a rodada de novo', `${world.count.ecmwf - before}`);
  }
  resetEnv(); resetState();
  process.env.RAIN_GRID_ENABLED = 'true'; process.env.RAIN_GRID_ECMWF_ENABLED = 'true';
  await RainGridService.refresh();            // cópia boa da Open-Meteo
  world.omMode = 'down'; await RainGridService.refresh(); await RainGridService.refresh(); // troca para o ECMWF (cópia dele, fresca)
  advance(5 * 3600_000);                      // ambas ficam velhas (>4 h)...
  RainGridService._setForTest({ ...(RainGridService.getBody().body as any), provider: 'open-meteo', fallback: false, source: 'Open-Meteo' }, Date.now() - 10 * 60_000); // ...e a Open-Meteo volta a ter cópia em dia
  check(RainGridService.getBody().body.provider === 'open-meteo', 'modo alternativa, mas a cópia da alternativa está velha e a da principal está em dia: entrega a que está em dia (identificada)');

  console.log(`\n=== RESULTADO: ${passed} passaram | ${failed} falharam ===\n`);
  Date.now = realNow;
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
