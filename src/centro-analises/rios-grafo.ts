// Hidrografia da bacia do Guaíba (public/geo/rios-guaiba.json) como grafo: cada trecho de rio aponta para o trecho de baixo (`down`).
// Serve para saber quais estações ficam rio acima de um destino (ex.: Porto Alegre) e quantos km de rio separam cada uma dele.
// Não há tempo de viagem publicado para esses trechos, então o painel mostra só a distância pelo rio.
import { withGeoVersion } from '../data/geoVersion';

export type LL = [number, number];
export interface RFeat { properties: { id: number; nome?: string; principal?: number; down: number }; geometry: { coordinates: LL[] } }
export interface GuaibaGeo { rivers: RFeat[]; outline: { geometry: { type: string; coordinates: any } }[] }
export interface UpStation { slug: string; km: number; snapKm: number }
export interface Analysis { upIds: Set<number>; mainIds: Set<number>; stations: UpStation[] }

let geoP: Promise<GuaibaGeo> | null = null;
export function loadGuaibaGeo(): Promise<GuaibaGeo> {
  if (!geoP) {
    geoP = Promise.all([
      fetch(withGeoVersion('/geo/rios-guaiba.json')).then((r) => r.json()),
      fetch(withGeoVersion('/geo/bacia-guaiba-regiao.json')).then((r) => r.json()),
    ]).then(([rv, ol]) => ({ rivers: rv.features as RFeat[], outline: (ol.features ?? []) as GuaibaGeo['outline'] })).catch((e) => { geoP = null; throw e; });
  }
  return geoP;
}

/** Distância em km entre dois pontos [lon, lat] (aproximação plana, boa para trechos de rio) */
export const kmBetween = (a: LL, b: LL): number => Math.hypot((a[1] - b[1]) * 111.2, (a[0] - b[0]) * 111.2 * Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180));

const cache = new Map<string, Analysis>();

/**
 * Quais trechos e estações levam água até `dest`: segue o `down` de cada trecho até a foz; vale se a foz fica a menos de `reachKm` do destino
 * (o Guaíba é um lago: o Jacuí, o Sinos, o Caí e o Gravataí chegam todos na mesma região de Porto Alegre).
 */
export function analyzeDestination(geo: GuaibaGeo, destKey: string, dest: LL, stations: { slug: string; lat: number; lon: number }[], reachKm = 35): Analysis {
  const key = `${destKey}:${stations.map((s) => s.slug).sort().join(',')}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const feats = geo.rivers;
  const byId = new Map(feats.map((f) => [f.properties.id, f]));
  // Ponta de cada trecho por onde a água sai: a mais perto do trecho de baixo; sem trecho de baixo (foz), a mais perto do destino
  const minD = (c: LL[], p: LL) => c.reduce((m, q) => Math.min(m, kmBetween(q, p)), Infinity);
  const outlet = new Map<number, number>();
  for (const f of feats) {
    const c = f.geometry.coordinates;
    const dn = f.properties.down >= 0 ? byId.get(f.properties.down) : undefined;
    if (dn) outlet.set(f.properties.id, minD(dn.geometry.coordinates, c[c.length - 1]) <= minD(dn.geometry.coordinates, c[0]) ? c.length - 1 : 0);
    else outlet.set(f.properties.id, kmBetween(c[0], dest) < kmBetween(c[c.length - 1], dest) ? 0 : c.length - 1);
  }
  // Segue a água de um vértice até a foz: km percorridos e o ponto final
  const walk = (fid: number, vi: number): { km: number; end: LL } => {
    let total = 0;
    const seen = new Set<number>();
    for (;;) {
      const f = byId.get(fid)!;
      const c = f.geometry.coordinates;
      const o = outlet.get(fid)!;
      const step = o > vi ? 1 : -1;
      for (let i = vi; i !== o; i += step) total += kmBetween(c[i], c[i + step]);
      const dId = f.properties.down;
      const dn = dId >= 0 ? byId.get(dId) : undefined;
      seen.add(fid);
      if (!dn || seen.has(dId) || seen.size > 700) return { km: total, end: c[o] };
      const dc = dn.geometry.coordinates;
      let j = 0, bd = Infinity;
      for (let k = 0; k < dc.length; k++) { const d = kmBetween(dc[k], c[o]); if (d < bd) { bd = d; j = k; } }
      total += bd; fid = dId; vi = j;
    }
  };

  const upIds = new Set<number>();
  const mainIds = new Set<number>();
  for (const f of feats) {
    const c = f.geometry.coordinates;
    const r = walk(f.properties.id, Math.floor(c.length / 2));
    if (kmBetween(r.end, dest) <= reachKm) { upIds.add(f.properties.id); if (f.properties.principal === 1) mainIds.add(f.properties.id); }
  }

  const out: UpStation[] = [];
  for (const s of stations) {
    const p: LL = [s.lon, s.lat];
    let bf = -1, bi = 0, bd = Infinity;
    for (const f of feats) { const c = f.geometry.coordinates; for (let i = 0; i < c.length; i++) { const d = kmBetween(c[i], p); if (d < bd) { bd = d; bf = f.properties.id; bi = i; } } }
    if (bf < 0 || bd > 4 || !upIds.has(bf)) continue;
    const r = walk(bf, bi);
    out.push({ slug: s.slug, km: Math.round(r.km + kmBetween(r.end, dest)), snapKm: bd });
  }
  const res: Analysis = { upIds, mainIds, stations: out };
  cache.set(key, res);
  return res;
}
