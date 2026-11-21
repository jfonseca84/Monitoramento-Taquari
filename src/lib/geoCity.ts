import { City } from '../types';
import { withGeoVersion } from '../data/geoVersion';

// Descobre a cidade (estação) do usuário a partir da posição do aparelho. A conta é feita aqui no navegador:
// a posição não é enviada a nenhum servidor.

const GEO_URLS = ['/geo/bacia-taquari-antas.json', '/geo/bacia-lago-guaiba.json'].map(withGeoVersion);
// Acima desta distância até a estação mais próxima, o usuário está fora da região atendida
export const MAX_DISTANCE_KM = 60;

// REGRA: a localização do usuário NUNCA escolhe uma régua que não é cidade. Forqueta, Arroio Caraá e Alto Rolante são rios/arroios (réguas sem cotas de atenção, alerta
// ou inundação), não municípios: quem mora em Lajeado tem que ser localizado em Lajeado. Essas réguas seguem no mapa e no menu, só ficam de fora da localização.
export const NOT_A_CITY_SLUGS = new Set<string>(['forqueta', 'arroiocaraa', 'altorolante']);

type Ring = [number, number][];
interface MunFeature {
  properties: { nome: string };
  geometry: { type: string; coordinates: Ring[][] };
}

let geoPromise: Promise<MunFeature[]> | null = null;
const loadMunicipios = (): Promise<MunFeature[]> => {
  if (!geoPromise) {
    geoPromise = Promise.all(GEO_URLS.map((u) => fetch(u).then((r) => (r.ok ? r.json() : { features: [] })).catch(() => ({ features: [] })))).then(
      (list) => list.flatMap((fc: any) => (fc?.features || []) as MunFeature[])
    );
  }
  return geoPromise;
};

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

// Ponto dentro do polígono (ray casting; contorno externo)
const inRing = (lon: number, lat: number, ring: Ring): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

const haversineKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
};

const hasCoords = (c: City) => typeof c.latitude === 'number' && typeof c.longitude === 'number' && !isNaN(c.latitude) && !isNaN(c.longitude);

export interface LocatedCity {
  city: City;
  // true = o usuário está no município da estação; false = estação mais próxima
  sameMunicipality: boolean;
  distanceKm: number;
}

// Retorna a estação do município do usuário ou a mais próxima (até MAX_DISTANCE_KM); null se estiver longe de todas
export async function findCityForPosition(lat: number, lon: number, cities: City[]): Promise<LocatedCity | null> {
  const stations = cities.filter((c) => c.active !== false && hasCoords(c) && !NOT_A_CITY_SLUGS.has(String(c.slug || '')));
  if (stations.length === 0) return null;

  // 1) Em qual município o usuário está?
  let munName: string | null = null;
  try {
    const features = await loadMunicipios();
    for (const f of features) {
      const polys = f.geometry?.type === 'MultiPolygon' ? f.geometry.coordinates : f.geometry?.type === 'Polygon' ? [f.geometry.coordinates as unknown as Ring[]] : [];
      if (polys.some((p) => p[0] && inRing(lon, lat, p[0]))) {
        munName = norm(f.properties.nome);
        break;
      }
    }
  } catch {
    munName = null;
  }

  const dist = (c: City) => haversineKm(lat, lon, c.latitude, c.longitude);

  // 2) Há estação nesse município? Se houver mais de uma, a mais próxima do usuário
  if (munName) {
    const inMun = stations.filter((c) => norm(c.municipality || c.name || '') === munName);
    if (inMun.length > 0) {
      const best = inMun.reduce((a, b) => (dist(a) <= dist(b) ? a : b));
      return { city: best, sameMunicipality: true, distanceKm: dist(best) };
    }
  }

  // 3) Estação mais próxima
  const nearest = stations.reduce((a, b) => (dist(a) <= dist(b) ? a : b));
  const d = dist(nearest);
  if (d > MAX_DISTANCE_KM) return null;
  return { city: nearest, sameMunicipality: false, distanceKm: d };
}

// Posição atual do aparelho (a permissão é pedida ao usuário pelo navegador)
export const getPosition = (): Promise<GeolocationPosition> =>
  new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject({ code: 0, message: 'unsupported' });
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 });
  });
