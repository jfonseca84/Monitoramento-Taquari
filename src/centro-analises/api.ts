// Acesso aos dados GUARDADOS no banco pelo Centro de Análises. Só leitura. Nada aqui é inventado: se a rota nova ainda não
// foi publicada, cai para as rotas antigas (janela menor) e o painel avisa; se nem isso responde, o painel mostra "sem dado".

export interface CityLite {
  id: string;
  slug: string;
  name: string;
  river?: string;
  latitude?: number | null;
  longitude?: number | null;
  current_level?: number | null;
  trend?: string | null;
  rate_of_change?: number | null;
  status_level?: string | null;
  attention_level?: number | null;
  alert_level?: number | null;
  flood_level?: number | null;
  measured_at?: string | null;
  basin_section?: string | null;
}

export interface LevelPoint { t: number; level: number }
export interface WeatherPoint {
  t: number;
  rain1h: number | null; rain6h: number | null; rain24h: number | null; rain72h: number | null; rain7d: number | null;
  soil0_1: number | null; soil1_3: number | null; soil3_9: number | null; soil9_27: number | null;
  source: string | null;
}
export interface FlowPoint { t: number; flowM3s: number | null; level: number | null; rain: number | null }
export interface StationData {
  levels: LevelPoint[];
  weather: WeatherPoint[];
  flow: FlowPoint[];
  /** false = a rota nova ainda não está publicada: janela reduzida vinda das rotas antigas */
  full: boolean;
}

export interface DamPoint { t: number; reservoir: number | null; inflow: number | null; turbined: number | null; spilled: number | null; outflow: number | null }
export interface DamsData { byCode: Record<string, DamPoint[]>; full: boolean }

export interface CoverageRow {
  table: string; label: string; kind: 'medido' | 'previsto'; retention: 'permanente' | 'sobrescrito' | 'janela'; note: string;
  available: boolean; rows: number | null; firstAt: string | null; lastAt: string | null; error?: string;
}

export interface RainRun {
  model: string; bucket: string; issuedAt: string;
  next24h: number | null; next48h: number | null; next72h: number | null; peak1h: number | null; peak1hAt: string | null;
}

export interface FloodEvent {
  startAt: string; endAt: string; peakAt: string; peakLevel: number; startLevel?: number;
  durationFormatted?: string; durationDays?: number; avgLevel?: number; totalElevation?: number;
  accumulatedRainMm?: number; accumulatedRainPeriod?: string; maxRain24hMm?: number; ongoing?: boolean;
  /** Quantas leituras do banco formam o evento (1 = só o pico oficial, sem série horária) */
  count?: number;
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) return null;
    const type = r.headers.get('content-type') || '';
    if (!type.includes('json')) return null; // a rota inexistente devolve a página do site (HTML)
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export async function fetchCities(): Promise<CityLite[]> {
  const data = await getJson<any>('/api/cities');
  const list = Array.isArray(data) ? data : data?.cities;
  return Array.isArray(list) ? (list as CityLite[]) : [];
}

// Guarda a resposta por 60 s: trocar de aba ou de cidade e voltar não refaz a consulta
const memo = new Map<string, { at: number; p: Promise<any> }>();
function memoized<T>(key: string, load: () => Promise<T>, ttlMs = 60_000): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.p;
  const p = load();
  memo.set(key, { at: Date.now(), p });
  p.then((v) => { if (v === null) memo.delete(key); }).catch(() => memo.delete(key));
  return p;
}

export function fetchStation(cityId: string, days: number): Promise<StationData | null> {
  return memoized(`st:${cityId}:${days}`, () => loadStation(cityId, days));
}

async function loadStation(cityId: string, days: number): Promise<StationData | null> {
  const full = await getJson<any>(`/api/analise/estacao?cityId=${encodeURIComponent(cityId)}&days=${days}`);
  if (full && Array.isArray(full.levels)) {
    return {
      full: true,
      levels: full.levels.map((r: any) => ({ t: ms(r.t), level: Number(r.level) })).filter((p: LevelPoint) => Number.isFinite(p.t) && Number.isFinite(p.level)),
      weather: (full.weather || []).map((r: any): WeatherPoint => ({
        t: ms(r.t), rain1h: num(r.rain1h), rain6h: num(r.rain6h), rain24h: num(r.rain24h), rain72h: num(r.rain72h), rain7d: num(r.rain7d),
        soil0_1: num(r.soil0_1), soil1_3: num(r.soil1_3), soil3_9: num(r.soil3_9), soil9_27: num(r.soil9_27), source: r.source ?? null,
      })),
      flow: (full.flow || []).map((r: any): FlowPoint => ({ t: ms(r.t), flowM3s: num(r.flowM3s), level: num(r.level), rain: num(r.rain) })),
    };
  }
  // Rotas antigas (janelas curtas): níveis até 30 dias, chuva e vazão só das últimas 30 a 48 h
  const tf = days <= 1 ? '24h' : days <= 7 ? '7d' : '30d';
  const [levels, weather, flow] = await Promise.all([
    getJson<any[]>(`/api/history/series?cityId=${encodeURIComponent(cityId)}&timeframe=${tf}`),
    getJson<any[]>(`/api/weather-history?cityId=${encodeURIComponent(cityId)}`),
    getJson<any[]>(`/api/river-flow-history?cityId=${encodeURIComponent(cityId)}`),
  ]);
  if (!levels && !weather && !flow) return null;
  return {
    full: false,
    levels: (levels || []).map((r) => ({ t: ms(r.recorded_at), level: Number(r.level) })).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.level)),
    weather: (weather || []).slice().reverse().map((r): WeatherPoint => ({
      t: ms(r.recorded_at), rain1h: num(r.rain_1h_mm), rain6h: null, rain24h: num(r.rain_24h_mm), rain72h: null, rain7d: null,
      soil0_1: null, soil1_3: null, soil3_9: null, soil9_27: null, source: r.source ?? null,
    })),
    flow: (flow || []).slice().reverse().map((r): FlowPoint => ({ t: ms(r.recorded_at), flowM3s: num(r.vazao_m3s), level: num(r.nivel_m), rain: num(r.chuva_mm) })),
  };
}

export const DAM_CODES: { code: string; name: string }[] = [
  { code: 'UHCA', name: 'Castro Alves' },
  { code: 'UHMC', name: 'Monte Claro' },
  { code: 'UHQJ', name: '14 de Julho' },
];

export function fetchDams(days: number): Promise<DamsData | null> {
  return memoized(`dams:${days}`, () => loadDams(days));
}

async function loadDams(days: number): Promise<DamsData | null> {
  const full = await getJson<Record<string, any[]>>(`/api/analise/barragens?days=${days}`);
  if (full && !Array.isArray(full)) {
    const byCode: Record<string, DamPoint[]> = {};
    for (const [code, rows] of Object.entries(full)) {
      byCode[code] = rows.map((r): DamPoint => ({ t: ms(r.t), reservoir: num(r.reservoir), inflow: num(r.inflow), turbined: num(r.turbined), spilled: num(r.spilled), outflow: num(r.outflow) }));
    }
    return { byCode, full: true };
  }
  const parts = await Promise.all(DAM_CODES.map((d) => getJson<any[]>(`/api/dam-history?stationCode=${d.code}`)));
  if (parts.every((p) => !p)) return null;
  const byCode: Record<string, DamPoint[]> = {};
  DAM_CODES.forEach((d, i) => {
    byCode[d.code] = (parts[i] || []).slice().reverse().map((r): DamPoint => ({
      t: ms(r.recorded_at), reservoir: null, inflow: null, turbined: num(r.vazao_turbinada), spilled: num(r.vazao_vertida), outflow: num(r.vazao_defluente),
    }));
  });
  return { byCode, full: false };
}

export async function fetchCoverage(): Promise<CoverageRow[] | null> {
  const data = await getJson<CoverageRow[]>('/api/analise/cobertura');
  return Array.isArray(data) ? data : null;
}

export function fetchRainRuns(cityId: string, days: number): Promise<RainRun[] | null> {
  return memoized(`rr:${cityId}:${days}`, () => loadRainRuns(cityId, days));
}

async function loadRainRuns(cityId: string, days: number): Promise<RainRun[] | null> {
  const data = await getJson<RainRun[]>(`/api/analise/previsao-chuva?cityId=${encodeURIComponent(cityId)}&days=${days}`);
  return Array.isArray(data) ? data : null;
}

export async function fetchFloodEvents(cityId: string): Promise<FloodEvent[] | null> {
  const data = await getJson<FloodEvent[]>(`/api/flood-events?cityId=${encodeURIComponent(cityId)}`);
  return Array.isArray(data) ? data : null;
}
