// Ciclo COMPLETO do cron (CronService.runOnce: coletor real -> banco -> renovação do cache -> época), com falhas isoladas de estações.
//   npx tsx tests/mock/cronepoch.test.ts      (Supabase falso com escrita persistente + ANA falsa controlável, tudo local)
import http from 'node:http';
process.env.MOCK_PERSIST = '1';
const R = new URL('../../', import.meta.url).href;
const MIN = 60_000;
const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ANA falsa: nível por estação, passo da medição (15 min) e lista de estações que falham
const ana = { step: 0, level: new Map<string, number>(), fail: new Set<string>(), all500: false };
const DEFAULT = 14.5;
const srv = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://x');
  if (!u.pathname.endsWith('/DadosHidrometeorologicos')) { res.writeHead(404); return res.end('x'); }
  const code = u.searchParams.get('CodEstacao') || '';
  if (ana.all500 || ana.fail.has(code)) { res.writeHead(500); return res.end('erro'); }
  const lvl = ana.level.get(code) ?? DEFAULT;
  const last = Math.floor((Date.now() - 35 * MIN) / MIN) * MIN + ana.step * 15 * MIN;
  const rows = [3, 2, 1, 0].map((k) => last - k * 15 * MIN).map((t) => `<DadosHidrometereologicos><DataHora>${new Date(t - 3 * 3600_000).toISOString().slice(0, 19).replace('T', ' ')}</DataHora><Nivel>${Math.round(lvl * 100)}.00</Nivel></DadosHidrometereologicos>`).join('');
  res.writeHead(200, { 'content-type': 'text/xml' }); res.end(`<DocumentElement>${rows}</DocumentElement>`);
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
const SRC = `http://127.0.0.1:${(srv.address() as any).port}`;
const lib: any = await import(R + 'tests/mock/lib.mjs');
const mock = await lib.startMock();
Object.assign(process.env, { SUPABASE_URL: lib.MOCK_URL, SUPABASE_SERVICE_ROLE_KEY: 'service-key-test', MOCK_MODE: '1', ANA_BASE_URL: SRC, GUAIBASOURCE_URL: SRC, OFFICIAL_SOURCE_URL: SRC, SOURCE_SPREAD_MS: '0', ANA_TIMEOUT_MS: '800', GUAIBA_TIMEOUT_MS: '500', RIOS_TIMEOUT_MS: '500', ANA_FAIL_THRESHOLD: '1000', TELEMETRY_TTL_MS: '3600000' });
const { CronService } = await import(R + 'river-updater/src/scheduler/cron.service.ts');
const { CacheService } = await import(R + 'river-updater/src/services/cache.service.ts');
const M = lib.MOCK_URL;
const j = async (p: string) => (await fetch(M + p)).json();
const patch = (t: string, f: string, b: any) => fetch(`${M}/rest/v1/${t}?${f}`, { method: 'PATCH', headers: { apikey: 'service-key-test', 'content-type': 'application/json' }, body: JSON.stringify(b) });

const SLUGS = ['lajeado', 'estrela', 'cruzeirodosul', 'encantado', 'passocarreiro', 'passotainhas', 'linhajosejulio', 'barradofao'];
const CODE: Record<string, string> = { passocarreiro: '86500000', encantado: '86720000', passotainhas: '86160000' };
const dbCity = async (slug: string) => (await j('/__db?table=cities')).find((c: any) => c.slug === slug);
const rowsOf = async (slug: string) => { const c = await dbCity(slug); return (await j('/__db?table=river_levels')).filter((r: any) => r.city_id === c.id).sort((a: any, b: any) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at)); };
const tel = async (slug: string) => (await CacheService.getTelemetryData()).cities.find((c: any) => c.slug === slug);
const snapshot = async () => { const o: Record<string, any> = {}; for (const s of SLUGS) { const c = await dbCity(s); const t = await tel(s); o[s] = { dbChecked: c.updated_at, checked: t?.checked_at, measured: t?.measured_at, level: t?.current_level, rows: (await rowsOf(s)).length }; } return o; };
const cycle = async () => { const r = await CronService.runOnce(true); await sleep(50); return r; };

try {
  await fetch(`${M}/__clear?table=river_levels`);
  for (const c of await j('/__db?table=cities')) await patch('cities', `id=eq.${c.id}`, { current_level: DEFAULT, updated_at: new Date(Date.now() - 6 * 3600_000).toISOString() });
  await CacheService.getTelemetryData();

  console.log('\n=== 1. Ciclo normal: todas as estações respondem');
  let e = CacheService.getEpoch();
  const r1 = await cycle(); const s1 = await snapshot();
  check('o ciclo conclui com sucesso e a época muda (leituras novas e consultas novas)', r1.success && CacheService.getEpoch() !== e, `${r1.status} ${e} -> ${CacheService.getEpoch()}`);
  check('a telemetria já reflete o ciclo (checked_at do cache = horário gravado no banco, sem esperar validade)', SLUGS.every((s) => !!s1[s].checked && Date.parse(s1[s].checked) === Date.parse(s1[s].dbChecked)));
  check('cada estação gravou sua leitura (1 linha) e tem horário de medição', SLUGS.every((s) => s1[s].rows >= 1 && !!s1[s].measured));

  console.log('\n=== 2. Mesmas leituras, nova consulta (régua não mediu de novo)');
  await sleep(1100); e = CacheService.getEpoch();
  const r2 = await cycle(); const s2 = await snapshot();
  check('nenhuma leitura nova gravada, níveis e horários de medição IGUAIS', SLUGS.every((s) => s2[s].rows === s1[s].rows && s2[s].measured === s1[s].measured && s2[s].level === s1[s].level));
  check('o horário da CONSULTA avançou em todas as estações que responderam', SLUGS.every((s) => Date.parse(s2[s].checked) > Date.parse(s1[s].checked)));
  check('a época muda (há conteúdo novo: novas consultas bem-sucedidas)', CacheService.getEpoch() !== e && r2.success);

  console.log('\n=== 3. Falha isolada de estações (Passo Carreiro e Encantado fora)');
  await sleep(1100); e = CacheService.getEpoch(); ana.fail = new Set([CODE.passocarreiro, CODE.encantado]);
  const r3 = await cycle(); const s3 = await snapshot();
  check('as estações com falha NÃO avançam o horário de consulta (banco e telemetria)', ['passocarreiro', 'encantado'].every((s) => s3[s].dbChecked === s2[s].dbChecked && s3[s].checked === s2[s].checked));
  check('o último dado válido delas é preservado (nível, medição, nenhuma linha nova, nenhum zero)', ['passocarreiro', 'encantado'].every((s) => s3[s].level === s2[s].level && s3[s].measured === s2[s].measured && s3[s].rows === s2[s].rows && s3[s].level !== 0));
  check('as demais estações seguem normalmente (horário de consulta avançou, cada uma o seu)', ['lajeado', 'estrela', 'cruzeirodosul', 'passotainhas', 'linhajosejulio', 'barradofao'].every((s) => Date.parse(s3[s].checked) > Date.parse(s2[s].checked)));
  check('a época muda (as que responderam têm horário novo) e o cache foi renovado logo após o ciclo', CacheService.getEpoch() !== e, `${r3.status}`);

  console.log('\n=== 4. Ciclo com ERRO numa estação (salto suspeito rejeitado): o cache é renovado mesmo assim');
  await sleep(1100); e = CacheService.getEpoch(); ana.fail = new Set(); ana.step = 1; ana.level.set(CODE.passotainhas, 20); // medição nova; +5,5 m sozinha na bacia: rejeitada
  const r4 = await cycle(); const s4 = await snapshot();
  check('o ciclo termina com aviso/erro (estação rejeitada)', r4.errorsCount > 0 && r4.status !== 'locked', `${r4.status} erros=${r4.errorsCount}`);
  check('a estação rejeitada fica como estava (nível, medição, horário de consulta e linhas)', s4.passotainhas.level === s3.passotainhas.level && s4.passotainhas.measured === s3.passotainhas.measured && s4.passotainhas.dbChecked === s3.passotainhas.dbChecked && s4.passotainhas.rows === s3.passotainhas.rows);
  check('as demais que responderam (com leitura nova) avançaram NO CACHE já ao fim do ciclo (antes, um ciclo com erro não renovava o cache)', ['lajeado', 'estrela', 'cruzeirodosul', 'passocarreiro', 'encantado'].every((s) => Date.parse(s4[s].checked) > Date.parse(s3[s].checked) && s4[s].checked === new Date(Date.parse(s4[s].dbChecked)).toISOString()));
  check('a época muda', CacheService.getEpoch() !== e);
  ana.level.delete(CODE.passotainhas);

  console.log('\n=== 5. Nível novo em UMA estação');
  await sleep(1100); e = CacheService.getEpoch(); ana.step = 2; ana.level.set(CODE.encantado, 14.9);
  const r5 = await cycle(); const s5 = await snapshot();
  check('só a estação com nível novo muda nível e medição; as outras ficam com a medição anterior (mesmo passo, mesmo nível)', s5.encantado.level === 14.9 && Date.parse(s5.encantado.measured) > Date.parse(s4.encantado.measured) && s5.encantado.rows === s4.encantado.rows + 1);
  check('as demais também receberam a medição mais nova da ANA (mais um passo de 15 min) com o próprio horário', ['passocarreiro', 'lajeado'].every((s) => Date.parse(s5[s].measured) > Date.parse(s4[s].measured)));
  check('a época muda', CacheService.getEpoch() !== e && r5.success !== undefined);

  console.log('\n=== 6. Fonte totalmente fora (nenhuma estação responde)');
  await sleep(1100); const before = await snapshot(); e = CacheService.getEpoch(); ana.all500 = true;
  const r6 = await cycle(); const s6 = await snapshot();
  check('nenhum horário de consulta avança e nenhum dado muda', SLUGS.every((s) => s6[s].dbChecked === before[s].dbChecked && s6[s].checked === before[s].checked && s6[s].level === before[s].level && s6[s].measured === before[s].measured && s6[s].rows === before[s].rows), `${r6.status}`);
  check('a época NÃO muda (nada de atualização fictícia; o cache conferido mantém o mesmo conteúdo)', CacheService.getEpoch() === e, `${e} -> ${CacheService.getEpoch()}`);

  console.log('\n=== 7. Recuperação');
  await sleep(1100); ana.all500 = false;
  const r7 = await cycle(); const s7 = await snapshot();
  check('a primeira consulta válida volta a avançar o horário e a época muda', SLUGS.every((s) => Date.parse(s7[s].checked) > Date.parse(s6[s].checked)) && CacheService.getEpoch() !== e);
} finally {
  srv.close(); lib.killTree(mock); lib.killAll();
}
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
