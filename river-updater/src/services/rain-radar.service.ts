import crypto from 'node:crypto';
import { LoggerService } from '../logs/logger.service.js';
import { BoundedCache } from './cache-kit.js';

/**
 * Radar de chuva sobre a bacia (aba "Chuva na bacia"): CHUVA OBSERVADA (eco de radar), não previsão.
 *
 * Toda a coleta acontece AQUI, no worker: o navegador do visitante nunca fala com o RainViewer. A cada 10 min o worker lê a lista de
 * quadros (últimas ~2 h) e baixa SÓ os blocos (tiles) que cobrem a bacia, nos níveis de zoom 6 e 7, só dos quadros que ainda não tem.
 * O site lê /api/rain-radar (lista) e /api/rain-radar-tile (blocos), servidos do cache em memória.
 *
 * Desligado por padrão: só roda com RAIN_RADAR_ENABLED=true (independente da grade de previsão).
 * O quadro é identificado pelo seu horário (unix); o endereço do RainViewer nunca é exposto ao navegador.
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

let state: RadarState | null = null;
let running = false;
const tiles = new BoundedCache<{ buf: Buffer; etag: string }>('rain-radar-tiles', 600, 24);
const stats = { runs: 0, failures: 0, requests: 0, tilesFetched: 0, lastError: '' };

export const isRainRadarEnabled = () => process.env.RAIN_RADAR_ENABLED === 'true';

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
  static async refresh(): Promise<void> {
    if (!isRainRadarEnabled() || running) return;
    running = true;
    stats.runs++;
    const t0 = Date.now();
    try {
      const r = await fetchWithTimeout(LIST_URL);
      if (!r.ok) throw new Error(`lista HTTP ${r.status}`);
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
    } catch (err: any) {
      stats.failures++;
      stats.lastError = err?.message || String(err);
      LoggerService.error(PREFIX, `Falha ao atualizar o radar: ${stats.lastError} | mantida a última cópia válida`);
    } finally {
      running = false;
    }
  }

  private static usable(nowMs: number): RadarState | null {
    if (!isRainRadarEnabled() || !state) return null;
    return nowMs - state.at > EXPIRE_AFTER_MS ? null : state;
  }

  /** Lista de quadros para o site. 503 sem dado válido. */
  static getList(nowMs: number = Date.now()): { status: number; body: any } {
    if (!isRainRadarEnabled()) return { status: 503, body: { available: false, reason: 'desativado' } };
    const s = this.usable(nowMs);
    if (!s) return { status: 503, body: { available: false, reason: state ? 'expirado' : 'sem-dado' } };
    const stale = nowMs - s.at > STALE_AFTER_MS;
    if (!(s as any).served || (s as any).served.stale !== stale) {
      (s as any).served = {
        available: true, kind: 'chuva-observada-radar', source: 'RainViewer', stale,
        attribution: 'Radar: Weather data by RainViewer (rainviewer.com). Eco de radar: indica onde chove, não a quantidade exata em mm.',
        minzoom: RADAR_ZOOMS[0], maxzoom: RADAR_ZOOMS[RADAR_ZOOMS.length - 1],
        updatedAt: new Date(s.at).toISOString(),
        frames: s.frames.map((f) => ({ time: f.time, tile: `/api/rain-radar-tile?f=${f.time}&z={z}&x={x}&y={y}` }))
      };
    }
    return { status: 200, body: (s as any).served };
  }

  /** Bloco do radar. Valida o quadro e as coordenadas contra a lista fechada: nada fora dela chega à busca. */
  static getTile(q: { f: string | null; z: string | null; x: string | null; y: string | null }, nowMs: number = Date.now()):
    { status: number; buf?: Buffer; etag?: string; error?: string } {
    if (!isRainRadarEnabled()) return { status: 503, error: 'desativado' };
    const s = this.usable(nowMs);
    if (!s) return { status: 503, error: 'indisponivel' };
    const int = (v: string | null) => (v !== null && /^\d{1,10}$/.test(v) ? Number(v) : NaN);
    const time = int(q.f), z = int(q.z), x = int(q.x), y = int(q.y);
    if (![time, z, x, y].every(Number.isInteger)) return { status: 400, error: 'parametros invalidos' };
    if (!s.frames.some((f) => f.time === time)) return { status: 404, error: 'quadro inexistente' };
    if (!COVERAGE.has(`${z}/${x}/${y}`)) return { status: 404, error: 'bloco fora da area' };
    const t = tiles.get(tileKey(time, z, x, y));
    if (!t) return { status: 404, error: 'bloco indisponivel' };
    return { status: 200, buf: t.buf, etag: t.etag };
  }

  static getStats() {
    return { enabled: isRainRadarEnabled(), frames: state?.frames.length ?? 0, ageMin: state ? Math.round((Date.now() - state.at) / 60000) : null, tilesCached: tiles.size, ...stats };
  }

  /** Só para testes */
  static _setForTest(s: RadarState | null, tileEntries: { time: number; z: number; x: number; y: number; buf: Buffer }[] = []): void {
    state = s;
    for (const t of tileEntries) tiles.set(tileKey(t.time, t.z, t.x, t.y), { buf: t.buf, etag: '"t"' }, t.buf.length);
  }
}
