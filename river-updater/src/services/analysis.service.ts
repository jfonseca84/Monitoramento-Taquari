import { SupabaseService } from './supabase.service.js';
import { BoundedCache, SingleFlight } from './cache-kit.js';
import { isQueryStamped } from './reading-time.js';

/**
 * Leituras do BANCO para o Centro de Análises (campo de pesquisa): só lê o que o worker já grava, nunca escreve.
 * Cada resposta fica em memória por poucos minutos e acessos simultâneos à mesma chave compartilham UMA consulta.
 *
 *  - getCoverage(): o que está guardado (linhas, primeira e última leitura) e se cada tabela é histórico permanente
 *    ou sobrescrita. É o "inventário" que mostra de onde a pesquisa pode tirar dados.
 *  - getStation(): níveis, chuva/solo e vazão guardados de uma cidade, em uma janela de dias.
 *  - getDams(): vazão das barragens (CERAN) guardada, em uma janela de dias.
 *  - getRainRuns(): o que cada modelo previa de chuva em cada rodada (rain_forecast_runs).
 */
const cache = new BoundedCache<{ at: number; value: any }>('analysis', 120, 12);
const flights = new SingleFlight();

export const ANALYSIS_MAX_DAYS = 60;
const PAGE = 1000;
const MAX_PAGES = 12;

async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  return flights.run(key, async () => {
    const value = await load();
    cache.set(key, { at: Date.now(), value }, JSON.stringify(value).length * 3);
    return value;
  });
}

async function paged(build: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await build(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

const sinceIso = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
const clampDays = (d: number) => Math.min(Math.max(Math.floor(d) || 7, 1), ANALYSIS_MAX_DAYS);
const num = (v: any) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

interface TableSpec {
  table: string;
  label: string;
  timeColumn: string;
  /** 'medido' = observação real; 'previsto' = previsão de modelo */
  kind: 'medido' | 'previsto';
  /** permanente: cada leitura fica para sempre; sobrescrito: a coleta seguinte substitui; janela: apaga o antigo */
  retention: 'permanente' | 'sobrescrito' | 'janela';
  note: string;
}

const TABLES: TableSpec[] = [
  { table: 'river_levels', label: 'Nível dos rios (estações)', timeColumn: 'recorded_at', kind: 'medido', retention: 'permanente', note: 'Cada leitura confirmada fica guardada.' },
  { table: 'river_flow_readings', label: 'Vazão, nível e chuva da ANA', timeColumn: 'recorded_at', kind: 'medido', retention: 'permanente', note: 'Telemetria da ANA a cada 15 min.' },
  { table: 'dam_levels', label: 'Barragens do rio das Antas (CERAN)', timeColumn: 'recorded_at', kind: 'medido', retention: 'permanente', note: 'Vazão afluente, turbinada, vertida e defluente por hora.' },
  { table: 'weather_readings', label: 'Chuva medida e solo (por cidade)', timeColumn: 'recorded_at', kind: 'medido', retention: 'permanente', note: 'Chuva 1 h/6 h/24 h/72 h/7 d, umidade do solo e clima.' },
  { table: 'weather_model_snapshots', label: 'Previsão diária por modelo (1 a 3 dias antes)', timeColumn: 'issued_at', kind: 'previsto', retention: 'permanente', note: 'Total diário previsto por ECMWF, ICON e GFS.' },
  { table: 'rain_forecast_runs', label: 'Rodadas de previsão de chuva (24/48/72 h)', timeColumn: 'issued_at', kind: 'previsto', retention: 'permanente', note: 'Uma linha por cidade, modelo e janela de 3 h (migração 033).' },
  { table: 'rain_forecast_archive', label: 'Arquivo das previsões horárias de chuva (72 h por rodada)', timeColumn: 'issued_at', kind: 'previsto', retention: 'permanente', note: 'Uma linha por cidade, modelo e rodada de 6 h, com as 72 horas previstas. Guardado para sempre (~30 MB/ano).' },
  { table: 'weather_model_forecasts', label: 'Previsão horária por modelo (atual)', timeColumn: 'issued_at', kind: 'previsto', retention: 'janela', note: 'Sobrescrita a cada hora e apagada após 2 dias: serve só para exibir.' },
  { table: 'weather_forecasts', label: 'Previsão horária (Open-Meteo, atual)', timeColumn: 'issued_at', kind: 'previsto', retention: 'sobrescrito', note: 'Sobrescrita a cada coleta: não guarda o que foi previsto antes.' },
];

export interface CoverageRow {
  table: string;
  label: string;
  kind: 'medido' | 'previsto';
  retention: 'permanente' | 'sobrescrito' | 'janela';
  note: string;
  available: boolean;
  rows: number | null;
  firstAt: string | null;
  lastAt: string | null;
  error?: string;
}

export class AnalysisService {
  public static getCoverage(): Promise<CoverageRow[]> {
    return cached('coverage', 10 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      return Promise.all(
        TABLES.map(async (t): Promise<CoverageRow> => {
          const base = { table: t.table, label: t.label, kind: t.kind, retention: t.retention, note: t.note };
          try {
            const [count, first, last] = await Promise.all([
              client.from(t.table).select('*', { count: 'exact', head: true }),
              client.from(t.table).select(t.timeColumn).order(t.timeColumn, { ascending: true }).limit(1),
              client.from(t.table).select(t.timeColumn).order(t.timeColumn, { ascending: false }).limit(1),
            ]);
            const err = count.error || first.error || last.error;
            if (err) return { ...base, available: false, rows: null, firstAt: null, lastAt: null, error: err.message };
            return {
              ...base,
              available: true,
              rows: count.count ?? null,
              firstAt: (first.data as any)?.[0]?.[t.timeColumn] ?? null,
              lastAt: (last.data as any)?.[0]?.[t.timeColumn] ?? null,
            };
          } catch (e: any) {
            return { ...base, available: false, rows: null, firstAt: null, lastAt: null, error: e?.message || String(e) };
          }
        })
      );
    });
  }

  /** Níveis, chuva/solo e vazão guardados de uma cidade nos últimos `days` dias, em ordem cronológica. */
  public static getStation(cityId: string, daysIn: number): Promise<any> {
    const days = clampDays(daysIn);
    return cached(`station:${cityId}:${days}`, 3 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      const since = sinceIso(days);
      // Mais recentes primeiro: se o limite de páginas estourar (as leituras antigas da niveldosrios, descartadas abaixo, ocupam muitas linhas), o que se perde são as mais ANTIGAS, nunca as de agora.
      const [levelsDesc, weatherDesc, flowDesc] = await Promise.all([
        paged((f, t) => client.from('river_levels').select('recorded_at, level, trend, rate_of_change, source_origin').eq('city_id', cityId).gte('recorded_at', since).order('recorded_at', { ascending: false }).range(f, t)),
        paged((f, t) => client.from('weather_readings').select('recorded_at, precipitation_mm, rain_1h_mm, rain_6h_mm, rain_24h_mm, rain_72h_mm, rain_7d_mm, soil_moisture_0_1cm, soil_moisture_1_3cm, soil_moisture_3_9cm, soil_moisture_9_27cm, source').eq('city_id', cityId).gte('recorded_at', since).order('recorded_at', { ascending: false }).range(f, t)),
        paged((f, t) => client.from('river_flow_readings').select('recorded_at, vazao_m3s, nivel_m, chuva_mm').eq('city_id', cityId).gte('recorded_at', since).order('recorded_at', { ascending: false }).range(f, t)),
      ]);
      const levels = levelsDesc.reverse(), weather = weatherDesc.reverse(), flow = flowDesc.reverse();
      return {
        cityId,
        days,
        since,
        levels: levels.filter((r) => !isQueryStamped(r)).map((r) => ({ t: r.recorded_at, level: num(r.level), trend: r.trend ?? null, rate: num(r.rate_of_change) })),
        weather: weather.map((r) => ({
          t: r.recorded_at,
          rain1h: num(r.rain_1h_mm), rain6h: num(r.rain_6h_mm), rain24h: num(r.rain_24h_mm), rain72h: num(r.rain_72h_mm), rain7d: num(r.rain_7d_mm),
          soil0_1: num(r.soil_moisture_0_1cm), soil1_3: num(r.soil_moisture_1_3cm), soil3_9: num(r.soil_moisture_3_9cm), soil9_27: num(r.soil_moisture_9_27cm),
          source: r.source ?? null,
        })),
        flow: flow.map((r) => ({ t: r.recorded_at, flowM3s: num(r.vazao_m3s), level: num(r.nivel_m), rain: num(r.chuva_mm) })),
      };
    });
  }

  /** Vazão guardada das barragens (todas as usinas conhecidas) nos últimos `days` dias. */
  public static getDams(daysIn: number): Promise<Record<string, any[]>> {
    const days = clampDays(daysIn);
    return cached(`dams:${days}`, 5 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      const since = sinceIso(days);
      const rows = await paged((f, t) => client.from('dam_levels').select('station_code, recorded_at, nivel_montante, vazao_afluente, vazao_turbinada, vazao_vertida, vazao_defluente').gte('recorded_at', since).order('recorded_at', { ascending: true }).range(f, t));
      const out: Record<string, any[]> = {};
      for (const r of rows) {
        (out[r.station_code] ??= []).push({
          t: r.recorded_at, reservoir: num(r.nivel_montante), inflow: num(r.vazao_afluente),
          turbined: num(r.vazao_turbinada), spilled: num(r.vazao_vertida), outflow: num(r.vazao_defluente),
        });
      }
      return out;
    });
  }

  /** Rodadas de previsão de chuva guardadas de uma cidade nos últimos `days` dias (migração 033). */
  public static getRainRuns(cityId: string, daysIn: number): Promise<any[]> {
    const days = clampDays(daysIn);
    return cached(`rainruns:${cityId}:${days}`, 5 * 60 * 1000, async () => {
      const client = SupabaseService.getClient();
      const rows = await paged((f, t) => client.from('rain_forecast_runs').select('model, run_bucket, issued_at, next_24h_mm, next_48h_mm, next_72h_mm, peak_1h_mm, peak_1h_at').eq('city_id', cityId).gte('run_bucket', sinceIso(days)).order('run_bucket', { ascending: true }).range(f, t));
      return rows.map((r) => ({
        model: r.model, bucket: r.run_bucket, issuedAt: r.issued_at,
        next24h: num(r.next_24h_mm), next48h: num(r.next_48h_mm), next72h: num(r.next_72h_mm), peak1h: num(r.peak_1h_mm), peak1hAt: r.peak_1h_at ?? null,
      }));
    });
  }
}
