import { LoggerService } from '../logs/logger.service.js';
import { decodeGrib2, sampleBilinear, Grib2Field } from './grib2.js';
import { encodePng } from './png-encode.js';

/**
 * Fonte ALTERNATIVA da chuva observada: MERGE/CPTEC-INPE (CC BY 4.0). Usada só quando o RainViewer falha (ver rain-radar.service.ts).
 *
 * ATENÇÃO: o MERGE NÃO é radar. É uma ESTIMATIVA de precipitação por satélite (GPM/IMERG) combinada com pluviômetros, em grade de 0,1°
 * (~10 km), acumulada em 1 hora e publicada com ATRASO de cerca de 4 h. O site identifica isso na tela, com horário e atraso.
 *
 * Arquivos: <base>/AAAA/MM/DD/MERGE_CPTEC_AAAAMMDDHH.grib2 (HH = hora UTC em que o acúmulo TERMINA; cobre a hora anterior).
 * O worker lista a pasta do dia, baixa SÓ as horas que ainda não tem (~80 KB cada) e desenha os mesmos blocos 256×256 (z6/z7) que o radar usa,
 * para que as rotas e o mapa continuem iguais.
 */
const PREFIX = 'CHUVA-MERGE';
export const MERGE_BASE = process.env.MERGE_CPTEC_BASE || 'https://ftp.cptec.inpe.br/modelos/tempo/MERGE/GPM/HOURLY';
export const MERGE_MAX_FRAMES = 12;
const REQ_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 2;
const GAP_MS = 150;
const MAX_MMH = 500; // acima disto o campo é descartado (valor físico impossível para 1 h)
/** Quanto de atraso se espera entre o fim da hora e a publicação (informativo, mostrado na tela quando o arquivo é novo) */
export const MERGE_TYPICAL_DELAY_MIN = 240;
/** Mais velho que isto, o quadro mais novo não serve como "chuva recente" */
export const MERGE_MAX_AGE_MS = 12 * 3600_000;

export interface MergeStats { requests: number; runs: number; failures: number; framesFetched: number; lastError: string }
export const mergeStats: MergeStats = { requests: 0, runs: 0, failures: 0, framesFetched: 0, lastError: '' };

/** Rampa em mm/h (acumulado de 1 h); abaixo do primeiro limite, transparente. Enviada ao site para a legenda. */
export const MERGE_RAMP: { min: number; rgba: [number, number, number, number] }[] = [
  { min: 0.1, rgba: [160, 210, 255, 140] }, { min: 0.5, rgba: [90, 170, 250, 175] }, { min: 1, rgba: [50, 130, 225, 200] },
  { min: 2.5, rgba: [70, 195, 120, 215] }, { min: 5, rgba: [240, 215, 70, 225] }, { min: 10, rgba: [245, 140, 50, 230] },
  { min: 20, rgba: [225, 60, 60, 235] }, { min: 40, rgba: [190, 60, 200, 240] }
];

function colorFor(v: number): [number, number, number, number] | null {
  if (!(v >= MERGE_RAMP[0].min)) return null;
  for (let i = MERGE_RAMP.length - 1; i >= 0; i--) if (v >= MERGE_RAMP[i].min) return MERGE_RAMP[i].rgba;
  return null;
}

const pad = (n: number) => String(n).padStart(2, '0');
export function fileNameFor(endMs: number): string {
  const d = new Date(endMs);
  return `MERGE_CPTEC_${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}.grib2`;
}
export function fileUrlFor(endMs: number): string {
  const d = new Date(endMs);
  return `${MERGE_BASE}/${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${fileNameFor(endMs)}`;
}
const dirUrlFor = (dayMs: number) => { const d = new Date(dayMs); return `${MERGE_BASE}/${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/`; };

/** Horas (fim do acúmulo, ms UTC) que aparecem na listagem HTML da pasta do dia. */
export function parseListing(html: string): number[] {
  const out: number[] = [];
  const re = /MERGE_CPTEC_(\d{4})(\d{2})(\d{2})(\d{2})\.grib2/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]));
    if (!isNaN(t) && !out.includes(t)) out.push(t);
  }
  return out.sort((a, b) => a - b);
}

async function request(url: string): Promise<Response> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), REQ_TIMEOUT_MS);
  try { mergeStats.requests++; return await fetch(url, { signal: c.signal }); } finally { clearTimeout(t); }
}

async function getWithRetry(url: string): Promise<Buffer> {
  let last: any;
  for (let a = 1; a <= MAX_ATTEMPTS; a++) {
    try {
      const r = await request(url);
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      last = new Error(`HTTP ${r.status}`);
      if (r.status === 404) break;
    } catch (err: any) { last = err; }
    if (a < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 1000 * a));
  }
  throw new Error(`${url.split('/').pop()}: ${last?.message || last}`);
}

/** Decodifica e valida um arquivo MERGE. Qualquer inconsistência LANÇA erro (o quadro não é publicado). */
export async function decodeMergeFrame(buf: Buffer, expectedEndMs: number): Promise<Grib2Field> {
  const fields = await decodeGrib2(buf, { select: (m) => m.discipline === 0 && m.category === 15 && m.number === 5 });
  if (fields.length !== 1) throw new Error(`esperado 1 campo de precipitação, veio ${fields.length}`);
  const f = fields[0];
  if (f.ni !== 493 || f.nj !== 701 || Math.abs(f.di - 0.1) > 1e-9 || Math.abs(f.dj - 0.1) > 1e-9 || !f.jPositive || Math.abs(f.lat1 + 56.95) > 1e-6 || Math.abs(f.lon1 - 277.85) > 1e-6) {
    throw new Error('grade inesperada (esperada 493x701, 0,1°, sul→norte)');
  }
  if (f.refTimeMs !== expectedEndMs) throw new Error('horário do campo difere do nome do arquivo');
  for (let i = 0; i < f.values.length; i++) {
    const v = f.values[i];
    if (!Number.isFinite(v) || v < 0 || v > MAX_MMH) throw new Error(`valor inválido de precipitação (${v}) na posição ${i}`);
  }
  return f;
}

/** Desenha um bloco 256×256 (Mercator, como os blocos do radar) a partir da grade de 0,1°. */
export function renderTile(f: Grib2Field, z: number, x: number, y: number): Buffer {
  const SIZE = 256, n = 2 ** z;
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  for (let py = 0; py < SIZE; py++) {
    const yy = (y * SIZE + py + 0.5) / (SIZE * n);
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * yy))) * 180) / Math.PI;
    for (let px = 0; px < SIZE; px++) {
      const lon = ((x * SIZE + px + 0.5) / (SIZE * n)) * 360 - 180;
      const c = colorFor(sampleBilinear(f, lat, lon));
      if (c) { const o = (py * SIZE + px) * 4; rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = c[3]; }
    }
  }
  return encodePng(rgba, SIZE, SIZE);
}

export interface MergeCollectResult {
  ok: boolean;
  /** quadros válidos (fim do acúmulo em ms UTC), em ordem */
  frames: number[];
  newFrames: number;
  error?: string;
}

/**
 * Uma coleta. `have(t)`: já temos os blocos desse quadro. `put(t, z, x, y, png)`: guarda um bloco. Nunca lança erro.
 * Só dá `ok` se o quadro MAIS NOVO da listagem estiver válido e não for velho demais.
 */
export async function collectMerge(
  tiles: { z: number; x: number; y: number }[],
  have: (t: number) => boolean,
  put: (t: number, z: number, x: number, y: number, png: Buffer) => void,
  nowMs: number = Date.now()
): Promise<MergeCollectResult> {
  mergeStats.runs++;
  try {
    // Listagem da pasta de hoje e, se preciso, de ontem
    let listed: number[] = [];
    for (const day of [nowMs, nowMs - 24 * 3600_000]) {
      const r = await request(dirUrlFor(day));
      if (r.ok) listed = listed.concat(parseListing(await r.text()));
      else if (r.status !== 404) throw new Error(`listagem HTTP ${r.status}`);
      if (listed.length >= MERGE_MAX_FRAMES) break;
    }
    listed = Array.from(new Set(listed)).filter((t) => t <= nowMs).sort((a, b) => a - b).slice(-MERGE_MAX_FRAMES);
    if (listed.length === 0) throw new Error('nenhum arquivo MERGE listado');
    const newest = listed[listed.length - 1];
    if (nowMs - newest > MERGE_MAX_AGE_MS) throw new Error(`arquivo mais novo é antigo demais (${Math.round((nowMs - newest) / 3600_000)} h)`);

    const valid: number[] = [];
    let created = 0;
    const errors: string[] = [];
    for (const t of listed) {
      if (have(t)) { valid.push(t); continue; }
      try {
        const field = await decodeMergeFrame(await getWithRetry(fileUrlFor(t)), t);
        for (const tl of tiles) put(t, tl.z, tl.x, tl.y, renderTile(field, tl.z, tl.x, tl.y));
        valid.push(t); created++; mergeStats.framesFetched++;
      } catch (err: any) {
        errors.push(err?.message || String(err));
        LoggerService.warn(PREFIX, `quadro ${fileNameFor(t)} descartado: ${err?.message || err}`);
      }
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    if (!valid.includes(newest)) throw new Error(`quadro mais novo inválido (${errors[errors.length - 1] || 'sem detalhe'})`);
    mergeStats.lastError = '';
    LoggerService.info(PREFIX, `Estimativa por satélite atualizada: ${valid.length} quadro(s), ${created} novo(s), ${mergeStats.requests} requisições no total`);
    return { ok: true, frames: valid, newFrames: created };
  } catch (err: any) {
    mergeStats.failures++;
    mergeStats.lastError = err?.message || String(err);
    LoggerService.warn(PREFIX, `Falha na chuva estimada alternativa: ${mergeStats.lastError}`);
    return { ok: false, frames: [], newFrames: 0, error: mergeStats.lastError };
  }
}
