// Horário da CONSULTA (checked_at) x horário da MEDIÇÃO (measured_at). npx tsx tests/mock/checktime.test.ts
//  Parte 1: regra de apresentação (pura). Parte 2: servidor de verdade em processo (coletor + Supabase falso + ANA falsa controlável).
import http from 'node:http';
process.env.MOCK_PERSIST = '1';
const R = new URL('../../', import.meta.url).href;
const MIN = 60_000;
const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- Parte 1
// @ts-ignore
const { checkInfo, CHECK_STALE_MIN } = await import(R + 'src/lib/checkTime.ts');
const at = (h: number, m: number) => new Date(Date.UTC(2026, 10, 6, h + 3, m)).getTime(); // horário de Brasília -> UTC
console.log('\n=== Apresentação (limite de 60 min)');
check('limite padrão = 60 min', CHECK_STALE_MIN === 60);
let i = checkInfo({ checked_at: new Date(at(17, 0)).toISOString(), measured_at: new Date(at(16, 30)).toISOString() }, at(17, 0));
check('1) consulta às 17h com medição das 16h30: "Atualizado às 17:00", sem destacar a medição', i.label === 'Atualizado às 17:00' && !i.stale && i.measureLine === null, JSON.stringify(i));
i = checkInfo({ checked_at: new Date(at(17, 5)).toISOString(), measured_at: new Date(at(16, 30)).toISOString() }, at(17, 5));
check('2) nova consulta às 17h05 com a MESMA medição: "Atualizado às 17:05"', i.label === 'Atualizado às 17:05' && i.measureLine === null);
i = checkInfo({ checked_at: new Date(at(17, 10)).toISOString(), measured_at: new Date(at(17, 5)).toISOString() }, at(17, 10));
check('3) consulta com medição nova: horário da consulta avança e a medição não é destacada', i.label === 'Atualizado às 17:10' && i.measureLine === null);
i = checkInfo({ checked_at: new Date(at(16, 0)).toISOString(), measured_at: new Date(at(15, 45)).toISOString() }, at(17, 30));
check('5) 90 min sem consulta bem-sucedida: desatualizado, com a última atualização e "Última leitura na régua: 15:45"', i.stale && /^Desatualizado: última atualização às 16:00 \(há 90 min\)$/.test(i.label) && i.measureLine === 'Última leitura na régua: 15:45', JSON.stringify(i));
i = checkInfo({ checked_at: new Date(at(16, 31)).toISOString(), measured_at: new Date(at(15, 45)).toISOString() }, at(17, 30));
check('59 min depois da consulta: ainda normal (limite é 60)', !i.stale && i.measureLine === null, i.label);
i = checkInfo({ checked_at: new Date(at(16, 30)).toISOString(), measured_at: new Date(at(15, 45)).toISOString() }, at(17, 30));
check('exatamente 60 min: desatualizado', i.stale);
i = checkInfo({ checked_at: new Date(at(17, 20)).toISOString(), measured_at: new Date(at(15, 45)).toISOString() }, at(17, 30));
check('6) recuperação: nova consulta válida volta à apresentação normal', !i.stale && i.label === 'Atualizado às 17:20' && i.measureLine === null);
i = checkInfo({ checked_at: new Date(at(10, 0)).toISOString(), measured_at: null }, at(17, 30));
check('desatualizado sem horário de medição confirmado: não inventa "Última leitura na régua"', i.stale && i.measureLine === null);
i = checkInfo({ checked_at: null, measured_at: new Date(at(16, 0)).toISOString() }, at(17, 30));
check('sem consulta registrada: desatualizado (nunca usa a medição como horário de atualização)', i.stale && !/Atualizado às/.test(i.label) && i.measureLine === 'Última leitura na régua: 16:00', JSON.stringify(i));
i = checkInfo({ checked_at: new Date(at(8, 0)).toISOString(), measured_at: new Date(at(7, 0)).toISOString() }, at(17, 30) + 0);
const old = checkInfo({ checked_at: new Date(at(17, 0) - 86400000).toISOString(), measured_at: new Date(at(16, 30) - 86400000).toISOString() }, at(17, 30));
check('leitura de ontem leva a data (dd/mm) junto da hora', /05\/11 17:00/.test(old.label) && /05\/11 16:30/.test(old.measureLine || ''), JSON.stringify(old));
check('limite configurável (parâmetro): 20 min', checkInfo({ checked_at: new Date(at(17, 0)).toISOString() }, at(17, 30), 20).stale === true);

// @ts-ignore
const { relabelCities } = await import(R + 'src/lib/checkTime.ts');
console.log('\n=== Reavaliação local (sem buscar no servidor)');
const fresh = [{ checked_at: new Date(at(17, 0)).toISOString(), measured_at: new Date(at(16, 30)).toISOString(), last_updated: 'Atualizado às 17:00', measure_line: null, check_stale: false }];
check('nada mudou com o relógio: devolve a MESMA lista (a tela não é redesenhada)', relabelCities(fresh, at(17, 10)) === fresh);
const rel = relabelCities(fresh, at(18, 30));
check('passou de 60 min sem consulta bem-sucedida: vira "Desatualizado" com a leitura da régua, sem buscar nada e sem alterar os horários', rel !== fresh && rel[0].check_stale === true && /^Desatualizado/.test(rel[0].last_updated) && rel[0].measure_line === 'Última leitura na régua: 16:30' && rel[0].checked_at === fresh[0].checked_at);
const noCheck = [{ last_updated: 'x' }];
check('cidade sem horário de consulta não é alterada', relabelCities(noCheck as any, at(18, 30)) === noCheck);

// ---------------------------------------------------------------- Parte 2: servidor
const ana = { mode: 'ok' as 'ok' | '500' | 'empty' | 'invalid', step: 0, level: 14.5, failCodes: new Set<string>() };
const srv = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://x');
  if (!u.pathname.endsWith('/DadosHidrometeorologicos')) { res.writeHead(404); return res.end('x'); }
  const code = u.searchParams.get('CodEstacao') || '';
  if (ana.mode === '500' || ana.failCodes.has(code)) { res.writeHead(500); return res.end('erro'); }
  if (ana.mode === 'empty') { res.writeHead(200); return res.end('<DocumentElement></DocumentElement>'); }
  if (ana.mode === 'invalid') { res.writeHead(200); return res.end('<html>manutencao</html>'); }
  const now = Date.now();
  // medição mais nova = 20 min atrás + (ana.step) * 15 min; a ANA publica de 15 em 15 min
  const last = Math.floor((now - 20 * MIN) / MIN) * MIN + ana.step * 15 * MIN;
  const pts = [3, 2, 1, 0].map((k) => last - k * 15 * MIN);
  const rows = pts.map((t) => `<DadosHidrometereologicos><DataHora>${new Date(t - 3 * 3600_000).toISOString().slice(0, 19).replace('T', ' ')}</DataHora><Nivel>${Math.round(ana.level * 100)}.00</Nivel></DadosHidrometereologicos>`).join('');
  res.writeHead(200, { 'content-type': 'text/xml' }); res.end(`<DocumentElement>${rows}</DocumentElement>`);
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
const SRC = `http://127.0.0.1:${(srv.address() as any).port}`;
const lib: any = await import(R + 'tests/mock/lib.mjs');
const mock = await lib.startMock();
Object.assign(process.env, { SUPABASE_URL: lib.MOCK_URL, SUPABASE_SERVICE_ROLE_KEY: 'service-key-test', MOCK_MODE: '1', ANA_BASE_URL: SRC, GUAIBASOURCE_URL: SRC, OFFICIAL_SOURCE_URL: SRC, SOURCE_SPREAD_MS: '0', ANA_TIMEOUT_MS: '800', GUAIBA_TIMEOUT_MS: '500', RIOS_TIMEOUT_MS: '500', ANA_FAIL_THRESHOLD: '1000' });
const { RiverCollector } = await import(R + 'river-updater/src/collectors/river.collector.ts');
const { CacheService } = await import(R + 'river-updater/src/services/cache.service.ts');
const M = lib.MOCK_URL;
const j = async (p: string) => (await fetch(M + p)).json();
const patch = (t: string, f: string, b: any) => fetch(`${M}/rest/v1/${t}?${f}`, { method: 'PATCH', headers: { apikey: 'service-key-test', 'content-type': 'application/json' }, body: JSON.stringify(b) });
const cityRow = async (slug: string) => (await j('/__db?table=cities')).find((c: any) => c.slug === slug);
const readingsOf = async (slug: string) => { const c = await cityRow(slug); return (await j('/__db?table=river_levels')).filter((r: any) => r.city_id === c.id).sort((a: any, b: any) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at)); };
const run = () => RiverCollector.executeCollection();
const telem = async (slug: string) => { await (CacheService as any).refreshTelemetryCache(); const d = await CacheService.getTelemetryData(); return d.cities.find((c: any) => c.slug === slug); };

try {
  await fetch(`${M}/__clear?table=river_levels`);
  for (const c of await j('/__db?table=cities')) await patch('cities', `id=eq.${c.id}`, { current_level: 14.5, updated_at: new Date(Date.now() - 6 * 3600_000).toISOString() });
  console.log('\n=== Servidor: horário da consulta x horário da medição');
  await run();
  const c1 = await cityRow('passocarreiro'); const r1 = await readingsOf('passocarreiro'); const t1 = Date.parse(c1.updated_at);
  check('1ª consulta: leitura gravada e checked_at (cities.updated_at) = agora', r1.length === 1 && Date.now() - t1 < 60_000, `leituras=${r1.length}`);
  const tel1 = await telem('passocarreiro');
  check('telemetria separa os dois: measured_at = horário da régua; checked_at = consulta', tel1.measured_at === r1[0].recorded_at && Date.parse(tel1.checked_at) === t1 && tel1.measured_at !== tel1.checked_at, `${tel1.measured_at} | ${tel1.checked_at}`);

  await sleep(1100);
  await run();                                                // 2) a mesma medição, nível igual
  const c2 = await cityRow('passocarreiro'); const r2 = await readingsOf('passocarreiro'); const tel2 = await telem('passocarreiro');
  check('2) mesma medição e mesmo nível: o horário da CONSULTA avança', Date.parse(c2.updated_at) > t1, `${c1.updated_at} -> ${c2.updated_at}`);
  check('2) o histórico original não muda (nenhuma leitura nova) e measured_at fica igual', r2.length === 1 && r2[0].recorded_at === r1[0].recorded_at && tel2.measured_at === tel1.measured_at);
  check('2) o nível mostrado continua o mesmo', tel2.current_level === tel1.current_level);

  await sleep(1100);
  ana.step = 1; ana.level = 14.8;                              // 3) medição nova com nível diferente
  await run();
  const r3 = await readingsOf('passocarreiro'); const tel3 = await telem('passocarreiro'); const c3 = await cityRow('passocarreiro');
  check('3) nível novo: leitura gravada, nível e measured_at atualizados', r3.length === 2 && tel3.current_level === 14.8 && Date.parse(tel3.measured_at) > Date.parse(tel1.measured_at));
  check('3) e a consulta também avança', Date.parse(c3.updated_at) > Date.parse(c2.updated_at));

  await sleep(1100);
  for (const mode of ['500', 'empty', 'invalid'] as const) {   // 4) consulta que falha NÃO avança o horário e preserva o último dado válido
    ana.mode = mode;
    const before = await cityRow('passocarreiro'); const rBefore = (await readingsOf('passocarreiro')).length;
    await run();
    const after = await cityRow('passocarreiro'); const t = await telem('passocarreiro');
    check(`4) ${mode === '500' ? 'erro HTTP 500' : mode === 'empty' ? 'resposta vazia' : 'conteúdo inválido'}: checked_at não avança`, after.updated_at === before.updated_at, `${before.updated_at} | ${after.updated_at}`);
    check(`4) ${mode}: último nível e horário da medição preservados, nenhuma leitura nova`, t.current_level === 14.8 && t.measured_at === tel3.measured_at && (await readingsOf('passocarreiro')).length === rBefore);
  }

  ana.mode = 'ok'; ana.failCodes = new Set(['86500000']);     // 7) estações diferentes: Passo Carreiro (86500000) falha, Encantado segue
  const encBefore = await cityRow('encantado'); const pcBefore = await cityRow('passocarreiro');
  await sleep(1100); await run();
  const encAfter = await cityRow('encantado'); const pcAfter = await cityRow('passocarreiro');
  check('7) uma estação falha e outra funciona: cada uma mantém o próprio horário de consulta', Date.parse(encAfter.updated_at) > Date.parse(encBefore.updated_at) && pcAfter.updated_at === pcBefore.updated_at);

  ana.failCodes = new Set();                                   // 6) recuperação: a próxima consulta válida avança de novo
  await sleep(1100); await run();
  const pcRec = await cityRow('passocarreiro'); const telRec = await telem('passocarreiro');
  check('6) recuperação: consulta válida volta a avançar o horário', Date.parse(pcRec.updated_at) > Date.parse(pcAfter.updated_at) && Date.parse(telRec.checked_at) === Date.parse(pcRec.updated_at));

  // Régua compartilhada: as três cidades são tratadas separadamente, sem leitura fictícia
  const tri = ['lajeado', 'estrela', 'cruzeirodosul'];
  const rowsTri = await Promise.all(tri.map(readingsOf));
  check('régua compartilhada: cada cidade tem seu próprio registro de medição (sem duplicar nem inventar)', rowsTri.every((r) => r.length >= 1 && r.every((x: any) => Number.isFinite(x.level))));
  const checkedTri = await Promise.all(tri.map(async (s) => (await cityRow(s)).updated_at));
  check('régua compartilhada: as três têm horário de consulta próprio e recente', checkedTri.every((t) => Date.now() - Date.parse(t) < 60_000));
} finally {
  srv.close(); lib.killTree(mock); lib.killAll();
}
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
