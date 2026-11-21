// Nível hora a hora: UMA fonte de verdade para a tela inicial.
// Usada pela tabela "Nível ao longo do dia" e pela variação do topo ("subiu/desceu na última hora"), para os dois mostrarem sempre o mesmo número.
// Nada aqui é estimado: toda variação é a diferença entre duas leituras REAIS com exatamente 1 hora entre elas.
import { isValidNumber } from '../components/homeTheme';

export interface Reading {
  level: number;
  recorded_at: string;
}

export interface HourRow {
  mark: number; // hora (ms), ex.: 21:00
  level: number | null; // null = sem nenhuma leitura recente para sustentar essa hora
  carriedFrom?: number; // se definido: NÃO houve leitura nova nessa hora; o nível é o da última leitura anterior (ms da medição dela)
}

export interface HourTableRow {
  mark: number;
  level: number;
  /** Variação em relação à hora imediatamente anterior (só entre duas horas com leitura real); null quando não existe */
  delta: number | null;
  carried: boolean;
  /** ms da medição repetida (só quando carried) */
  carriedFrom?: number;
}

export const HOURS_TO_SHOW = 12;
const HOUR_MS = 60 * 60 * 1000;
// A fonte mede de 15 em 15 min (algumas de hora em hora): a linha de cada hora usa a leitura mais próxima dela, até 15 min de distância
const HOUR_TOLERANCE_MS = 15 * 60 * 1000;
// Horas pesquisadas para trás: o histórico traz ~200 leituras, e as estações que só medem de 3 em 3 h precisam de janela maior
const SEARCH_HOURS = 36;
// Uma hora sem leitura nova repete a última leitura conhecida (com aviso) por até 6 h; depois disso a linha some (estação parada)
const CARRY_MAX_MS = 6 * HOUR_MS;

interface Point {
  t: number;
  level: number;
}

// Leituras brutas de river_levels pelo endpoint de histórico que o worker já expõe.
// timeframe=7d traz as ~200 leituras mais recentes (mais de 13 h, que é o que a tabela horária precisa);
// "all" traz as mais recentes existentes (estação parada há dias).
async function fetchReadings(cityId: string, timeframe: '7d' | '12h' | 'all', version?: number | string): Promise<Reading[] | null> {
  try {
    const res = await fetch(
      `/api/history?cityId=${encodeURIComponent(cityId)}&timeframe=${timeframe}&v=${encodeURIComponent(String(version ?? ''))}`
    );
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows)) return null;
    return rows
      .map((r: any) => ({ level: Number(r?.level), recorded_at: r?.recorded_at }))
      .filter((r: Reading) => isValidNumber(r.level) && typeof r.recorded_at === 'string' && !isNaN(new Date(r.recorded_at).getTime()));
  } catch {
    return null;
  }
}

/** Leituras reais da estação; null = endpoint indisponível (quem chama decide a alternativa) */
export async function fetchHourlyReadings(cityId: string, version?: number | string, windowTf: '7d' | '12h' = '7d'): Promise<Reading[] | null> {
  let readings = await fetchReadings(cityId, windowTf, version);
  // Sem leitura recente (estação parada): usa as mais recentes que existirem
  if (readings && readings.length === 0) readings = await fetchReadings(cityId, 'all', version);
  return readings;
}

// Marcas de hora em hora a partir de "anchor" (anchor, anchor-1h, anchor-2h...). Cada marca usa a leitura mais próxima dentro da tolerância;
// se não houver, repete a última leitura anterior à marca, marcada como "sem leitura nova" (nunca se mostra como se fosse medição da hora).
function marksFrom(points: Point[], anchor: number): HourRow[] {
  const rows: HourRow[] = [];
  for (let i = 0; i <= SEARCH_HOURS; i++) {
    const mark = anchor - i * HOUR_MS;
    let best: Point | null = null;
    let before: Point | null = null;
    for (const p of points) {
      const dist = Math.abs(p.t - mark);
      if (dist <= HOUR_TOLERANCE_MS && (!best || dist < Math.abs(best.t - mark))) best = p;
      if (p.t < mark && (!before || p.t > before.t)) before = p;
    }
    if (best) rows.push({ mark, level: best.level });
    else if (before && mark - before.t <= CARRY_MAX_MS) rows.push({ mark, level: before.level, carriedFrom: before.t });
    else rows.push({ mark, level: null });
  }
  return rows;
}

// Marcas SEMPRE de hora em hora, da mais recente (a hora atual) para a mais antiga, para que a variação entre duas linhas seguidas seja exatamente a da
// última hora (nunca 15, 20 ou 45 min). Preferência pelas horas cheias (21:00, 20:00...). Estações que medem de hora em hora mas em outro minuto (ex.: :30)
// seguem o minuto da própria leitura mais nova (21:30, 20:30...). Vence a fase que tiver mais horas com leitura REAL nas últimas 12; empate fica com a hora cheia.
export function hourlyRows(readings: Reading[], now: number = Date.now()): HourRow[] {
  const points: Point[] = readings.map((r) => ({ t: new Date(r.recorded_at).getTime(), level: r.level }));
  if (points.length === 0) return [];
  const newest = points.reduce((m, p) => (p.t > m ? p.t : m), 0);
  // Estação parada (última leitura há mais de 6 h): a lista começa na própria última leitura, em vez de horas vazias até agora
  const ref = now - newest > CARRY_MAX_MS ? newest : now;
  const top = Math.floor(ref / HOUR_MS) * HOUR_MS;
  const own = newest + Math.max(0, Math.floor((ref - newest) / HOUR_MS)) * HOUR_MS;
  const onTheHour = marksFrom(points, top);
  const ownPhase = marksFrom(points, own);
  const real = (rows: HourRow[]) => rows.slice(0, HOURS_TO_SHOW).filter((r) => r.level !== null && r.carriedFrom === undefined).length;
  return real(onTheHour) >= real(ownPhase) ? onTheHour : ownPhase;
}

/**
 * Linhas que a tela mostra (da mais recente para a mais antiga). A variação só existe entre duas horas com leitura REAL consecutivas;
 * nas horas repetidas ("sem leitura nova") fica null para não afirmar uma variação que não foi medida.
 */
export function hourlyTable(hourly: HourRow[]): HourTableRow[] {
  return hourly
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.level !== null)
    .slice(0, HOURS_TO_SHOW)
    .map(({ r, i }) => {
      const carried = r.carriedFrom !== undefined;
      const older = hourly[i + 1];
      const delta = !carried && older && older.level !== null && older.carriedFrom === undefined ? (r.level as number) - older.level : null;
      return { mark: r.mark, level: r.level as number, delta, carried, carriedFrom: r.carriedFrom };
    });
}

export interface LastChange {
  /** Variação (m) entre as duas últimas medições válidas */
  delta: number;
  /** Intervalo real entre elas (ms) */
  gapMs: number;
  fromMs: number;
  toMs: number;
}

/**
 * Variação entre a ÚLTIMA medição válida e a medição anterior (pelo menos 30 min antes), com o intervalo real entre as duas.
 * Serve às réguas que não têm duas leituras com 1 hora entre elas (medem de 3 em 3 h, 2 vezes ao dia ou pararam): em vez de esconder
 * a variação, mostra a última que foi medida e quanto tempo ela cobre. Nada é estimado; null só quando há uma leitura só.
 */
export function lastMeasuredChange(readings: Reading[]): LastChange | null {
  const pts = readings
    .map((r) => ({ t: new Date(r.recorded_at).getTime(), level: r.level }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  let prev: { t: number; level: number } | null = null;
  for (let i = pts.length - 2; i >= 0; i--) {
    if (last.t - pts[i].t >= 30 * 60 * 1000) {
      prev = pts[i];
      break;
    }
  }
  if (!prev) return null;
  return { delta: last.level - prev.level, gapMs: last.t - prev.t, fromMs: prev.t, toMs: last.t };
}

export interface HourChange {
  /** Variação (m) a mostrar; null só quando a régua tem uma única leitura */
  delta: number | null;
  /** true = não existe variação de 1 hora; é a das duas últimas medições (intervalo em gapMs) */
  viaSpan: boolean;
  gapMs: number | null;
  /** medição mais nova da régua (ms) */
  newest: number | null;
}

/** Resumo para listas (menu de estações): a mesma variação que o topo e a tabela mostram, sem texto de apoio */
export function hourChangeSummary(readings: Reading[]): HourChange {
  const newest = readings.reduce((m, r) => Math.max(m, new Date(r.recorded_at).getTime() || 0), 0);
  const table = hourlyTable(hourlyRows(readings));
  const withDelta = table.find((r) => r.delta !== null);
  if (withDelta) return { delta: withDelta.delta, viaSpan: false, gapMs: null, newest: newest || null };
  const span = lastMeasuredChange(readings);
  return { delta: span ? span.delta : null, viaSpan: !!span, gapMs: span ? span.gapMs : null, newest: newest || null };
}
