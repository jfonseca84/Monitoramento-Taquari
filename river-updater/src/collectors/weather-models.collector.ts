import { LoggerService } from '../logs/logger.service.js';
import { SupabaseService, DBCity } from '../services/supabase.service.js';
import { WeatherModelsService, CitySeries, ModelId } from '../services/weather-models.service.js';
import { OPEN_METEO_SHARED as OM } from './weather.collector.js';
import { ForecastArchiveService } from '../services/forecast-archive.service.js';

// Previsão de chuva por modelo (europeu, alemão e americano), por cidade. Coletor INDEPENDENTE do de clima:
// não toca em weather_readings nem em weather_forecasts; se falhar, o site continua como está.
const LOG = 'MODELOS';
const OPEN_METEO_API_KEY = process.env.OPEN_METEO_API_KEY || '';
const BASE_URL = OPEN_METEO_API_KEY ? 'https://customer-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/forecast';

export const WEATHER_MODELS = ['ecmwf_ifs025', 'icon_global', 'gfs_global'] as const;
export type WeatherModel = (typeof WEATHER_MODELS)[number];

// Várias cidades por requisição (o Open-Meteo aceita listas de coordenadas e devolve um array)
const CITIES_PER_REQUEST = 10;
const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 30000;
const BACKOFF_MS = [3000, 8000];
// Quantas horas à frente guardar (5 dias; depois disso a confiança dos modelos cai muito)
const HOURS_AHEAD = 120;

interface ModelHourly {
  time: string[];
  [key: string]: any;
}
interface ModelLocation {
  hourly?: ModelHourly;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function fetchBatch(batch: DBCity[], label: string): Promise<ModelLocation[] | null> {
  // Bloqueio do limite diário COMPARTILHADO com o clima e a grade de chuva: com o limite excedido nenhuma chamada sai
  if (OM.isDailyLimitBlocked()) {
    LoggerService.warn(LOG, `${label} | limite diário da Open-Meteo excedido | sem nova chamada`);
    return null;
  }
  const params = new URLSearchParams({
    latitude: batch.map((c) => c.latitude).join(','),
    longitude: batch.map((c) => c.longitude).join(','),
    hourly: 'precipitation',
    models: WEATHER_MODELS.join(','),
    forecast_days: '6',
    timezone: 'America/Sao_Paulo',
  });
  if (OPEN_METEO_API_KEY) params.set('apikey', OPEN_METEO_API_KEY);
  const url = `${BASE_URL}?${params.toString()}`;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // Pausa COMPARTILHADA após 429/5xx (clima, modelos e grade respeitam a mesma espera)
    await OM.waitForCooldown();
    if (OM.isDailyLimitBlocked()) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const started = Date.now();
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (res.ok) {
        const json = await res.json();
        const arr: ModelLocation[] = Array.isArray(json) ? json : [json];
        LoggerService.info(LOG, `${label} | tentativa ${attempt}/${MAX_ATTEMPTS} | HTTP ${res.status} | ${Date.now() - started}ms`);
        return arr;
      }
      const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160);
      const retryable = res.status === 429 || res.status >= 500;
      LoggerService.warn(LOG, `${label} | tentativa ${attempt}/${MAX_ATTEMPTS} | HTTP ${res.status} | ${detail}${retryable ? '' : ' | sem retry'}`);
      // Limite diário: repetir é inútil. Marca o bloqueio compartilhado até 00:00 UTC (clima e grade também deixam de chamar)
      if (res.status === 429 && OM.isDailyLimitError(detail)) {
        OM.blockUntilNextUtcMidnight();
        LoggerService.error(LOG, `${label} | limite diário da Open-Meteo excedido | pausando novas chamadas até 00:00 UTC | sem retry`);
        return null;
      }
      if (!retryable) return null;
      const ra = OM.parseRetryAfterMs(res.headers.get('retry-after'));
      if (attempt < MAX_ATTEMPTS) {
        const wait = Math.min(ra !== null && ra > 0 ? ra : BACKOFF_MS[attempt - 1], OM.maxWaitMs);
        if (res.status === 429 || res.status >= 500) OM.cooldown.until = Math.max(OM.cooldown.until, Date.now() + wait);
        await sleep(wait);
      }
    } catch (err: any) {
      const reason = err?.name === 'AbortError' ? `TIMEOUT ${TIMEOUT_MS}ms` : err?.message || String(err);
      LoggerService.warn(LOG, `${label} | tentativa ${attempt}/${MAX_ATTEMPTS} | ${reason}`);
      if (attempt < MAX_ATTEMPTS) await sleep(BACKOFF_MS[attempt - 1]);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export class WeatherModelsCollector {
  public static async executeCollection(cities: DBCity[]): Promise<{ citiesProcessed: number; rows: number; failedBatches: number }> {
    const eligible = cities.filter((c) => c.id && typeof c.latitude === 'number' && typeof c.longitude === 'number');
    const issuedAt = new Date().toISOString();
    const nowMs = Date.now();
    const rows: any[] = [];
    let citiesProcessed = 0;
    let failedBatches = 0;
    const seriesByCity = new Map<string, CitySeries>();

    LoggerService.info(LOG, `Ciclo iniciado: ${eligible.length} cidades, modelos ${WEATHER_MODELS.join(', ')}`);

    // Lotes em sequência (poucas requisições por ciclo; evita rajada)
    for (let i = 0; i < eligible.length; i += CITIES_PER_REQUEST) {
      const batch = eligible.slice(i, i + CITIES_PER_REQUEST);
      const label = `lote ${Math.floor(i / CITIES_PER_REQUEST) + 1} (${batch.length} cidades)`;
      const locations = await fetchBatch(batch, label);
      if (!locations || locations.length !== batch.length) {
        failedBatches++;
        LoggerService.error(LOG, `${label} | falha${locations ? ` (resposta com ${locations.length} locais, esperado ${batch.length})` : ''} | mantendo previsão anterior`);
        continue;
      }
      batch.forEach((city, idx) => {
        const hourly = locations[idx]?.hourly;
        if (!hourly || !Array.isArray(hourly.time)) return;
        let cityRows = 0;
        const citySeries: CitySeries = new Map();
        for (const model of WEATHER_MODELS) {
          const series: (number | null)[] | undefined = hourly[`precipitation_${model}`];
          if (!Array.isArray(series)) {
            LoggerService.warn(LOG, `${city.name} | modelo ${model} ausente na resposta`);
            continue;
          }
          const pts: { t: number; mm: number }[] = [];
          for (let h = 0; h < hourly.time.length; h++) {
            const t = new Date(hourly.time[h]).getTime();
            if (isNaN(t) || t < nowMs || t > nowMs + HOURS_AHEAD * 3600000) continue;
            const v = series[h];
            // Nulo = o modelo não cobre essa hora; não grava (nunca preenche com zero)
            if (typeof v !== 'number' || isNaN(v)) continue;
            rows.push({ city_id: city.id, model, forecast_for: new Date(t).toISOString(), issued_at: issuedAt, precipitation_mm: v });
            pts.push({ t, mm: v });
            cityRows++;
          }
          citySeries.set(model as ModelId, pts);
        }
        if (cityRows > 0) {
          citiesProcessed++;
          seriesByCity.set(city.id, citySeries);
        }
      });
    }

    // Gravação em blocos (evita payload gigante)
    let stored = 0;
    for (let i = 0; i < rows.length; i += 1000) {
      const ok = await SupabaseService.batchUpsertWeatherModelForecasts(rows.slice(i, i + 1000));
      if (ok) stored += Math.min(1000, rows.length - i);
    }
    // Horas previstas que já passaram há mais de 2 dias
    await SupabaseService.deleteOldWeatherModelForecasts(new Date(nowMs - 2 * 24 * 3600000).toISOString());

    // Arquivo permanente da previsão horária (uma linha por cidade, modelo e rodada de 6 h). Falha aqui nunca afeta o resto.
    try {
      await ForecastArchiveService.archive(seriesByCity as any, issuedAt);
    } catch (err: any) {
      LoggerService.warn(LOG, `Arquivo de previsões falhou: ${err?.message || err}`);
    }

    // Resumo em memória (endpoint /api/weather-models), snapshots com antecedência e avaliação dos modelos.
    // Falha aqui nunca afeta a gravação acima.
    try {
      await WeatherModelsService.update(cities, seriesByCity, issuedAt);
    } catch (err: any) {
      LoggerService.warn(LOG, `Resumo/avaliação dos modelos falhou: ${err?.message || err}`);
    }

    LoggerService.info(LOG, `Ciclo concluído: ${citiesProcessed}/${eligible.length} cidades, ${stored}/${rows.length} pontos gravados, ${failedBatches} lote(s) com falha`);
    return { citiesProcessed, rows: stored, failedBatches };
  }
}
