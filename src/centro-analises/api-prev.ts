// Previsão de chuva dos próximos dias (só leitura). Vem de /api/analise/previsao-horaria: nada é calculado aqui além de somas.
export interface RainForecast {
  issuedAt: string | null;
  models: Record<string, { t: number; mm: number }[]>;
  openMeteo: { t: number; mm: number | null; prob: number | null; temp: number | null }[];
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

const memo = new Map<string, { at: number; p: Promise<RainForecast | null> }>();
export function fetchRainForecast(cityId: string): Promise<RainForecast | null> {
  const hit = memo.get(cityId);
  if (hit && Date.now() - hit.at < 120_000) return hit.p;
  const p = getJson<RainForecast>(`/api/analise/previsao-horaria?cityId=${encodeURIComponent(cityId)}`).then((d) => (d && d.models ? d : null));
  memo.set(cityId, { at: Date.now(), p });
  p.then((v) => { if (v === null) memo.delete(cityId); });
  return p;
}

export interface ProjectionScore {
  since: string | null;
  pending: number;
  byHorizon: { h: number; n: number; mae: number; bias: number; p90: number; withinBand: number }[];
  recent: { madeAt: string; h: number; predicted: number; observed: number; error: number; band: number | null }[];
}
export function fetchProjectionScore(cityId: string, days: number): Promise<ProjectionScore | null> {
  return getJson<ProjectionScore>(`/api/analise/acerto-projecoes?cityId=${encodeURIComponent(cityId)}&days=${days}`).then((d) => (d && Array.isArray(d.byHorizon) ? d : null));
}

export interface RainByRiver {
  groups: {
    river: string; stations: { slug: string; name: string }[];
    observed24h: number | null; observed72h: number | null;
    forecast24h: number | null; forecast48h: number | null; forecast72h: number | null;
    forecast72hMin: number | null; forecast72hMax: number | null;
  }[];
  readingAt: string | null;
}
export function fetchRainByRiver(): Promise<RainByRiver | null> {
  return getJson<RainByRiver>('/api/analise/chuva-por-rio').then((d) => (d && Array.isArray(d.groups) ? d : null));
}

export interface WindSeries { points: { t: number; speed: number | null; dir: number | null; gust: number | null }[] }
export function fetchWind(cityId: string, days: number): Promise<WindSeries | null> {
  return getJson<WindSeries>(`/api/analise/vento?cityId=${encodeURIComponent(cityId)}&days=${days}`).then((d) => (d && Array.isArray(d.points) ? d : null));
}

export interface ExtendedProjection { madeAt: string | null; base: number | null; rows: { h: number; predicted: number }[]; score: ProjectionScore }
export function fetchExtendedProjection(cityId: string, days: number): Promise<ExtendedProjection | null> {
  return getJson<ExtendedProjection>(`/api/analise/projecao-estendida?cityId=${encodeURIComponent(cityId)}&days=${days}`).then((d) => (d && d.score && Array.isArray(d.rows) ? d : null));
}
