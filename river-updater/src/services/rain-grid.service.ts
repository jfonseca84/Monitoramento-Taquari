import { LoggerService } from '../logs/logger.service.js';
import { OPEN_METEO_SHARED as OM } from '../collectors/weather.collector.js';
import { collectEcmwf, ecmwfStats, ECMWF_STEPS } from './rain-ecmwf.provider.js';
import { FailoverController, Availability, envInt } from './rain-failover.js';
import { AlertService } from './alert.service.js';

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
 *
 * FONTE ALTERNATIVA (opcional, desligada por padrão): ECMWF IFS Open Data. Só assume se a Open-Meteo falhar por rodadas consecutivas
 * (rain-failover.ts); com a Open-Meteo saudável NÃO faz nenhuma requisição. A resposta sempre diz de qual fonte veio (`provider`, `fallback`).
 *   RAIN_GRID_OPENMETEO_ENABLED=false  → desliga a Open-Meteo (fonte principal)
 *   RAIN_GRID_ECMWF_ENABLED=true       → habilita a alternativa ECMWF
 *   RAIN_GRID_FAILOVER_AFTER (padrão 2), RAIN_GRID_RECOVER_AFTER (padrão 2)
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
  source: string;
  /** 'open-meteo' (principal) ou 'ecmwf' (alternativa) */
  provider?: 'open-meteo' | 'ecmwf';
  /** true = fonte ALTERNATIVA: o site precisa dizer isso */
  fallback?: boolean;
  /** só na alternativa: rodada do modelo (ISO, UTC) */
  modelRun?: string;
  kind: 'previsao-de-modelo';
  attribution: string;
  blockHours: number;
  lons: number[];
  lats: number[];
  /** Início de cada bloco (ISO com fuso) e mm previstos em cada ponto (linha = latitude, coluna = longitude), em décimos de mm */
  blocks: { start: string; mm10: number[] }[];
}

interface Stored { body: Omit<RainGridBody, 'stale'>; at: number }
let current: Stored | null = null;       // Open-Meteo (principal)
let currentAlt: Stored | null = null;    // ECMWF (alternativa)
let altRunKey: string | null = null;
let running = false;
const stats = { runs: 0, failures: 0, requests: 0, lastError: '' };

export const isRainGridEnabled = () => process.env.RAIN_GRID_ENABLED === 'true';
/** fornecedores individuais: a Open-Meteo vem ligada (se a grade estiver ligada); a alternativa só liga com variável própria */
export const isOpenMeteoGridEnabled = () => process.env.RAIN_GRID_OPENMETEO_ENABLED !== 'false';
export const isEcmwfGridEnabled = () => process.env.RAIN_GRID_ECMWF_ENABLED === 'true';
/**
 * A fonte principal só é desligada de fato se houver uma alternativa habilitada: `RAIN_GRID_OPENMETEO_ENABLED=false` sozinho NÃO deixa a
 * previsão sem fonte (a Open-Meteo continua ligada e o aviso aparece em `getStats().warning`).
 */
const availability = (): Availability => {
  const alternate = isEcmwfGridEnabled();
  return { primary: isOpenMeteoGridEnabled() || !alternate, alternate };
};
export const gridConfigWarning = (): string | null =>
  !isOpenMeteoGridEnabled() && !isEcmwfGridEnabled() ? 'RAIN_GRID_OPENMETEO_ENABLED=false sem RAIN_GRID_ECMWF_ENABLED=true: ignorado, a Open-Meteo continua ligada' : null;

const failover = new FailoverController({
  name: 'grade', failAfter: envInt('RAIN_GRID_FAILOVER_AFTER', 2), recoverAfter: envInt('RAIN_GRID_RECOVER_AFTER', 2),
  probeBaseMs: 3 * 60 * 60 * 1000, probeMaxMs: 6 * 60 * 60 * 1000,
  onEvent: (e) => e.event === 'to-alternate'
    ? AlertService.down('chuva:previsao:alternativa', 'Previsão de chuva em modo ALTERNATIVO (ECMWF)', `A Open-Meteo falhou de forma persistente e o site passou a usar o modelo ECMWF (a tela identifica a previsão como alternativa). ${e.reason}`)
    : AlertService.up('chuva:previsao:alternativa', 'Previsão de chuva voltou à fonte principal (Open-Meteo)', e.reason)
});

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
        AlertService.up('chuva:open-meteo:http', 'Open-Meteo voltou a responder normalmente');
        const json = await r.json();
        const list = Array.isArray(json) ? json : [json];
        if (list.length !== lat.length || list.some((p) => !p?.hourly?.time?.length)) throw new Error('resposta incompleta');
        LoggerService.info(PREFIX, `${label} | tentativa ${attempt}/${OM.maxAttempts} | HTTP ${r.status} | ${Date.now() - started}ms`);
        return list;
      }
      const detail = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160);
      reason = `HTTP ${r.status}${detail ? ` - ${detail}` : ''}`;
      if (r.status === 401 || r.status === 403 || r.status === 429) AlertService.down('chuva:open-meteo:http', `Open-Meteo recusou ou limitou o acesso (HTTP ${r.status})`, 'A previsão principal pode ficar sem atualizar; o modo alternativo (ECMWF) entra se a falha persistir.');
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
  /**
   * Uma rodada da fonte PRINCIPAL (Open-Meteo). Devolve true só se publicou uma grade completa. Em qualquer falha mantém a última
   * cópia válida. `probe`: sonda com a alternativa ativa; desiste no primeiro lote que falhar (não gasta consultas com fonte fora do ar).
   */
  private static async refreshOpenMeteo(probe = false): Promise<boolean> {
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
        if (!list) { failedBatches++; if (probe) break; continue; }
        if (hours.length === 0) hours = list[0].hourly.time;
        list.forEach((p, k) => { series[i + k] = (p.hourly.precipitation as (number | null)[]).map((v) => (typeof v === 'number' ? v : 0)); });
      }
      // Grade incompleta não é publicada: um buraco no mapa seria lido como "sem chuva"
      if (failedBatches > 0 || hours.length === 0) {
        stats.failures++;
        stats.lastError = `${failedBatches} lote(s) com falha`;
        LoggerService.warn(PREFIX, `Rodada incompleta (${failedBatches} lote(s) com falha): mantida a última cópia válida`);
        return false;
      }
      const blocks = reduceToBlocks(hours, series, Date.now());
      if (blocks.length === 0) throw new Error('nenhum bloco de previsão');
      const now = new Date().toISOString();
      current = {
        at: Date.now(),
        body: {
          generatedAt: now, updatedAt: now, source: 'Open-Meteo', provider: 'open-meteo', fallback: false, kind: 'previsao-de-modelo', blockHours: BLOCK_HOURS, lons, lats, blocks,
          attribution: 'Previsão de chuva: modelo da Open-Meteo (CC BY 4.0). É previsão de modelo, não chuva medida.'
        }
      };
      stats.lastError = '';
      LoggerService.info(PREFIX, `Grade atualizada: ${pts.length} pontos, ${blocks.length} blocos de ${BLOCK_HOURS} h (${Date.now() - t0}ms)`);
      return true;
    } catch (err: any) {
      stats.failures++;
      stats.lastError = err?.message || String(err);
      LoggerService.error(PREFIX, `Falha ao atualizar a grade: ${stats.lastError} | mantida a última cópia válida`);
      return false;
    }
  }

  /** Uma rodada da fonte ALTERNATIVA (ECMWF). Só é chamada com a alternativa ativa e habilitada. */
  private static async refreshEcmwf(): Promise<boolean> {
    const { lons, lats } = gridAxes();
    const pts: { lat: number; lon: number }[] = [];
    for (const y of lats) for (const x of lons) pts.push({ lat: y, lon: x });
    const r = await collectEcmwf(pts, currentAlt ? altRunKey : null);
    if (!r.ok) return false;
    if (r.unchanged && currentAlt) { currentAlt.at = Date.now(); return true; } // rodada igual: nada a baixar; a cópia continua válida
    const now = new Date().toISOString();
    altRunKey = r.runKey!;
    currentAlt = {
      at: Date.now(),
      body: {
        generatedAt: now, updatedAt: now, source: 'ECMWF IFS', provider: 'ecmwf', fallback: true, modelRun: new Date(r.runMs!).toISOString(),
        kind: 'previsao-de-modelo', blockHours: BLOCK_HOURS, lons, lats, blocks: r.blocks!,
        attribution: `Previsão ALTERNATIVA: modelo ECMWF IFS (dados abertos, CC BY 4.0), rodada ${r.runKey}. A fonte principal (Open-Meteo) está indisponível. É previsão de modelo, não chuva medida.`
      }
    };
    return true;
  }

  /** Uma rodada completa (principal e, se for o caso, alternativa). Nunca lança erro. */
  static async refresh(): Promise<void> {
    if (!isRainGridEnabled() || running) return;
    running = true;
    stats.runs++;
    try {
      const av = availability();
      const plan = failover.plan(av);
      let coldFill = false;
      if (plan.runPrimary) {
        // Sem NENHUMA cópia e com a alternativa habilitada, não vale insistir nos 11 lotes: ao primeiro lote que falha a rodada já não seria publicada
        const noCopy = av.alternate && !this.usable(current, true, Date.now());
        const ok = await this.refreshOpenMeteo(plan.probe || noCopy);
        failover.reportPrimary(ok, av, Date.now(), stats.lastError ? `Open-Meteo: ${stats.lastError}` : '');
        // Partida a frio (ex.: worker reiniciado durante uma queda): sem NENHUMA cópia da principal, busca a alternativa uma vez para o
        // site não ficar vazio. Não troca de modo por isso: a troca continua exigindo falhas consecutivas.
        coldFill = !ok && av.alternate && failover.effectiveMode(av) === 'primary' && !this.usable(current, true, Date.now());
      }
      // O modo pode ter mudado agora (principal acabou de falhar pela última vez): a alternativa já entra nesta mesma rodada
      const after = failover.plan(av);
      if ((after.mode === 'alternate' && after.runAlternate) || coldFill) {
        const altOk = await this.refreshEcmwf();
        failover.reportAlternate(altOk);
        if (altOk) AlertService.up('chuva:previsao:alternativa-falha', 'A previsão alternativa (ECMWF) voltou a funcionar');
        else if ((failover.state(av).alternateFailures ?? 0) >= 2) AlertService.down('chuva:previsao:alternativa-falha', 'A previsão alternativa (ECMWF) também está falhando', 'Sem fonte nova de previsão: o site entrega a última cópia válida e depois indica indisponível.');
      }
    } finally {
      running = false;
    }
  }

  private static usable(st: Stored | null, enabled: boolean, nowMs: number): Stored | null {
    return enabled && st && nowMs - st.at <= EXPIRE_AFTER_MS ? st : null;
  }

  /** Corpo da rota. 503 enquanto não houver dado válido (desligada, ainda não coletada ou expirada). */
  static getBody(nowMs: number = Date.now()): { status: number; body: any } {
    if (!isRainGridEnabled()) return { status: 503, body: { available: false, reason: 'desativada' } };
    const av = availability();
    const mode = failover.effectiveMode(av);
    const om = this.usable(current, av.primary, nowMs), alt = this.usable(currentAlt, av.alternate, nowMs);
    // Vale o modo atual, a menos que a cópia dele não exista/esteja desatualizada e a outra esteja em dia (sempre identificada na resposta)
    const isStale = (s: Stored) => nowMs - s.at > STALE_AFTER_MS;
    const pref = mode === 'primary' ? om : alt, other = mode === 'primary' ? alt : om;
    const chosen = pref && (!isStale(pref) || !other || isStale(other)) ? pref : other;
    if (!chosen) return { status: 503, body: { available: false, reason: current || currentAlt ? 'expirado' : 'sem-dado' } };
    const age = nowMs - chosen.at;
    // O corpo (e o ETag) só muda quando a grade é renovada; `stale` entra no objeto servido
    const stale = age > STALE_AFTER_MS;
    if (!(chosen as any).served || (chosen as any).served.stale !== stale) {
      (chosen as any).served = { provider: 'open-meteo', fallback: false, ...chosen.body, stale };
    }
    return { status: 200, body: (chosen as any).served as RainGridBody };
  }

  static getStats() {
    const av = availability();
    return {
      enabled: isRainGridEnabled(), hasData: !!current, ageMin: current ? Math.round((Date.now() - current.at) / 60000) : null, ...stats, running, warning: gridConfigWarning(),
      failover: failover.state(av),
      alternate: { hasData: !!currentAlt, ageMin: currentAlt ? Math.round((Date.now() - currentAlt.at) / 60000) : null, run: altRunKey, requests: ecmwfStats.requests, failures: ecmwfStats.failures, lastError: ecmwfStats.lastError }
    };
  }

  static refreshEveryMs(): number { return REFRESH_MS; }

  /** Só para testes */
  static _setForTest(body: Omit<RainGridBody, 'stale'> | null, at = Date.now()): void { current = body ? { body, at } : null; }
  static _setAltForTest(body: Omit<RainGridBody, 'stale'> | null, at = Date.now()): void { currentAlt = body ? { body, at } : null; altRunKey = null; }
  static _resetFailoverForTest(): void { failover._reset(); currentAlt = null; altRunKey = null; running = false; }
  static _steps(): number { return ECMWF_STEPS.length; }
}
