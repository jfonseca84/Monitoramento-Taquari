import { LoggerService } from '../logs/logger.service.js';
import { OPEN_METEO_SHARED as OM } from '../collectors/weather.collector.js';

/**
 * Grade de previsão de chuva sobre a bacia (aba "Chuva na bacia" do site).
 *
 * Toda a coleta acontece AQUI, no worker: o navegador do visitante nunca consulta a Open-Meteo. A cada 3 h (o modelo atualiza em
 * ciclos de 3 a 6 h) consulta uma grade de pontos sobre o Taquari-Antas, reduz a série horária a blocos de 3 h e guarda em memória,
 * no mesmo padrão do WeatherModelsService. O site lê /api/rain-forecast, servida desse cache (ETag + Cache-Control + Cloudflare).
 *
 * Desligada por padrão: só roda com RAIN_GRID_ENABLED=true. Usa os mesmos controles de limite da Open-Meteo do coletor de clima
 * (chave opcional, pausa em 429 compartilhada, bloqueio do limite diário). Vários pontos por consulta, em lotes de 10 (como o
 * coletor de modelos). Isto é PREVISÃO DE MODELO: nunca é chuva observada.
 */
const PREFIX = 'CHUVA-GRADE';
export const RAIN_GRID_BBOX = { w: -53.0, e: -49.6, s: -30.2, n: -27.7 } as const;
export const RAIN_GRID_STEP = 0.3;
export const BLOCK_HOURS = 3;
const BATCH_SIZE = 10;
const FORECAST_DAYS = 5;
const REFRESH_MS = 3 * 60 * 60 * 1000;
/** Passando disto sem renovar, a cópia ainda é entregue, mas marcada como desatualizada */
export const STALE_AFTER_MS = 4 * 60 * 60 * 1000;
/** Passando disto, não há dado confiável: a rota responde "indisponível" */
export const EXPIRE_AFTER_MS = 12 * 60 * 60 * 1000;
const TZ_OFFSET = '-03:00'; // America/Sao_Paulo, sem horário de verão desde 2019

export interface RainGridBody {
  generatedAt: string;
  updatedAt: string;
  stale: boolean;
  source: 'Open-Meteo';
  kind: 'previsao-de-modelo';
  attribution: string;
  blockHours: number;
  lons: number[];
  lats: number[];
  /** Início de cada bloco (ISO com fuso) e mm previstos em cada ponto (linha = latitude, coluna = longitude), em décimos de mm */
  blocks: { start: string; mm10: number[] }[];
}

interface Stored { body: Omit<RainGridBody, 'stale'>; at: number }
let current: Stored | null = null;
let running = false;
const stats = { runs: 0, failures: 0, requests: 0, lastError: '' };

export const isRainGridEnabled = () => process.env.RAIN_GRID_ENABLED === 'true';

export function gridAxes(): { lons: number[]; lats: number[] } {
  const lons: number[] = [], lats: number[] = [];
  for (let x = RAIN_GRID_BBOX.w; x <= RAIN_GRID_BBOX.e + 1e-6; x += RAIN_GRID_STEP) lons.push(Number(x.toFixed(3)));
  for (let y = RAIN_GRID_BBOX.s; y <= RAIN_GRID_BBOX.n + 1e-6; y += RAIN_GRID_STEP) lats.push(Number(y.toFixed(3)));
  return { lons, lats };
}

/** Reduz as séries horárias (mm por hora) a blocos de 3 h alinhados em 00/03/06... de Brasília, só do bloco atual em diante. */
export function reduceToBlocks(hours: string[], series: (number[] | null)[], nowMs: number): { start: string; mm10: number[] }[] {
  const out: { start: string; mm10: number[] }[] = [];
  for (let h = 0; h < hours.length; h++) {
    const t = new Date(`${hours[h]}:00${TZ_OFFSET}`).getTime();
    if (isNaN(t)) continue;
    const hourOfDay = Number(hours[h].slice(11, 13));
    if (hourOfDay % BLOCK_HOURS !== 0) continue; // começa em hora alinhada
    if (h + BLOCK_HOURS > hours.length) break; // bloco incompleto
    if (t + BLOCK_HOURS * 3600_000 <= nowMs) continue; // bloco já terminou
    out.push({
      start: `${hours[h]}:00${TZ_OFFSET}`,
      mm10: series.map((s) => {
        if (!s) return 0;
        let sum = 0;
        for (let k = 0; k < BLOCK_HOURS; k++) { const v = s[h + k]; if (typeof v === 'number' && isFinite(v) && v > 0) sum += v; }
        return Math.round(sum * 10);
      })
    });
  }
  return out;
}

async function fetchBatch(lat: number[], lon: number[], label: string): Promise<any[] | null> {
  if (OM.isDailyLimitBlocked()) {
    LoggerService.warn(PREFIX, `${label} | limite diário da Open-Meteo excedido | sem nova chamada`);
    return null;
  }
  const params = new URLSearchParams({
    latitude: lat.join(','), longitude: lon.join(','), hourly: 'precipitation',
    forecast_days: String(FORECAST_DAYS), timezone: 'America/Sao_Paulo'
  });
  if (OM.apiKey) params.set('apikey', OM.apiKey);
  const url = `${OM.baseUrl}?${params.toString()}`;
  for (let attempt = 1; attempt <= OM.maxAttempts; attempt++) {
    await OM.waitForCooldown();
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OM.timeoutMs);
    let retryAfterMs: number | null = null;
    let reason = 'sem resposta';
    try {
      stats.requests++;
      const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (r.ok) {
        const json = await r.json();
        const list = Array.isArray(json) ? json : [json];
        if (list.length !== lat.length || list.some((p) => !p?.hourly?.time?.length)) throw new Error('resposta incompleta');
        LoggerService.info(PREFIX, `${label} | tentativa ${attempt}/${OM.maxAttempts} | HTTP ${r.status} | ${Date.now() - started}ms`);
        return list;
      }
      const detail = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160);
      reason = `HTTP ${r.status}${detail ? ` - ${detail}` : ''}`;
      if (r.status === 429 && OM.isDailyLimitError(detail)) {
        OM.blockUntilNextUtcMidnight();
        LoggerService.error(PREFIX, `${label} | limite diário da Open-Meteo excedido | pausando até 00:00 UTC | ${detail}`);
        return null;
      }
      if (!OM.isRetryableStatus(r.status)) {
        LoggerService.warn(PREFIX, `${label} | ${reason} | erro permanente | sem retry`);
        return null;
      }
      retryAfterMs = OM.parseRetryAfterMs(r.headers.get('retry-after'));
    } catch (err: any) {
      reason = err?.name === 'AbortError' ? `TIMEOUT ${OM.timeoutMs}ms` : `erro: ${OM.describeError(err)}`;
    } finally {
      clearTimeout(timer);
    }
    LoggerService.warn(PREFIX, `${label} | tentativa ${attempt}/${OM.maxAttempts} | ${reason}`);
    if (attempt < OM.maxAttempts) {
      const wait = Math.min(retryAfterMs ?? OM.backoffMs[attempt - 1] ?? 8000, OM.maxWaitMs);
      if (retryAfterMs !== null || /HTTP (429|5\d\d)/.test(reason)) OM.cooldown.until = Math.max(OM.cooldown.until, Date.now() + wait);
      await OM.sleep(wait);
    }
  }
  return null;
}

export class RainGridService {
  /** Uma rodada completa. Em qualquer falha mantém a última cópia válida. Nunca lança erro. */
  static async refresh(): Promise<void> {
    if (!isRainGridEnabled() || running) return;
    running = true;
    stats.runs++;
    const t0 = Date.now();
    try {
      const { lons, lats } = gridAxes();
      const pts: { lat: number; lon: number }[] = [];
      for (const y of lats) for (const x of lons) pts.push({ lat: y, lon: x });
      const series: ((number[] | null))[] = new Array(pts.length).fill(null);
      let hours: string[] = [];
      let failedBatches = 0;
      for (let i = 0; i < pts.length; i += BATCH_SIZE) {
        const chunk = pts.slice(i, i + BATCH_SIZE);
        const list = await fetchBatch(chunk.map((p) => p.lat), chunk.map((p) => p.lon), `lote ${i / BATCH_SIZE + 1} (${chunk.length} pontos)`);
        if (!list) { failedBatches++; continue; }
        if (hours.length === 0) hours = list[0].hourly.time;
        list.forEach((p, k) => { series[i + k] = (p.hourly.precipitation as (number | null)[]).map((v) => (typeof v === 'number' ? v : 0)); });
      }
      // Grade incompleta não é publicada: um buraco no mapa seria lido como "sem chuva"
      if (failedBatches > 0 || hours.length === 0) {
        stats.failures++;
        stats.lastError = `${failedBatches} lote(s) com falha`;
        LoggerService.warn(PREFIX, `Rodada incompleta (${failedBatches} lote(s) com falha): mantida a última cópia válida`);
        return;
      }
      const blocks = reduceToBlocks(hours, series, Date.now());
      if (blocks.length === 0) throw new Error('nenhum bloco de previsão');
      const now = new Date().toISOString();
      current = {
        at: Date.now(),
        body: {
          generatedAt: now, updatedAt: now, source: 'Open-Meteo', kind: 'previsao-de-modelo', blockHours: BLOCK_HOURS, lons, lats, blocks,
          attribution: 'Previsão de chuva: modelo da Open-Meteo (CC BY 4.0). É previsão de modelo, não chuva medida.'
        }
      };
      stats.lastError = '';
      LoggerService.info(PREFIX, `Grade atualizada: ${pts.length} pontos, ${blocks.length} blocos de ${BLOCK_HOURS} h (${Date.now() - t0}ms)`);
    } catch (err: any) {
      stats.failures++;
      stats.lastError = err?.message || String(err);
      LoggerService.error(PREFIX, `Falha ao atualizar a grade: ${stats.lastError} | mantida a última cópia válida`);
    } finally {
      running = false;
    }
  }

  /** Corpo da rota. 503 enquanto não houver dado válido (desligada, ainda não coletada ou expirada). */
  static getBody(nowMs: number = Date.now()): { status: number; body: any } {
    if (!isRainGridEnabled()) return { status: 503, body: { available: false, reason: 'desativada' } };
    if (!current) return { status: 503, body: { available: false, reason: 'sem-dado' } };
    const age = nowMs - current.at;
    if (age > EXPIRE_AFTER_MS) return { status: 503, body: { available: false, reason: 'expirado' } };
    // O corpo (e o ETag) só muda quando a grade é renovada; `stale` entra no objeto servido
    const stale = age > STALE_AFTER_MS;
    if (!(current as any).served || (current as any).served.stale !== stale) {
      (current as any).served = { ...current.body, stale };
    }
    return { status: 200, body: (current as any).served as RainGridBody };
  }

  static getStats() {
    return { enabled: isRainGridEnabled(), hasData: !!current, ageMin: current ? Math.round((Date.now() - current.at) / 60000) : null, ...stats };
  }

  static refreshEveryMs(): number { return REFRESH_MS; }

  /** Só para testes */
  static _setForTest(body: Omit<RainGridBody, 'stale'> | null, at = Date.now()): void { current = body ? { body, at } : null; }
}
