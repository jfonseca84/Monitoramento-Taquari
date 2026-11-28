// Chuva nas estações de cabeceira do Taquari-Antas (aba "Cabeceiras"): as estações em si são
// cidades normais (basin_section === 'cabeceira'), vindas de `cities`. Este arquivo só cobre os
// dados de chuva/histórico que não vêm no objeto City, vindos do worker (/api/headwater-rain e
// /api/weather-history), no mesmo padrão de damsData.ts.

export interface HeadwaterRainSummary {
  cityId: string;
  slug: string;
  name: string;
  latitude: number;
  longitude: number;
  rain1h: number | null;
  rain24h: number | null;
  rain72h: number | null;
  forecast72h: number | null;
  measured: boolean;
  recordedAt: string | null;
}

let headwaterRainMemo: { promise: Promise<HeadwaterRainSummary[]>; at: number } | null = null;
const HEADWATER_RAIN_MEMO_MS = 20 * 1000;

// Busca /api/headwater-rain (resumo de todas as estações de cabeceira de uma vez), com pequeno
// cache em memória do lado do cliente — mesmo padrão de fetchDamFlow.
export function fetchHeadwaterRain(): Promise<HeadwaterRainSummary[]> {
  const now = Date.now();
  if (headwaterRainMemo && now - headwaterRainMemo.at < HEADWATER_RAIN_MEMO_MS) return headwaterRainMemo.promise;
  const promise = fetch('/api/headwater-rain', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : []))
    .then((data) => (Array.isArray(data) ? (data as HeadwaterRainSummary[]) : []))
    .catch(() => []);
  headwaterRainMemo = { promise, at: now };
  return promise;
}

/** Média de chuva sobre toda a bacia a montante de Lajeado (25 estações), calculada no servidor, com os níveis já aplicados (0 normal, 1 atenção, 2 alerta). */
export interface BasinRain {
  stations: number;
  avg1h: number | null;
  avg24h: number | null;
  avg72h: number | null;
  /** avg72h convertida para a escala do CEMADEN (÷ 0,7), para comparar com o histórico das enchentes */
  avg72hEq: number | null;
  level72hObs: 0 | 1 | 2;
  avgForecast72h: number | null;
  n50: number;
  level1h: 0 | 1 | 2;
  level24h: 0 | 1 | 2;
  level72h: 0 | 1 | 2;
  level: 0 | 1 | 2;
  /** enchente registrada mais parecida com a chuva de agora (ratio = chuva de agora / média do evento) */
  analog: { id: string; date: string; title: string; flood: boolean; window: string; basis: '72h'; eventAvg: number; reference: number; ratio: number; peakLajeado: number | null } | null;
  /** Se a previsão se confirmar: chuva das últimas 24 h + prevista para as próximas 72 h (só informativo) */
  projected: number | null;
  analogProjected: BasinRain['analog'];
  updatedAt: string;
}

export function fetchBasinRain(): Promise<BasinRain | null> {
  return fetch('/api/basin-rain', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => (d && typeof d === 'object' && 'stations' in d ? (d as BasinRain) : null))
    .catch(() => null);
}

export interface WeatherHistoryRow {
  recorded_at: string;
  precipitation_mm: number | null;
  rain_1h_mm: number | null;
  rain_24h_mm: number | null;
  source: string | null;
}

export function fetchWeatherHistory(cityId: string): Promise<WeatherHistoryRow[]> {
  return fetch(`/api/weather-history?cityId=${encodeURIComponent(cityId)}`)
    .then((r) => (r.ok ? r.json() : []))
    .then((data) => (Array.isArray(data) ? (data as WeatherHistoryRow[]) : []))
    .catch(() => []);
}

export const rainFmt = (v: number | null) => (typeof v === 'number' && isFinite(v) ? v.toFixed(1).replace('.', ',') : 'N/D');

export const rainDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(', ', ' ')
    : 'N/D';

/** Histórico hora a hora da chuva média da bacia (últimas 72 h e 24 h), desde que o site guarda leituras. Só no Centro de Análises. */
export interface BasinRainHistory {
  stations: number;
  points: { t: number; avg24h: number; avg72h: number | null; n: number; n50: number }[];
}
export function fetchBasinRainHistory(): Promise<BasinRainHistory | null> {
  return fetch('/api/analise/chuva-bacia-historico', { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => (d && Array.isArray(d.points) ? (d as BasinRainHistory) : null))
    .catch(() => null);
}
