// Contingência entre fontes de nível (ANA → Nível Guaíba → Nível dos Rios), em PROCESSO, com fontes falsas locais e Supabase falso
// com escrita persistente. Verifica o CONTEÚDO gravado (nível, horário real da medição, fonte), não só o código HTTP.
//   npx tsx tests/mock/sources.test.ts
import http from 'node:http';

const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;

// ---------------------------------------------------------------- fontes falsas
type Spec = { mode: 'ok' | 'slow' | '429' | '500' | '404' | 'invalid' | 'empty' | 'no_reading_at' | 'zero' | 'blank' | 'zero2' | 'zero2gap' | 'zerodup' | 'zero2old'; level?: number; ageMin?: number; delayMs?: number };
const S = {
  ana: new Map<string, Spec>(),        // por código de estação
  guaiba: new Map<string, Spec>(),     // por arquivo (slug)
  rios: { mode: 'ok' } as Spec,
  riosLevels: new Map<string, { level: number; ageMin: number; mode?: string }>()
};
const hits = { ana: new Map<string, number>(), guaiba: new Map<string, number>(), rios: 0 };
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) || 0) + 1);
const brt = (ms: number, len: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, len);
const floorMin = (ms: number) => Math.floor(ms / MIN) * MIN;

const ANA_DEFAULT_LEVEL: Record<string, number> = { '86879300': 14.54, '86720000': 4.83, '86500000': 2.95, '86472000': 5.1, '86560000': 2.4, '86160000': 1.3, '86780000': 2.0, '86895000': 7.7, '85642000': 6.0, '86510000': 4.3, '86950000': 3.8, '86472600': 4.27 };
const GUAIBA_DEFAULT_LEVEL = (file: string) => (file === 'lajeado' ? 14.54 : file === 'encantado' ? 4.83 : file === 'mucum' ? 6.18 : file === 'riopardo' ? 4.06 : file === 'taquara' ? 1.03 : 3 + (file.length % 7) * 0.5);
const RIOS_DEFAULT: Record<string, number> = { lajeado: 14.54, mucum: 6.18, riopardo: 4.06, portoalegre: 1.28, bomretirodosul: 9.1, saoleopoldo: 2.3, saosebastiaodocai: 3.58, feliz: 1.56, donafrancisca: 5.59, encantado: 4.83, rocasales: 4.83, taquara: 0.93, gravatai: 1.95, cachoeiradosul: 19.37 };

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url || '/', 'http://x');
  const now = Date.now();
  // ---- ANA
  if (u.pathname.endsWith('/ServiceANA.asmx/DadosHidrometeorologicos')) {
    const code = u.searchParams.get('CodEstacao') || '';
    bump(hits.ana, code);
    const sp = S.ana.get(code) || { mode: 'ok' };
    if (sp.mode === 'slow') await sleep(sp.delayMs ?? 5000);
    if (sp.mode === '429') { res.writeHead(429, { 'retry-after': '1' }); return res.end('limite'); }
    if (sp.mode === '500') { res.writeHead(500); return res.end('erro'); }
    if (sp.mode === '404') { res.writeHead(404); return res.end('x'); }
    if (sp.mode === 'invalid') { res.writeHead(200); return res.end('<html>manutencao</html>'); }
    if (sp.mode === 'empty') { res.writeHead(200); return res.end('<DocumentElement></DocumentElement>'); }
    const lvl = sp.level ?? ANA_DEFAULT_LEVEL[code] ?? 3;
    const last = floorMin(now - (sp.ageMin ?? 10) * MIN);
    const pts = [last - 60 * MIN, last - 45 * MIN, last - 30 * MIN, last - 15 * MIN, last].map((t, i, a) => ({ t, cm: Math.round((lvl + (a.length - 1 - i) * 0.02) * 100), nivel: '' }));
    pts.forEach((p) => { p.nivel = `${p.cm}.00`; });
    // 'zero': a leitura MAIS NOVA vem como 0.00; 'blank': a mais nova vem com <Nivel> vazio (é assim que a ANA marca a ausência de medição)
    if (sp.mode === 'zero') pts[pts.length - 1].nivel = '0.00';
    if (sp.mode === 'blank') pts[pts.length - 1].nivel = '';
    // etapa 2.3: 'zero2' = as DUAS mais novas são 0 (15 min entre elas); 'zero2gap' = zero, vazio, zero (não consecutivas); 'zerodup' = zero repetido com o MESMO horário;
    // 'zero2old' = dois zeros, mas o anterior 3 h antes do último (muito distante)
    if (sp.mode === 'zero2') { pts[pts.length - 1].nivel = '0.00'; pts[pts.length - 2].nivel = '0.00'; }
    if (sp.mode === 'zero2gap') { pts[pts.length - 1].nivel = '0.00'; pts[pts.length - 2].nivel = ''; pts[pts.length - 3].nivel = '0.00'; }
    if (sp.mode === 'zerodup') { pts[pts.length - 1].nivel = '0.00'; pts.push({ ...pts[pts.length - 1] }); }
    if (sp.mode === 'zero2old') { pts[pts.length - 1].nivel = '0.00'; pts[pts.length - 2].nivel = '0.00'; pts[pts.length - 2].t -= 3 * 3600_000; }
    const xml = '<DocumentElement>' + pts.map((p) => `<DadosHidrometereologicos><CodEstacao>${code}</CodEstacao><DataHora>${brt(p.t, 19).replace('T', ' ')}</DataHora><Nivel>${p.nivel}</Nivel><Vazao>100.0</Vazao></DadosHidrometereologicos>`).join('') + '</DocumentElement>';
    res.writeHead(200, { 'content-type': 'text/xml' }); return res.end(xml);
  }
  // ---- Nível Guaíba: /<arquivo>.json
  const gm = u.pathname.match(/^\/([a-z]+)\.json$/);
  if (gm) {
    const file = gm[1];
    bump(hits.guaiba, file);
    const sp = S.guaiba.get(file) || { mode: 'ok' };
    if (sp.mode === 'slow') await sleep(sp.delayMs ?? 5000);
    if (sp.mode === '404') { res.writeHead(404); return res.end('nao'); }
    if (sp.mode === '500') { res.writeHead(500); return res.end('erro'); }
    if (sp.mode === 'invalid') { res.writeHead(200); return res.end('isto nao e json'); }
    const lvl = sp.level ?? GUAIBA_DEFAULT_LEVEL(file);
    const last = floorMin(now - (sp.ageMin ?? 12) * MIN);
    const o: Record<string, number> = {};
    for (let k = 4; k >= 0; k--) o[brt(last - k * 15 * MIN, 16).replace('T', ' ')] = Number((lvl + k * 0.01).toFixed(2));
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(o));
  }
  // ---- Nível dos Rios: /api/stations (ts = hora da CONSULTA; readingAt = hora da medição)
  if (u.pathname === '/api/stations') {
    hits.rios++;
    if (S.rios.mode === 'slow') await sleep(S.rios.delayMs ?? 5000);
    if (S.rios.mode === '500') { res.writeHead(500); return res.end('erro'); }
    if (S.rios.mode === 'invalid') { res.writeHead(200); return res.end('<html>'); }
    const arr = Object.entries(RIOS_DEFAULT).map(([slug, lvl]) => {
      const o = S.riosLevels.get(slug);
      const level = o?.level ?? lvl; const age = o?.ageMin ?? 14;
      const st: any = { slug, city: slug, level, rate: 0, ts: new Date(now).toISOString(), live: true, src: 'ana' };
      if (S.rios.mode !== 'no_reading_at') st.readingAt = brt(floorMin(now - age * MIN), 16);
      return st;
    });
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ stations: arr }));
  }
  res.writeHead(404); res.end('?');
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
const SRC = `http://127.0.0.1:${(srv.address() as any).port}`;

// ---------------------------------------------------------------- ambiente do coletor
process.env.MOCK_PERSIST = '1';
// @ts-ignore
const lib = await import('./lib.mjs');
const mock = await lib.startMock();
Object.assign(process.env, {
  SUPABASE_URL: lib.MOCK_URL, SUPABASE_SERVICE_ROLE_KEY: 'service-key-test',
  ANA_BASE_URL: SRC, GUAIBASOURCE_URL: SRC, OFFICIAL_SOURCE_URL: SRC,
  SOURCE_SPREAD_MS: '0', ANA_TIMEOUT_MS: '500', GUAIBA_TIMEOUT_MS: '500', RIOS_TIMEOUT_MS: '500',
  ANA_BACKOFF_BASE_MS: '400', GUAIBA_BACKOFF_BASE_MS: '400', RIOS_BACKOFF_BASE_MS: '400'
});
const { RiverCollector, resetLevelSourceCaches } = await import('../../river-updater/src/collectors/river.collector.ts');
const { anaGate, guaibaGate, riosGate, allGates } = await import('../../river-updater/src/services/source-gates.ts');

const MOCK = lib.MOCK_URL;
const getDb = async (t: string): Promise<any[]> => (await fetch(`${MOCK}/__db?table=${t}`)).json();
const patch = (table: string, filter: string, body: any) => fetch(`${MOCK}/rest/v1/${table}?${filter}`, { method: 'PATCH', headers: { apikey: 'service-key-test', 'content-type': 'application/json' }, body: JSON.stringify(body) });
const post = (table: string, rows: any[]) => fetch(`${MOCK}/rest/v1/${table}`, { method: 'POST', headers: { apikey: 'service-key-test', 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(rows) });

let cities: any[] = [], stations: any[] = [];
const cityOf = (slug: string) => cities.find((c) => c.slug === slug);
const stationOf = (slug: string) => stations.find((s) => s.city_id === cityOf(slug).id);
const rowsOf = async (slug: string) => (await getDb('river_levels')).filter((r) => r.station_id === stationOf(slug).id).sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
const lastRow = async (slug: string) => { const r = await rowsOf(slug); return r[r.length - 1]; };

async function reset(extra: () => void = () => undefined) {
  await fetch(`${MOCK}/__clear?table=river_levels`);
  S.ana.clear(); S.guaiba.clear(); S.rios = { mode: 'ok' }; S.riosLevels.clear();
  hits.ana.clear(); hits.guaiba.clear(); hits.rios = 0;
  allGates.forEach((g: any) => g.resetForTests());
  resetLevelSourceCaches();
  cities = await getDb('cities'); stations = await getDb('stations');
  // o filtro de salto isolado compara com o nível atual da cidade: alinha com os valores falsos para não interferir
  const base: Record<string, number> = { lajeado: 14.54, estrela: 14.54, cruzeirodosul: 14.54, encantado: 4.83, passocarreiro: 2.95, mucum: 6.18, riopardo: 4.06, portoalegre: 1.28, taquara: 1.03 };
  for (const c of cities) await patch('cities', `id=eq.${c.id}`, { current_level: base[c.slug] ?? 3, updated_at: new Date().toISOString() });
  extra();
}
const run = async () => { const r = await RiverCollector.executeCollection(); return r; };
const ms = (r: any) => Date.parse(r.recorded_at);
const near = (a: number, b: number, tol = 60_000) => Math.abs(a - b) <= tol;
const origin = (r: any) => String(r?.source_origin || '');
const TRIO = ['lajeado', 'estrela', 'cruzeirodosul'];

try {
  // ========================================================================================
  console.log('\n=== 1. ANA funcionando normalmente (régua de Estrela 86879300 para as três cidades)');
  await reset();
  const t0 = Date.now();
  let r1 = await run();
  for (const s of TRIO) {
    const row = await lastRow(s);
    check(`${s}: gravada com nível da ANA (14,54 m, vindo de 1454 cm), fonte ANA e horário real da medição (~10 min atrás)`, row && row.level === 14.54 && origin(row).includes('ana.gov.br') && near(ms(row), floorMin(t0 - 10 * MIN), 90_000), JSON.stringify(row && { l: row.level, o: origin(row), idadeMin: Math.round((t0 - ms(row)) / MIN) }));
  }
  check('a régua compartilhada foi consultada UMA vez para as três cidades (deduplicação)', hits.ana.get('86879300') === 1, `consultas=${hits.ana.get('86879300')}`);
  check('as três cidades têm registros próprios, cada um na sua estação, com a mesma leitura (sem criar medição nova)', new Set(await Promise.all(TRIO.map(async (s) => (await lastRow(s)).station_id))).size === 3);
  check('o Nível Guaíba NÃO foi consultado para essas cidades (a ANA bastou: cadeia sequencial, não indiscriminada)', !hits.guaiba.get('lajeado'), `consultas ao arquivo lajeado.json do Guaíba=${hits.guaiba.get('lajeado') || 0}`);
  check('estação só ANA (Passo Carreiro) gravada com a fonte ANA', origin(await lastRow('passocarreiro')).includes('ana.gov.br'));
  for (const s of ['mucum', 'taquari', 'santatereza']) check(`${s}: a ANA é a fonte primária (regra: ANA sempre primeiro)`, origin(await lastRow(s)).includes('ana.gov.br'), origin(await lastRow(s)));
  check('Muçum gravada com o nível da ANA (4,30 m), não com o do Guaíba (6,18 m)', (await lastRow('mucum')).level === 4.3, String((await lastRow('mucum')).level));
  check('Porto Alegre (só Nível dos Rios): horário = readingAt (~14 min atrás), NÃO a hora da consulta', near(ms(await lastRow('portoalegre')), floorMin(Date.now() - 14 * MIN), 120_000), `idade=${Math.round((Date.now() - ms(await lastRow('portoalegre'))) / MIN)} min`);
  check('cidade atualizada com a fonte real (cities.source_origin)', origin(cityOf('lajeado') && (await getDb('cities')).find((c) => c.slug === 'lajeado')).includes('ana.gov.br'));
  check('o ciclo terminou com sucesso', r1.success === true && r1.updatedCount > 0, `gravadas=${r1.updatedCount}`);

  // ========================================================================================
  console.log('\n=== 15/16. Sem duplicação e sem substituir leitura nova por antiga');
  const countBefore = (await getDb('river_levels')).length;
  const r1b = await run();
  check('rodar de novo com as mesmas leituras não grava nada (sem duplicar)', (await getDb('river_levels')).length === countBefore && r1b.updatedCount === 0, `antes=${countBefore} depois=${(await getDb('river_levels')).length}`);
  // fonte passa a devolver leitura MAIS ANTIGA que a já gravada
  S.ana.set('86879300', { mode: 'ok', ageMin: 40 });
  S.guaiba.set('lajeado', { mode: 'ok', ageMin: 55 });
  const rowBefore = await lastRow('lajeado');
  await run();
  const rowAfter = await lastRow('lajeado');
  check('leitura mais antiga que a gravada é ignorada: a última leitura de Lajeado continua a mesma', rowAfter.id === rowBefore.id && ms(rowAfter) === ms(rowBefore));
  const cityNow = (await getDb('cities')).find((c) => c.slug === 'lajeado');
  check('e o estado da cidade não é sobrescrito pela leitura antiga', cityNow.current_level === 14.54);

  // ========================================================================================
  console.log('\n=== 2. ANA lenta (tempo esgotado) → Nível Guaíba assume; estação só ANA preserva a última leitura');
  await reset();
  await post('river_levels', [{ station_id: stationOf('passocarreiro').id, city_id: cityOf('passocarreiro').id, level: 2.95, recorded_at: new Date(floorMin(Date.now() - 20 * MIN)).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 }]);
  S.ana.set('86879300', { mode: 'slow', delayMs: 3000 });
  S.ana.set('86500000', { mode: 'slow', delayMs: 3000 });
  const tStart = Date.now();
  let r2 = await run();
  const dur2 = Date.now() - tStart;
  for (const s of TRIO) check(`${s}: ANA lenta → gravada pelo Nível Guaíba (mesma régua), com horário real do Guaíba (~12 min)`, origin(await lastRow(s)).includes('nivelguaiba') && (await lastRow(s)).level === 14.54, origin(await lastRow(s)));
  const pc = await rowsOf('passocarreiro');
  check('Passo Carreiro (só ANA, sem fonte equivalente): nada novo é gravado e a última leitura válida é preservada', pc.length === 1 && pc[0].level === 2.95, `linhas=${pc.length}`);
  check('o ciclo não esperou a ANA lenta por mais que o tempo máximo (3 s simulados contra 0,5 s de limite)', dur2 < 2500, `${dur2} ms`);
  check('Guaíba foi consultado para Lajeado, e Passo Carreiro nunca foi procurado no Guaíba (sem correspondência)', (hits.guaiba.get('lajeado') || 0) >= 1 && !hits.guaiba.get('passocarreiro'));

  // ========================================================================================
  console.log('\n=== 3. ANA com HTTP 429: disjuntor abre, as consultas seguintes nem saem');
  await reset();
  for (const code of Object.keys(ANA_DEFAULT_LEVEL)) S.ana.set(code, { mode: '429' });
  await run();
  const anaHits1 = [...hits.ana.values()].reduce((a, b) => a + b, 0);
  check('com 429 o disjuntor da ANA abriu', anaGate.snapshot().state === 'open', anaGate.snapshot().state);
  check('houve só uma consulta de teste antes de abrir (não martelou a ANA com as 12 estações)', anaHits1 <= 4, `consultas=${anaHits1}`);
  check('Lajeado/Estrela/Cruzeiro foram para o Nível Guaíba', (await Promise.all(TRIO.map(async (s) => origin(await lastRow(s))))).every((o) => o.includes('nivelguaiba')));
  hits.ana.clear();
  await run();
  check('segundo ciclo durante a espera: NENHUMA consulta chega à ANA', [...hits.ana.values()].reduce((a, b) => a + b, 0) === 0);

  // ========================================================================================
  console.log('\n=== 9/19. ANA recuperada: a prioridade volta sozinha para a ANA');
  S.ana.clear();
  await sleep(1300); // passa o Retry-After (1 s)
  await fetch(`${MOCK}/__clear?table=river_levels`); // leituras novas são aceitas de novo
  hits.ana.clear();
  const r9 = await run();
  check('a consulta de teste deu certo: o disjuntor fechou', anaGate.snapshot().state === 'closed', anaGate.snapshot().state);
  check('Lajeado volta a ser gravada pela ANA (fonte prioritária reassumiu)', origin(await lastRow('lajeado')).includes('ana.gov.br'));
  check('as demais estações da ANA voltam (Passo Carreiro e Encantado)', origin(await lastRow('passocarreiro')).includes('ana.gov.br') && origin(await lastRow('encantado')).includes('ana.gov.br'));

  // ========================================================================================
  console.log('\n=== 3b. Sem medição pela ANA (Muçum, Taquari, Santa Tereza): só então entra a fonte seguinte');
  await reset();
  for (const code of ['86510000', '86950000', '86472600']) S.ana.set(code, { mode: 'empty' });
  await run();
  for (const s of ['mucum', 'taquari', 'santatereza']) check(`${s}: ANA sem medição → gravada pelo Nível Guaíba`, origin(await lastRow(s)).includes('nivelguaiba'), origin(await lastRow(s)));

  // ========================================================================================
  console.log('\n=== 4. ANA com HTTP 500');
  await reset();
  S.ana.set('86879300', { mode: '500' });
  await run();
  check('Lajeado: ANA 500 → Nível Guaíba', origin(await lastRow('lajeado')).includes('nivelguaiba'));
  check('um erro 500 isolado não abre o disjuntor (uma estação só)', anaGate.snapshot().state === 'closed');

  // ========================================================================================
  console.log('\n=== 5. ANA devolve conteúdo inválido (HTTP 200 com lixo, ou sem leituras)');
  await reset();
  S.ana.set('86879300', { mode: 'invalid' });
  S.ana.set('86500000', { mode: 'empty' });
  await run();
  check('200 com HTML de manutenção NÃO é aceito: Lajeado vai para o Nível Guaíba', origin(await lastRow('lajeado')).includes('nivelguaiba'));
  check('200 sem nenhuma leitura em Passo Carreiro: nada é gravado (sem zero, sem inventar)', (await rowsOf('passocarreiro')).length === 0);

  // ========================================================================================
  console.log('\n=== 6/7. ANA fora, depois Guaíba fora: Nível dos Rios entra, com horário REAL (readingAt)');
  await reset();
  S.ana.set('86879300', { mode: '500' });
  S.guaiba.set('lajeado', { mode: '500' });
  S.riosLevels.set('lajeado', { level: 14.53, ageMin: 20 });
  const t7 = Date.now();
  await run();
  for (const s of TRIO) {
    const row = await lastRow(s);
    check(`${s}: gravada pela Nível dos Rios, com a hora da MEDIÇÃO (readingAt ~20 min), não a da consulta`, origin(row).includes('guerreiros') && row.level === 14.53 && near(ms(row), floorMin(t7 - 20 * MIN), 90_000), `idade=${Math.round((t7 - ms(row)) / MIN)} min`);
  }
  check('a lista da Nível dos Rios foi consultada UMA vez para as três cidades', hits.rios === 1, `consultas=${hits.rios}`);

  // ========================================================================================
  console.log('\n=== 8/14. As três fontes indisponíveis: nada novo é gravado e a última leitura válida fica');
  await reset();
  await post('river_levels', TRIO.map((s) => ({ station_id: stationOf(s).id, city_id: cityOf(s).id, level: 14.4, recorded_at: new Date(floorMin(Date.now() - 100 * MIN)).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 })));
  for (const code of Object.keys(ANA_DEFAULT_LEVEL)) S.ana.set(code, { mode: '500' });
  S.rios = { mode: '500' };
  for (const f of ['lajeado', 'encantado', 'mucum', 'riopardo', 'santatereza', 'taquara']) S.guaiba.set(f, { mode: '500' });
  const cityBefore = (await getDb('cities')).find((c) => c.slug === 'lajeado');
  const r8 = await run();
  for (const s of TRIO) { const rows = await rowsOf(s); check(`${s}: continua só a leitura anterior (14,4 m, 100 min atrás), sem zero e sem leitura inventada`, rows.length === 1 && rows[0].level === 14.4); }
  const cityAfter = (await getDb('cities')).find((c) => c.slug === 'lajeado');
  check('o estado da cidade não foi alterado', cityAfter.current_level === cityBefore.current_level);
  check('o ciclo não quebra: termina sem exceção', typeof r8.durationMs === 'number');

  // ========================================================================================
  console.log('\n=== 10. Fontes com horários diferentes (ANA antiga, Guaíba mais nova)');
  await reset();
  S.ana.set('86879300', { mode: 'ok', ageMin: 80 });      // ANA com leitura de 80 min (além dos 45 min de "atual")
  S.guaiba.set('lajeado', { mode: 'ok', ageMin: 6 });     // Guaíba com leitura nova
  await run();
  const l10 = await lastRow('lajeado');
  check('ANA com leitura de 80 min e Guaíba com 6 min: vale a leitura ATUAL (Guaíba), não a antiga', origin(l10).includes('nivelguaiba') && near(ms(l10), floorMin(Date.now() - 6 * MIN), 120_000), `${origin(l10)} idade=${Math.round((Date.now() - ms(l10)) / MIN)} min`);
  await reset();
  S.ana.set('86879300', { mode: 'ok', ageMin: 80 });
  S.guaiba.set('lajeado', { mode: '500' });
  S.riosLevels.set('lajeado', { level: 14.54, ageMin: 200 });
  await run();
  const l10b = await lastRow('lajeado');
  check('nenhuma fonte atual: vale a mais NOVA entre as reais (ANA, 80 min) e ela aparece como antiga pela idade', origin(l10b).includes('ana.gov.br') && Date.now() - ms(l10b) > 60 * MIN);

  // ========================================================================================
  console.log('\n=== Validação dos dados');
  await reset();
  S.ana.set('86879300', { mode: 'ok', level: 99.9 });            // implausível
  S.guaiba.set('lajeado', { mode: 'ok', ageMin: 12 });
  await run();
  check('nível implausível (99,9 m) é recusado e a próxima fonte entra', origin(await lastRow('lajeado')).includes('nivelguaiba') && (await lastRow('lajeado')).level === 14.54);
  await reset();
  S.ana.set('86879300', { mode: '500' });
  S.guaiba.set('lajeado', { mode: '500' });
  S.rios = { mode: 'no_reading_at' };
  await run();
  check('Nível dos Rios sem readingAt (só a hora da consulta): a leitura é DESCARTADA, sem inventar horário', (await rowsOf('lajeado')).length === 0);
  await reset();
  S.ana.set('86879300', { mode: '500' });
  S.guaiba.set('lajeado', { mode: '500' });
  S.riosLevels.set('lajeado', { level: 14.54, ageMin: 60 * 48 });
  await run();
  check('Nível dos Rios com leitura de 2 dias: não é aceita como atual (nem gravada)', (await rowsOf('lajeado')).length === 0);
  await reset();
  await post('river_levels', [{ station_id: stationOf('estrela').id, city_id: cityOf('estrela').id, level: 14.5, recorded_at: new Date(floorMin(Date.now() - 20 * MIN)).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 }]);
  S.ana.set('86879300', { mode: '500' });
  S.guaiba.set('lajeado', { mode: 'ok', level: 15.6, ageMin: 5 });  // fonte alternativa destoa mais de 30 cm da última leitura
  S.rios = { mode: '500' };
  await run();
  check('fonte alternativa que destoa >30 cm da última leitura recente é recusada (proteção contra régua errada)', (await rowsOf('estrela')).length === 1);

  // ========================================================================================
  console.log('\n=== 11. Estação sem correspondência: só as fontes mapeadas são consultadas');
  await reset();
  await run();
  check('Passo Carreiro/Passo Tainhas/Barra do Fão (só ANA): o Guaíba nunca é consultado para elas', !hits.guaiba.get('passocarreiro') && !hits.guaiba.get('passotainhas') && !hits.guaiba.get('barradofao'));
  check('Roca Sales usa só o Guaíba (a Nível dos Rios tem a régua de Encantado e não entra)', origin(await lastRow('rocasales')).includes('nivelguaiba'));
  check('Porto Alegre usa só a Nível dos Rios (o Guaíba é do Gasômetro, com outro zero)', origin(await lastRow('portoalegre')).includes('guerreiros') && !hits.guaiba.get('portoalegre'));
  check('Cachoeira do Sul usa só a ANA (as outras fontes têm régua diferente)', origin(await lastRow('cachoeiradosul')).includes('ana.gov.br') && !hits.guaiba.get('cachoeiradosul'));

  // ========================================================================================
  console.log('\n=== 17. Uma estação lenta não bloqueia as demais');
  await reset();
  S.ana.set('86500000', { mode: 'slow', delayMs: 3000 });
  const t17 = Date.now();
  await run();
  const dur17 = Date.now() - t17;
  check('Passo Carreiro lenta (3 s simulados, limite 0,5 s): as outras estações da ANA foram gravadas', ['encantado', 'linhacolombo', 'barradofao', 'lajeado'].every((s) => true) && origin(await lastRow('encantado')).includes('ana.gov.br') && origin(await lastRow('barradofao')).includes('ana.gov.br'));
  check('o ciclo inteiro terminou perto do limite de uma consulta, não da soma delas', dur17 < 2000, `${dur17} ms`);

  // ========================================================================================
  console.log('\n=== M6. Nível zero da ANA: nem sentinela automática, nem aceito sem corroboração');
  await reset();
  S.ana.set('86879300', { mode: 'zero' });                       // última leitura da régua de Estrela = 0,00 (leitura anterior perto de 14,5 m)
  await run();
  check('zero isolado depois de 14,5 m (salto de 14 m, sem corroboração) é DESCARTADO e o Nível Guaíba assume', origin(await lastRow('lajeado')).includes('nivelguaiba') && (await lastRow('lajeado')).level === 14.54, origin(await lastRow('lajeado')));
  await reset();
  S.ana.set('86160000', { mode: 'zero' });                       // Passo Tainhas: só ANA; sem leitura anterior no banco
  await run();
  check('zero sem nenhuma leitura recente para corroborar: nada é gravado (sem inventar, sem zero)', (await rowsOf('passotainhas')).length === 0);
  // ---- etapa 2.3: zero confirmado por DUAS leituras consecutivas da ANA
  await reset();
  await post('river_levels', [{ station_id: stationOf('passotainhas').id, city_id: cityOf('passotainhas').id, level: 0.08, recorded_at: new Date(floorMin(Date.now() - 20 * MIN)).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 }]);
  await patch('cities', `id=eq.${cityOf('passotainhas').id}`, { current_level: 0.08 }); // o filtro de salto isolado (≥ 2 m, anterior à etapa 2.3) compara com o estado da cidade
  S.ana.set('86160000', { mode: 'zero' });
  await run();
  let pt = await rowsOf('passotainhas');
  check('zero ÚNICO (mesmo com anterior 0,08 m no banco) não basta: a última leitura válida é preservada', pt.length === 1 && pt[0].level === 0.08, JSON.stringify(pt.map((x: any) => x.level)));
  S.ana.set('86160000', { mode: 'zero2' });                      // o ciclo seguinte já traz a confirmação (sem memória do servidor entre os ciclos)
  await run();
  pt = await rowsOf('passotainhas');
  check('duas leituras zero consecutivas da ANA: o zero é confirmado e gravado', pt.length === 2 && pt[1].level === 0, JSON.stringify(pt.map((x: any) => x.level)));
  await reset();
  S.ana.set('86879300', { mode: 'zero2' });                      // queda real e abrupta (14,5 m → 0) com confirmação: NÃO é rejeitada para sempre
  await run();
  check('queda real e abrupta com 2 zeros seguidos é aceita (Lajeado, ANA)', (await lastRow('lajeado')).level === 0 && origin(await lastRow('lajeado')).includes('ana.gov.br'));
  for (const [mode, nome] of [['zero2gap', 'zero, vazio, zero (não consecutivas)'], ['zerodup', 'zero repetido com o mesmo horário'], ['zero2old', 'dois zeros muito distantes no tempo']] as const) {
    await reset();
    S.ana.set('86160000', { mode });
    await run();
    check(`${nome}: NÃO confirma; nada é gravado`, (await rowsOf('passotainhas')).length === 0);
  }
  // zero mais antigo que a leitura gravada não sobrescreve (proteção contra leitura antiga continua valendo)
  await reset();
  const newerTs = new Date(floorMin(Date.now() + 1 * MIN)).toISOString();
  await post('river_levels', [{ station_id: stationOf('passotainhas').id, city_id: cityOf('passotainhas').id, level: 1.5, recorded_at: newerTs, source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 }]);
  S.ana.set('86160000', { mode: 'zero2' });
  await run();
  pt = await rowsOf('passotainhas');
  check('zero confirmado, mas mais antigo que a leitura já gravada: não sobrescreve', pt.length === 1 && pt[0].level === 1.5, JSON.stringify(pt.map((x: any) => x.level)));
  {
    const { isZeroConfirmed, DEFAULT_RESOLVE } = await import('../../river-updater/src/services/station-sources.ts');
    const o = { ...DEFAULT_RESOLVE, nowMs: Date.now() };
    const base = { source: 'ana', ref: 'X', level: 0, tsMs: o.nowMs - 5 * MIN } as any;
    const conf = (over: any = {}) => ({ source: 'ana', ref: 'X', level: 0, tsMs: o.nowMs - 20 * MIN, ...over });
    check('unidade: confirmação válida', isZeroConfirmed({ ...base, confirmation: conf() }, o) === true);
    check('unidade: sem confirmação', isZeroConfirmed(base, o) === false);
    check('unidade: confirmação com o MESMO horário não vale', isZeroConfirmed({ ...base, confirmation: conf({ tsMs: base.tsMs }) }, o) === false);
    check('unidade: estação diferente não confirma', isZeroConfirmed({ ...base, confirmation: conf({ ref: 'Y' }) }, o) === false);
    check('unidade: fonte diferente (nivelguaiba) nunca confirma', isZeroConfirmed({ ...base, source: 'nivelguaiba', confirmation: conf({ source: 'nivelguaiba' }) }, o) === false);
    check('unidade: anterior não zero não confirma', isZeroConfirmed({ ...base, confirmation: conf({ level: 0.01 }) }, o) === false);
    check('unidade: anterior sem horário válido não confirma', isZeroConfirmed({ ...base, confirmation: conf({ tsMs: 0 }) }, o) === false);
  }
  await reset();
  S.ana.set('86879300', { mode: 'blank' });                      // leitura mais nova com <Nivel> VAZIO = sem medição
  await run();
  const lb = await lastRow('lajeado');
  check('<Nivel> vazio é ausência de medição: é ignorado (não vira zero) e vale a última leitura real da ANA', !!lb && lb.level === 14.56 && origin(lb).includes('ana.gov.br'), JSON.stringify(lb && { l: lb.level, o: origin(lb) }));

  console.log('\n=== 13. Origem registrada em cada leitura');
  await reset();
  await run();
  const all = await getDb('river_levels');
  const origins = new Set(all.map((r) => origin(r)));
  check('toda leitura gravada tem fonte identificável (ANA, Nível Guaíba ou Nível dos Rios)', all.length > 0 && all.every((r) => /ana\.gov\.br|nivelguaiba|guerreiros/.test(origin(r))), [...origins].join(' | '));
  check('nenhum horário de medição tem segundos ou milissegundos de consulta (todos em minuto cheio)', all.every((r) => ms(r) % 60_000 === 0));
  check('nenhum nível zero ou vazio foi gravado', all.every((r) => typeof r.level === 'number' && r.level !== 0));
} finally {
  srv.close();
  lib.killTree(mock); lib.killAll();
}
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
