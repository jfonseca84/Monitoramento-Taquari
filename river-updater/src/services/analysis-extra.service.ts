import { SupabaseService } from './supabase.service.js';
import { BoundedCache, SingleFlight } from './cache-kit.js';
import { BASIN_SLUGS } from './basin-rain.js';

/**
 * Leituras extras do Centro de Análises (só leitura, acrescentadas sem mexer em analysis.service.ts):
 *  - getRainForecast(): previsão horária de chuva (próximos 5 dias) de uma cidade: 3 modelos + Open-Meteo com probabilidade.
 */
const cache = new BoundedCache<{ at: number; value: any }>('analysis-extra', 60, 6);
const flights = new SingleFlight();

async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  return flights.run(key, async () => {
    const value = await load();
    cache.set(key, { at: Date.now(), value }, JSON.stringify(value).length * 3);
    return value;
  });
}

const num = (v: any) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const ms = (iso: any) => (iso ? new Date(iso).getTime() : NaN);

export interface RainForecast {
  issuedAt: string | null;
  /** Por modelo: chuva (mm) de cada hora prevista */
  models: Record<string, { t: number; mm: number }[]>;
  /** Open-Meteo (tabela weather_forecasts): chuva, probabilidade e temperatura de cada hora prevista */
  openMeteo: { t: number; mm: number | null; prob: number | null; temp: number | null }[];
}

export interface ProjectionScore {
  since: string | null;
  pending: number;
  byHorizon: { h: number; n: number; mae: number; bias: number; p90: number; withinBand: number }[];
  recent: { madeAt: string; h: number; predicted: number; observed: number; error: number; band: number | null }[];
}

/** Média horária da chuva acumulada (24 h e 72 h) nas estações da bacia, desde que o site guarda leituras. */
export interface BasinRainHistory {
  stations: number;
  points: { t: number; avg24h: number; avg72h: number | null; n: number; n50: number }[];
}

export interface RainByRiver {
  groups: {
    river: string;
    stations: { slug: string; name: string }[];
    /** média das estações do rio; null = nenhuma estação com leitura */
    observed24h: number | null; observed72h: number | null;
    /** média dos 3 modelos nas estações do rio */
    forecast24h: number | null; forecast48h: number | null; forecast72h: number | null;
    /** menor e maior previsão de 72 h entre os modelos (média das estações de cada modelo) */
    forecast72hMin: number | null; forecast72hMax: number | null;
  }[];
  readingAt: string | null;
}

async function pagedAll(build: (from: number, to: number) => any, maxPages = 12): Promise<any[]> {
  const out: any[] = [];
  for (let page = 0; page < maxPages; page++) {
    const { data, error } = await build(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

export interface WindSeries { points: { t: number; speed: number | null; dir: number | null; gust: number | null }[] }

export interface ExtendedProjection {
  madeAt: string | null; base: number | null;
  rows: { h: number; predicted: number }[];
  score: ProjectionScore;
}

export class AnalysisExtraService {
  /** Última projeção estendida (24/48/72 h, com chuva prevista) e o histórico de acerto dela mesma */
  public static async getExtendedProjection(cityId: string, days: number): Promise<ExtendedProjection> {
    const score = await AnalysisExtraService.getProjectionScore(cityId, days, 'analogos-chuva');
    const { data, error } = await SupabaseService.getClient().from('level_projection_log').select('made_at, horizon_h, predicted, base_level').eq('city_id', cityId).eq('method', 'analogos-chuva').order('made_at', { ascending: false }).limit(3);
    if (error) throw new Error(error.message);
    const list = (data ?? []) as any[];
    const rows = list.filter((r) => r.made_at === list[0]?.made_at).map((r) => ({ h: Number(r.horizon_h), predicted: Number(r.predicted) })).sort((a, b) => a.h - b.h);
    return { madeAt: list[0]?.made_at ?? null, base: list[0] ? Number(list[0].base_level) : null, rows, score };
  }

  /** Vento guardado (velocidade, direção e rajada) de uma cidade nas últimas horas, para ler o efeito do vento no Guaíba */
  public static getWind(cityId: string, daysIn: number): Promise<WindSeries> {
    const days = Math.min(Math.max(Math.floor(daysIn) || 2, 1), 14);
    return cached(`wind:${cityId}:${days}`, 5 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      const rows = await pagedAll((f, t) => client.from('weather_readings').select('recorded_at, wind_speed, wind_direction, wind_gusts').eq('city_id', cityId).gte('recorded_at', new Date(Date.now() - days * 86400000).toISOString()).order('recorded_at', { ascending: true }).range(f, t), 8);
      return { points: rows.map((r) => ({ t: ms(r.recorded_at), speed: num(r.wind_speed), dir: num(r.wind_direction), gust: num(r.wind_gusts) })).filter((p) => Number.isFinite(p.t)) };
    });
  }

  /**
   * Chuva por rio: observada (24 e 72 h) e prevista (24, 48 e 72 h) na média das estações de cada rio.
   * É média de ESTAÇÕES, não de área: o que mostra é onde está chovendo mais, rio por rio. Sem estação com dado, o campo fica nulo.
   */
  public static getRainByRiver(): Promise<RainByRiver> {
    return cached('rainriver', 5 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      const { data: cities, error } = await client.from('cities').select('id, slug, name, river');
      if (error) throw new Error(error.message);
      const list = (cities ?? []).filter((c: any) => c.river);
      const now = Date.now();
      const readings = await pagedAll((f, t) => client.from('weather_readings').select('city_id, recorded_at, rain_24h_mm, rain_72h_mm').gte('recorded_at', new Date(now - 8 * 3600_000).toISOString()).order('recorded_at', { ascending: false }).range(f, t), 6);
      const latest = new Map<string, any>();
      for (const r of readings) if (!latest.has(r.city_id)) latest.set(r.city_id, r);
      const fc = await pagedAll((f, t) => client.from('weather_model_forecasts').select('city_id, model, forecast_for, precipitation_mm').gte('forecast_for', new Date(now - 3600_000).toISOString()).lte('forecast_for', new Date(now + 72 * 3600_000).toISOString()).order('forecast_for', { ascending: true }).range(f, t), 12);
      // soma por cidade e modelo nas janelas de 24, 48 e 72 h
      const acc = new Map<string, { a24: number; a48: number; a72: number }>();
      for (const r of fc) {
        const mm = num(r.precipitation_mm);
        if (mm === null) continue;
        const dh = (new Date(r.forecast_for).getTime() - now) / 3600_000;
        const k = `${r.city_id}|${r.model}`;
        const e = acc.get(k) ?? { a24: 0, a48: 0, a72: 0 };
        if (dh <= 24) e.a24 += mm;
        if (dh <= 48) e.a48 += mm;
        e.a72 += mm;
        acc.set(k, e);
      }
      const byRiver = new Map<string, any[]>();
      for (const c of list) (byRiver.get(c.river) ?? byRiver.set(c.river, []).get(c.river)!).push(c);
      let readingAt = 0;
      const groups = [...byRiver.entries()].map(([river, cs]) => {
        const o24: number[] = [], o72: number[] = [];
        for (const c of cs) {
          const r = latest.get(c.id);
          if (!r) continue;
          const a = num(r.rain_24h_mm), b = num(r.rain_72h_mm);
          if (a !== null) o24.push(a);
          if (b !== null) o72.push(b);
          readingAt = Math.max(readingAt, new Date(r.recorded_at).getTime());
        }
        const models = [...new Set(fc.map((r) => r.model))];
        const perModel = models.map((m) => {
          const rows = cs.map((c) => acc.get(`${c.id}|${m}`)).filter((x): x is { a24: number; a48: number; a72: number } => !!x);
          return rows.length ? { a24: mean(rows.map((x) => x.a24))!, a48: mean(rows.map((x) => x.a48))!, a72: mean(rows.map((x) => x.a72))! } : null;
        }).filter((x): x is { a24: number; a48: number; a72: number } => !!x);
        return {
          river, stations: cs.map((c: any) => ({ slug: c.slug, name: c.name })),
          observed24h: mean(o24), observed72h: mean(o72),
          forecast24h: mean(perModel.map((x) => x.a24)), forecast48h: mean(perModel.map((x) => x.a48)), forecast72h: mean(perModel.map((x) => x.a72)),
          forecast72hMin: perModel.length ? Math.min(...perModel.map((x) => x.a72)) : null, forecast72hMax: perModel.length ? Math.max(...perModel.map((x) => x.a72)) : null,
        };
      }).sort((a, b) => (b.forecast72h ?? -1) - (a.forecast72h ?? -1));
      return { groups, readingAt: readingAt ? new Date(readingAt).toISOString() : null };
    });
  }

  /**
   * Histórico da chuva MÉDIA da bacia (25 estações a montante de Lajeado), hora a hora, a partir das leituras guardadas (weather_readings).
   * Cada ponto é a média das estações que tinham leitura naquela hora (mínimo de 5). Serve para ver, ao longo do tempo, quando a bacia
   * chegou perto das enchentes registradas (data/floodHistory.ts).
   */
  public static getBasinRainHistory(): Promise<BasinRainHistory> {
    return cached('basinrainhist', 15 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      const { data: cities, error } = await client.from('cities').select('id, slug').in('slug', [...BASIN_SLUGS]);
      if (error) throw new Error(error.message);
      const ids = (cities ?? []).map((c: any) => c.id);
      if (!ids.length) return { stations: 0, points: [] };
      const since = new Date(Date.now() - 150 * 86400000).toISOString();
      const rows = await pagedAll((f, t) => client.from('weather_readings').select('city_id, recorded_at, rain_24h_mm, rain_72h_mm').in('city_id', ids).gte('recorded_at', since).order('recorded_at', { ascending: true }).range(f, t), 80);
      const HOUR = 3600_000;
      const byHour = new Map<number, Map<string, { a24: number | null; a72: number | null }>>();
      for (const r of rows) {
        const t = Math.floor(ms(r.recorded_at) / HOUR) * HOUR;
        if (!Number.isFinite(t)) continue;
        const m = byHour.get(t) ?? byHour.set(t, new Map()).get(t)!;
        m.set(r.city_id, { a24: num(r.rain_24h_mm), a72: num(r.rain_72h_mm) });
      }
      const points = [...byHour.entries()].sort((a, b) => a[0] - b[0]).map(([t, m]) => {
        const v24 = [...m.values()].map((x) => x.a24).filter((x): x is number => x !== null);
        const v72 = [...m.values()].map((x) => x.a72).filter((x): x is number => x !== null);
        if (v24.length < 5) return null;
        return { t, avg24h: Math.round(mean(v24)! * 10) / 10, avg72h: v72.length >= 5 ? Math.round(mean(v72)! * 10) / 10 : null, n: v24.length, n50: v24.filter((x) => x >= 50).length };
      }).filter((x): x is { t: number; avg24h: number; avg72h: number | null; n: number; n50: number } => !!x);
      return { stations: ids.length, points };
    });
  }

  /** Quanto as projeções de nível acertaram: erro de cada horizonte, só com projeções já conferidas contra o nível medido */
  public static getProjectionScore(cityId: string, daysIn: number, method = 'analogos'): Promise<ProjectionScore> {
    const days = Math.min(Math.max(Math.floor(daysIn) || 30, 1), 365);
    return cached(`projscore:${cityId}:${days}:${method}`, 5 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      const since = new Date(Date.now() - days * 86400000).toISOString();
      const rows: any[] = [];
      for (let page = 0; page < 20; page++) {
        const { data, error } = await client.from('level_projection_log').select('made_at, horizon_h, predicted, observed, error, band').eq('city_id', cityId).eq('method', method).gte('made_at', since).order('made_at', { ascending: true }).range(page * 1000, page * 1000 + 999);
        if (error) throw new Error(error.message);
        rows.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const scored = rows.filter((r) => r.observed !== null && r.error !== null);
      const hs = [...new Set(scored.map((r) => Number(r.horizon_h)))].sort((a, b) => a - b);
      const byHorizon = hs.map((h) => {
        const e = scored.filter((r) => Number(r.horizon_h) === h).map((r) => Number(r.error));
        const abs = e.map(Math.abs).sort((a, b) => a - b);
        const within = scored.filter((r) => Number(r.horizon_h) === h && r.band !== null && Math.abs(Number(r.error)) <= Number(r.band)).length;
        return { h, n: e.length, mae: abs.reduce((a, b) => a + b, 0) / e.length, bias: e.reduce((a, b) => a + b, 0) / e.length, p90: abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.9))], withinBand: within / e.length };
      });
      const recent = scored.slice(-120).map((r) => ({ madeAt: r.made_at, h: Number(r.horizon_h), predicted: Number(r.predicted), observed: Number(r.observed), error: Number(r.error), band: num(r.band) }));
      return { since: rows.length ? rows[0].made_at : null, pending: rows.length - scored.length, byHorizon, recent };
    });
  }

  public static getRainForecast(cityId: string): Promise<RainForecast> {
    return cached(`rainfc:${cityId}`, 3 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      const from = new Date(Date.now() - 3600_000).toISOString();
      const [m, o] = await Promise.all([
        client.from('weather_model_forecasts').select('model, forecast_for, issued_at, precipitation_mm').eq('city_id', cityId).gte('forecast_for', from).order('forecast_for', { ascending: true }).limit(1000),
        client.from('weather_forecasts').select('forecast_for, issued_at, precipitation_mm, precipitation_probability, temperature_2m').eq('city_id', cityId).gte('forecast_for', from).order('forecast_for', { ascending: true }).limit(400),
      ]);
      if (m.error) throw new Error(m.error.message);
      if (o.error) throw new Error(o.error.message);
      const models: RainForecast['models'] = {};
      let issued = 0;
      for (const r of m.data ?? []) {
        const mm = num(r.precipitation_mm);
        const t = ms(r.forecast_for);
        if (mm === null || !Number.isFinite(t)) continue;
        (models[r.model] ||= []).push({ t, mm });
        issued = Math.max(issued, ms(r.issued_at) || 0);
      }
      const openMeteo = (o.data ?? []).map((r: any) => ({ t: ms(r.forecast_for), mm: num(r.precipitation_mm), prob: num(r.precipitation_probability), temp: num(r.temperature_2m) })).filter((p) => Number.isFinite(p.t));
      for (const r of o.data ?? []) issued = Math.max(issued, ms((r as any).issued_at) || 0);
      return { issuedAt: issued ? new Date(issued).toISOString() : null, models, openMeteo };
    });
  }
}
