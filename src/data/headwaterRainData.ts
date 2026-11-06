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
