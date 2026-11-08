// Pré-carga do teste de integração da troca de fonte da chuva (rodada com NODE_OPTIONS=--import, dentro do processo do WORKER de verdade).
// Isola o worker da internet: as fontes externas (Open-Meteo, RainViewer, ECMWF, INPE) viram simulações controladas pelo teste, qualquer outro
// host externo responde 503 e só o Supabase FALSO local passa. Também controla o relógio (Date.now) e dispara as tarefas agendadas sob demanda.
import { register } from 'node:module';
import http from 'node:http';

// O `npx` e o `tsx` abrem processos-pai (CLIs) e só o último filho é o worker de verdade; todos herdam NODE_OPTIONS.
// Só o processo que executa o index.ts do worker deve ser instrumentado.
const isWorker = /river-updater[\\/]src[\\/]index\.ts$/.test(process.argv[1] || '');
if (isWorker) install();

function install() {
register('./rainfailover-hooks.mjs', import.meta.url);

// Só para o teste não esperar minutos: as esperas de retentativa da Open-Meteo (3 s e 8 s) viram quase nada. Nenhuma outra espera é alterada.
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms === 3000 || ms === 8000 ? 5 : ms, ...args);

const realNow = Date.now.bind(Date);
let offset = 0;
Date.now = () => realNow() + offset;

const W = { om: 'ok', ecmwf: 'ok', rv: 'ok', merge: 'ok' };
const C = { om: 0, ecmwf: 0, ecmwfGrib: 0, rv: 0, merge: 0, mergeFiles: 0, other: 0 };
let lastReq = realNow();
const touch = () => { lastReq = realNow(); };

// ---------- GRIB2 sintético (campo constante, 0 bit) ----------
function buildGrib2(o) {
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; };
  const sm32 = (deg) => u32(deg < 0 ? 0x80000000 | Math.round(-deg * 1e6) : Math.round(deg * 1e6));
  const d = new Date(o.refMs);
  const s1 = Buffer.alloc(21); s1.writeUInt32BE(21, 0); s1[4] = 1; s1.writeUInt16BE(98, 5); s1[9] = 4; s1[11] = 1; s1.writeUInt16BE(d.getUTCFullYear(), 12);
  s1[14] = d.getUTCMonth() + 1; s1[15] = d.getUTCDate(); s1[16] = d.getUTCHours(); s1[17] = d.getUTCMinutes(); s1[18] = d.getUTCSeconds();
  const s3 = Buffer.alloc(72); s3.writeUInt32BE(72, 0); s3[4] = 3; s3.writeUInt32BE(o.ni * o.nj, 6); s3.writeUInt16BE(0, 12); s3[14] = 6;
  s3.writeUInt32BE(o.ni, 30); s3.writeUInt32BE(o.nj, 34);
  sm32(o.lat1).copy(s3, 46); u32(Math.round(o.lon1 * 1e6)).copy(s3, 50);
  sm32(o.jPositive ? o.lat1 + (o.nj - 1) * o.di : o.lat1 - (o.nj - 1) * o.di).copy(s3, 55); u32(Math.round(((o.lon1 + (o.ni - 1) * o.di) % 360) * 1e6)).copy(s3, 59);
  u32(Math.round(o.di * 1e6)).copy(s3, 63); u32(Math.round(o.di * 1e6)).copy(s3, 67); s3[71] = o.jPositive ? 0x40 : 0;
  let s4;
  if (o.endMs !== undefined) {
    const e = new Date(o.endMs);
    s4 = Buffer.alloc(58); s4.writeUInt32BE(58, 0); s4[4] = 4; s4.writeUInt16BE(8, 7); s4[9] = o.category; s4[10] = o.number;
    s4.writeUInt16BE(e.getUTCFullYear(), 34); s4[36] = e.getUTCMonth() + 1; s4[37] = e.getUTCDate(); s4[38] = e.getUTCHours(); s4[39] = e.getUTCMinutes(); s4[40] = e.getUTCSeconds();
  } else {
    s4 = Buffer.alloc(34); s4.writeUInt32BE(34, 0); s4[4] = 4; s4.writeUInt16BE(0, 7); s4[9] = o.category; s4[10] = o.number;
  }
  const s5 = Buffer.alloc(21); s5.writeUInt32BE(21, 0); s5[4] = 5; s5.writeUInt32BE(o.ni * o.nj, 5); s5.writeUInt16BE(0, 9); s5.writeFloatBE(o.value, 11); s5[19] = 0;
  const s6 = Buffer.from([0, 0, 0, 6, 6, 255]);
  const s7 = Buffer.from([0, 0, 0, 5, 7]);
  const body = Buffer.concat([s1, s3, s4, s5, s6, s7]);
  const head = Buffer.alloc(16); head.write('GRIB', 0, 'latin1'); head[7] = 2; head.writeBigUInt64BE(BigInt(16 + body.length + 4), 8);
  return Buffer.concat([head, body, Buffer.from('7777')]);
}

const resp = (status, body = '', headers = {}) => new Response(status === 204 || status === 304 ? null : body, { status, headers });
const SIX_H = 6 * 3600_000;
const latestRun = () => Math.floor(Date.now() / SIX_H) * SIX_H - SIX_H;
const tpAt = (step) => 0.0002 * step + (step >= 30 ? 0.002 : 0);
const pad2 = (n) => String(n).padStart(2, '0');
const mergeName = (h) => { const d = new Date(h); return `MERGE_CPTEC_${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}.grib2`; };
const mergeHours = () => {
  const newest = Math.floor((Date.now() - 4 * 3600_000) / 3600_000) * 3600_000;
  const shift = W.merge === 'old-files' ? 30 * 3600_000 : 0;
  return Array.from({ length: 12 }, (_, i) => newest - shift - (11 - i) * 3600_000);
};
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

function omBody(n) {
  const base = Math.floor((Date.now() - 3 * 3600_000) / (24 * 3600_000)) * 24 * 3600_000;
  const local = Array.from({ length: 120 }, (_, i) => new Date(base + i * 3600_000).toISOString().slice(0, 16));
  return Array.from({ length: n }, () => ({ hourly: { time: local, precipitation: Array.from({ length: 120 }, () => 0.5) } }));
}

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init = {}) => {
  const u = String(input?.url || input);
  if (/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(u)) return realFetch(input, init);
  touch();
  if (u.includes('open-meteo.com')) {
    if (!u.includes('hourly=precipitation') || !u.includes('forecast_days=5')) { C.other++; return resp(503, 'fora do escopo do teste'); }
    C.om++;
    if (W.om === 'down') return resp(503, 'indisponível');
    const n = new URL(u).searchParams.get('latitude').split(',').length;
    return resp(200, JSON.stringify(omBody(n)), { 'content-type': 'application/json' });
  }
  if (u.includes('data.ecmwf.int')) {
    C.ecmwf++;
    if (W.ecmwf === 'down') throw new Error('ECONNRESET');
    const m = u.match(/\/forecasts\/(\d{8})\/(\d{2})z\/ifs\/0p25\/oper\/(\d{8})(\d{2})0000-(\d+)h-oper-fc\.(index|grib2)$/);
    if (!m) return resp(404);
    const runMs = Date.UTC(Number(m[1].slice(0, 4)), Number(m[1].slice(4, 6)) - 1, Number(m[1].slice(6, 8)), Number(m[2]));
    const step = Number(m[5]);
    if (runMs > latestRun()) return resp(404);
    if (W.ecmwf === 'missing-step' && step === 60) return resp(404);
    const bad = W.ecmwf === 'bad-grid';
    const g = buildGrib2({ category: 1, number: 193, refMs: runMs, endMs: runMs + step * 3600_000, ni: bad ? 720 : 1440, nj: bad ? 361 : 721, lat1: 90, lon1: 180, di: bad ? 0.5 : 0.25, jPositive: false, value: W.ecmwf === 'bad-unit' ? tpAt(step) * 1000 + 50 : tpAt(step) });
    if (m[6] === 'index') {
      if ((init.method || 'GET') === 'HEAD') return resp(200);
      return resp(200, `${JSON.stringify({ param: '2t', levtype: 'sfc', step: String(step), _offset: 0, _length: 1000 })}\n${JSON.stringify({ param: 'tp', levtype: 'sfc', step: String(step), _offset: 1000, _length: g.length })}\n`);
    }
    C.ecmwfGrib++;
    const file = Buffer.concat([Buffer.alloc(1000, 7), g, Buffer.alloc(500, 9)]);
    const rg = String(init.headers?.Range || '').match(/bytes=(\d+)-(\d+)/);
    return rg ? resp(206, file.subarray(Number(rg[1]), Number(rg[2]) + 1)) : resp(200, file);
  }
  if (u.includes('rainviewer.com')) {
    C.rv++;
    if (W.rv === 'down') return resp(500, 'down');
    if (u.includes('weather-maps.json')) {
      const nowS = Math.floor(Date.now() / 1000);
      const age = W.rv === 'old-frames' ? 3 * 3600 : 0;
      const newest = Math.floor((nowS - age) / 600) * 600;
      return resp(200, JSON.stringify({ host: 'https://tilecache.rainviewer.com', radar: { past: Array.from({ length: 12 }, (_, i) => ({ time: newest - (11 - i) * 600, path: `/v2/radar/f${i}` })), nowcast: [] } }), { 'content-type': 'application/json' });
    }
    return resp(200, png);
  }
  if (u.includes('ftp.cptec.inpe.br')) {
    C.merge++;
    if (W.merge === 'down') return resp(503);
    const hours = mergeHours();
    if (u.endsWith('/')) {
      const k = u.match(/HOURLY\/(\d{4})\/(\d{2})\/(\d{2})\/$/);
      const names = hours.filter((h) => { const d = new Date(h); return k && d.getUTCFullYear() === Number(k[1]) && d.getUTCMonth() + 1 === Number(k[2]) && d.getUTCDate() === Number(k[3]); }).map((h) => `<a href="${mergeName(h)}">x</a>`);
      return resp(200, `<html>${names.join('\n')}</html>`);
    }
    const f = u.match(/MERGE_CPTEC_(\d{4})(\d{2})(\d{2})(\d{2})\.grib2$/);
    if (!f) return resp(404);
    const t = Date.UTC(Number(f[1]), Number(f[2]) - 1, Number(f[3]), Number(f[4]));
    if (!hours.includes(t)) return resp(404);
    C.mergeFiles++;
    const value = W.merge === 'bad-values' && t === hours[hours.length - 1] ? 900 : 2.5;
    return resp(200, buildGrib2({ category: 15, number: 5, refMs: t, ni: 493, nj: 701, lat1: -56.95, lon1: 277.85, di: 0.1, jPositive: true, value }));
  }
  C.other++;
  return resp(503, 'host externo bloqueado no teste');
};

// ---------- controle pelo teste ----------
const json = (res, o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const q = Object.fromEntries(u.searchParams);
  if (u.pathname === '/set') { for (const k of ['om', 'ecmwf', 'rv', 'merge']) if (q[k]) W[k] = q[k]; return json(res, W); }
  if (u.pathname === '/advance') { offset += Number(q.ms || 0); return json(res, { offset }); }
  if (u.pathname === '/counts') return json(res, { ...C, offset });
  if (u.pathname === '/reset') { for (const k of Object.keys(C)) C[k] = 0; return json(res, C); }
  if (u.pathname === '/running') {
    // lê direto dos serviços do worker (mesma instância de módulo): o /health guarda um instantâneo em cache e não serve para saber se a rodada terminou
    const g = await import(new URL('../../river-updater/src/services/rain-grid.service.ts', import.meta.url).href);
    const r = await import(new URL('../../river-updater/src/services/rain-radar.service.ts', import.meta.url).href);
    return json(res, { grid: g.RainGridService.getStats().running, radar: r.RainRadarService.getStats().running });
  }
  if (u.pathname === '/tasks') return json(res, (globalThis.__cronTasks || []).map((t) => ({ expr: t.expr, rain: /Rain(Grid|Radar)Service/.test(String(t.fn)) })));
  if (u.pathname === '/trigger') {
    const which = q.name === 'grid' ? /RainGridService/ : /RainRadarService/;
    const t = (globalThis.__cronTasks || []).find((x) => which.test(String(x.fn)));
    if (!t) return json(res, { ok: false, error: 'tarefa não registrada' });
    t.fn();
    const quiet = Number(q.quiet || 900), t0 = realNow();
    await new Promise((r) => setTimeout(r, 250));
    while (realNow() - lastReq < quiet && realNow() - t0 < 120_000) await new Promise((r) => setTimeout(r, 100));
    return json(res, { ok: true, counts: C });
  }
  res.writeHead(404); res.end();
}).listen(Number(process.env.RAINTEST_CTL_PORT || 9201), '127.0.0.1');
}
