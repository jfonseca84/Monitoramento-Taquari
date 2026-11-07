import type { City } from '../types';
import { CENTRO_ANALISES_ENABLED, type BasinKey } from '../components/homeTheme';

// Endereços amigáveis: /inicio, /contato, /historico, /sobre, /barragens, /cabeceiras e /<cidade>
// (ex.: /lajeado, /porto alegre). O estado do site continua sendo a fonte de verdade; aqui só se
// converte entre endereço e estado.

export const ROUTE_TABS = ['inicio', ...(CENTRO_ANALISES_ENABLED ? ['centro-analises'] : []), 'historico', 'prefeituras', 'defesa-civil', 'contato', 'sobre'];

// "Porto Alegre", "porto-alegre", "portoalegre" e "Pôrto%20Alegre" viram a mesma chave
export const normalizeKey = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export interface RouteState {
  tab: string;
  basin?: BasinKey;
  city?: City;
}

const segments = (pathname: string): string[] =>
  pathname
    .split('/')
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });

const findCity = (key: string, cities: City[]): City | undefined =>
  cities.find((c) => normalizeKey(c.slug) === key || normalizeKey(c.name) === key);

// null = endereço sem rota conhecida (a raiz "/" ou algo digitado errado): o site abre no padrão
export function parseRoute(pathname: string, cities: City[]): RouteState | null {
  const [first, second] = segments(pathname);
  if (!first) return null;
  const key = normalizeKey(first);

  if (key === 'inicio') return { tab: 'inicio' };
  if (key === 'barragens') return { tab: 'inicio', basin: 'barragens' };
  if (key === 'cabeceiras') return { tab: 'inicio', basin: 'cabeceiras' };
  const tab = ROUTE_TABS.find((t) => normalizeKey(t) === key);
  if (tab) {
    const city = tab === 'historico' && second ? findCity(normalizeKey(second), cities) : undefined;
    return { tab, city };
  }

  const city = findCity(key, cities);
  return city ? { tab: 'inicio', city } : null;
}

export function buildPath(tab: string, city: City | null, basin: BasinKey): string {
  if (tab === 'inicio') {
    if (basin === 'barragens') return '/barragens';
    if (basin === 'cabeceiras') return '/cabeceiras';
    return city ? `/${city.slug}` : '/inicio';
  }
  if (tab === 'historico') return city ? `/historico/${city.slug}` : '/historico';
  if (ROUTE_TABS.includes(tab)) return `/${tab}`;
  return city ? `/${city.slug}` : '/inicio';
}
