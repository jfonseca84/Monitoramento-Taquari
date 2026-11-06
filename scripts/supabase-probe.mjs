// Sonda SOMENTE LEITURA do Supabase real: tempo das consultas que o worker faz a cada renovação de cache.
// As credenciais vêm do AMBIENTE (nunca são impressas nem gravadas):
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/supabase-probe.mjs
// Faz ~30 requisições GET no total. Não escreve nada.
const URL_ = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!URL_ || !KEY) { console.error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no ambiente.'); process.exit(1); }
const H = { apikey: KEY, authorization: `Bearer ${KEY}` };
const get = async (p, extra = {}) => { const t0 = performance.now(); const r = await fetch(`${URL_}/rest/v1/${p}`, { headers: { ...H, ...extra } }); const body = await r.arrayBuffer(); return { status: r.status, ms: performance.now() - t0, bytes: body.byteLength, headers: r.headers, text: () => new TextDecoder().decode(body) }; };
const stats = (a) => { const s = [...a].sort((x, y) => x - y); return { min: s[0].toFixed(0), p50: s[Math.floor(s.length / 2)].toFixed(0), max: s[s.length - 1].toFixed(0) }; };
const cities = JSON.parse((await get('cities?select=id,slug&order=ordem.asc')).text());
const laj = cities.find((c) => c.slug === 'lajeado')?.id || cities[0].id;
const since = new Date(Date.now() - 864e5).toISOString();
const queries = {
  'cities (todas)': 'cities?select=*&order=ordem.asc',
  'river_levels: 300 mais recentes (telemetria)': 'river_levels?select=*&order=recorded_at.desc&limit=300',
  'river_levels: série 24h de uma cidade': `river_levels?select=recorded_at,level&city_id=eq.${laj}&recorded_at=gte.${since}&order=recorded_at.desc&limit=500`,
  'river_levels: série 30d de uma cidade': `river_levels?select=recorded_at,level&city_id=eq.${laj}&recorded_at=gte.${new Date(Date.now() - 30 * 864e5).toISOString()}&order=recorded_at.desc&limit=3000`,
  'weather_readings: 24 últimas': `weather_readings?select=*&city_id=eq.${laj}&order=recorded_at.desc&limit=24`
};
console.log('consulta | status | ms (min / p50 / max, 5 repetições) | KB');
for (const [name, q] of Object.entries(queries)) {
  const ms = [], st = []; let kb = 0;
  for (let i = 0; i < 5; i++) { const r = await get(q); ms.push(r.ms); st.push(r.status); kb = r.bytes / 1024; }
  const s = stats(ms);
  console.log(`${name} | ${[...new Set(st)].join(',')} | ${s.min} / ${s.p50} / ${s.max} | ${kb.toFixed(1)}`);
}
const c = await get('river_levels?select=id', { Prefer: 'count=estimated', Range: '0-0' });
console.log('river_levels linhas (estimado):', c.headers.get('content-range'));
