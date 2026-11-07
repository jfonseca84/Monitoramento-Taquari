import { SupabaseService, DBCity } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';
import { bumpDataEpoch } from './data-epoch.js';

/**
 * Resumo da previsão por modelo (europeu, alemão, americano) e avaliação de qual deles mais se aproxima da
 * chuva medida. Alimenta /api/weather-models. Tudo em memória, renovado a cada ciclo do coletor de modelos.
 *
 * Avaliação: a cada ciclo guardamos em weather_model_snapshots o total diário previsto por cada modelo com 1, 2
 * e 3 dias de antecedência. Depois comparamos com a chuva medida em pluviômetro (ANA/Defesa Civil) no mesmo
 * dia, só nas estações que têm pluviômetro (a "chuva observada" das demais é estimativa de modelo e
 * favoreceria um deles). Só se indica um modelo quando há histórico suficiente e uma vantagem clara.
 */
const PREFIX = 'MODELOS-AVAL';
const TZ = 'America/Sao_Paulo';
export const MODELS = ['ecmwf_ifs025', 'icon_global', 'gfs_global'] as const;
export type ModelId = (typeof MODELS)[number];

export interface HourPoint { t: number; mm: number }
export type CitySeries = Map<ModelId, HourPoint[]>;

// Avaliação
const EVAL_DAYS = 45;
const EVAL_LEADS = [1, 2];
const RELEVANT_MM = 5; // dias em que nem a chuva medida nem alguma previsão chega a 5 mm não ensinam nada
const MIN_PAIRS = 12; // mínimo de (estação, dia) relevantes para indicar um modelo
// Estações do mesmo dia não são evidências independentes: exige também dias distintos com chuva relevante
const MIN_DAYS = 8;
const CLEAR_ADVANTAGE = 0.8; // o melhor precisa ter erro ≤ 80% do segundo colocado
const EVAL_REFRESH_MS = 6 * 60 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
// Janela de uma rodada guardada em rain_forecast_runs (migração 033)
const RUN_BUCKET_MS = 3 * 60 * 60 * 1000;

export interface ModelRanking {
  evaluatedPairs: number;
  evaluatedDays: number;
  windowDays: number;
  /** Erro médio absoluto (mm/dia) por modelo; null se não há dado */
  mae: Record<string, number | null>;
  /** Modelo com vantagem clara; null enquanto não há histórico suficiente ou não há vantagem clara */
  best: ModelId | null;
  computedAt: string;
}

interface ModelSummary { mm72: number | null; days: { date: string; mm: number }[] }
interface CitySummary { cityId: string; updatedAt: string; models: Record<string, ModelSummary> }

const brtDate = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const round1 = (x: number) => Number(x.toFixed(1));

function summarize(series: CitySeries, nowMs: number): Record<string, ModelSummary> {
  const out: Record<string, ModelSummary> = {};
  for (const model of MODELS) {
    const pts = series.get(model) ?? [];
    const byDay = new Map<string, number>();
    let mm72 = 0;
    let has72 = false;
    for (const p of pts) {
      const d = brtDate(p.t);
      byDay.set(d, (byDay.get(d) ?? 0) + p.mm);
      if (p.t <= nowMs + 72 * 3600000) { mm72 += p.mm; has72 = true; }
    }
    out[model] = {
      mm72: has72 ? round1(mm72) : null,
      days: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, mm]) => ({ date, mm: round1(mm) })),
    };
  }
  return out;
}

async function pagedSelect(build: (from: number, to: number) => any): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export class WeatherModelsService {
  private static cities = new Map<string, CitySummary>();
  private static ranking: ModelRanking | null = null;
  private static rankingAt = 0;

  /** Chamado ao fim de cada ciclo do coletor: atualiza o resumo, guarda os snapshots e (a cada 6h) reavalia. */
  public static async update(cities: DBCity[], seriesByCity: Map<string, CitySeries>, issuedAtIso: string): Promise<void> {
    const nowMs = Date.now();
    const snapshots: any[] = [];
    const today = brtDate(nowMs);
    let changed = false;

    for (const [cityId, series] of seriesByCity) {
      const models = summarize(series, nowMs);
      this.cities.set(cityId, { cityId, updatedAt: issuedAtIso, models });
      changed = true;
      for (const model of MODELS) {
        for (const d of models[model].days) {
          const lead = Math.round((Date.parse(`${d.date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
          if (lead < 1 || lead > 3) continue;
          snapshots.push({ city_id: cityId, model, target_date: d.date, lead_days: lead, forecast_mm: d.mm, issued_at: issuedAtIso });
        }
      }
    }
    if (changed) bumpDataEpoch(); // modelos de previsão renovados em memória: o navegador deve buscar de novo

    // Histórico das rodadas (migração 033): falha aqui nunca impede os snapshots nem a avaliação abaixo.
    await this.storeForecastRuns(seriesByCity, issuedAtIso, nowMs);

    try {
      for (let i = 0; i < snapshots.length; i += 500) {
        const { error } = await SupabaseService.getClient()
          .from('weather_model_snapshots')
          .upsert(snapshots.slice(i, i + 500), { onConflict: 'city_id, model, target_date, lead_days' });
        if (error) throw new Error(error.message);
      }
    } catch (err: any) {
      LoggerService.warn(PREFIX, `Snapshots não gravados (migração 031 aplicada?) | ${err?.message || err}`);
      return;
    }

    if (nowMs - this.rankingAt > EVAL_REFRESH_MS) {
      try {
        this.ranking = await this.evaluate(cities, nowMs);
        this.rankingAt = nowMs;
        const r = this.ranking;
        LoggerService.info(
          PREFIX,
          `Avaliação (${r.windowDays}d): ${r.evaluatedPairs} pares em ${r.evaluatedDays} dias | erro médio mm/dia ${MODELS.map((m) => `${m}=${r.mae[m] ?? 'n/d'}`).join(' ')} | modelo indicado: ${r.best ?? 'nenhum (histórico insuficiente ou sem vantagem clara)'}`
        );
      } catch (err: any) {
        LoggerService.warn(PREFIX, `Avaliação não calculada | ${err?.message || err}`);
      }
    }
  }

  /**
   * Guarda em rain_forecast_runs o que cada modelo previa nesta rodada (próximas 24/48/72 h e pico horário).
   * Uma linha por cidade, modelo e janela de 3 h; coletas seguintes da mesma janela sobrescrevem.
   */
  private static async storeForecastRuns(seriesByCity: Map<string, CitySeries>, issuedAtIso: string, nowMs: number): Promise<void> {
    const bucket = new Date(Math.floor(nowMs / RUN_BUCKET_MS) * RUN_BUCKET_MS).toISOString();
    const rows: any[] = [];
    for (const [cityId, series] of seriesByCity) {
      for (const model of MODELS) {
        const pts = series.get(model) ?? [];
        if (pts.length === 0) continue; // modelo sem dado nesta rodada: não grava (nunca preenche com zero)
        let s24 = 0, s48 = 0, s72 = 0, n24 = 0, n48 = 0, n72 = 0;
        let peak: HourPoint | null = null;
        for (const p of pts) {
          const ahead = p.t - nowMs;
          if (ahead > 72 * 3600000) continue;
          s72 += p.mm; n72++;
          if (ahead <= 48 * 3600000) { s48 += p.mm; n48++; }
          if (ahead <= 24 * 3600000) { s24 += p.mm; n24++; }
          if (!peak || p.mm > peak.mm) peak = p;
        }
        // Só grava um horizonte quando o modelo cobre ao menos 90% das horas dele
        rows.push({
          city_id: cityId,
          model,
          run_bucket: bucket,
          issued_at: issuedAtIso,
          next_24h_mm: n24 >= 22 ? round1(s24) : null,
          next_48h_mm: n48 >= 44 ? round1(s48) : null,
          next_72h_mm: n72 >= 65 ? round1(s72) : null,
          peak_1h_mm: peak ? round1(peak.mm) : null,
          peak_1h_at: peak ? new Date(peak.t).toISOString() : null,
        });
      }
    }
    if (rows.length === 0) return;
    try {
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await SupabaseService.getClient()
          .from('rain_forecast_runs')
          .upsert(rows.slice(i, i + 500), { onConflict: 'city_id, model, run_bucket' });
        if (error) throw new Error(error.message);
      }
    } catch (err: any) {
      LoggerService.warn(PREFIX, `Histórico das rodadas de previsão não gravado (migração 033 aplicada?) | ${err?.message || err}`);
    }
  }

  private static async evaluate(cities: DBCity[], nowMs: number): Promise<ModelRanking> {
    const client = SupabaseService.getClient();
    const sinceDate = brtDate(nowMs - EVAL_DAYS * 86400000);
    const today = brtDate(nowMs);
    const sinceIso = new Date(nowMs - (EVAL_DAYS + 1) * 86400000).toISOString();

    // Estações com pluviômetro: a leitura mais recente veio da ANA ou da Defesa Civil
    const recent = await pagedSelect((from, to) =>
      client.from('weather_readings').select('city_id, source').gte('recorded_at', new Date(nowMs - 6 * 3600000).toISOString()).range(from, to)
    );
    const measuredIds = [...new Set(recent.filter((r) => /ana|dcrs/.test(r.source ?? '')).map((r) => r.city_id as string))].filter((id) =>
      cities.some((c) => c.id === id)
    );

    // pares (estação, dia) -> chuva medida e previsão de cada modelo
    const pairs: { date: string; obs: number; f: Record<string, number> }[] = [];
    for (const cityId of measuredIds) {
      const [snaps, readings] = await Promise.all([
        pagedSelect((from, to) =>
          client.from('weather_model_snapshots').select('model, target_date, lead_days, forecast_mm').eq('city_id', cityId).gte('target_date', sinceDate).lt('target_date', today).in('lead_days', EVAL_LEADS).range(from, to)
        ),
        pagedSelect((from, to) =>
          client.from('weather_readings').select('recorded_at, rain_24h_mm, source').eq('city_id', cityId).gte('recorded_at', sinceIso).order('recorded_at', { ascending: true }).range(from, to)
        ),
      ]);
      // chuva medida do dia D = rain_24h da leitura das 23h (Brasília) de D, só se for de pluviômetro
      const obsByDate = new Map<string, number>();
      for (const r of readings) {
        if (!/ana|dcrs/.test(r.source ?? '') || typeof r.rain_24h_mm !== 'number') continue;
        const t = Date.parse(r.recorded_at);
        const hourBrt = Number(new Date(t).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false })) % 24;
        if (hourBrt === 23) obsByDate.set(brtDate(t), r.rain_24h_mm);
      }
      // um par por (dia, antecedência), só se os 3 modelos existem
      const grouped = new Map<string, Record<string, number>>();
      for (const s of snaps) {
        const key = `${s.target_date}|${s.lead_days}`;
        (grouped.get(key) ?? grouped.set(key, {}).get(key)!)[s.model] = Number(s.forecast_mm);
      }
      for (const [key, f] of grouped) {
        const date = key.split('|')[0];
        const obs = obsByDate.get(date);
        if (obs === undefined || MODELS.some((m) => typeof f[m] !== 'number')) continue;
        if (Math.max(obs, ...MODELS.map((m) => f[m])) < RELEVANT_MM) continue;
        pairs.push({ date, obs, f });
      }
    }

    const mae: Record<string, number | null> = {};
    for (const m of MODELS) mae[m] = pairs.length ? round1(pairs.reduce((a, p) => a + Math.abs(p.f[m] - p.obs), 0) / pairs.length) : null;

    let best: ModelId | null = null;
    const distinctDays = new Set(pairs.map((p) => p.date)).size;
    if (pairs.length >= MIN_PAIRS && distinctDays >= MIN_DAYS) {
      const ranked = [...MODELS].sort((a, b) => (mae[a] as number) - (mae[b] as number));
      if ((mae[ranked[0]] as number) <= CLEAR_ADVANTAGE * (mae[ranked[1]] as number)) best = ranked[0];
    }
    return { evaluatedPairs: pairs.length, evaluatedDays: distinctDays, windowDays: EVAL_DAYS, mae, best, computedAt: new Date(nowMs).toISOString() };
  }

  /** Corpo de /api/weather-models?city=<id>&hw=<id,id>: modelos da cidade e média das cabeceiras. */
  public static getBody(cityId: string, headwaterIds: string[]): { status: number; body: any } {
    if (!ID_PATTERN.test(cityId)) return { status: 400, body: { error: 'city inválida' } };
    const city = this.cities.get(cityId);
    if (!city) return { status: 404, body: { error: 'Sem previsão por modelo para esta cidade (ainda)' } };

    const hw = headwaterIds.filter((id) => ID_PATTERN.test(id)).slice(0, 12).map((id) => this.cities.get(id)).filter((c): c is CitySummary => !!c);
    let headwaters: Record<string, { mm72: number | null }> | null = null;
    if (hw.length > 0) {
      headwaters = {};
      for (const m of MODELS) {
        const v = hw.map((c) => c.models[m]?.mm72).filter((x): x is number => typeof x === 'number');
        headwaters[m] = { mm72: v.length ? round1(v.reduce((a, b) => a + b, 0) / v.length) : null };
      }
    }
    return { status: 200, body: { cityId, updatedAt: city.updatedAt, models: city.models, headwaters, stations: hw.length, ranking: this.ranking } };
  }
}
