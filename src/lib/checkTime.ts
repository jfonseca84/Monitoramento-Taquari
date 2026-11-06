// Dois horários distintos por cidade/estação (nunca um no lugar do outro):
//  - checked_at  = última CONSULTA bem-sucedida do nosso sistema àquela estação (renovada a cada ciclo com resposta válida, mesmo sem nível novo)
//  - measured_at = quando a régua registrou a última MEDIÇÃO (horário real; não muda quando só consultamos de novo)
//
// Regra de apresentação: consulta há menos de CHECK_STALE_MIN (60 min, configurável no build por VITE_CHECK_STALE_MIN) => só
// "Atualizado às HH:mm". Passado esse limite sem consulta bem-sucedida => "Desatualizado: última atualização às ...", e a linha
// "Última leitura na régua: ..." com o horário REAL da medição. Falha de consulta não avança o horário (ele só vem do servidor).
import { BRASILIA_TIMEZONE, READING_STALE_MINUTES, getBrasiliaLastUpdatedString, getBrasiliaTimeString } from './dateUtils';

// @ts-ignore (import.meta.env só existe no build do Vite; em Node, nos testes, fica undefined)
const ENV_STALE = Number(import.meta.env && import.meta.env.VITE_CHECK_STALE_MIN);
export const CHECK_STALE_MIN = Number.isFinite(ENV_STALE) && ENV_STALE > 0 ? ENV_STALE : READING_STALE_MINUTES;

export interface CheckInfo {
  /** Consulta bem-sucedida há mais que o limite (ou nunca registrada) */
  stale: boolean;
  /** Texto principal ("Atualizado às 17:05" ou "Desatualizado: última atualização às ...") */
  label: string;
  /** Só quando desatualizado: "Última leitura na régua: HH:mm" (horário real da medição) */
  measureLine: string | null;
}

const isoMs = (v: unknown): number => {
  if (typeof v !== 'string' && typeof v !== 'number') return NaN;
  const ms = new Date(v as any).getTime();
  return Number.isNaN(ms) ? NaN : ms;
};

const sameDay = (a: number, b: number) =>
  new Date(a).toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE }) === new Date(b).toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE });

const when = (ms: number, nowMs: number) =>
  sameDay(ms, nowMs) ? getBrasiliaTimeString(ms) : `${new Date(ms).toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE, day: '2-digit', month: '2-digit' })} ${getBrasiliaTimeString(ms)}`;

export function checkInfo(
  city: { checked_at?: string | null; measured_at?: string | null } | null | undefined,
  nowMs: number = Date.now(),
  staleMin: number = CHECK_STALE_MIN
): CheckInfo {
  const checked = isoMs(city?.checked_at);
  const measured = isoMs(city?.measured_at);
  const measureText = Number.isNaN(measured) ? null : `Última leitura na régua: ${when(measured, nowMs)}`;
  if (Number.isNaN(checked)) {
    // Nunca houve consulta bem-sucedida registrada: não há horário de atualização a informar
    return { stale: true, label: 'Desatualizado: sem consulta bem-sucedida registrada', measureLine: measureText };
  }
  const ageMin = Math.max(0, Math.round((nowMs - checked) / 60000));
  if (ageMin < staleMin) return { stale: false, label: getBrasiliaLastUpdatedString(checked), measureLine: null };
  const ago = ageMin < 120 ? `${ageMin} min` : ageMin < 48 * 60 ? `${Math.round(ageMin / 60)} h` : `${Math.round(ageMin / 1440)} dias`;
  return { stale: true, label: `Desatualizado: última atualização às ${when(checked, nowMs)} (há ${ago})`, measureLine: measureText };
}

/** Valor do campo "Hora da leitura" dos cartões técnicos: SEMPRE só o horário real da última medição da régua (measured_at). */
export function rulerReadingText(city: { measured_at?: string | null } | null | undefined, nowMs: number = Date.now()): string {
  const ms = isoMs(city?.measured_at);
  if (Number.isNaN(ms)) return 'Sem horário confirmado';
  return when(ms, nowMs); // só o horário (com dd/mm quando a medição não é de hoje)
}

/**
 * Reavalia só os textos que dependem do RELÓGIO (passou do limite sem consulta bem-sucedida?) sem buscar nada no servidor.
 * Devolve a MESMA lista (mesmos objetos) quando nenhum texto mudou: a tela não é redesenhada à toa.
 */
export function relabelCities<T extends { checked_at?: string | null; measured_at?: string | null; last_updated?: any; measure_line?: string | null; check_stale?: boolean }>(
  cities: T[],
  nowMs: number = Date.now()
): T[] {
  let changed = false;
  const out = cities.map((c) => {
    if (!c || !c.checked_at) return c;
    const info = checkInfo(c, nowMs);
    if (c.last_updated === info.label && (c.measure_line ?? null) === info.measureLine && !!c.check_stale === info.stale) return c;
    changed = true;
    return { ...c, last_updated: info.label, measure_line: info.measureLine, check_stale: info.stale };
  });
  return changed ? out : cities;
}
