import type { LevelPoint, WeatherPoint } from './api';

// Cálculos simples e verificáveis sobre os dados guardados. Nada é preenchido quando falta dado: devolve null.

export const HOUR = 3600000;
const TZ = 'America/Sao_Paulo';

export const fmt = (v: number | null | undefined, digits = 2): string =>
  typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits).replace('.', ',') : 'N/D';

export const fmtSigned = (v: number | null | undefined, digits = 2): string =>
  typeof v === 'number' && Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(digits).replace('.', ',')}` : 'N/D';

export const fmtDateTime = (t: number | string | null | undefined): string => {
  if (t === null || t === undefined) return 'N/D';
  const d = new Date(t);
  return isNaN(d.getTime()) ? 'N/D' : d.toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(', ', ' ');
};

export const fmtDate = (t: number | string | null | undefined): string => {
  if (t === null || t === undefined) return 'N/D';
  const d = new Date(t);
  return isNaN(d.getTime()) ? 'N/D' : d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
};

/** Rótulo do eixo de tempo. Até 30 h: hora. Até 4 dias: data na meia-noite e hora nas demais marcas. Acima: data. */
export const fmtTick = (t: number, spanMs: number): string => {
  const d = new Date(t);
  const date = d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
  if (spanMs > 4 * 24 * HOUR) return date;
  const hm = d.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  return spanMs > 30 * HOUR && hm === '00:00' ? date : hm;
};

/** Marcas do eixo de tempo em horários redondos de Brasília (UTC-3, sem horário de verão desde 2019), sem repetir rótulos. */
export function timeTicks(start: number, end: number): number[] {
  const span = end - start;
  if (!(span > 0)) return [];
  const DAY = 24 * HOUR;
  const step = span <= 30 * HOUR ? 3 * HOUR : span <= 4 * DAY ? 12 * HOUR : span <= 10 * DAY ? DAY : span <= 40 * DAY ? 5 * DAY : 10 * DAY;
  const off = 3 * HOUR; // meia-noite em Brasília = 03:00 UTC
  const out: number[] = [];
  for (let t = Math.ceil((start - off) / step) * step + off; t <= end; t += step) out.push(t);
  return out;
}

export const fmtInt = (v: number | null | undefined): string =>
  typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('pt-BR') : 'N/D';

export function daysBetween(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const d = (new Date(b).getTime() - new Date(a).getTime()) / (24 * HOUR);
  return Number.isFinite(d) ? d : null;
}

/** Nível interpolado em `t`; null se não há leitura dos dois lados a menos de `maxGapH` horas. */
export function levelAt(series: LevelPoint[], t: number, maxGapH = 3): number | null {
  if (series.length === 0) return null;
  let lo = 0;
  let hi = series.length - 1;
  if (t < series[0].t || t > series[hi].t) return null;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (series[mid].t <= t) lo = mid; else hi = mid;
  }
  const a = series[lo];
  const b = series[hi];
  if (t === a.t) return a.level;
  if (b.t - a.t > maxGapH * HOUR) return null;
  return a.level + ((b.level - a.level) * (t - a.t)) / (b.t - a.t);
}

/** Variação do nível nas últimas `hours` horas até a leitura mais recente (m). */
export function changeOver(series: LevelPoint[], hours: number): { delta: number; from: number; to: number } | null {
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const before = levelAt(series, last.t - hours * HOUR, Math.max(3, hours / 2));
  if (before === null) return null;
  return { delta: last.level - before, from: before, to: last.level };
}

export function peakOf(series: LevelPoint[]): LevelPoint | null {
  if (series.length === 0) return null;
  return series.reduce((m, p) => (p.level > m.level ? p : m), series[0]);
}

/** Série horária (valores nas horas cheias) por interpolação; null onde há lacuna. */
function hourly(series: LevelPoint[], t0: number, t1: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let t = t0; t <= t1; t += HOUR) out.push(levelAt(series, t, 3));
  return out;
}

export interface LagEstimate { lagHours: number; correlation: number; samples: number }

/**
 * Atraso entre a variação do nível de uma estação de montante e a de jusante, nos dados guardados:
 * correlação entre as variações horárias, testando atrasos de 0 a `maxLagH` horas. Só devolve resultado com ao menos
 * `minSamples` pares de horas, variação real em montante e correlação mínima; senão null (dados insuficientes).
 */
export function estimateLag(up: LevelPoint[], down: LevelPoint[], maxLagH = 30, minSamples = 36): LagEstimate | null {
  if (up.length < 10 || down.length < 10) return null;
  const t0 = Math.ceil(Math.max(up[0].t, down[0].t) / HOUR) * HOUR;
  const t1 = Math.floor(Math.min(up[up.length - 1].t, down[down.length - 1].t) / HOUR) * HOUR;
  if (t1 - t0 < (minSamples + maxLagH) * HOUR) return null;
  const u = hourly(up, t0, t1 + maxLagH * HOUR);
  const d = hourly(down, t0, t1 + maxLagH * HOUR);
  const du = u.map((v, i) => (i > 0 && v !== null && u[i - 1] !== null ? v - (u[i - 1] as number) : null));
  const dd = d.map((v, i) => (i > 0 && v !== null && d[i - 1] !== null ? v - (d[i - 1] as number) : null));
  const upMax = Math.max(...up.map((p) => p.level));
  const upMin = Math.min(...up.map((p) => p.level));
  if (upMax - upMin < 0.3) return null; // montante quase parado: não há onda para seguir

  let best: LagEstimate | null = null;
  for (let lag = 0; lag <= maxLagH; lag++) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 1; i < du.length; i++) {
      const j = i + lag;
      if (j >= dd.length) break;
      if (du[i] === null || dd[j] === null) continue;
      xs.push(du[i] as number);
      ys.push(dd[j] as number);
    }
    if (xs.length < minSamples) continue;
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let sxy = 0, sxx = 0, syy = 0;
    for (let k = 0; k < xs.length; k++) {
      sxy += (xs[k] - mx) * (ys[k] - my);
      sxx += (xs[k] - mx) ** 2;
      syy += (ys[k] - my) ** 2;
    }
    if (sxx === 0 || syy === 0) continue;
    const r = sxy / Math.sqrt(sxx * syy);
    if (!best || r > best.correlation) best = { lagHours: lag, correlation: r, samples: xs.length };
  }
  return best && best.correlation >= 0.3 ? best : null;
}

/** Soma da chuva horária (mm) entre dois instantes, só se todas as horas têm leitura. */
export function rainBetween(weather: WeatherPoint[], t0: number, t1: number): number | null {
  const inside = weather.filter((w) => w.t > t0 && w.t <= t1 && w.rain1h !== null);
  const hours = Math.round((t1 - t0) / HOUR);
  if (hours <= 0 || inside.length < hours * 0.9) return null;
  return inside.reduce((s, w) => s + (w.rain1h as number), 0);
}

export function lastWith<T>(rows: T[], pick: (r: T) => number | null): { row: T; value: number } | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const v = pick(rows[i]);
    if (v !== null) return { row: rows[i], value: v };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Grade horária (para gráficos alinhados) e projeção por propagação     */
/* ------------------------------------------------------------------ */

export interface HourRow { t: number; level: number | null; rain: number | null }

/** Níveis e chuva em horas cheias (última leitura de cada hora). Horas sem leitura ficam null (nunca preenchidas). */
export function toHourly(levels: LevelPoint[], weather: WeatherPoint[], fromMs: number, toMs: number): HourRow[] {
  const t0 = Math.floor(fromMs / HOUR) * HOUR;
  const t1 = Math.ceil(toMs / HOUR) * HOUR;
  const levelBy = new Map<number, number>();
  for (const p of levels) levelBy.set(Math.ceil(p.t / HOUR) * HOUR, p.level);
  const rainBy = new Map<number, number>();
  for (const w of weather) if (w.rain1h !== null) rainBy.set(Math.round(w.t / HOUR) * HOUR, w.rain1h);
  const rows: HourRow[] = [];
  for (let t = t0; t <= t1; t += HOUR) rows.push({ t, level: levelBy.get(t) ?? null, rain: rainBy.get(t) ?? null });
  return rows;
}

export interface ProjectionPoint { t: number; central: number; low: number; high: number; h: number }
export interface Projection {
  upstreamSlug: string;
  lagHours: number;
  lagSource: 'sgb' | 'medido';
  gain: number;
  r2: number;
  nowT: number;
  nowLevel: number;
  points: ProjectionPoint[];
  /** Erro típico (RMSE, m) nos dados guardados que não entraram no ajuste, no horizonte máximo */
  testError: number;
  testSamples: number;
}

/**
 * Projeção do nível de jusante a partir da variação observada em montante, deslocada pelo atraso de propagação:
 *   nível(t+h) − nível(t) = ganho × [montante(t+h−L) − montante(t−L)],  h = 1..L
 * O ganho sai de uma regressão pelos dados guardados (primeiros 70% do tempo); o erro é medido nos últimos 30%.
 * Devolve null (sem projeção) quando faltam dados, a montante está parada ou o ajuste é fraco: nada é inventado.
 */
export function projectFromUpstream(up: LevelPoint[], down: LevelPoint[], lagHours: number, upstreamSlug: string, lagSource: 'sgb' | 'medido'): Projection | null {
  const L = Math.round(lagHours);
  if (L < 2 || up.length < 20 || down.length < 20) return null;
  const nowT = Math.floor(Math.min(up[up.length - 1].t, down[down.length - 1].t) / HOUR) * HOUR;
  if (Date.now() - down[down.length - 1].t > 6 * HOUR) return null; // dado parado: não projeta
  const t0 = Math.ceil(Math.max(up[0].t, down[0].t) / HOUR) * HOUR;
  const n = Math.floor((nowT - t0) / HOUR);
  if (n < L + 48) return null;
  const U = hourly(up, t0, nowT);
  const D = hourly(down, t0, nowT);
  const cut = Math.floor(n * 0.7);

  // pares (x, y, h, i): i = hora de origem, h = adiante
  const pairs: { x: number; y: number; h: number; i: number }[] = [];
  for (let i = L; i <= n; i++) {
    const u0 = U[i - L];
    const d0 = D[i];
    if (u0 === null || d0 === null) continue;
    for (let h = 1; h <= L; h++) {
      const ui = U[i + h - L];
      const di = D[i + h];
      if (i + h > n || ui === null || di === null) continue;
      pairs.push({ x: ui - u0, y: di - d0, h, i });
    }
  }
  const train = pairs.filter((p) => p.i + p.h <= cut);
  const test = pairs.filter((p) => p.i > cut);
  if (train.length < 80 || test.length < 40) return null;
  const fit = (rows: typeof pairs) => {
    let sxy = 0, sxx = 0, syy = 0;
    for (const p of rows) { sxy += p.x * p.y; sxx += p.x * p.x; syy += p.y * p.y; }
    return sxx > 0 ? { g: sxy / sxx, r2: syy > 0 ? (sxy * sxy) / (sxx * syy) : 0 } : null;
  };
  const f = fit(train);
  const all = fit(pairs);
  if (!f || !all) return null;
  if (f.g <= 0 || all.r2 < 0.2) return null; // sem relação consistente entre montante e jusante

  // erro por horizonte nos dados de teste
  const errByH: number[] = [];
  for (let h = 1; h <= L; h++) {
    const rs = test.filter((p) => p.h === h).map((p) => p.y - f.g * p.x);
    errByH[h] = rs.length >= 12 ? Math.sqrt(rs.reduce((s, r) => s + r * r, 0) / rs.length) : NaN;
  }
  const maxErr = errByH[L];
  if (!Number.isFinite(maxErr)) return null;

  const d0 = D[n];
  const u0 = U[n - L];
  if (d0 === null || u0 === null) return null;
  const points: ProjectionPoint[] = [];
  for (let h = 1; h <= L; h++) {
    const uh = U[n + h - L];
    if (uh === null) break;
    const central = d0 + all.g * (uh - u0);
    const e = (Number.isFinite(errByH[h]) ? errByH[h] : maxErr) * 1.28; // faixa de ~80%
    points.push({ t: nowT + h * HOUR, central, low: central - e, high: central + e, h });
  }
  if (points.length < 2) return null;
  return { upstreamSlug, lagHours: L, lagSource, gain: all.g, r2: all.r2, nowT, nowLevel: d0, points, testError: maxErr, testSamples: test.filter((p) => p.h === L).length };
}
