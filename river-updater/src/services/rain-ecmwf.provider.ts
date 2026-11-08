import { LoggerService } from '../logs/logger.service.js';
import { decodeGrib2, sampleBilinear, Grib2Field } from './grib2.js';

/**
 * Fonte ALTERNATIVA da previsão de chuva em grade: ECMWF IFS Open Data (0,25°, CC BY 4.0), usada só quando a Open-Meteo falha
 * (ver rain-grid.service.ts / rain-failover.ts). Nunca é consultada com a fonte principal saudável.
 *
 * O IFS publica a precipitação total acumulada desde o início da rodada ("tp", em metros) a cada 3 h. A chuva de cada bloco de 3 h é a
 * diferença entre dois passos consecutivos. O arquivo de cada passo tem ~100 MB com todos os campos; baixamos SÓ o campo "tp"
 * (~0,4 MB) por faixa de bytes, usando o arquivo de índice (.index) do próprio ECMWF.
 * Rodadas 00/06/12/18 UTC; cada passo termina em múltiplos de 3 h UTC, que são múltiplos de 3 h de Brasília: os blocos coincidem com os da Open-Meteo.
 */
const PREFIX = 'CHUVA-ECMWF';
export const ECMWF_BASE = process.env.ECMWF_OPEN_DATA_BASE || 'https://data.ecmwf.int/forecasts';
/** 3 h até 120 h (5 dias): o mesmo horizonte da fonte principal */
export const ECMWF_STEPS: number[] = Array.from({ length: 40 }, (_, i) => (i + 1) * 3);
const RUN_CANDIDATES = 5;          // procura a rodada mais nova disponível nas últimas 5 (30 h)
const REQ_TIMEOUT_MS = 30_000;
const CONCURRENCY = 2;
const GAP_MS = 150;
const MAX_ATTEMPTS = 2;
const BLOCK_HOURS = 3;
const TZ_OFFSET = '-03:00';
/** acumulado plausível em 120 h (m): acima disto, algo está errado (unidade, campo trocado) */
const MAX_TP_M = 3;

export interface EcmwfStats { requests: number; runs: number; failures: number; lastRun: string; lastError: string }
export const ecmwfStats: EcmwfStats = { requests: 0, runs: 0, failures: 0, lastRun: '', lastError: '' };

export interface EcmwfResult {
  ok: boolean;
  /** rodada já conhecida: nada foi baixado */
  unchanged?: boolean;
  runKey?: string;
  runMs?: number;
  blocks?: { start: string; mm10: number[] }[];
  error?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (ms: number) => { const d = new Date(ms); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`; };

export function runUrlBase(runMs: number): string {
  const d = new Date(runMs);
  return `${ECMWF_BASE}/${ymd(runMs)}/${pad(d.getUTCHours())}z/ifs/0p25/oper/${ymd(runMs)}${pad(d.getUTCHours())}0000`;
}
export const stepUrl = (runMs: number, step: number, ext: 'index' | 'grib2') => `${runUrlBase(runMs)}-${step}h-oper-fc.${ext}`;
export const runKeyOf = (runMs: number) => `${ymd(runMs)}${pad(new Date(runMs).getUTCHours())}z`;

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), REQ_TIMEOUT_MS);
  try { ecmwfStats.requests++; return await fetch(url, { ...init, signal: c.signal }); } finally { clearTimeout(t); }
}

/** Acha o campo "tp" no índice (um JSON por linha) e devolve a faixa de bytes. */
export function findTpRange(indexText: string): { offset: number; length: number } | null {
  for (const line of indexText.split('\n')) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line);
      if (j.param === 'tp' && j.levtype === 'sfc' && Number.isInteger(j._offset) && Number.isInteger(j._length) && j._length > 0) return { offset: j._offset, length: j._length };
    } catch { /* linha inválida: ignora */ }
  }
  return null;
}

async function withRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let last: any;
  for (let a = 1; a <= MAX_ATTEMPTS; a++) {
    try { return await fn(); } catch (err: any) {
      last = err;
      if (err?.permanent) break;
      if (a < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 1000 * a));
    }
  }
  throw new Error(`${label}: ${last?.message || last}`);
}

/** Procura a rodada mais nova cujo ÚLTIMO passo já esteja publicado (passos saem em ordem). */
export async function latestAvailableRun(nowMs: number): Promise<number | null> {
  const base = Math.floor(nowMs / (6 * 3600_000)) * 6 * 3600_000;
  const lastStep = ECMWF_STEPS[ECMWF_STEPS.length - 1];
  for (let k = 0; k < RUN_CANDIDATES; k++) {
    const run = base - k * 6 * 3600_000;
    try {
      const r = await request(stepUrl(run, lastStep, 'index'), { method: 'HEAD' });
      if (r.ok) return run;
    } catch { /* tenta a anterior */ }
  }
  return null;
}

async function fetchStepField(runMs: number, step: number): Promise<Grib2Field> {
  return withRetry(`passo ${step} h`, async () => {
    const ir = await request(stepUrl(runMs, step, 'index'));
    if (!ir.ok) { const e: any = new Error(`índice HTTP ${ir.status}`); e.permanent = ir.status === 404; throw e; }
    const range = findTpRange(await ir.text());
    if (!range) { const e: any = new Error('campo tp ausente no índice'); e.permanent = true; throw e; }
    const gr = await request(stepUrl(runMs, step, 'grib2'), { headers: { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` } });
    if (gr.status !== 206 && gr.status !== 200) { const e: any = new Error(`grib2 HTTP ${gr.status}`); e.permanent = gr.status === 404; throw e; }
    const buf = Buffer.from(await gr.arrayBuffer());
    if (gr.status === 200 && buf.length > range.length * 4) throw Object.assign(new Error('servidor ignorou a faixa de bytes (arquivo inteiro)'), { permanent: true });
    if (buf.length !== range.length) throw new Error(`tamanho ${buf.length} ≠ ${range.length}`);
    const fields = await decodeGrib2(buf, { select: (m) => m.discipline === 0 && m.category === 1 && m.number === 193 });
    if (fields.length !== 1) throw Object.assign(new Error(`esperado 1 campo tp, veio ${fields.length}`), { permanent: true });
    const f = fields[0];
    if (f.ni !== 1440 || f.nj !== 721 || f.di !== 0.25 || f.lat1 !== 90 || f.jPositive) throw Object.assign(new Error('grade inesperada (esperada 1440x721, 0,25°, norte→sul)'), { permanent: true });
    if (f.refTimeMs !== runMs) throw Object.assign(new Error('horário de referência do campo difere da rodada'), { permanent: true });
    if (f.endTimeMs !== runMs + step * 3600_000) throw Object.assign(new Error('fim do intervalo do campo difere do passo pedido'), { permanent: true });
    return f;
  });
}

/** Valida e converte os acumulados (m) nos pontos da grade em mm, descartando qualquer valor impossível. */
function samplePoints(f: Grib2Field, pts: { lat: number; lon: number }[]): Float64Array {
  const out = new Float64Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const v = sampleBilinear(f, pts[i].lat, pts[i].lon);
    if (!Number.isFinite(v) || v < -1e-6 || v > MAX_TP_M) throw new Error(`valor inválido de tp no ponto ${i}: ${v}`);
    out[i] = Math.max(0, v) * 1000; // m → mm
  }
  return out;
}

export function startFormatted(startUtcMs: number): string {
  return `${new Date(startUtcMs - 3 * 3600_000).toISOString().slice(0, 19)}${TZ_OFFSET}`;
}

/**
 * Uma coleta completa da alternativa. Nunca lança erro. Só devolve `ok` com TODOS os passos válidos (rodada incompleta não é publicada).
 * `knownRun`: se a rodada mais nova for a que já temos, não baixa nada.
 */
export async function collectEcmwf(pts: { lat: number; lon: number }[], knownRun: string | null, nowMs: number = Date.now()): Promise<EcmwfResult> {
  ecmwfStats.runs++;
  try {
    const runMs = await latestAvailableRun(nowMs);
    if (runMs === null) throw new Error('nenhuma rodada recente disponível');
    const runKey = runKeyOf(runMs);
    if (knownRun && knownRun === runKey) return { ok: true, unchanged: true, runKey, runMs };
    const cum = new Map<number, Float64Array>();
    let idx = 0;
    let failure: string | null = null;
    const worker = async () => {
      while (idx < ECMWF_STEPS.length && !failure) {
        const step = ECMWF_STEPS[idx++];
        try {
          const f = await fetchStepField(runMs, step);
          cum.set(step, samplePoints(f, pts));
        } catch (err: any) {
          failure = err?.message || String(err);
        }
        await new Promise((r) => setTimeout(r, GAP_MS));
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (failure) throw new Error(failure);
    if (cum.size !== ECMWF_STEPS.length) throw new Error(`rodada incompleta: ${cum.size}/${ECMWF_STEPS.length} passos`);

    const blocks: { start: string; mm10: number[] }[] = [];
    let prev = new Float64Array(pts.length); // acumulado no passo 0 = 0
    for (const step of ECMWF_STEPS) {
      const cur = cum.get(step)!;
      const startUtc = runMs + (step - BLOCK_HOURS) * 3600_000;
      const endUtc = startUtc + BLOCK_HOURS * 3600_000;
      if (endUtc > nowMs) {
        blocks.push({ start: startFormatted(startUtc), mm10: Array.from(cur, (v, i) => Math.round(Math.max(0, v - prev[i]) * 10)) });
      }
      prev = cur;
    }
    if (blocks.length === 0) throw new Error('nenhum bloco de previsão no futuro');
    ecmwfStats.lastRun = runKey;
    ecmwfStats.lastError = '';
    LoggerService.info(PREFIX, `Rodada ${runKey}: ${blocks.length} blocos de ${BLOCK_HOURS} h, ${pts.length} pontos (${ecmwfStats.requests} requisições no total)`);
    return { ok: true, runKey, runMs, blocks };
  } catch (err: any) {
    ecmwfStats.failures++;
    ecmwfStats.lastError = err?.message || String(err);
    LoggerService.warn(PREFIX, `Falha na previsão alternativa: ${ecmwfStats.lastError}`);
    return { ok: false, error: ecmwfStats.lastError };
  }
}
