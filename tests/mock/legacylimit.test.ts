// Etapa 2.3: registros antigos da Nível dos Rios com horário de CONSULTA não ocupam o limite de pontos (filtro ANTES do limite) e nada é alterado no banco.
//   npx tsx tests/mock/legacylimit.test.ts
import { setTimeout as sleep } from 'node:timers/promises';
process.env.MOCK_PERSIST = '1';
const R = new URL('../../', import.meta.url).href;
const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const MIN = 60_000;

const lib: any = await import(R + 'tests/mock/lib.mjs');
const mock = await lib.startMock();
Object.assign(process.env, { SUPABASE_URL: lib.MOCK_URL, SUPABASE_SERVICE_ROLE_KEY: 'service-key-test', MOCK_MODE: '1' });
const { CacheService } = await import(R + 'river-updater/src/services/cache.service.ts');
const M = lib.MOCK_URL;
const j = async (p: string) => (await fetch(M + p)).json();
const post = (t: string, b: any) => fetch(`${M}/rest/v1/${t}`, { method: 'POST', headers: { apikey: 'service-key-test', 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(b) });

try {
  await fetch(`${M}/__clear?table=river_levels`);
  const cities = await j('/__db?table=cities'); const sts = await j('/__db?table=stations');
  const L = cities.find((c: any) => c.slug === 'lajeado'); const S = sts.find((s: any) => s.city_id === L.id);
  const now = Math.floor(Date.now() / MIN) * MIN;
  const rows: any[] = [];
  // 1.000 registros legados (hora de consulta: segundos/ms ≠ 0) nas últimas ~24 h, MAIS NOVOS que as leituras confirmadas
  for (let k = 0; k < 1000; k++) rows.push({ station_id: S.id, city_id: L.id, level: 10.5, recorded_at: new Date(now - 30 * MIN - k * 1.4 * MIN + 1234).toISOString(), source_origin: 'niveldosrios.guerreirosdohumaita.com.br', trend: 'estavel', rate_of_change: 0 });
  // 150 leituras confirmadas (minuto cheio), espalhadas pelas últimas 23 h, a mais nova há 40 min
  for (let k = 0; k < 150; k++) rows.push({ station_id: S.id, city_id: L.id, level: 11 + k * 0.001, recorded_at: new Date(now - 40 * MIN - k * 9 * MIN).toISOString(), source_origin: 'telemetria.ana.gov.br', trend: 'estavel', rate_of_change: 0 });
  await post('river_levels', rows);
  const before = (await j('/__db?table=river_levels')).length;
  const quarentaMin = new Date(now - 40 * MIN).toISOString();

  const s24 = await CacheService.getCitySeries(L.id, '24h');   // limite 500: antes, as 500 mais novas eram quase todas legadas
  check('série 24 h: as 150 leituras confirmadas chegam (não ficam de fora atrás de registros legados)', s24.length === 150, `${s24.length} pontos`);
  check('série 24 h: nenhum ponto legado (todos em minuto cheio)', s24.every((p: any) => Date.parse(p.recorded_at) % 60_000 === 0));
  check('série 24 h: ordem cronológica pelo horário real da medição', s24.every((p: any, i: number) => i === 0 || Date.parse(p.recorded_at) > Date.parse(s24[i - 1].recorded_at)));
  check('série 24 h: a leitura confirmada MAIS NOVA está presente', s24[s24.length - 1]?.recorded_at === quarentaMin, String(s24[s24.length - 1]?.recorded_at));

  const h24 = await CacheService.getCityHistory(L.id, '24h');  // limite 48
  check('histórico 24 h: 48 pontos confirmados (antes, só os legados das 48 posições mais novas, que eram descartados)', h24.length === 48, `${h24.length} pontos`);
  check('histórico 24 h: todos confirmados, em ordem cronológica e começando na mais nova menos 47 posições', h24.every((p: any) => Date.parse(p.recorded_at) % 60_000 === 0) && h24[h24.length - 1].recorded_at === quarentaMin && h24.every((p: any, i: number) => i === 0 || Date.parse(p.recorded_at) > Date.parse(h24[i - 1].recorded_at)));
  const sAll = await CacheService.getCitySeries(L.id, 'all');
  check('série "tudo": mesmo critério (150 confirmados, sem legados)', sAll.length === 150, `${sAll.length}`);

  // Só legados: devolve vazio, sem varrer a tabela inteira (no máximo 4 páginas) e sem erro
  await fetch(`${M}/__clear?table=river_levels`);
  const onlyLegacy = rows.slice(0, 1000);
  await post('river_levels', onlyLegacy);
  const sl = await CacheService.getCitySeries(L.id, '12h'); // outra chave de cache (a série 'all' anterior está guardada)
  check('estação só com registros legados: série vazia, sem erro e sem inventar pontos', Array.isArray(sl) && sl.length === 0);

  // Nada foi alterado no banco
  await fetch(`${M}/__clear?table=river_levels`);
  await post('river_levels', rows);
  await CacheService.getCitySeries(L.id, '7d'); await CacheService.getCityHistory(L.id, '30d');
  const after = await j('/__db?table=river_levels');
  check('nenhum registro foi apagado, alterado ou criado pelas consultas', after.length === before && after.filter((r: any) => /guerreiros/.test(r.source_origin)).length === 1000);
} finally {
  lib.killTree(mock); lib.killAll();
}
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
await sleep(50);
process.exit(bad ? 1 : 0);
