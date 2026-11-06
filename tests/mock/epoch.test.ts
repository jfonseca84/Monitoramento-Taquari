// Atualização disparada pelo cache do servidor: época dos dados, ETag/304 e entrega de conteúdo novo. npx tsx tests/mock/epoch.test.ts
//  Servidor de verdade (processo) + Supabase falso. O horário da consulta (cities.updated_at) e as leituras (river_levels) são alterados no banco falso
//  como o coletor faria; o servidor tem de perceber sozinho (validade curta do cache nos testes), mudar a época e entregar o conteúdo novo.
process.env.MOCK_PERSIST = '1';
const R = new URL('../../', import.meta.url).href;
const MIN = 60_000;
const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const lib: any = await import(R + 'tests/mock/lib.mjs');
const { sleep } = lib;
await lib.startMock();
const w = await lib.startWorker({ TELEMETRY_TTL_MS: '800', VERSION_POLL_MS: '400', CACHE_RETRY_AFTER_FAIL_MS: '600' });
const M = lib.MOCK_URL;
const j = async (p: string) => (await fetch(M + p)).json();
const patch = (t: string, f: string, b: any) => fetch(`${M}/rest/v1/${t}?${f}`, { method: 'PATCH', headers: { apikey: 'service-key-test', 'content-type': 'application/json' }, body: JSON.stringify(b) });
const post = (t: string, b: any) => fetch(`${M}/rest/v1/${t}`, { method: 'POST', headers: { apikey: 'service-key-test', 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(b) });
const get = async (p: string, etag?: string) => { const r = await fetch(`http://127.0.0.1:${w.port}${p}`, { headers: etag ? { 'if-none-match': etag } : {} }); const text = r.status === 304 ? '' : await r.text(); return { status: r.status, etag: r.headers.get('etag'), cc: r.headers.get('cache-control'), text }; };
const epoch = async () => JSON.parse((await get('/api/epoch')).text).epoch as string;
const city = async (slug: string) => { const t = JSON.parse((await get('/api/telemetry')).text); return t.cities.find((c: any) => c.slug === slug); };
async function waitEpochChange(from: string, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const e = await epoch(); if (e !== from) return e; await sleep(250); } return null; }

try {
  const cities = await j('/__db?table=cities'); const sts = await j('/__db?table=stations');
  const L = cities.find((c: any) => c.slug === 'lajeado'); const E = cities.find((c: any) => c.slug === 'encantado'); const SL = sts.find((s: any) => s.city_id === L.id);
  const base = Math.floor(Date.now() / MIN) * MIN - 30 * MIN;
  await post('river_levels', [{ station_id: SL.id, city_id: L.id, level: 10.5, recorded_at: new Date(base).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 }]);
  await patch('cities', `id=eq.${L.id}`, { updated_at: new Date(Date.now() - 20 * MIN).toISOString() });
  await patch('cities', `id=eq.${E.id}`, { updated_at: new Date(Date.now() - 40 * MIN).toISOString() });
  await sleep(1500);

  console.log('\n=== /api/epoch');
  const ep = await get('/api/epoch');
  check('/api/epoch: 200, JSON pequeno, nunca guardado em cache (no-store)', ep.status === 200 && /no-store/.test(ep.cc || '') && ep.text.length < 80, `${ep.cc} ${ep.text}`);
  let e0 = await epoch(); await sleep(300); e0 = await epoch();
  const t0 = await get('/api/telemetry');
  const c0 = await city('lajeado');
  check('o sistema parte do estado estável (época igual em consultas seguidas, sem mudança no servidor)', (await epoch()) === e0 && (await epoch()) === e0);

  console.log('\n=== D. 304 só quando o conteúdo é o mesmo');
  await sleep(1800); // passa a validade do cache: o servidor reconfere o banco; sem mudança, mantém o mesmo conteúdo
  const same = await get('/api/telemetry', t0.etag!);
  check('sem mudança no servidor: If-None-Match recebe 304 e a época não muda', same.status === 304 && (await epoch()) === e0, `${same.status}`);

  console.log('\n=== A. mesmo nível, nova consulta (checked_at avança)');
  const newCheck = new Date(Date.now() - 1 * MIN).toISOString();
  await patch('cities', `id=eq.${L.id}`, { updated_at: newCheck });
  const e1 = await waitEpochChange(e0);
  check('o servidor percebe a nova consulta sozinho e a época muda', !!e1, String(e1));
  const t1 = await get('/api/telemetry', t0.etag!);
  const c1 = await city('lajeado');
  check('D) com conteúdo novo, a revalidação NÃO recebe 304: vem 200 com ETag novo', t1.status === 200 && t1.etag !== t0.etag, `${t1.status} ${t0.etag} -> ${t1.etag}`);
  check('A) checked_at avançou e measured_at/nível continuam iguais (mesma medição)', Date.parse(c1.checked_at) > Date.parse(c0.checked_at) && c1.measured_at === c0.measured_at && c1.current_level === c0.current_level, `${c0.checked_at} -> ${c1.checked_at}`);
  const e1b = await epoch(); await sleep(1200);
  check('depois de entregue, sem novas mudanças a época não anda (nada de atualização fictícia)', (await epoch()) === e1b);
  const t1b = await get('/api/telemetry', t1.etag!);
  check('e o conteúdo atual volta a receber 304', t1b.status === 304);

  console.log('\n=== B. nível alterado (leitura nova)');
  const newMeasure = Math.floor(Date.now() / MIN) * MIN + 2 * MIN; // mais nova que qualquer leitura já gravada
  await post('river_levels', [{ station_id: SL.id, city_id: L.id, level: 11.2, recorded_at: new Date(newMeasure).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'subindo', rate_of_change: 0.1 }]);
  await patch('cities', `id=eq.${L.id}`, { current_level: 11.2, updated_at: new Date().toISOString() });
  const e2 = await waitEpochChange(e1b);
  const c2 = await city('lajeado');
  check('leitura nova: a época muda e a telemetria traz o novo nível e a nova medição', !!e2 && c2.current_level === 11.2 && Date.parse(c2.measured_at) === newMeasure, `${c2.current_level} ${c2.measured_at}`);

  console.log('\n=== E. estações independentes');
  const cE = await city('encantado');
  check('Lajeado e Encantado mantêm cada um o próprio horário de consulta', cE.checked_at !== c2.checked_at && Date.parse(cE.checked_at) < Date.parse(c2.checked_at), `${cE.checked_at} | ${c2.checked_at}`);

  console.log('\n=== C. banco/fonte indisponível');
  const eBefore = await epoch(); const tBefore = await get('/api/telemetry');
  await lib.ctl('/__fail?on=1');
  await sleep(2500);
  const tDuring = await get('/api/telemetry');
  const cDuring = await city('lajeado');
  check('com o banco fora: o último dado válido continua sendo servido (200, mesmo conteúdo e nível)', tDuring.status === 200 && tDuring.text === tBefore.text && cDuring.current_level === c2.current_level);
  check('e a época NÃO muda (não há atualização fictícia só porque o tempo passou)', (await epoch()) === eBefore);
  await lib.ctl('/__fail?on=0');
  await patch('cities', `id=eq.${L.id}`, { updated_at: new Date().toISOString() });
  const e3 = await waitEpochChange(eBefore, 10000);
  check('recuperação: a nova consulta volta a mudar a época e a atualizar o horário', !!e3);
} finally {
  w.stop(); lib.killAll();
}
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
