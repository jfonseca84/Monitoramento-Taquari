// Supabase falso (imita a API REST do PostgREST) para testar o site sem tocar em produção.
//
// Objetivo principal: CONTAR consultas por chave de acesso.
//   - chave "anon-key-test"    = navegador do visitante  -> regra: deve ficar em ZERO nas páginas públicas
//   - chave "service-key-test" = servidor (worker)       -> pode consultar, mas o cache deve limitar
// Também conta tentativas de conexão em tempo real (websocket), que o navegador abre hoje.
//
// Uso:  node tests/mock/mock-supabase.mjs        (porta 54321, ou MOCK_PORT)
// Controle:  GET /__stats   GET /__reset   POST /__tick?n=1 (simula coleta com leitura nova)
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedAnalises } from './seed-analises.mjs';

const PORT = Number(process.env.MOCK_PORT) || 54321;
export const ANON_KEY = 'anon-key-test';
export const SERVICE_KEY = 'service-key-test';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');

// ---------------------------------------------------------------- dados de teste
function loadCatalog() {
  const src = fs.readFileSync(path.join(root, 'river-updater/src/collectors/river.collector.ts'), 'utf8');
  const re = /\{\s*name:\s*'([^']+)',\s*slug:\s*'([^']+)',\s*river:\s*'([^']+)',\s*basin:\s*'([^']+)',\s*latitude:\s*(-?[\d.]+),\s*longitude:\s*(-?[\d.]+),\s*active:\s*true,\s*ordem:\s*(\d+)/g;
  const out = [];
  let m;
  while ((m = re.exec(src))) {
    out.push({ name: m[1], slug: m[2], river: m[3], basin: m[4], latitude: +m[5], longitude: +m[6], ordem: +m[7] });
  }
  return out;
}

const STEP_MIN = 5;
const HISTORY_DAYS = 3;
const iso = (ms) => new Date(ms).toISOString();
const floorStep = (ms) => Math.floor(ms / (STEP_MIN * 60000)) * STEP_MIN * 60000;

const PERSIST = process.env.MOCK_PERSIST === '1';
const db = {};
// Com MOCK_PERSIST=1 as estações têm UUID de verdade (o coletor só aceita estação com UUID); por padrão tudo fica como antes
const stationIdOf = (slug, i) => (PERSIST ? `00000000-0000-4000-9000-${String(i + 1).padStart(12, '0')}` : `st-${slug}`);
let tickCount = 0;
let lateCount = 0;

function levelAt(cityIdx, ms) {
  const base = 6 + (cityIdx % 7) * 1.4;
  return Number((base + Math.sin(ms / 3.6e6 + cityIdx) * 0.8 + Math.sin(ms / 2.2e7) * 1.2).toFixed(2));
}

function seed() {
  const catalog = loadCatalog();
  const now = floorStep(Number(process.env.MOCK_NOW) || Date.now());
  db.cities = catalog.map((c, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    ...c,
    active: true,
    normal_level: 8, attention_level: 12, alert_level: 15, flood_level: 18,
    current_level: levelAt(i, now), trend: 'estavel', rate_of_change: 0, status_level: 'normal',
    last_updated: iso(now), updated_at: iso(now), source_origin: 'teste'
  }));
  db.stations = db.cities.map((c, i) => ({ id: stationIdOf(c.slug, i), city_id: c.id, name: c.name, code: PERSIST ? `${c.slug}-st1` : null, active: true }));
  db.river_levels = [];
  for (const [i, c] of db.cities.entries()) {
    for (let t = now - HISTORY_DAYS * 86400000; t <= now; t += STEP_MIN * 60000) {
      db.river_levels.push({ id: `${c.slug}-${t}`, city_id: c.id, station_id: stationIdOf(c.slug, i), level: levelAt(i, t), recorded_at: iso(t), rate_of_change: 0, trend: 'estavel', source_origin: 'teste' });
    }
  }
  db.news = [1, 2, 3].map((n) => ({ id: `n${n}`, title: `Notícia de teste ${n}`, summary: 'Resumo de teste', created_at: iso(now - n * 3600000), published: true, active: true }));
  db.alerts = [{ id: 'a1', title: 'Alerta de teste', active: true, created_at: iso(now - 7200000) }];
  db.sponsors = [1, 2, 3].map((n) => ({ id: `s${n}`, name: `Parceiro ${n}`, logo_url: '', active: true, display_order: n }));
  db.site_settings = [{ id: 'default', site_name: 'Nível Taquari (teste)', updated_at: iso(now) }];
  db.page_layout_config = [];
  db.city_cameras = [{ id: 'cam1', city_slug: 'lajeado', nome: 'Câmera de teste', url_stream: '', ativo: true, ordem_exibicao: 1 }];
  const hours = Array.from({ length: 30 }, (_, k) => now - (29 - k) * 3600000);
  db.weather_readings = db.cities.flatMap((c, i) => hours.map((t) => ({
    id: `w-${c.slug}-${t}`, city_id: c.id, recorded_at: iso(t), precipitation_mm: 0, rain_1h_mm: 0, rain_6h_mm: 0, rain_24h_mm: i % 3, rain_72h_mm: 2, rain_7d_mm: 5,
    temperature: 21, humidity: 70, wind_speed: 8, pressure_msl: 1012, source: 'open-meteo', created_at: iso(t)
  })));
  db.weather_forecasts = db.cities.flatMap((c) => Array.from({ length: 160 }, (_, k) => ({
    city_id: c.id, forecast_for: iso(now - 6 * 3600000 + k * 3600000), issued_at: iso(now), precipitation_mm: k % 9 === 0 ? 1.2 : 0, precipitation_probability: 20, temperature_2m: 20
  })));
  for (const t of ['weather_model_forecasts', 'dams', 'dam_readings', 'dam_levels', 'river_flow_readings', 'sync_logs', 'audit_logs',
    'settings', 'admin_users', 'alert_subscribers', 'alert_history', 'flood_events', 'news_sources', 'rain_forecast_runs', 'rain_forecast_archive', 'level_projection_log']) db[t] ||= [];
  // Dados fictícios de 30 dias para o Centro de Análises (MOCK_ANALISES=1)
  if (process.env.MOCK_ANALISES === '1') console.log('[mock] dados fictícios do Centro de Análises:', JSON.stringify(seedAnalises(db, now)));
}
seed();

// "Coleta" simulada: grava uma leitura nova por cidade
function tick(n = 1) {
  for (let k = 0; k < n; k++) {
    tickCount++;
    const t = floorStep(Date.now()) + tickCount * STEP_MIN * 60000;
    db.cities.forEach((c, i) => {
      const level = Number((levelAt(i, t) + 0.05 * tickCount).toFixed(2));
      db.river_levels.push({ id: `${c.slug}-${t}`, city_id: c.id, station_id: stationIdOf(c.slug, i), level, recorded_at: iso(t), rate_of_change: 0.01, trend: 'subindo', source_origin: 'teste' });
      c.current_level = level; c.last_updated = iso(t); c.updated_at = iso(t);
    });
  }
}

// ---------------------------------------------------------------- contadores
const newBucket = () => ({ reads: 0, writes: 0, preflights: 0, realtime: 0, auth: 0, byTable: {}, bySig: {}, lastUrls: [] });
let stats;
let failAll = false;
let failTables = new Set();
let delayMs = Number(process.env.MOCK_DELAY_MS) || 0;
function resetStats() { stats = { since: new Date().toISOString(), anon: newBucket(), service: newBucket(), unknown: newBucket() }; }
resetStats();

function bucketFor(req) {
  // O websocket do tempo real manda a chave na URL (?apikey=...); as demais chamadas, no cabeçalho
  let fromUrl = '';
  try { fromUrl = new URL(req.url, 'http://x').searchParams.get('apikey') || ''; } catch { /* ignore */ }
  const key = String(req.headers['apikey'] || '').trim() || fromUrl || String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
  if (key === ANON_KEY) return stats.anon;
  if (key === SERVICE_KEY) return stats.service;
  return stats.unknown;
}

// ---------------------------------------------------------------- PostgREST mínimo
const num = (v) => (v !== '' && v !== null && !Number.isNaN(Number(v)) ? Number(v) : null);
function cmp(a, b) {
  const na = num(a), nb = num(b);
  if (na !== null && nb !== null) return na - nb;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
function matchOp(val, expr) {
  const dot = expr.indexOf('.');
  const op = expr.slice(0, dot); const arg = expr.slice(dot + 1);
  switch (op) {
    case 'eq': return String(val) === arg;
    case 'neq': return String(val) !== arg;
    case 'gt': return val != null && cmp(val, arg) > 0;
    case 'gte': return val != null && cmp(val, arg) >= 0;
    case 'lt': return val != null && cmp(val, arg) < 0;
    case 'lte': return val != null && cmp(val, arg) <= 0;
    case 'in': return arg.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(val));
    case 'not': return !matchOp(val, arg); // not.is.null, not.eq.x ...
    case 'is': return arg === 'null' ? val == null : String(val) === arg;
    case 'like': case 'ilike': return new RegExp('^' + arg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', op === 'ilike' ? 'i' : '').test(String(val ?? ''));
    default: return true;
  }
}
function matchOr(row, spec) {
  const inner = spec.replace(/^\(|\)$/g, '');
  return inner.split(',').some((part) => {
    const i = part.indexOf('.');
    return matchOp(row[part.slice(0, i)], part.slice(i + 1));
  });
}
function query(table, params) {
  let rows = (db[table] || []).slice();
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
    if (k === 'or') rows = rows.filter((r) => matchOr(r, v));
    else rows = rows.filter((r) => matchOp(r[k], v));
  }
  const order = params.get('order');
  if (order) {
    const specs = order.split(',').map((s) => { const [col, dir = 'asc'] = s.split('.'); return { col, desc: dir === 'desc' }; });
    rows.sort((a, b) => { for (const { col, desc } of specs) { const c = cmp(a[col] ?? '', b[col] ?? ''); if (c) return desc ? -c : c; } return 0; });
  }
  const total = rows.length;
  const off = Number(params.get('offset') || 0);
  if (off) rows = rows.slice(off);
  const lim = params.get('limit');
  if (lim) rows = rows.slice(0, Number(lim));
  const sel = params.get('select');
  if (sel && sel !== '*' && !sel.includes('(')) {
    const cols = sel.split(',').map((s) => s.trim());
    rows = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])));
  }
  return { rows, total };
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD',
  'access-control-allow-headers': '*, apikey, authorization, content-type, x-client-info, prefer, accept, accept-profile, content-profile, range',
  'access-control-expose-headers': 'content-range'
};
const json = (res, status, body, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...CORS, ...extra }); res.end(JSON.stringify(body)); };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__stats') return json(res, 200, { ...stats, tickCount });
  if (url.pathname === '/__reset') { resetStats(); return json(res, 200, { ok: true }); }
  if (url.pathname === '/__fail') {
    failAll = url.searchParams.get('on') === '1';
    failTables = new Set((url.searchParams.get('tables') || '').split(',').filter(Boolean));
    return json(res, 200, { ok: true, failAll, failTables: [...failTables] });
  }
  if (url.pathname === '/__delay') { delayMs = Number(url.searchParams.get('ms') || 0); return json(res, 200, { ok: true, delayMs }); }
  if (url.pathname === '/__late') {
    // leitura ATRASADA: data mais antiga que a última global (uma estação que publicou depois)
    const slug = url.searchParams.get('slug') || 'lajeado';
    const back = Number(url.searchParams.get('minutesAgo') || 2);
    const c = db.cities.find((k) => k.slug === slug);
    const maxTs = Math.max(...db.river_levels.map((r) => Date.parse(r.recorded_at)));
    const ts = maxTs - back * 60000 - (lateCount++) * 1000;
    db.river_levels.push({ id: `late-${slug}-${ts}`, city_id: c.id, station_id: `st-${slug}`, level: 9.99, recorded_at: iso(ts), rate_of_change: 0, trend: 'estavel', source_origin: 'teste' });
    return json(res, 200, { ok: true, recorded_at: iso(ts) });
  }
  if (PERSIST && url.pathname === '/__db') { const t = url.searchParams.get('table') || 'river_levels'; return json(res, 200, (db[t] || [])); }
  if (PERSIST && url.pathname === '/__clear') { db[url.searchParams.get('table') || 'river_levels'] = []; return json(res, 200, { ok: true }); }
  if (url.pathname === '/__tick') { tick(Number(url.searchParams.get('n') || 1)); return json(res, 200, { ok: true, tickCount }); }

  if (req.method === 'OPTIONS') { bucketFor(req).preflights++; res.writeHead(204, CORS); return res.end(); }
  const b = bucketFor(req);

  if (url.pathname.startsWith('/auth/v1/')) { b.auth++; return json(res, 200, { user: null, session: null, data: { session: null } }); }

  const m = url.pathname.match(/^\/rest\/v1\/([^/]+)/);
  if (!m) return json(res, 404, { message: 'not found' });
  const table = m[1];
  b.byTable[table] ||= 0; b.byTable[table]++;
  const sig = `${req.method} ${table}?select=${url.searchParams.get('select') || '*'}`;
  if (Object.keys(b.bySig).length < 300 || b.bySig[sig]) { b.bySig[sig] ||= 0; b.bySig[sig]++; }
  if (b.lastUrls.length < 60) b.lastUrls.push(`${req.method} ${table}?${url.searchParams.toString().slice(0, 110)}`);

  if (failAll || failTables.has(table)) {
    return setTimeout(() => json(res, 503, { message: 'mock: banco indisponível', code: 'MOCK503' }), delayMs);
  }
  if (delayMs > 0) {
    // atraso simulado do banco (permite que acessos simultâneos se sobreponham, como na vida real)
    return setTimeout(() => handleRest(req, res, url, table, b), delayMs);
  }
  return handleRest(req, res, url, table, b);
});

function handleRest(req, res, url, table, b) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    b.reads++;
    const { rows, total } = query(table, url.searchParams);
    const accept = String(req.headers['accept'] || '');
    const headers = { 'content-range': `0-${Math.max(rows.length - 1, 0)}/${total}` };
    if (accept.includes('vnd.pgrst.object')) {
      if (rows.length !== 1) return json(res, 406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows` });
      return json(res, 200, rows[0], headers);
    }
    return json(res, 200, req.method === 'HEAD' ? [] : rows, headers);
  }

  // escritas: contam e respondem sem persistir (a coleta real fica desligada no teste)
  b.writes++;
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let parsed = null; try { parsed = JSON.parse(body || 'null'); } catch { /* ignore */ }
    const prefer = String(req.headers['prefer'] || '');
    if (PERSIST) {
      const out = applyWrite(req.method, table, url, parsed, prefer);
      if (prefer.includes('return=representation')) return json(res, 201, out);
      res.writeHead(204, CORS); return res.end();
    }
    if (prefer.includes('return=representation')) return json(res, 201, Array.isArray(parsed) ? parsed : parsed ? [parsed] : []);
    res.writeHead(204, CORS); res.end();
  });
}

// Escritas persistentes (só com MOCK_PERSIST=1): inserção, upsert por on_conflict (ignorar ou mesclar duplicadas) e atualização
function applyWrite(method, table, url, body, prefer) {
  db[table] ||= [];
  const rows = Array.isArray(body) ? body : body ? [body] : [];
  if (method === 'POST') {
    const keys = (url.searchParams.get('on_conflict') || '').split(',').map((k) => k.trim()).filter(Boolean);
    const out = [];
    for (const r of rows) {
      const found = keys.length ? db[table].find((x) => keys.every((k) => String(x[k]) === String(r[k]))) : null;
      if (found) {
        if (!prefer.includes('ignore-duplicates')) Object.assign(found, r);
        out.push(found);
        continue;
      }
      const row = { ...r };
      if (row.id === undefined) row.id = crypto.randomUUID();
      db[table].push(row);
      out.push(row);
    }
    return out;
  }
  if (method === 'PATCH') {
    const out = [];
    for (const row of db[table]) {
      let ok = true;
      for (const [k, v] of url.searchParams) { if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue; if (!matchOp(row[k], v)) { ok = false; break; } }
      if (ok) { Object.assign(row, body); out.push(row); }
    }
    return out;
  }
  return [];
}

// Conexão em tempo real (websocket): só contamos e recusamos
server.on('upgrade', (req, socket) => {
  bucketFor(req).realtime++;
  socket.destroy();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-supabase] ouvindo em http://127.0.0.1:${PORT}  (anon="${ANON_KEY}", service="${SERVICE_KEY}")`);
});
