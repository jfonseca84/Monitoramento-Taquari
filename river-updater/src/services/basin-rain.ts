import { FLOOD_HISTORY, eventRainAverage } from '../data/floodHistory.js';

// Chuva MÉDIA sobre toda a bacia do Taquari-Antas a montante de Lajeado: é a média das estações, e não o recorde de uma
// estação, que enche o rio. Duas escalas de chuva convivem aqui e NÃO são iguais:
//  - histórico do @enchentesnotaquari (data/floodHistory.ts): pluviômetros do CEMADEN, acumulado de cada evento;
//  - as nossas estações (weather_readings: pluviômetros ANA/Defesa Civil quando há, senão estimativa de modelo), que medem menos nos temporais:
//    em 22/09/2026 a média de 72 h foi 105 mm (CEMADEN: 107 mm); em 29/09/2026, 106 mm (CEMADEN: 152 mm). Média de 24 h no pico: 46 a 62 mm.
// Por isso os limites de avisos usam a NOSSA medição (mais baixos), e a comparação com as enchentes passa o CEMADEN para a nossa escala (OWN_SCALE).
// Dados nossos de referência: 24 h entre 49 e 51 mm levou o Lajeado a ~16,5 m; médias de 72 h de 54 a 57 mm (04/11 e 24/11) não causaram enchente.
// Só há alguns episódios medidos: os limites são preliminares e devem ser revistos a cada nova cheia.

/** Estações da bacia a montante de Lajeado (as co-localizadas arroiodomeio/barradoforqueta/forqueta contam uma vez, como 'forqueta'). */
export const BASIN_SLUGS = [
  'antonioprado', 'auler', 'barradofao', 'bomjesus', 'caxiasdosul', 'cotipora', 'encantado', 'forqueta', 'guapore', 'ibiraiaras',
  'lajeado', 'linhacolombo', 'linhagonzaga', 'linhajosejulio', 'marau', 'mucum', 'muitoscapoes', 'novapalmira', 'passocarreiro',
  'passotainhas', 'protasioalves', 'rocasales', 'santatereza', 'saofranciscopaula', 'vacaria'
] as const;

/** [atenção, alerta] sobre a MÉDIA da bacia */
export const BASIN_RAIN_ALERT = {
  hour: [6, 12],   // mm em 1 h
  day: [35, 50],   // mm medidos em 24 h
  obs72: [60, 85], // mm medidos em 72 h (as duas cheias de setembro/2026 tiveram ~105)
  d72: [70, 110]   // mm previstos em 72 h
} as const;
/** Com muitas estações acima de 50 mm ao mesmo tempo, o alerta de 24 h vale a partir desta média */
export const BASIN_WIDESPREAD = { stations: 10, avg24: 45 } as const;
/** As nossas estações medem cerca de 70% do que os pluviômetros do CEMADEN registraram nos temporais (pior caso de 2026: 106 de 152 mm). */
export const OWN_SCALE = 0.7;
export const BASIN_MIN_STATIONS = 5;

export type BasinLevel = 0 | 1 | 2;
const lv = (mm: number | null, kind: keyof typeof BASIN_RAIN_ALERT): BasinLevel => {
  if (mm === null || !isFinite(mm)) return 0;
  const [a, b] = BASIN_RAIN_ALERT[kind];
  return mm >= b ? 2 : mm >= a ? 1 : 0;
};

/** Com qual enchente registrada a chuva de agora se parece. ratio = chuva de agora / média da chuva daquele evento. */
export interface BasinAnalog {
  id: string;
  date: string;
  title: string;
  flood: boolean;
  window: string;
  /** janela comparada: sempre as últimas 72 h (cobre qualquer evento de até 60 h) */
  basis: '72h';
  /** média da chuva do evento nos pluviômetros do CEMADEN */
  eventAvg: number;
  /** o mesmo evento na escala das nossas estações (eventAvg × OWN_SCALE): é com este valor que a chuva de agora é comparada */
  reference: number;
  ratio: number;
  /** cota máxima que o Lajeado/Estrela atingiu naquele evento, em metros */
  peakLajeado: number | null;
}

export interface BasinRain {
  /** estações da bacia consideradas */
  stations: number;
  avg1h: number | null;
  avg24h: number | null;
  /** média da chuva medida nas últimas 72 h (só estações que informam 72 h) */
  avg72h: number | null;
  /** avg72h convertida para a escala do CEMADEN (÷ OWN_SCALE): para comparar com os valores do histórico */
  avg72hEq: number | null;
  level72hObs: BasinLevel;
  avgForecast72h: number | null;
  /** quantas estações passaram de 50 mm em 24 h */
  n50: number;
  level1h: BasinLevel;
  level24h: BasinLevel;
  level72h: BasinLevel;
  level: BasinLevel;
  /** enchente registrada mais parecida com a chuva de agora (null se ainda está longe de todas) */
  analog: BasinAnalog | null;
  /** Se a previsão se confirmar: chuva das últimas 24 h + a prevista para as próximas 72 h (só informativo, não dispara aviso) */
  projected: number | null;
  analogProjected: BasinAnalog | null;
  updatedAt: string;
}

/** A partir de quanto da chuva de uma enchente já vale aviso: 75% = atenção; 100% ou mais = alerta (igual ou maior que a enchente). */
export const ANALOG_ATTENTION = 0.75;
export const ANALOG_ALERT = 1;
const ANALOG_MIN_RATIO = 0.6;

/** Compara a chuva medida nas últimas 72 h com cada evento (na nossa escala) e devolve o maior evento do qual já se atingiu ao menos 60%. */
export function findAnalog(avg72h: number | null): BasinAnalog | null {
  if (avg72h === null) return null;
  let best: BasinAnalog | null = null;
  for (const ev of FLOOD_HISTORY) {
    const eventAvg = eventRainAverage(ev);
    const reference = eventAvg * OWN_SCALE;
    const ratio = avg72h / reference;
    if (ratio < ANALOG_MIN_RATIO) continue;
    if (!best || reference > best.reference) {
      best = { id: ev.id, date: ev.date, title: ev.title, flood: ev.flood, window: ev.window, basis: '72h', eventAvg, reference, ratio, peakLajeado: ev.peaks.lajeado ?? ev.peaks.estrela ?? null };
    }
  }
  return best;
}

/** Nível que a semelhança com uma enchente dá: só enchentes de verdade contam (a chuva sem enchente de 01/05 serve de comparação, não de alarme). */
export const analogLevel = (a: BasinAnalog | null): BasinLevel =>
  !a || !a.flood ? 0 : a.ratio >= ANALOG_ALERT ? 2 : a.ratio >= ANALOG_ATTENTION ? 1 : 0;

/** Calcula a média da bacia a partir do resumo de chuva por estação (getHeadwaterSummaries). Estações fora da bacia são ignoradas. */
export function basinRainSummary(stations: any[], now = new Date()): BasinRain {
  const set = new Set<string>(BASIN_SLUGS);
  const inBasin = stations.filter((s) => s && set.has(s.slug));
  const mean = (get: (s: any) => unknown): number | null => {
    const v = inBasin.map(get).filter((n): n is number => typeof n === 'number' && isFinite(n));
    return v.length >= BASIN_MIN_STATIONS ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const avg1h = mean((s) => s.rain1h), avg24h = mean((s) => s.rain24h), avg72h = mean((s) => s.rain72h), avgForecast72h = mean((s) => s.forecast72h);
  const n50 = inBasin.filter((s) => (s.rain24h ?? 0) >= 50).length;
  let level24h = lv(avg24h, 'day');
  if (avg24h !== null && n50 >= BASIN_WIDESPREAD.stations && avg24h >= BASIN_WIDESPREAD.avg24) level24h = 2;
  const level1h = lv(avg1h, 'hour'), level72h = lv(avgForecast72h, 'd72'), level72hObs = lv(avg72h, 'obs72');
  const analog = findAnalog(avg72h);
  const projected = avg24h !== null && avgForecast72h !== null ? Math.round((avg24h + avgForecast72h) * 10) / 10 : null;
  return {
    stations: inBasin.length, avg1h, avg24h, avg72h, avg72hEq: avg72h === null ? null : Math.round((avg72h / OWN_SCALE) * 10) / 10, level72hObs, avgForecast72h, n50, level1h, level24h, level72h,
    level: Math.max(level1h, level24h, level72h, level72hObs, analogLevel(analog)) as BasinLevel, analog, projected, analogProjected: findAnalog(projected), updatedAt: now.toISOString()
  };
}
