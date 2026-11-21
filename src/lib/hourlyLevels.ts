// Nível hora a hora: UMA fonte de verdade para a tela inicial.
// Usada pela tabela "Nível ao longo do dia" e pela variação do topo ("subiu/desceu na última hora"), para os dois mostrarem sempre o mesmo número.
// Nada aqui é estimado: toda variação é a diferença entre duas leituras REAIS de horas cheias seguidas (ou, em régua que mede em :30, com exatamente 1 hora entre elas).
import { isValidNumber } from '../components/homeTheme';

export interface Reading {
  level: number;
  recorded_at: string;
}

export interface HourRow {
  mark: number; // fim da janela (ms), ex.: 21:00 = a hora de 20:00 a 21:00
  level: number | null; // null = sem nenhuma leitura recente para sustentar essa hora
  carriedFrom?: number; // se definido: NÃO houve leitura nova nessa hora; o nível é o da última leitura anterior (ms da medição dela)
  readAt?: number; // se definido: a última leitura da janela não foi exatamente na hora cheia; é a hora real dela (ms)
  firstT?: number; // primeira e última leitura DENTRO da janela (hora anterior até esta hora cheia); count = quantas leituras caíram nela
  firstLevel?: number;
  lastT?: number;
  count?: number;
}

export interface HourTableRow {
  mark: number;
  level: number;
  /** Variação em relação à hora imediatamente anterior (só entre duas horas com leitura real); null quando não existe */
  delta: number | null;
  carried: boolean;
  /** ms da medição repetida (só quando carried) */
  carriedFrom?: number;
  /** ms da última leitura da janela quando não foi exatamente na hora cheia (ex.: 20:55 ou :30); undefined quando foi na própria hora */
  readAt?: number;
  /** Minutos reais que a variação cobre, só quando é MENOS de uma hora (ex.: leitura das 8:00 falhou: 7:00 e 7:30 = 30); undefined = hora inteira */
  spanMin?: number;
}

export const HOURS_TO_SHOW = 12;
const HOUR_MS = 60 * 60 * 1000;
// Cada linha é uma JANELA de uma hora fechada (ex.: 20:00 até 21:00, mostrada como 21:00) e vale o que foi medido DENTRO dela: o nível é o da última leitura da
// janela e a variação é o nível dela menos o da primeira leitura da janela (às 20:05 e 20:55, por exemplo; não precisa ser às :00). Vale até 2 min de atraso no carimbo.
const AT_HOUR_MS = 2 * 60 * 1000;
// Variação dentro da janela: a partir de 45 min entre a primeira e a última leitura conta como a hora inteira (ex.: 7:05 e 7:55). Entre 15 e 45 min ainda
// é mostrada, mas com o tempo real que cobre ("em 30 min"). Com menos de 15 min não representa a hora e fica em branco.
const FULL_SPAN_MS = 45 * 60 * 1000;
const MIN_SPAN_MS = 15 * 60 * 1000;
// A linha da hora que acabou de fechar só aparece quando chega a leitura de fechamento (a da própria hora cheia ou qualquer uma depois dela), em até 1 h;
// passada 1 h sem nenhuma leitura nova, a hora fecha com o que existe.
const PENDING_MS = 60 * 60 * 1000;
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

// Janelas de hora em hora a partir de "anchor" (anchor, anchor-1h...). Cada janela é a hora que TERMINA na marca (marca-1h até a marca) e usa as leituras
// que caíram dentro dela. Janela sem nenhuma leitura repete a última anterior, marcada como "sem leitura nova" (nunca se mostra como medição da hora).
function marksFrom(points: Point[], anchor: number): HourRow[] {
  const rows: HourRow[] = [];
  for (let i = 0; i <= SEARCH_HOURS; i++) {
    const mark = anchor - i * HOUR_MS;
    const start = mark - HOUR_MS;
    const end = mark + AT_HOUR_MS;
    let first: Point | null = null;
    let last: Point | null = null;
    let count = 0;
    let before: Point | null = null; // última leitura anterior à janela
    for (const p of points) {
      if (p.t >= start && p.t <= end) {
        count++;
        if (!first || p.t < first.t) first = p;
        if (!last || p.t > last.t) last = p;
      } else if (p.t < start && (!before || p.t > before.t)) before = p;
    }
    if (first && last) {
      rows.push({ mark, level: last.level, lastT: last.t, firstT: first.t, firstLevel: first.level, count, readAt: mark - last.t > AT_HOUR_MS ? last.t : undefined });
    } else if (before && mark - before.t <= CARRY_MAX_MS) rows.push({ mark, level: before.level, carriedFrom: before.t });
    else rows.push({ mark, level: null });
  }
  return rows;
}

// Janelas SEMPRE em hora cheia (20:00–21:00, 19:00–20:00...), da mais recente para a mais antiga, mostradas pela hora em que terminam (21:00, 20:00...). A lista nunca
// muda de fase. Régua que mede em outro minuto (ex.: :30) tem uma leitura por janela; a variação vem então da leitura da janela anterior (1 h antes).
export function hourlyRows(readings: Reading[], now: number = Date.now()): HourRow[] {
  const points: Point[] = readings.map((r) => ({ t: new Date(r.recorded_at).getTime(), level: r.level }));
  if (points.length === 0) return [];
  const newest = points.reduce((m, p) => (p.t > m ? p.t : m), 0);
  // Estação parada (última leitura há mais de 6 h): a lista começa na hora cheia da própria última leitura, em vez de horas vazias até agora
  const ref = now - newest > CARRY_MAX_MS ? newest : now;
  // Estação parada: a primeira janela é a que contém a própria última leitura
  let top = ref === newest && now - newest > CARRY_MAX_MS ? Math.ceil(newest / HOUR_MS) * HOUR_MS : Math.floor(ref / HOUR_MS) * HOUR_MS;
  // Hora recém fechada ainda sem a leitura de fechamento: espera (não mostra um valor provisório que depois mudaria); a lista começa na hora anterior
  if (now - top < PENDING_MS && !points.some((p) => p.t >= top)) top -= HOUR_MS;
  return marksFrom(points, top);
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
      let delta: number | null = null;
      let spanMin: number | undefined;
      if (!carried) {
        const span = (r.count ?? 0) >= 2 ? (r.lastT as number) - (r.firstT as number) : 0;
        if (span >= MIN_SPAN_MS) {
          // variação da hora = nível da última leitura da janela menos o da primeira (ex.: 20:05 e 20:55); menos de 45 min mostra o tempo real
          delta = (r.level as number) - (r.firstLevel as number);
          if (span < FULL_SPAN_MS) spanMin = Math.round(span / 60000);
        } else if (older && older.level !== null && older.carriedFrom === undefined && older.lastT !== undefined && r.lastT !== undefined && Math.abs(r.lastT - older.lastT - HOUR_MS) <= 5 * 60 * 1000) {
          // régua com uma leitura por hora (ex.: sempre em :30): variação em relação à leitura da hora anterior, exatamente 1 h antes
          delta = (r.level as number) - older.level;
        }
      }
      return { mark: r.mark, level: r.level as number, delta, carried, carriedFrom: r.carriedFrom, readAt: r.readAt, spanMin };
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

/** Intervalo típico entre leituras da régua (mediana dos últimos intervalos); null quando há menos de 2 leituras */
export function typicalGapMs(readings: Reading[]): number | null {
  const ts = readings.map((r) => new Date(r.recorded_at).getTime()).filter((t) => Number.isFinite(t)).sort((a, b) => a - b).slice(-9);
  const gaps: number[] = [];
  for (let i = 1; i < ts.length; i++) if (ts[i] > ts[i - 1]) gaps.push(ts[i] - ts[i - 1]);
  if (gaps.length === 0) return null;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/**
 * "Sem leitura na última hora": a medição mais nova é mais antiga que 1 hora (ou que 1,5 vez o intervalo normal da régua + 30 min, para as que medem
 * de hora em hora ou menos). Aí a variação NÃO deve ser mostrada: um "+0,12 m/h" ao lado de uma medição parada passa a ideia de que o rio subiu agora.
 */
export function noRecentThresholdMs(typicalGap: number | null): number {
  return Math.max(60 * 60 * 1000, typicalGap !== null ? typicalGap * 1.5 + 30 * 60 * 1000 : 0);
}

export interface HourChange {
  /** Variação (m) a mostrar; null só quando a régua tem uma única leitura */
  delta: number | null;
  /** true = não existe variação de 1 hora; é a das duas últimas medições (intervalo em gapMs) */
  viaSpan: boolean;
  gapMs: number | null;
  /** medição mais nova da régua (ms) */
  newest: number | null;
  /** intervalo normal entre leituras da régua (ms): serve a quem decide, na hora de mostrar, se já está "sem leitura na última hora" */
  typicalGap?: number | null;
}

// Variação da última hora de cada estação, guardada enquanto a leitura dela não muda (compartilhada pelo menu, pelo topo e pelo card dos rios acima)
export const HOUR_CHANGE_CACHE = new Map<string, HourChange>();

/** true = a régua está sem leitura na última hora (ver noRecentThresholdMs): nenhuma variação deve ser mostrada. Calculado NA HORA de mostrar, não ao guardar. */
export function changeNoRecent(ch: HourChange | undefined | null, now: number = Date.now()): boolean {
  return !!ch && ch.newest !== null && now - ch.newest >= noRecentThresholdMs(ch.typicalGap ?? null);
}

/** Resumo para listas (menu de estações): a mesma variação que o topo e a tabela mostram, sem texto de apoio */
export function hourChangeSummary(readings: Reading[]): HourChange {
  const newest = readings.reduce((m, r) => Math.max(m, new Date(r.recorded_at).getTime() || 0), 0);
  const table = hourlyTable(hourlyRows(readings));
  const withDelta = table.find((r) => r.delta !== null);
  if (withDelta) return { delta: withDelta.delta, viaSpan: !!withDelta.spanMin, gapMs: withDelta.spanMin ? withDelta.spanMin * 60000 : null, newest: newest || null, typicalGap: typicalGapMs(readings) };
  const span = lastMeasuredChange(readings);
  return { delta: span ? span.delta : null, viaSpan: !!span, gapMs: span ? span.gapMs : null, newest: newest || null, typicalGap: typicalGapMs(readings) };
}
