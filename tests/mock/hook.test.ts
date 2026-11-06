// Teste do "gancho do ciclo de coleta": o cron chama CacheService.invalidateReadings() ao terminar cada ciclo.
// Aqui a verificação periódica fica DESLIGADA (VERSION_POLL_MS=0), então só esse gancho pode perceber leitura nova.
// Prova que: (1) uma leitura ATRASADA (mais antiga que a última de outra estação) aparece logo após o ciclo;
//            (2) sem leitura nova, o gancho não recarrega nada (o cache continua valendo para todos).
// Roda contra o Supabase falso (SUPABASE_URL aponta para 127.0.0.1). Sem fontes externas.
const MOCK = process.env.SUPABASE_URL!;
const ctl = (p: string) => fetch(`${MOCK}${p}`).then((r) => r.json() as Promise<any>);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const { CacheService } = await import('../../river-updater/src/services/cache.service.js');
const cities: any[] = await (await fetch(`${MOCK}/rest/v1/cities?select=id,slug&order=ordem.asc`, { headers: { apikey: 'service-key-test' } })).json();
const LAJ = cities.find((c) => c.slug === 'lajeado').id;

const out: Record<string, any> = {};
let ok = true;
const check = (name: string, cond: boolean, detail = '') => {
  out[name] = { ok: cond, detail };
  if (!cond) ok = false;
};
const seriesReads = async () => {
  const s = await ctl('/__stats');
  return s.service.bySig['GET river_levels?select=recorded_at,level,source_origin'] || 0;
};

await CacheService.getTelemetryData(); // define a versão inicial
const before = await CacheService.getCitySeries(LAJ, '24h');
await ctl('/__reset');

// (2) gancho sem leitura nova: nada é recarregado
CacheService.invalidateReadings();
await sleep(600);
const again = await CacheService.getCitySeries(LAJ, '24h');
check('sem leitura nova: o gancho não recarrega a série', (await seriesReads()) === 0 && again.length === before.length, `${await seriesReads()} recarga(s)`);

// (1) leitura atrasada: entra com data mais antiga que a última global
await ctl('/__late?slug=lajeado&minutesAgo=2');
const stale = await CacheService.getCitySeries(LAJ, '24h');
check('antes do gancho a série ainda é a anterior (esperado: o cache vale até o ciclo avisar)', stale.length === before.length);
CacheService.invalidateReadings(); // o ciclo de coleta terminou
let after = stale;
let waited = 0;
while (after.length === before.length && waited < 4000) {
  await sleep(100);
  waited += 100;
  after = await CacheService.getCitySeries(LAJ, '24h');
}
check('leitura atrasada aparece logo após o ciclo (sem esperar verificação periódica nem 1 h)', after.length === before.length + 1, `em ~${waited} ms`);
check('a leitura atrasada ocupa a posição cronológica correta', after.every((r: any, i: number, a: any[]) => i === 0 || a[i - 1].recorded_at <= r.recorded_at));
out.waitedMs = waited;

console.log(JSON.stringify(out));
process.exit(ok ? 0 : 1);
