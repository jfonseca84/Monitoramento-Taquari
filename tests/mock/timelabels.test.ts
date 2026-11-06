// M3 e M4: horário de medição CONFIRMADO x horário de consulta; rótulo ÚNICO da fonte. Servidor real + Supabase falso persistente.
//   npx tsx tests/mock/timelabels.test.ts
import http from 'node:http';

const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const MIN = 60_000;
process.env.MOCK_PERSIST = '1';
// @ts-ignore
const lib = await import('./lib.mjs');
const mock = await lib.startMock();
const M = lib.MOCK_URL;
const dbGet = async (t: string) => (await fetch(`${M}/__db?table=${t}`)).json();
const post = (rows: any[]) => fetch(`${M}/rest/v1/river_levels`, { method: 'POST', headers: { apikey: 'service-key-test', 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(rows) });
const get = (port: number, p: string) => new Promise<{ status: number; body: string }>((res) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, headers: { 'accept-encoding': 'identity', 'x-forwarded-for': '198.51.100.9, 46.151.194.130', 'x-real-ip': '198.51.100.9' } }, (x) => { const c: Buffer[] = []; x.on('data', (d) => c.push(d)); x.on('end', () => res({ status: x.statusCode || 0, body: Buffer.concat(c).toString() })); });
  r.on('error', () => res({ status: 0, body: '' })); r.end();
});
const j = (r: { body: string }) => JSON.parse(r.body);

try {
  const cities: any[] = await dbGet('cities'); const stations: any[] = await dbGet('stations');
  const LAJ = cities.find((c) => c.slug === 'lajeado'); const EST = cities.find((c) => c.slug === 'estrela'); const MUC = cities.find((c) => c.slug === 'mucum');
  const stOf = (c: any) => stations.find((s) => s.city_id === c.id);
  const now = Math.floor(Date.now() / MIN) * MIN;
  const real = now - 20 * MIN;                      // medição real, em minuto cheio
  const stamp = new Date(now - 2 * MIN + 37_123);   // horário de CONSULTA (segundos e milissegundos), mais novo que a medição
  // Lajeado: uma leitura real (ANA, 14,50 m) e, MAIS NOVA, uma linha antiga da niveldosrios com hora de consulta (14,90 m)
  await fetch(`${M}/__clear?table=river_levels`);
  await post([
    { station_id: stOf(LAJ).id, city_id: LAJ.id, level: 14.5, recorded_at: new Date(real).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 },
    { station_id: stOf(LAJ).id, city_id: LAJ.id, level: 14.9, recorded_at: stamp.toISOString(), source_origin: 'niveldosrios.guerreirosdohumaita.com.br', trend: 'estavel', rate_of_change: 0 },
    // Estrela: SÓ linhas antigas com hora de consulta
    { station_id: stOf(EST).id, city_id: EST.id, level: 14.8, recorded_at: stamp.toISOString(), source_origin: 'niveldosrios.guerreirosdohumaita.com.br', trend: 'estavel', rate_of_change: 0 },
    // Muçum: leitura real do Guaíba e outra da Nível dos Rios (minuto cheio, horário real da medição)
    { station_id: stOf(MUC).id, city_id: MUC.id, level: 6.1, recorded_at: new Date(real - 15 * MIN).toISOString(), source_origin: 'nivelguaiba.com.br', trend: 'estavel', rate_of_change: 0 },
    { station_id: stOf(MUC).id, city_id: MUC.id, level: 6.2, recorded_at: new Date(real).toISOString(), source_origin: 'niveldosrios.guerreirosdohumaita.com.br', trend: 'estavel', rate_of_change: 0 }
  ]);
  const w = await lib.startWorker({});
  const tel = j(await get(w.port, '/api/telemetry'));
  const cL = tel.cities.find((c: any) => c.slug === 'lajeado'); const cE = tel.cities.find((c: any) => c.slug === 'estrela'); const cM = tel.cities.find((c: any) => c.slug === 'mucum');

  console.log('\n=== M3. Horário de consulta nunca aparece como horário de medição');
  check('Lajeado: a "última leitura" é a de horário CONFIRMADO (14,50 m, minuto cheio), não a linha de consulta mais nova (14,90 m)', cL.current_level === 14.5 && Date.parse(cL.last_updated) === real, JSON.stringify({ n: cL.current_level, t: cL.last_updated }));
  check('Lajeado: measured_at é o horário da MEDIÇÃO; checked_at/updated_at são a CONSULTA (cities.updated_at), sempre separados; sem marca de "não confirmado"', Date.parse(cL.measured_at) === real && Date.parse(cL.checked_at) !== real && cL.updated_at === cL.checked_at && cL.reading_time_confirmed === undefined, JSON.stringify({ m: cL.measured_at, c: cL.checked_at }));
  check('Estrela (só linhas de consulta): sem horário de medição confirmado (last_updated e measured_at nulos; a CONSULTA continua informada), com a marca reading_time_confirmed=false', cE.last_updated === null && cE.measured_at === null && cE.reading_time_confirmed === false && typeof cE.checked_at === 'string', JSON.stringify({ l: cE.last_updated, u: cE.updated_at, c: cE.reading_time_confirmed }));
  check('Estrela continua aparecendo, com o último nível conhecido (14,80 m) só como dado histórico', cE.current_level === 14.8);
  const ser = j(await get(w.port, `/api/history/series?cityId=${LAJ.id}&timeframe=24h`));
  check('gráfico (série 24 h) NÃO traz a linha com horário de consulta', ser.length === 1 && ser[0].level === 14.5 && Date.parse(ser[0].recorded_at) === real, JSON.stringify(ser.map((p: any) => [p.recorded_at, p.level])));
  const hist = j(await get(w.port, `/api/history?cityId=${LAJ.id}&timeframe=24h`));
  check('histórico legado (/api/history) também não traz a linha com horário de consulta', hist.length === 1 && hist[0].level === 14.5);
  const d = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);
  const rd = j(await get(w.port, `/api/history/readings?cityId=${LAJ.id}&from=${d(now - 86400_000)}&to=${d(now + 86400_000)}`));
  const flagged = rd.rows.filter((r: any) => r.time_confirmed === false); const normal = rd.rows.filter((r: any) => r.time_confirmed === undefined);
  check('aba Histórico: a linha de consulta é mantida mas marcada time_confirmed=false; a real não leva marca', rd.rows.length === 2 && flagged.length === 1 && flagged[0].level === 14.9 && normal.length === 1 && normal[0].level === 14.5, JSON.stringify(rd.rows.map((r: any) => [r.level, r.time_confirmed])));
  const db = await dbGet('river_levels');
  check('NADA foi alterado nem apagado no banco (as 5 linhas continuam lá)', db.length === 5);
  const tsRows = db.filter((r: any) => r.city_id === LAJ.id).map((r: any) => r.recorded_at).sort();
  check('e a linha de consulta continua com o horário original (com milissegundos)', tsRows.some((t: string) => /\.\d{3}Z$/.test(t) && !/\.000Z$/.test(t)));

  console.log('\n=== M4. Um único rótulo da fonte, sem domínio nem detalhe técnico');
  check('Lajeado (ANA): source_origin e reading_source são o MESMO texto "ANA"', cL.source_origin === 'ANA' && cL.reading_source === 'ANA', `${cL.source_origin} / ${cL.reading_source}`);
  check('Muçum (leitura mais nova da Nível dos Rios): "Nível dos Rios" nos dois campos', cM.source_origin === 'Nível dos Rios' && cM.reading_source === 'Nível dos Rios', `${cM.source_origin} / ${cM.reading_source}`);
  const hm = j(await get(w.port, `/api/history?cityId=${MUC.id}&timeframe=24h`));
  check('no histórico cada linha traz o rótulo único ("Nível Guaíba (SGB)" e "Nível dos Rios")', hm.map((r: any) => r.source_origin).sort().join('|') === 'Nível Guaíba (SGB)|Nível dos Rios', hm.map((r: any) => r.source_origin).join('|'));
  const all = JSON.stringify([tel, hist, hm, rd, ser]);
  check('nenhuma resposta pública traz domínio ou endereço de fonte (nivelguaiba, guerreiros, telemetriaws, sgb.gov, http)', !/nivelguaiba\.com|guerreiros|niveldosrios\.|telemetriaws|telemetria\.ana|sgb\.gov|https?:\/\//i.test(all.replace(/"image[^"]*"|"camera[^"]*"/g, '')), '');
  check('todas as cidades com fonte identificada têm source_origin igual a reading_source', tel.cities.filter((c: any) => c.reading_source).every((c: any) => c.source_origin === c.reading_source));
  w.stop();
} finally { lib.killTree(mock); lib.killAll(); }
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
