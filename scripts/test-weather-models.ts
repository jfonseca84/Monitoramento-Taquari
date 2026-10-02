// Testa a avaliação dos modelos com um Supabase falso em memória (nenhuma chamada real, nenhum dado real).
import { SupabaseService } from '../river-updater/src/services/supabase.service';
import { WeatherModelsService, MODELS, CitySeries } from '../river-updater/src/services/weather-models.service';

const DAY = 86400000;
const brt = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const tables: Record<string, any[]> = { weather_readings: [], weather_model_snapshots: [] };

function builder(table: string) {
  let rows = tables[table].slice();
  const q: any = {
    select: () => q,
    eq: (c: string, v: any) => ((rows = rows.filter((r) => r[c] === v)), q),
    gte: (c: string, v: any) => ((rows = rows.filter((r) => r[c] >= v)), q),
    lt: (c: string, v: any) => ((rows = rows.filter((r) => r[c] < v)), q),
    in: (c: string, v: any[]) => ((rows = rows.filter((r) => v.includes(r[c]))), q),
    order: () => q,
    range: (a: number, b: number) => Promise.resolve({ data: rows.slice(a, b + 1), error: null }),
    upsert: (data: any[], opts: any) => {
      const keys = opts.onConflict.split(',').map((k: string) => k.trim());
      for (const d of data) {
        const i = tables[table].findIndex((r) => keys.every((k: string) => r[k] === d[k]));
        i >= 0 ? (tables[table][i] = d) : tables[table].push(d);
      }
      return Promise.resolve({ error: null });
    },
  };
  return q;
}
(SupabaseService as any).getClient = () => ({ from: (t: string) => builder(t) });

const cities: any[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id, slug: id }));
const now = Date.now();
// Constrói `days` dias de história: chuva medida e previsão de cada modelo (erro por modelo)
function seed(days: number, err: Record<string, number>) {
  tables.weather_readings = []; tables.weather_model_snapshots = [];
  for (const c of cities) {
    tables.weather_readings.push({ city_id: c.id, source: 'open-meteo+ana', recorded_at: new Date(now - 60000).toISOString() });
    for (let d = 1; d <= days; d++) {
      const t = now - d * DAY;
      const date = brt(t);
      const obs = 10 + (d % 5) * 8; // chuva medida relevante todo dia
      // leitura das 23h BRT = 02:00 UTC do dia seguinte
      const at = new Date(`${date}T00:00:00-03:00`).getTime() + 23 * 3600000;
      tables.weather_readings.push({ city_id: c.id, source: 'open-meteo+ana', recorded_at: new Date(at).toISOString(), rain_24h_mm: obs });
      for (const lead of [1, 2]) for (const m of MODELS) tables.weather_model_snapshots.push({ city_id: c.id, model: m, target_date: date, lead_days: lead, forecast_mm: Math.max(0, obs + err[m] * (d % 2 ? 1 : -1)) });
    }
  }
}
const series = (): Map<string, CitySeries> => new Map(cities.map((c) => [c.id, new Map(MODELS.map((m) => [m, Array.from({ length: 120 }, (_, h) => ({ t: now + (h + 1) * 3600000, mm: 0.5 }))]))] as any));
let fail = 0;
const check = (n: string, ok: boolean, extra = '') => { if (!ok) fail++; console.log(`${ok ? 'OK ' : 'FALHOU'} ${n} ${extra}`); };

(async () => {
  // 1) histórico longo, europeu claramente melhor
  seed(30, { ecmwf_ifs025: 3, icon_global: 12, gfs_global: 9 });
  (WeatherModelsService as any).rankingAt = 0;
  await WeatherModelsService.update(cities, series(), new Date().toISOString());
  let b = WeatherModelsService.getBody('a', ['b', 'c']).body;
  check('1 vantagem clara -> indica o europeu', b.ranking.best === 'ecmwf_ifs025', JSON.stringify(b.ranking.mae) + ' pares=' + b.ranking.evaluatedPairs);
  // 2) histórico curto
  seed(2, { ecmwf_ifs025: 3, icon_global: 12, gfs_global: 9 });
  (WeatherModelsService as any).rankingAt = 0;
  await WeatherModelsService.update(cities, series(), new Date().toISOString());
  b = WeatherModelsService.getBody('a', []).body;
  check('2 histórico curto -> nenhum modelo indicado', b.ranking.best === null, 'pares=' + b.ranking.evaluatedPairs);
  // 3) sem vantagem clara
  seed(30, { ecmwf_ifs025: 8, icon_global: 9, gfs_global: 10 });
  (WeatherModelsService as any).rankingAt = 0;
  await WeatherModelsService.update(cities, series(), new Date().toISOString());
  b = WeatherModelsService.getBody('a', []).body;
  check('3 erros parecidos -> nenhum modelo indicado', b.ranking.best === null, JSON.stringify(b.ranking.mae));
  // 4) endpoint
  b = WeatherModelsService.getBody('a', ['b', 'c']).body;
  check('4 resumo: 72h por modelo e média das cabeceiras', b.models.ecmwf_ifs025.mm72 === 36 && b.headwaters.icon_global.mm72 === 36 && b.stations === 2, `mm72=${b.models.ecmwf_ifs025.mm72}`);
  check('5 cidade inexistente -> 404', WeatherModelsService.getBody('zzz', []).status === 404);
  check('6 id inválido -> 400', WeatherModelsService.getBody('a b!', []).status === 400);
  // 7) chuva medida zero e previsões baixas não entram (dias irrelevantes)
  seed(30, { ecmwf_ifs025: 0, icon_global: 0, gfs_global: 0 });
  tables.weather_readings.forEach((r) => { if (r.rain_24h_mm !== undefined) r.rain_24h_mm = 0; });
  tables.weather_model_snapshots.forEach((r) => (r.forecast_mm = 0));
  (WeatherModelsService as any).rankingAt = 0;
  await WeatherModelsService.update(cities, series(), new Date().toISOString());
  b = WeatherModelsService.getBody('a', []).body;
  check('7 dias secos não contam como acerto', b.ranking.evaluatedPairs === 0 && b.ranking.best === null);
  console.log(fail ? `\n${fail} FALHAS` : '\nTodos OK'); process.exit(fail ? 1 : 0);
})();
