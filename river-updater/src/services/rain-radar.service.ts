import crypto from 'node:crypto';
import { LoggerService } from '../logs/logger.service.js';
import { BoundedCache } from './cache-kit.js';
import { collectMerge, mergeStats, MERGE_RAMP, MERGE_TYPICAL_DELAY_MIN } from './rain-merge.provider.js';
import { FailoverController, Availability, envInt } from './rain-failover.js';
import { AlertService } from './alert.service.js';

/**
 * Radar de chuva sobre a bacia (aba "Chuva na bacia"): CHUVA OBSERVADA (eco de radar), não previsão.
 *
 * Toda a coleta acontece AQUI, no worker: o navegador do visitante nunca fala com o RainViewer. A cada 10 min o worker lê a lista de
 * quadros (últimas ~2 h) e baixa SÓ os blocos (tiles) que cobrem a bacia, nos níveis de zoom 6 e 7, só dos quadros que ainda não tem.
 * O site lê /api/rain-radar (lista) e /api/rain-radar-tile (blocos), servidos do cache em memória.
 *
 * Desligado por padrão: só roda com RAIN_RADAR_ENABLED=true (independente da grade de previsão).
 * O quadro é identificado pelo seu horário (unix); o endereço do RainViewer nunca é exposto ao navegador.
 *
 * FONTE ALTERNATIVA (opcional, desligada por padrão): MERGE/CPTEC-INPE, uma ESTIMATIVA por satélite + pluviômetros (NÃO é radar; atraso ~4 h).
 * Só assume se o RainViewer falhar (ou entregar quadros velhos) por rodadas consecutivas (rain-failover.ts); com o RainViewer saudável NÃO
 * faz nenhuma requisição. A lista e os blocos dizem de qual fonte vêm (`provider`, `fallback`, `kind`).
 *   RAIN_RADAR_RAINVIEWER_ENABLED=false → desliga o RainViewer (fonte principal)
 *   RAIN_RADAR_MERGE_ENABLED=true       → habilita a alternativa MERGE
 *   RAIN_RADAR_FAILOVER_AFTER (padrão 3), RAIN_RADAR_RECOVER_AFTER (padrão 2), RAIN_RADAR_MAX_FRAME_AGE_MIN (padrão 60)
 */
const PREFIX = 'CHUVA-RADAR';
const LIST_URL = 'https://api.rainviewer.com/public/weather-maps.json';
const MAX_FRAMES = 13;
const REQ_TIMEOUT_MS = 15_000;
const TILE_CONCURRENCY = 2;
const TILE_GAP_MS = 150; // pausa entre blocos: nunca em rajada
export const RADAR_ZOOMS = [6, 7] as const;
export const RADAR_BBOX = { w: -53.4, e: -49.2, s: -30.6, n: -27.3 } as const; // bacia + folga
const STALE_AFTER_MS = 40 * 60 * 1000;
const EXPIRE_AFTER_MS = 3 * 60 * 60 * 1000;

interface Frame { time: number; path: string }
interface RadarState { host: string; frames: Frame[]; at: number }

/** MERGE: `frames` em segundos unix (fim do acúmulo de 1 h); `at` = última coleta bem-sucedida */
interface MergeState { frames: number[]; at: number }

let state: RadarState | null = null;
let mergeState: MergeState | null = null;
let mergeLastTry = 0;
let mergeLastOk = false;
let running = false;
const tiles = new BoundedCache<{ buf: Buffer; etag: string }>('rain-radar-tiles', 600, 24);
const stats = { runs: 0, failures: 0, requests: 0, tilesFetched: 0, lastError: '' };

export const isRainRadarEnabled = () => process.env.RAIN_RADAR_ENABLED === 'true';
/** fornecedores individuais: o RainViewer vem ligado (se o radar estiver ligado); a alternativa só liga com variável própria */
export const isRainViewerEnabled = () => process.env.RAIN_RADAR_RAINVIEWER_ENABLED !== 'false';
export const isMergeEnabled = () => process.env.RAIN_RADAR_MERGE_ENABLED === 'true';
/**
 * A fonte principal só é desligada de fato se houver uma alternativa habilitada: `RAIN_RADAR_RAINVIEWER_ENABLED=false` sozinho NÃO deixa o
 * radar sem fonte (o RainViewer continua ligado e o aviso aparece em `getStats().warning`).
 */
const availability = (): Availability => {
  const alternate = isMergeEnabled();
  return { primary: isRainViewerEnabled() || !alternate, alternate };
};
export const radarConfigWarning = (): string | null =>
  !isRainViewerEnabled() && !isMergeEnabled() ? 'RAIN_RADAR_RAINVIEWER_ENABLED=false sem RAIN_RADAR_MERGE_ENABLED=true: ignorado, o RainViewer continua ligado' : null;

const failover = new FailoverController({
  name: 'radar', failAfter: envInt('RAIN_RADAR_FAILOVER_AFTER', 3), recoverAfter: envInt('RAIN_RADAR_RECOVER_AFTER', 2),
  probeBaseMs: 30 * 60 * 1000, probeMaxMs: 2 * 60 * 60 * 1000,
  onEvent: (e) => e.event === 'to-alternate'
    ? AlertService.down('chuva:radar:alternativa', 'Chuva observada em modo ALTERNATIVO (estimativa por satélite MERGE, não é radar)', `O RainViewer falhou de forma persistente e o site passou a mostrar a estimativa do MERGE/INPE (a tela identifica que não é radar). ${e.reason}`)
    : AlertService.up('chuva:radar:alternativa', 'Radar voltou à fonte principal (RainViewer)', e.reason)
});
/** O quadro mais novo do RainViewer mais velho que isto conta como "fonte parou de fornecer dados" (só para a troca de fonte) */
const rainViewerMaxFrameAgeMs = () => envInt('RAIN_RADAR_MAX_FRAME_AGE_MIN', 60) * 60_000;
/** Os arquivos do MERGE saem de hora em hora: consultar a pasta no máximo a cada 30 min (10 min depois de uma falha) */
const MERGE_REFRESH_MS = 30 * 60 * 1000;
const MERGE_RETRY_MS = 10 * 60 * 1000;
const MERGE_STALE_AFTER_MS = 90 * 60 * 1000;
const MERGE_EXPIRE_AFTER_MS = 6 * 3600 * 1000;
const mergeKey = (timeSec: number, z: number, x: number, y: number) => `m/${timeSec}/${z}/${x}/${y}`;

function lonToX(lon: number, z: number): number { return Math.floor(((lon + 180) / 360) * 2 ** z); }
function latToY(lat: number, z: number): number {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** z);
}

/** Todos os blocos (z, x, y) que cobrem a bacia: é a lista fechada que o worker baixa e a única que a rota aceita. */
export function coverageTiles(): { z: number; x: number; y: number }[] {
  const out: { z: number; x: number; y: number }[] = [];
  for (const z of RADAR_ZOOMS) {
    const x0 = lonToX(RADAR_BBOX.w, z), x1 = lonToX(RADAR_BBOX.e, z);
    const y0 = latToY(RADAR_BBOX.n, z), y1 = latToY(RADAR_BBOX.s, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  }
  return out;
}
const COVERAGE = new Set(coverageTiles().map((t) => `${t.z}/${t.x}/${t.y}`));

const tileKey = (time: number, z: number, x: number, y: number) => `${time}/${z}/${x}/${y}`;

/** Lê a lista pública e fica só com os quadros válidos (horário inteiro e caminho no formato esperado do RainViewer). */
export function parseFrameList(json: any): RadarState | null {
  const host = typeof json?.host === 'string' && /^https:\/\/[a-z0-9.-]+$/i.test(json.host) ? json.host : null;
  if (!host) return null;
  const raw = [...(Array.isArray(json?.radar?.past) ? json.radar.past : []), ...(Array.isArray(json?.radar?.nowcast) ? json.radar.nowcast : [])];
  const frames: Frame[] = [];
  for (const f of raw) {
    if (Number.isInteger(f?.time) && f.time > 0 && typeof f?.path === 'string' && /^\/v2\/radar\/[A-Za-z0-9]+$/.test(f.path)) frames.push({ time: f.time, path: f.path });
  }
  frames.sort((a, b) => a.time - b.time);
  return frames.length ? { host, frames: frames.slice(-MAX_FRAMES), at: Date.now() } : null;
}

async function fetchWithTimeout(url: string): Promise<Response> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), REQ_TIMEOUT_MS);
  try { stats.requests++; return await fetch(url, { signal: c.signal }); } finally { clearTimeout(t); }
}

export class RainRadarService {
  /**
   * Uma rodada da fonte PRINCIPAL (RainViewer). Devolve true só se publicou quadros completos E o quadro mais novo não está velho
   * (lista parada = fonte que deixou de fornecer dados). A publicação em si não mudou: o que for completo continua sendo entregue.
   * `probe`: sonda com a alternativa ativa; desiste no primeiro bloco que falhar.
   */
  private static async refreshRainViewer(probe = false): Promise<boolean> {
    const t0 = Date.now();
    try {
      const r = await fetchWithTimeout(LIST_URL);
      if (!r.ok) {
        if (r.status === 401 || r.status === 403 || r.status === 429) AlertService.down('chuva:rainviewer:http', `RainViewer recusou ou limitou o acesso (HTTP ${r.status})`, 'O radar principal pode ficar sem atualizar; o modo alternativo (MERGE) entra se a falha persistir.');
        throw new Error(`lista HTTP ${r.status}`);
      }
      AlertService.up('chuva:rainviewer:http', 'RainViewer voltou a responder normalmente');
      const next = parseFrameList(await r.json());
      if (!next) throw new Error('lista de quadros inválida ou vazia');

      // Baixa só o que falta: quadros novos, e os blocos que ainda não estão no cache
      const todo: { f: Frame; z: number; x: number; y: number }[] = [];
      for (const f of next.frames) for (const t of coverageTiles()) if (!tiles.get(tileKey(f.time, t.z, t.x, t.y))) todo.push({ f, ...t });
      let idx = 0, ok = 0, fail = 0;
      const worker = async () => {
        while (idx < todo.length) {
          const job = todo[idx++];
          try {
            const res = await fetchWithTimeout(`${next.host}${job.f.path}/256/${job.z}/${job.x}/${job.y}/2/1_1.png`);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length < 8 || buf.subarray(1, 4).toString() !== 'PNG') throw new Error('resposta não é PNG');
            tiles.set(tileKey(job.f.time, job.z, job.x, job.y), { buf, etag: `"${crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 20)}"` }, buf.length);
            ok++; stats.tilesFetched++;
          } catch (err: any) {
            fail++;
            LoggerService.warn(PREFIX, `bloco ${job.z}/${job.x}/${job.y} do quadro ${job.f.time} | ${err?.message || err}`);
            if (probe) idx = todo.length; // sonda: fonte ainda ruim, não insiste
          }
          await new Promise((res) => setTimeout(res, TILE_GAP_MS));
        }
      };
      await Promise.all(Array.from({ length: TILE_CONCURRENCY }, worker));

      // Só publica quadros COMPLETOS (todos os blocos): quadro com buraco apareceria como "sem chuva" naquela área
      const complete = next.frames.filter((f) => coverageTiles().every((t) => tiles.get(tileKey(f.time, t.z, t.x, t.y))));
      if (complete.length === 0) throw new Error(`nenhum quadro completo (${fail} bloco(s) com falha)`);
      state = { host: next.host, frames: complete, at: Date.now() };
      stats.lastError = '';
      LoggerService.info(PREFIX, `Radar atualizado: ${complete.length} quadro(s), ${ok} bloco(s) novos, ${fail} falha(s), ${stats.requests} requisições no total (${Date.now() - t0}ms)`);
      // Saúde para a troca de fonte: quadros que não avançam há muito tempo = a fonte parou
      const newestAge = Date.now() - complete[complete.length - 1].time * 1000;
      if (newestAge > rainViewerMaxFrameAgeMs()) {
        stats.lastError = `quadro mais novo tem ${Math.round(newestAge / 60000)} min (limite ${Math.round(rainViewerMaxFrameAgeMs() / 60000)} min)`;
        LoggerService.warn(PREFIX, `RainViewer entregou quadros velhos: ${stats.lastError}`);
        return false;
      }
      return true;
    } catch (err: any) {
      stats.failures++;
      stats.lastError = err?.message || String(err);
      LoggerService.error(PREFIX, `Falha ao atualizar o radar: ${stats.lastError} | mantida a última cópia válida`);
      return false;
    }
  }

  /** Uma coleta da fonte ALTERNATIVA (MERGE). Só é chamada com a alternativa ativa e habilitada. */
  private static async refreshMerge(): Promise<boolean> {
    mergeLastTry = Date.now();
    const have = (t: number) => coverageTiles().every((tl) => tiles.get(mergeKey(t / 1000, tl.z, tl.x, tl.y)));
    const r = await collectMerge(coverageTiles(), have, (t, z, x, y, png) => {
      tiles.set(mergeKey(t / 1000, z, x, y), { buf: png, etag: `"${crypto.createHash('sha1').update(png).digest('base64url').slice(0, 20)}"` }, png.length);
    });
    mergeLastOk = r.ok;
    if (!r.ok) return false;
    mergeState = { frames: r.frames.map((t) => t / 1000), at: Date.now() };
    return true;
  }

  private static mergeDue(now: number): boolean {
    return !mergeState || now - mergeLastTry >= (mergeLastOk ? MERGE_REFRESH_MS : MERGE_RETRY_MS);
  }

  /** Uma rodada completa (principal e, se for o caso, alternativa). Nunca lança erro. */
  static async refresh(): Promise<void> {
    if (!isRainRadarEnabled() || running) return;
    running = true;
    stats.runs++;
    try {
      const av = availability();
      const plan = failover.plan(av);
      let coldFill = false;
      if (plan.runPrimary) {
        const ok = await this.refreshRainViewer(plan.probe);
        failover.reportPrimary(ok, av, Date.now(), stats.lastError ? `RainViewer: ${stats.lastError}` : '');
        // Partida a frio (sem nenhuma cópia do RainViewer): busca a estimativa uma vez para o site não ficar vazio. Não troca de modo por isso.
        coldFill = !ok && av.alternate && failover.effectiveMode(av) === 'primary' && !this.usableRv(Date.now());
      }
      // O modo pode ter mudado agora: a alternativa já entra nesta mesma rodada
      const after = failover.plan(av);
      if (((after.mode === 'alternate' && after.runAlternate) || coldFill) && this.mergeDue(Date.now())) {
        const altOk = await this.refreshMerge();
        failover.reportAlternate(altOk);
        if (altOk) AlertService.up('chuva:radar:alternativa-falha', 'A chuva estimada alternativa (MERGE) voltou a funcionar');
        else if ((failover.state(av).alternateFailures ?? 0) >= 2) AlertService.down('chuva:radar:alternativa-falha', 'A chuva estimada alternativa (MERGE) também está falhando', 'Sem fonte nova de chuva observada: o site entrega a última cópia válida e depois indica indisponível.');
      }
    } finally {
      running = false;
    }
  }

  private static usableRv(nowMs: number): RadarState | null {
    if (!isRainRadarEnabled() || !availability().primary || !state) return null;
    return nowMs - state.at > EXPIRE_AFTER_MS ? null : state;
  }

  private static usableMerge(nowMs: number): MergeState | null {
    if (!isRainRadarEnabled() || !isMergeEnabled() || !mergeState) return null;
    return nowMs - mergeState.at > MERGE_EXPIRE_AFTER_MS ? null : mergeState;
  }

  /** Lista de quadros para o site. 503 sem dado válido. */
  static getList(nowMs: number = Date.now()): { status: number; body: any } {
    if (!isRainRadarEnabled()) return { status: 503, body: { available: false, reason: 'desativado' } };
    const av = availability();
    const mode = failover.effectiveMode(av);
    const rv = this.usableRv(nowMs), mg = this.usableMerge(nowMs);
    // Vale o modo atual, a menos que a cópia dele não exista/esteja desatualizada e a outra esteja em dia (sempre identificada na resposta)
    const rvStale = !!rv && nowMs - rv.at > STALE_AFTER_MS, mgStale = !!mg && nowMs - mg.at > MERGE_STALE_AFTER_MS;
    const useMerge = !!mg && (mode === 'primary' ? !rv || (rvStale && !mgStale) : !rv || !mgStale || rvStale);
    if (useMerge && mg) {
      const stale = nowMs - mg.at > MERGE_STALE_AFTER_MS;
      if (!(mg as any).served || (mg as any).served.stale !== stale) {
        (mg as any).served = {
          available: true, kind: 'estimativa-satelite-pluviometros', provider: 'merge', fallback: true, source: 'MERGE/CPTEC-INPE', stale,
          attribution: 'Chuva ESTIMADA, não é radar: satélite (GPM) combinado com pluviômetros, produto MERGE do CPTEC/INPE (CC BY 4.0). Acumulado de 1 hora, publicado com atraso de cerca de 4 h. O radar (RainViewer) está indisponível.',
          accumulationHours: 1, typicalDelayMinutes: MERGE_TYPICAL_DELAY_MIN,
          legend: MERGE_RAMP.map((c) => ({ min: c.min, rgba: c.rgba })),
          minzoom: RADAR_ZOOMS[0], maxzoom: RADAR_ZOOMS[RADAR_ZOOMS.length - 1],
          updatedAt: new Date(mg.at).toISOString(),
          frames: mg.frames.map((t) => ({ time: t, tile: `/api/rain-radar-tile?p=merge&f=${t}&z={z}&x={x}&y={y}` }))
        };
      }
      return { status: 200, body: (mg as any).served };
    }
    if (!rv) return { status: 503, body: { available: false, reason: state || mergeState ? 'expirado' : 'sem-dado' } };
    const stale = nowMs - rv.at > STALE_AFTER_MS;
    if (!(rv as any).served || (rv as any).served.stale !== stale) {
      (rv as any).served = {
        available: true, kind: 'chuva-observada-radar', provider: 'rainviewer', fallback: false, source: 'RainViewer', stale,
        attribution: 'Radar: Weather data by RainViewer (rainviewer.com). Eco de radar: indica onde chove, não a quantidade exata em mm.',
        minzoom: RADAR_ZOOMS[0], maxzoom: RADAR_ZOOMS[RADAR_ZOOMS.length - 1],
        updatedAt: new Date(rv.at).toISOString(),
        frames: rv.frames.map((f) => ({ time: f.time, tile: `/api/rain-radar-tile?f=${f.time}&z={z}&x={x}&y={y}` }))
      };
    }
    return { status: 200, body: (rv as any).served };
  }

  /** Bloco do radar. Valida o quadro e as coordenadas contra a lista fechada: nada fora dela chega à busca. */
  static getTile(q: { f: string | null; z: string | null; x: string | null; y: string | null; p?: string | null }, nowMs: number = Date.now()):
    { status: number; buf?: Buffer; etag?: string; error?: string } {
    if (!isRainRadarEnabled()) return { status: 503, error: 'desativado' };
    if (q.p != null && q.p !== 'merge') return { status: 400, error: 'parametros invalidos' };
    const merge = q.p === 'merge';
    const s = merge ? this.usableMerge(nowMs) : this.usableRv(nowMs);
    if (!s) return { status: 503, error: 'indisponivel' };
    const int = (v: string | null) => (v !== null && /^\d{1,10}$/.test(v) ? Number(v) : NaN);
    const time = int(q.f), z = int(q.z), x = int(q.x), y = int(q.y);
    if (![time, z, x, y].every(Number.isInteger)) return { status: 400, error: 'parametros invalidos' };
    const known = merge ? (s as MergeState).frames.includes(time) : (s as RadarState).frames.some((f) => f.time === time);
    if (!known) return { status: 404, error: 'quadro inexistente' };
    if (!COVERAGE.has(`${z}/${x}/${y}`)) return { status: 404, error: 'bloco fora da area' };
    const t = tiles.get(merge ? mergeKey(time, z, x, y) : tileKey(time, z, x, y));
    if (!t) return { status: 404, error: 'bloco indisponivel' };
    return { status: 200, buf: t.buf, etag: t.etag };
  }

  static getStats() {
    const av = availability();
    return {
      enabled: isRainRadarEnabled(), frames: state?.frames.length ?? 0, ageMin: state ? Math.round((Date.now() - state.at) / 60000) : null, tilesCached: tiles.size, ...stats, running, warning: radarConfigWarning(),
      failover: failover.state(av),
      alternate: { frames: mergeState?.frames.length ?? 0, ageMin: mergeState ? Math.round((Date.now() - mergeState.at) / 60000) : null, requests: mergeStats.requests, failures: mergeStats.failures, framesFetched: mergeStats.framesFetched, lastError: mergeStats.lastError }
    };
  }

  /** Só para testes */
  static _setForTest(s: RadarState | null, tileEntries: { time: number; z: number; x: number; y: number; buf: Buffer }[] = []): void {
    state = s;
    for (const t of tileEntries) tiles.set(tileKey(t.time, t.z, t.x, t.y), { buf: t.buf, etag: '"t"' }, t.buf.length);
  }
  static _setMergeForTest(framesSec: number[] | null, tileEntries: { time: number; z: number; x: number; y: number; buf: Buffer }[] = [], at = Date.now()): void {
    mergeState = framesSec ? { frames: framesSec, at } : null;
    for (const t of tileEntries) tiles.set(mergeKey(t.time, t.z, t.x, t.y), { buf: t.buf, etag: '"m"' }, t.buf.length);
  }
  static _resetFailoverForTest(): void { failover._reset(); mergeState = null; mergeLastTry = 0; mergeLastOk = false; running = false; }
}
