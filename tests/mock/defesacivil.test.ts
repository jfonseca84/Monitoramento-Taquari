// Defesa Civil RS (consulta Tags_data, filtro das 7 estações, fuso de Brasília, acumulados) e proteção da chuva MEDIDA contra sobrescrita por estimativa.
//   npx tsx tests/mock/defesacivil.test.ts
// Em processo: Supabase falso com escrita persistente; Open-Meteo e Defesa Civil falsos por interceptação do fetch (a Defesa Civil falsa só aceita o
// texto EXATO da consulta do portal, como o serviço real); ANA falsa em HTTP local. Uma verificação consulta a API real (somente leitura).
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const R = new URL('../../', import.meta.url).href;
// O portão da ANA lê o ambiente quando é importado: estas variáveis precisam existir ANTES de qualquer importação do coletor (a ANA falsa escuta nesta porta).
const ANA_PORT = 49173;
Object.assign(process.env, { ANA_BASE_URL: `http://127.0.0.1:${ANA_PORT}`, ANA_TIMEOUT_MS: '1500', ANA_FAIL_THRESHOLD: '1000', ANA_BACKOFF_BASE_MS: '50', OPEN_METEO_MAX_ATTEMPTS: '1' });
const MIN = 60_000;
const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };

// ------------------------------------------------------------------------------------------------ modo filho: só o fuso
if (process.argv.includes('--tz-child')) {
  const rc: any = await import(R + 'river-updater/src/collectors/river.collector.ts');
  const f = rc.parseBrasiliaLocalTimestamp;
  console.log(JSON.stringify({
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    offsetMin: new Date('2026-11-06T19:05:00.000').getTimezoneOffset(),
    semFuso: new Date(f('2026-11-06T19:05:00.000')).toISOString(),
    semFusoEspaco: new Date(f('2026-11-06 19:05:00')).toISOString(),
    comZ: new Date(f('2026-11-06T22:05:00.000Z')).toISOString(),
    comOffset: new Date(f('2026-11-06T19:05:00-03:00')).toISOString(),
    invalido: [f(''), f('ontem'), f(null), f(undefined), f(12345), f('2026-13-45T99:99')].map((n: number) => Number.isNaN(n))
  }));
  process.exit(0);
}

const selfPath = fileURLToPath(import.meta.url);

console.log('\n=== Fuso: o timestamp sem fuso é horário de Brasília, em qualquer fuso do servidor');
const tzOut: Record<string, any> = {};
for (const tz of ['UTC', 'America/Sao_Paulo']) {
  const out = execFileSync(process.execPath, ['--import', 'tsx', selfPath, '--tz-child'], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
  tzOut[tz] = JSON.parse(out.trim().split('\n').filter((l) => l.startsWith('{')).pop()!);
}
for (const [tz, o] of Object.entries(tzOut)) {
  check(`TZ=${tz}: "19:05" sem fuso => 22:05Z (BRT), sem deslocamento duplo`, o.semFuso === '2026-11-06T22:05:00.000Z' && o.semFusoEspaco === '2026-11-06T22:05:00.000Z', JSON.stringify({ tz: o.tz, off: o.offsetMin, r: o.semFuso }));
  check(`TZ=${tz}: texto que já traz fuso (Z ou -03:00) é respeitado`, o.comZ === '2026-11-06T22:05:00.000Z' && o.comOffset === '2026-11-06T22:05:00.000Z');
  check(`TZ=${tz}: texto inválido, vazio ou não-texto vira NaN (leitura rejeitada)`, o.invalido.every(Boolean));
}
check('o servidor em UTC e o servidor em Brasília interpretam IGUAL (resultado independe do fuso configurado)', tzOut['UTC'].semFuso === tzOut['America/Sao_Paulo'].semFuso && tzOut['UTC'].offsetMin === 0 && tzOut['America/Sao_Paulo'].offsetMin === 180);

// ------------------------------------------------------------------------------------------------ consulta e interpretação (puro)
const rc: any = await import(R + 'river-updater/src/collectors/river.collector.ts');
const { DEFESA_CIVIL_TAGS_DATA_QUERY } = await import(R + 'river-updater/src/collectors/defesa-civil-query.ts');
const CODES: Record<string, string> = { bomjesus: 'DCRS-00086', saofranciscopaula: 'DCRS-00084', muitoscapoes: 'DCRS-00110', protasioalves: 'DCRS-00007', antonioprado: 'DCRS-00087', guapore: 'DCRS-00121', cotipora: 'DCRS-00057' };
const wanted = Object.entries(CODES) as Array<[string, string]>;
const brt = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 23); // "2026-11-06T19:05:00.000" (horário de Brasília, sem fuso)

console.log('\n=== Consulta Tags_data');
check('o texto da consulta é o do portal (hash do texto aceito pela API em 06/11/2026) e não pede h072', crypto.createHash('sha256').update(DEFESA_CIVIL_TAGS_DATA_QUERY).digest('hex').startsWith('172235dbfd727d76') && !/h072/.test(DEFESA_CIVIL_TAGS_DATA_QUERY) && /query Tags_data/.test(DEFESA_CIVIL_TAGS_DATA_QUERY));
const station = (code: string, tsMs: number, ac: Record<string, number | null> | null) => ({ codigo: code, name: { general: code }, timestamp: brt(tsMs), data: { chuva: ac ? { acumulado: Object.fromEntries(Object.entries(ac).map(([k, v]) => [k, v === null ? null : { value: v }])) } : null } });
const others = Array.from({ length: 123 }, (_, i) => station(`DCRS-9${String(i).padStart(4, '0')}`, Date.now() - 5 * MIN, { h001: 9, h024: 99, h168: 999 }));
const nowMs = Date.now();
const resp = (list: any[]) => ({ data: { tags_data: { qualle_meteorologia: list, proximaAtualizacaoEm: new Date(nowMs + 5 * MIN).toISOString() } } });
const full = (n: number) => ({ min005: 0, h001: n, h003: n, h006: n + 1, h012: n + 2, h024: n + 3, h048: n + 40, h168: n + 50 });
const base = resp([...others, ...wanted.map(([, c], i) => station(c, nowMs - 7 * MIN, full(i)))]);
const f1 = new Map<string, string>();
const p1 = rc.parseDefesaCivilTagsData(base, wanted, nowMs, f1);
check('filtra SÓ as 7 estações usadas (a resposta tem 130)', p1.size === 7 && [...p1.keys()].sort().join() === Object.keys(CODES).sort().join() && f1.size === 0, `${p1.size} de ${base.data.tags_data.qualle_meteorologia.length}`);
const b = p1.get('bomjesus');
check('mapeia só campos disponíveis: h001→1 h, h006→6 h, h024→24 h, h168→7 dias', b.rain1h === 0 && b.rain6h === 1 && b.rain24h === 3 && b.rain7d === 50, JSON.stringify(b));
check('72 h fica INDISPONÍVEL (null): h048 NÃO é usado como 72 h e nada é somado', p1.get('guapore').rain72h === null && [...p1.values()].every((v: any) => v.rain72h === null));
const p2 = rc.parseDefesaCivilTagsData(resp([station('DCRS-00086', nowMs - 10 * MIN, { h001: null, h006: null, h024: 2.5, h168: null })]), [['bomjesus', 'DCRS-00086']], nowMs);
check('campo sem valor é null (ausência NÃO vira zero)', p2.get('bomjesus').rain1h === null && p2.get('bomjesus').rain6h === null && p2.get('bomjesus').rain7d === null && p2.get('bomjesus').rain24h === 2.5);
const f3 = new Map<string, string>();
const p3 = rc.parseDefesaCivilTagsData(resp([station('DCRS-00086', nowMs - 4 * 3600_000, full(1)), station('DCRS-00084', nowMs + 30 * MIN, full(1)), { ...station('DCRS-00110', nowMs, full(1)), timestamp: 'ontem' }, station('DCRS-00007', nowMs - 5 * MIN, { h001: 1, h024: null }), station('DCRS-00087', nowMs - 5 * MIN, null), station('DCRS-00121', nowMs - 5 * MIN, { h001: 1, h024: -3 })]), wanted, nowMs, f3);
check('rejeita: leitura de mais de 3 h, horário no futuro, horário inválido, sem h024, sem chuva, valor negativo e estação ausente', p3.size === 0 && f3.size === 7, JSON.stringify([...f3.entries()].map(([k, v]) => `${k}:${String(v).slice(0, 28)}`)));
check('com o relógio de Brasília: leitura de 19:05 BRT vista às 22:12 UTC tem 7 min (e não 187 min, que seria rejeitada)', rc.parseDefesaCivilTagsData(resp([station('DCRS-00086', Date.parse('2026-11-06T22:05:00Z'), full(1))]), [['bomjesus', 'DCRS-00086']], Date.parse('2026-11-06T22:12:00Z')).size === 1);

console.log('\n=== Resposta REAL da API (somente leitura, uma consulta POST)');
{
  const cities = Object.keys(CODES).map((slug) => ({ slug })) as any[];
  const failures = new Map<string, string>();
  let real: Map<string, any> | null = null; let netErr = '';
  try { real = await rc.fetchDefesaCivilRain(cities, failures); } catch (e: any) { netErr = String(e?.message || e); }
  const offline = failures.size === 7 && [...failures.values()].every((v) => /fetch failed|ENOTFOUND|ECONN|timeout|aborted/i.test(v));
  if (offline) {
    check('API real indisponível a partir desta máquina: verificação ignorada', true, [...failures.values()][0]);
  } else {
    const msg = [...failures.values()].join(' | ').slice(0, 160);
    check('a API real aceita a consulta (sem QUERY_NOT_ALLOWED nem GRAPHQL_VALIDATION_FAILED)', !/QUERY_NOT_ALLOWED|VALIDATION_FAILED|HTTP 4/.test(msg), msg);
    check('as 7 estações vêm da resposta real, só elas, com acumulados numéricos e 72 h indisponível', !!real && real.size >= 1 && [...real.keys()].every((k) => k in CODES) && [...real.values()].every((v) => typeof v.rain24h === 'number' && v.rain72h === null && v.lastMs > Date.now() - 3 * 3600_000), `${real?.size ?? 0}/7 com leitura recente; ${[...(real?.entries() || [])].slice(0, 2).map(([k, v]) => `${k} 24h=${v.rain24h} 7d=${v.rain7d}`).join('; ')}`);
  }
}

// ------------------------------------------------------------------------------------------------ ciclo de clima completo em processo
process.env.MOCK_PERSIST = '1';
const lib: any = await import(R + 'tests/mock/lib.mjs');
const mock = await lib.startMock();

const ana = { fail: false, mm: 0.2 };
const anaSrv = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://x');
  if (!u.pathname.endsWith('/DadosHidrometeorologicos')) { res.writeHead(404); return res.end(); }
  if (ana.fail) { res.writeHead(500); return res.end('erro'); }
  const now = Math.floor(Date.now() / (15 * MIN)) * 15 * MIN;
  const rows: string[] = [];
  for (let t = now; t >= now - 8 * 86400_000; t -= 15 * MIN) rows.push(`<DadosHidrometereologicos><DataHora>${new Date(t - 3 * 3600_000).toISOString().slice(0, 19).replace('T', ' ')}</DataHora><Nivel>500.00</Nivel><Chuva>${ana.mm}</Chuva></DadosHidrometereologicos>`);
  res.writeHead(200, { 'content-type': 'text/xml' }); res.end(`<DocumentElement>${rows.join('')}</DocumentElement>`);
});
await new Promise<void>((r) => anaSrv.listen(ANA_PORT, '127.0.0.1', () => r()));
Object.assign(process.env, { SUPABASE_URL: lib.MOCK_URL, SUPABASE_SERVICE_ROLE_KEY: 'service-key-test', MOCK_MODE: '1' });

const dc: { mode: 'ok' | '400' | 'empty' | 'quirk'; st: Map<string, { ts: number; ac: Record<string, number | null> | null }>; queries: number; badQueries: number } = { mode: 'ok', st: new Map(), queries: 0, badQueries: 0 };
const om = { mode: 'ok' as 'ok' | '500', mm: 0.5, temp: 21 };
const realFetch = globalThis.fetch;
const localParts = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:00`; };
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input?.url || String(input);
  if (url.includes('redehidrometeorologica.defesacivil.rs.gov.br')) {
    dc.queries++;
    const body = JSON.parse(init?.body || '{}');
    if (body.query !== DEFESA_CIVIL_TAGS_DATA_QUERY) { dc.badQueries++; return new Response(JSON.stringify({ errors: [{ message: 'Consulta não permitida.', extensions: { code: 'QUERY_NOT_ALLOWED' } }] }), { status: 400 }); }
    if (dc.mode === '400') return new Response(JSON.stringify({ errors: [{ message: 'falha simulada', extensions: { code: 'X' } }] }), { status: 400 });
    if (dc.mode === 'empty') return new Response(JSON.stringify(resp([])), { status: 200 });
    const list = [...others, ...[...dc.st.entries()].map(([code, s]) => station(code, s.ts, s.ac))];
    return new Response(JSON.stringify(resp(list)), { status: 200 });
  }
  if (url.includes('open-meteo.com')) {
    if (om.mode === '500') return new Response('erro', { status: 500 });
    const now = Date.now(); const start = Math.floor(now / 3600_000) * 3600_000 - 168 * 3600_000; const n = 168 + 1 + 120; const times: string[] = [];
    for (let i = 0; i < n; i++) times.push(localParts(start + i * 3600_000));
    const arr = (v: number) => times.map(() => v);
    return new Response(JSON.stringify({ hourly: { time: times, precipitation: arr(om.mm), precipitation_probability: arr(10), temperature_2m: arr(om.temp), relative_humidity_2m: arr(70), apparent_temperature: arr(om.temp), dew_point_2m: arr(15), pressure_msl: arr(1012), wind_speed_10m: arr(8), wind_direction_10m: arr(180), wind_gusts_10m: arr(12), uv_index: arr(3), shortwave_radiation: arr(200), visibility: arr(20000), soil_moisture_0_to_1cm: arr(0.3), soil_moisture_1_to_3cm: arr(0.3), soil_moisture_3_to_9cm: arr(0.3), soil_moisture_9_to_27cm: arr(0.3) } }), { status: 200 });
  }
  return realFetch(input, init);
}) as any;

const { WeatherCollector } = await import(R + 'river-updater/src/collectors/weather.collector.ts');
const { WeatherCacheService } = await import(R + 'river-updater/src/services/weather-cache.service.ts');
const { getDataEpoch } = await import(R + 'river-updater/src/services/data-epoch.ts');
const M = lib.MOCK_URL;
const j = async (p: string) => (await fetch(M + p)).json();
const patch = (t: string, f: string, b: any) => fetch(`${M}/rest/v1/${t}?${f}`, { method: 'PATCH', headers: { apikey: 'service-key-test', 'content-type': 'application/json' }, body: JSON.stringify(b) });

try {
  await fetch(`${M}/__clear?table=weather_readings`); await fetch(`${M}/__clear?table=weather_forecasts`);
  // O Supabase falso não traz as 7 cidades da Defesa Civil: acrescenta (id, nome e coordenadas; sem dado de chuva)
  const have = new Set((await j('/__db?table=cities')).map((c: any) => c.slug));
  const extra = Object.keys(CODES).filter((s) => !have.has(s)).map((slug, i) => ({ id: `00000000-0000-4000-8000-0000000d${String(i).padStart(4, '0')}`, slug, name: slug, latitude: -28.6 - i * 0.1, longitude: -50.4 - i * 0.1, active: true, ordem: 200 + i }));
  if (extra.length) await fetch(`${M}/rest/v1/cities`, { method: 'POST', headers: { apikey: 'service-key-test', 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(extra) });
  const cities = await WeatherCollector.loadCities();
  const idOf = (slug: string) => cities.find((c: any) => c.slug === slug)?.id;
  check('o Supabase falso tem as 7 cidades da Defesa Civil e as de chuva da ANA', Object.keys(CODES).every((s) => !!idOf(s)) && !!idOf('santatereza') && !!idOf('passotainhas'));
  const rowsOf = async (slug: string) => (await j('/__db?table=weather_readings')).filter((r: any) => r.city_id === idOf(slug)).sort((a: any, b: any) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
  const last = async (slug: string) => { const r = await rowsOf(slug); return r[r.length - 1]; };
  const cycle = async () => { await WeatherCollector.executeCollection(cities); await sleep(30); };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const setDc = (slug: string, ac: Record<string, number | null> | null, ageMin = 6) => dc.st.set(CODES[slug], { ts: Date.now() - ageMin * MIN, ac });
  const vals = (n: number) => ({ min005: 0, h001: n + 0.1, h003: n + 0.3, h006: n + 0.6, h012: n + 1.2, h024: n + 2.4, h048: n + 4.8, h168: n + 16.8 });

  console.log('\n=== A. Ciclo normal: Defesa Civil, ANA e Open-Meteo respondem');
  Object.keys(CODES).forEach((s, i) => { if (s !== 'cotipora') setDc(s, vals(i + 1)); });  // cotipora: ausente na resposta (sem medição)
  await cycle();
  const bj = await last('bomjesus'); const st = await last('santatereza'); const cp = await last('cotipora'); const pt = await last('passotainhas');
  check('Defesa Civil: linha "open-meteo+dcrs" com h001, h006, h024 e h168 (7 d) mapeados e 72 h NULL', bj.source === 'open-meteo+dcrs' && bj.rain_1h_mm == 1.1 && bj.rain_6h_mm == 1.6 && bj.rain_24h_mm == 3.4 && bj.rain_7d_mm == 17.8 && bj.rain_72h_mm === null, JSON.stringify([bj.source, bj.rain_1h_mm, bj.rain_6h_mm, bj.rain_24h_mm, bj.rain_72h_mm, bj.rain_7d_mm]));
  check('ANA: Santa Tereza e Passo Tainhas "open-meteo+ana" com 72 h calculado pela ANA', st.source === 'open-meteo+ana' && pt.source === 'open-meteo+ana' && typeof st.rain_72h_mm === 'number' && st.rain_72h_mm > 0, `${st.source} 72h=${st.rain_72h_mm}`);
  check('cidade sem medição (Cotiporã ausente na resposta): linha do modelo, identificada como "open-meteo", com chuva de modelo (72 h inclusive)', cp.source === 'open-meteo' && cp.rain_24h_mm > 0 && cp.rain_72h_mm > 0);
  check('uma única consulta à Defesa Civil por ciclo, com o texto exato do portal (nenhuma recusada)', dc.queries === 1 && dc.badQueries === 0, `${dc.queries} consulta(s)`);
  const nonDc = (await j('/__db?table=weather_readings')).filter((r: any) => !Object.keys(CODES).some((s) => idOf(s) === r.city_id) && r.source === 'open-meteo+dcrs');
  check('só as 7 estações da Defesa Civil recebem a origem "dcrs" (as outras cidades não)', nonDc.length === 0);

  console.log('\n=== B. Mesmo horário, medições falham (Defesa Civil e ANA fora): a medição NÃO é trocada pela estimativa');
  const bjBefore = { ...bj }; const stBefore = { ...st };
  dc.mode = '400'; ana.fail = true; om.temp = 30; om.mm = 2;
  await cycle();
  const bj2 = await last('bomjesus'); const st2 = await last('santatereza');
  check('Bom Jesus (Defesa Civil falhou): origem e chuva medida preservadas', bj2.source === 'open-meteo+dcrs' && bj2.rain_1h_mm == bjBefore.rain_1h_mm && bj2.rain_24h_mm == bjBefore.rain_24h_mm && bj2.rain_7d_mm == bjBefore.rain_7d_mm && bj2.rain_72h_mm === null);
  check('Santa Tereza (ANA falhou): origem e chuva medida preservadas (incluindo 72 h da ANA)', st2.source === 'open-meteo+ana' && st2.rain_24h_mm == stBefore.rain_24h_mm && st2.rain_72h_mm == stBefore.rain_72h_mm);
  check('os demais campos continuam sendo atualizados pelo Open-Meteo (temperatura 21 → 30)', Number(bj2.temperature) === 30 && Number(st2.temperature) === 30, `${bjBefore.temperature} → ${bj2.temperature}`);
  check('nenhuma linha duplicada na mesma hora', (await rowsOf('bomjesus')).length === 1 && (await rowsOf('santatereza')).length === 1);
  const cp2 = await last('cotipora');
  check('cidade que só tinha estimativa segue com estimativa atualizada (modelo substitui modelo)', cp2.source === 'open-meteo' && cp2.rain_24h_mm > cp.rain_24h_mm);

  console.log('\n=== C. Recuperação da Defesa Civil e da ANA na mesma hora: medição nova atualiza normalmente');
  dc.mode = 'ok'; ana.fail = false; ana.mm = 0.4; setDc('bomjesus', vals(20)); setDc('cotipora', vals(30));
  await cycle();
  const bj3 = await last('bomjesus'); const cp3 = await last('cotipora'); const st3 = await last('santatereza');
  check('Bom Jesus: nova medição substitui a anterior (h024 22.4)', bj3.source === 'open-meteo+dcrs' && bj3.rain_24h_mm == 22.4 && bj3.rain_1h_mm == 20.1);
  check('Cotiporã: estimativa vira medição quando a Defesa Civil passa a responder', cp3.source === 'open-meteo+dcrs' && cp3.rain_24h_mm == 32.4 && cp3.rain_72h_mm === null);
  check('ANA: nova medição atualiza a chuva (0,2 → 0,4 mm por leitura)', st3.source === 'open-meteo+ana' && st3.rain_72h_mm > stBefore.rain_72h_mm);

  console.log('\n=== D. Respostas ruins da Defesa Civil: dados válidos ficam, ausência não vira zero');
  const before = { bj: await last('bomjesus'), mc: await last('muitoscapoes'), gp: await last('guapore') };
  dc.mode = 'empty';
  await cycle();
  check('resposta vazia (nenhuma estação): tudo preservado', (await last('bomjesus')).rain_24h_mm == before.bj.rain_24h_mm && (await last('bomjesus')).source === 'open-meteo+dcrs');
  dc.mode = 'ok'; setDc('bomjesus', vals(20), 4 * 60);                       // leitura de 4 h atrás: antiga
  setDc('muitoscapoes', { min005: 0, h001: null, h003: null, h006: null, h012: null, h024: 7.7, h048: 9, h168: null });   // só h024 chegou
  setDc('guapore', vals(5), -45);                                            // horário no futuro
  await cycle();
  check('leitura com mais de 3 h é rejeitada: a medição anterior de Bom Jesus fica', (await last('bomjesus')).rain_24h_mm == 22.4);
  const mc2 = await last('muitoscapoes');
  check('Muitos Capões: h024 novo é gravado; h001/h006/h168 ausentes NÃO viram zero nem apagam a medição anterior', mc2.rain_24h_mm == 7.7 && mc2.rain_1h_mm == before.mc.rain_1h_mm && mc2.rain_6h_mm == before.mc.rain_6h_mm && mc2.rain_7d_mm == before.mc.rain_7d_mm && mc2.rain_1h_mm !== 0);
  const gp = await last('guapore');
  check('horário no futuro é rejeitado (Guaporé mantém a medição anterior)', gp.rain_24h_mm == before.gp.rain_24h_mm && gp.rain_1h_mm == before.gp.rain_1h_mm && gp.source === 'open-meteo+dcrs', JSON.stringify([before.gp.rain_24h_mm, gp.rain_24h_mm]));

  console.log('\n=== E. Open-Meteo fora com a Defesa Civil no ar');
  om.mode = '500'; setDc('protasioalves', vals(40)); setDc('bomjesus', vals(21));
  await cycle();
  const pa = await last('protasioalves'); const bj5 = await last('bomjesus');
  check('só a chuva medida é atualizada; nada é inventado (72 h segue indisponível)', pa.rain_24h_mm == 42.4 && pa.source === 'open-meteo+dcrs' && pa.rain_72h_mm === null && bj5.rain_24h_mm == 23.4);
  om.mode = 'ok';

  console.log('\n=== F. Duas fontes e qualidades diferentes na MESMA cidade e hora (regra de gravação)');
  const hour = new Date(Math.floor(Date.now() / 3600_000) * 3600_000 + 3600_000).toISOString();
  const cid = idOf('linhacolombo');
  const wr = (source: string, r24: number | null, r72: number | null) => ({ city_id: cid, recorded_at: hour, rain_1h_mm: r24, rain_6h_mm: r24, rain_24h_mm: r24, rain_72h_mm: r72, rain_7d_mm: r24, temperature: 20, source });
  const up = (rows: any[]) => (WeatherCollector as any).upsertReadingsProtectingMeasured(rows);
  const cur = async () => (await j('/__db?table=weather_readings')).find((r: any) => r.city_id === cid && r.recorded_at === hour);
  await up([wr('open-meteo', 1, 1)]);                          check('sem linha anterior: estimativa é gravada', (await cur()).source === 'open-meteo' && (await cur()).rain_24h_mm == 1);
  await up([wr('open-meteo+dcrs', 5, null)]);                  check('estimativa → medição Defesa Civil: atualiza', (await cur()).source === 'open-meteo+dcrs' && (await cur()).rain_24h_mm == 5 && (await cur()).rain_72h_mm === null);
  await up([wr('open-meteo', 9, 9)]);                          check('medição Defesa Civil → estimativa: NÃO substitui (chuva, 72 h nulo e origem preservados)', (await cur()).source === 'open-meteo+dcrs' && (await cur()).rain_24h_mm == 5 && (await cur()).rain_72h_mm === null);
  await up([wr('open-meteo+ana', 6, 12)]);                     check('medição Defesa Civil → medição ANA: atualiza normalmente', (await cur()).source === 'open-meteo+ana' && (await cur()).rain_24h_mm == 6 && (await cur()).rain_72h_mm == 12);
  await up([wr('open-meteo', 0, 0)]);                          check('medição ANA → estimativa de ZERO: NÃO substitui (estimativa de zero não apaga chuva medida)', (await cur()).source === 'open-meteo+ana' && (await cur()).rain_24h_mm == 6 && (await cur()).rain_72h_mm == 12);
  await up([wr('open-meteo+dcrs', null, null)]);               check('medição sem valores (tudo null) sobre medição: nada é apagado nem zerado', (await cur()).rain_24h_mm == 6 && (await cur()).rain_72h_mm == 12);
  const otherCity = idOf('linhajosejulio');
  await up([{ city_id: otherCity, recorded_at: hour, rain_24h_mm: 3, rain_1h_mm: 1, rain_6h_mm: 2, rain_72h_mm: 4, rain_7d_mm: 5, source: 'open-meteo+ana' }, wr('open-meteo', 2, 2)]);
  const oc = (await j('/__db?table=weather_readings')).find((r: any) => r.city_id === otherCity && r.recorded_at === hour);
  check('em lote, cidades diferentes não se misturam (cada uma pela própria regra)', !!oc && oc.source === 'open-meteo+ana' && oc.rain_24h_mm == 3 && (await cur()).source === 'open-meteo+ana' && (await cur()).rain_24h_mm == 6, JSON.stringify({ oc: oc && [oc.source, oc.rain_24h_mm], cur: [(await cur()).source, (await cur()).rain_24h_mm], otherCity }));

  console.log('\n=== H. Procedência: valores de uma fonte nunca aparecem sob o nome de outra (uma origem por linha)');
  type Rain = { h1?: number | null; h6?: number | null; h24?: number | null; h72?: number | null; d7?: number | null };
  const F = ['rain_1h_mm', 'rain_6h_mm', 'rain_24h_mm', 'rain_72h_mm', 'rain_7d_mm'] as const;
  const K = ['h1', 'h6', 'h24', 'h72', 'd7'] as const;
  let caseNo = 0;
  const run = async (name: string, steps: Array<[string, Rain]>, expect: [string, Rain]) => {
    const h = new Date(Math.floor(Date.now() / 3600_000) * 3600_000 + (20 + caseNo++) * 3600_000).toISOString();
    for (const [source, r] of steps) {
      const row: any = { city_id: idOf('linhacolombo'), recorded_at: h, temperature: 20, source };
      K.forEach((k, i) => { if (r[k] !== undefined) row[F[i]] = r[k]; });
      await up([row]);
    }
    const got = (await j('/__db?table=weather_readings')).find((x: any) => x.city_id === idOf('linhacolombo') && x.recorded_at === h);
    const eq = (a: any, b: any) => (b === null || b === undefined ? (a === null || a === undefined) : Number(a) === b);
    const ok = !!got && got.source === expect[0] && K.every((k, i) => eq(got[F[i]], (expect[1][k] ?? null) as any));
    check(name, ok, JSON.stringify({ origem: got?.source, vals: got && F.map((f) => got[f]) }));
  };
  const ANA_FULL: Rain = { h1: 1, h6: 2, h24: 3, h72: 4, d7: 5 };
  const DC_FULL: Rain = { h1: 10, h6: 20, h24: 30, h72: null, d7: 50 };
  const EST: Rain = { h1: 9, h6: 9, h24: 9, h72: 9, d7: 9 };
  const ZEROS: Rain = { h1: 0, h6: 0, h24: 0, h72: 0, d7: 0 };
  await run('ANA completa → Defesa Civil completa (a Defesa Civil não traz 72 h): a ANA fica INTEIRA, com a origem dela', [['open-meteo+ana', ANA_FULL], ['open-meteo+dcrs', DC_FULL]], ['open-meteo+ana', ANA_FULL]);
  await run('ANA sem 72 h → Defesa Civil completa: a Defesa Civil cobre tudo e substitui INTEIRA (valores e origem dela)', [['open-meteo+ana', { h1: 1, h6: 2, h24: 3, h72: null, d7: 5 }], ['open-meteo+dcrs', DC_FULL]], ['open-meteo+dcrs', DC_FULL]);
  await run('Defesa Civil completa → ANA completa: a ANA cobre tudo e substitui INTEIRA', [['open-meteo+dcrs', DC_FULL], ['open-meteo+ana', ANA_FULL]], ['open-meteo+ana', ANA_FULL]);
  await run('ANA completa → Defesa Civil PARCIAL (só 24 h): a ANA fica inteira (nada da Defesa Civil entra)', [['open-meteo+ana', ANA_FULL], ['open-meteo+dcrs', { h24: 33 }]], ['open-meteo+ana', ANA_FULL]);
  await run('Defesa Civil completa → ANA PARCIAL (só 24 h): não cobre 1 h, 6 h e 7 d => a Defesa Civil fica inteira', [['open-meteo+dcrs', DC_FULL], ['open-meteo+ana', { h24: 3 }]], ['open-meteo+dcrs', DC_FULL]);
  await run('Defesa Civil só com 24 h → ANA só com 24 h: a ANA cobre o que existia e substitui; nada da Defesa Civil sobra sob a origem da ANA', [['open-meteo+dcrs', { h24: 30 }], ['open-meteo+ana', { h24: 3 }]], ['open-meteo+ana', { h24: 3 }]);
  await run('mesma fonte, dado parcial (Defesa Civil → Defesa Civil só 24 h): atualiza o 24 h e mantém os outros da própria fonte', [['open-meteo+dcrs', DC_FULL], ['open-meteo+dcrs', { h24: 31 }]], ['open-meteo+dcrs', { h1: 10, h6: 20, h24: 31, h72: null, d7: 50 }]);
  await run('mesma fonte (ANA → ANA só 24 h): idem, sem trocar de origem', [['open-meteo+ana', ANA_FULL], ['open-meteo+ana', { h24: 3.5 }]], ['open-meteo+ana', { h1: 1, h6: 2, h24: 3.5, h72: 4, d7: 5 }]);
  await run('campos nulos/ausentes NÃO viram zero e não apagam: mesma fonte com 1 h nulo e 24 h novo', [['open-meteo+dcrs', DC_FULL], ['open-meteo+dcrs', { h1: null, h6: null, h24: 31, d7: null }]], ['open-meteo+dcrs', { h1: 10, h6: 20, h24: 31, h72: null, d7: 50 }]);
  await run('"medição" sem nenhum valor (tudo nulo) não altera nada, nem a origem', [['open-meteo+ana', ANA_FULL], ['open-meteo+dcrs', { h1: null, h6: null, h24: null, d7: null }]], ['open-meteo+ana', ANA_FULL]);
  await run('zero LEGÍTIMO é valor: Defesa Civil com zeros substitui os valores anteriores da própria Defesa Civil', [['open-meteo+dcrs', DC_FULL], ['open-meteo+dcrs', { h1: 0, h6: 0, h24: 0, d7: 0 }]], ['open-meteo+dcrs', { h1: 0, h6: 0, h24: 0, h72: null, d7: 0 }]);
  await run('zero LEGÍTIMO conta como valor presente: ANA com zeros (72 h inclusive) → Defesa Civil sem 72 h: a ANA e seus zeros ficam', [['open-meteo+ana', ZEROS], ['open-meteo+dcrs', DC_FULL]], ['open-meteo+ana', ZEROS]);
  await run('zeros legítimos da ANA substituem a Defesa Civil quando cobrem tudo (Defesa Civil → ANA com zeros)', [['open-meteo+dcrs', DC_FULL], ['open-meteo+ana', ZEROS]], ['open-meteo+ana', ZEROS]);
  await run('estimativa do Open-Meteo → medição da Defesa Civil: a medição substitui tudo; 72 h (que a Defesa Civil não tem) fica nulo e NÃO a estimativa', [['open-meteo', EST], ['open-meteo+dcrs', DC_FULL]], ['open-meteo+dcrs', DC_FULL]);
  await run('estimativa → medição da ANA: a medição substitui tudo', [['open-meteo', EST], ['open-meteo+ana', ANA_FULL]], ['open-meteo+ana', ANA_FULL]);
  await run('medição da Defesa Civil → estimativa: a medição fica inteira', [['open-meteo+dcrs', DC_FULL], ['open-meteo', EST]], ['open-meteo+dcrs', DC_FULL]);
  await run('medição da ANA → estimativa: a medição fica inteira', [['open-meteo+ana', ANA_FULL], ['open-meteo', EST]], ['open-meteo+ana', ANA_FULL]);
  await run('sequência: ANA → Defesa Civil parcial → estimativa → ANA nova e completa: só a ANA nova muda a linha', [['open-meteo+ana', ANA_FULL], ['open-meteo+dcrs', { h24: 33 }], ['open-meteo', { h24: 8 }], ['open-meteo+ana', { h1: 11, h6: 12, h24: 13, h72: 14, d7: 15 }]], ['open-meteo+ana', { h1: 11, h6: 12, h24: 13, h72: 14, d7: 15 }]);

  console.log('\n=== H2. Mesma regra no caminho de falha do Open-Meteo (atualização só da chuva medida da última linha)');
  {
    const hr = new Date(Math.floor(Date.now() / 3600_000) * 3600_000 + 60 * 3600_000).toISOString();
    const cid2 = idOf('passotainhas');
    await fetch(`${M}/rest/v1/weather_readings`, { method: 'POST', headers: { apikey: 'service-key-test', 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify([{ city_id: cid2, recorded_at: hr, rain_1h_mm: 1, rain_6h_mm: 2, rain_24h_mm: 3, rain_72h_mm: 4, rain_7d_mm: 5, source: 'open-meteo+ana' }]) });
    const handler = (WeatherCollector as any).handleOpenMeteoFailure.bind(WeatherCollector);
    const city = cities.find((c: any) => c.id === cid2);
    await handler(city, undefined, { rain1h: 7, rain6h: 8, rain24h: 9, rain72h: null, rain7d: 11, lastMs: Date.now() });
    const r1 = (await j('/__db?table=weather_readings')).find((x: any) => x.city_id === cid2 && x.recorded_at === hr);
    check('falha do Open-Meteo: Defesa Civil (sem 72 h) NÃO substitui medição da ANA que tem 72 h: ANA fica inteira', r1.source === 'open-meteo+ana' && r1.rain_72h_mm == 4 && r1.rain_24h_mm == 3 && r1.rain_1h_mm == 1);
    await handler(city, { rain1h: 21, rain6h: 22, rain24h: 23, rain72h: 24, rain7d: 25, lastMs: Date.now() }, undefined);
    const r2 = (await j('/__db?table=weather_readings')).find((x: any) => x.city_id === cid2 && x.recorded_at === hr);
    check('falha do Open-Meteo: ANA nova e completa atualiza normalmente', r2.source === 'open-meteo+ana' && r2.rain_24h_mm == 23 && r2.rain_72h_mm == 24);
  }

  console.log('\n=== G. Cache do clima e época');
  const e0 = getDataEpoch();
  await WeatherCacheService.refresh(cities);
  check('renovar o cache do clima muda a época (o navegador busca de novo)', getDataEpoch() !== e0);
  const sums = await WeatherCacheService.getHeadwaterSummaries(cities.filter((c: any) => c.slug in CODES));
  const sbj = (sums as any[]).find((s) => s.slug === 'bomjesus');
  check('o site recebe a chuva medida da Defesa Civil como MEDIDA, com 72 h indisponível (null)', !!sbj && sbj.measured === true && sbj.rain24h == 23.4 && sbj.rain72h === null, JSON.stringify(sbj && { m: sbj.measured, r24: sbj.rain24h, r72: sbj.rain72h }));
  const scp = (sums as any[]).find((s) => s.slug === 'cotipora');
  check('cidade medida e cidade só estimada continuam distintas (measured true x false quando for o caso)', !!scp && scp.measured === true);
} finally {
  globalThis.fetch = realFetch;
  anaSrv.close(); lib.killTree(mock); lib.killAll();
}
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
