import { useEffect, useState } from 'react';

// Município exato de um ponto (latitude/longitude), pelos polígonos dos municípios que já fazem parte do site
// (public/geo/bacia-guaiba-regiao.json). Tudo no próprio navegador: a localização da pessoa não é enviada a nenhum serviço externo.

type Ring = number[][];
interface Muni { nome: string; polys: Ring[][]; bbox: [number, number, number, number] } // bbox: minLon, minLat, maxLon, maxLat

let cache: Promise<Muni[]> | null = null;

const carregar = (): Promise<Muni[]> => {
  if (!cache) {
    cache = fetch('/geo/bacia-guaiba-regiao.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('geo'))))
      .then((j) => (j.features as any[])
        .filter((f) => !f.properties?.isBasinOutline && f.properties?.nome && f.geometry)
        .map((f): Muni => {
          const polys: Ring[][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
          let minLon = 180, minLat = 90, maxLon = -180, maxLat = -90;
          polys.forEach((p) => p[0].forEach(([x, y]) => { if (x < minLon) minLon = x; if (x > maxLon) maxLon = x; if (y < minLat) minLat = y; if (y > maxLat) maxLat = y; }));
          return { nome: f.properties.nome as string, polys, bbox: [minLon, minLat, maxLon, maxLat] };
        }))
      .catch((e) => { cache = null; throw e; });
  }
  return cache;
};

const dentro = (x: number, y: number, ring: Ring): boolean => {
  let in_ = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) in_ = !in_;
  }
  return in_;
};

/** Nome do município que contém o ponto, ou null se o ponto está fora dos municípios mapeados. */
export const municipioDoPonto = async (lat: number, lon: number): Promise<string | null> => {
  const lista = await carregar();
  for (const m of lista) {
    const [a, b, c, d] = m.bbox;
    if (lon < a || lon > c || lat < b || lat > d) continue;
    for (const poly of m.polys) {
      if (!dentro(lon, lat, poly[0])) continue;
      if (poly.slice(1).some((h) => dentro(lon, lat, h))) continue; // dentro de um buraco do polígono
      return m.nome;
    }
  }
  return null;
};

/** Município de cada pedido (por id). `undefined` = ainda calculando; `null` = sem GPS ou fora dos municípios mapeados. */
export const useMunicipios = (rows: { id: string; latitude: number | null; longitude: number | null }[]): Map<string, string | null> => {
  const [mapa, setMapa] = useState<Map<string, string | null>>(new Map());
  const chave = rows.map((r) => `${r.id}:${r.latitude}:${r.longitude}`).join('|');
  useEffect(() => {
    let off = false;
    (async () => {
      const novo = new Map<string, string | null>();
      for (const r of rows) {
        if (r.latitude === null || r.longitude === null) { novo.set(r.id, null); continue; }
        try { novo.set(r.id, await municipioDoPonto(r.latitude, r.longitude)); } catch { novo.set(r.id, null); }
      }
      if (!off) setMapa(novo);
    })();
    return () => { off = true; };
  }, [chave]);
  return mapa;
};

/** Nomes de todos os municípios que existem nos polígonos do site (ordenados), para escolher ao cadastrar um município no SOS municipal. */
export const listarNomesMunicipios = async (): Promise<string[]> => {
  const lista = await carregar();
  return lista.map((m) => m.nome).sort((a, b) => a.localeCompare(b, 'pt-BR'));
};
