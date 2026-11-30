import { City } from '../types';

// Situação de risco de um pedido de ajuda, pela estação de rio mais próxima da pessoa.
// Regra (referência, não previsão): VERMELHO = o rio já está na cota de inundação, ou está subindo e chega nela em até
// LIMITE_H horas, ou está em alerta e subindo. VERDE = há tempo (rio abaixo da cota e descendo, estável ou longe dela).
// Não usa a altitude da casa da pessoa (não temos a altitude do zero das réguas): olha o rio no trecho.

export const LIMITE_H = 12;

export interface Risco {
  nivel: 'critico' | 'seguro' | 'sem_dado';
  titulo: string; // "PONTO CRÍTICO" | "COM TEMPO" | "SEM DADOS"
  detalhe: string;
  estacao?: City;
  distKm?: number;
  etaH?: number | null;
}

const km = (a: [number, number], b: [number, number]): number => {
  const r = Math.PI / 180;
  const dLat = (b[0] - a[0]) * r;
  const dLon = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const m2 = (v: number) => v.toFixed(2).replace('.', ',');
const fmtH = (h: number) => (h < 1 ? 'menos de 1 h' : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} dias`);

export const estacaoMaisProxima = (cities: City[], lat: number | null, lon: number | null, slug: string | null): { c: City; d: number | null } | null => {
  const comNivel = cities.filter((c) => fin(c.current_level));
  if (lat !== null && lon !== null) {
    let best: { c: City; d: number } | null = null;
    for (const c of comNivel) {
      if (!fin(c.latitude) || !fin(c.longitude)) continue;
      const d = km([lat, lon], [c.latitude, c.longitude]);
      if (!best || d < best.d) best = { c, d };
    }
    if (best) return best;
  }
  const bySlug = comNivel.find((c) => c.slug === slug);
  return bySlug ? { c: bySlug, d: null } : null;
};

export const avaliarRisco = (cities: City[], lat: number | null, lon: number | null, slug: string | null): Risco => {
  const near = estacaoMaisProxima(cities, lat, lon, slug);
  if (!near) return { nivel: 'sem_dado', titulo: 'SEM DADOS', detalhe: 'Sem estação de rio com leitura para comparar.' };
  const { c, d } = near;
  const lvl = c.current_level as number;
  const flood = fin(c.flood_level) ? c.flood_level : null;
  const rate = fin(c.rate_of_change) ? c.rate_of_change : null;
  const subindo = c.trend === 'subindo' && rate !== null && rate > 0;
  const onde = `Régua de ${c.name}${d !== null ? ` (a ${d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1).replace('.', ',')} km`})` : ''}`;
  const base = { estacao: c, distKm: d ?? undefined };

  if (flood !== null && (lvl >= flood || c.status_level === 'inundacao')) {
    return { ...base, nivel: 'critico', titulo: 'PONTO CRÍTICO', detalhe: `${onde}: rio já na cota de inundação (${m2(lvl)} m de ${m2(flood)} m).`, etaH: 0 };
  }
  const etaH = flood !== null && subindo ? (flood - lvl) / (rate as number) : null;
  if (etaH !== null && etaH <= LIMITE_H) {
    return { ...base, nivel: 'critico', titulo: 'PONTO CRÍTICO', detalhe: `${onde}: subindo, chega à cota de inundação em cerca de ${fmtH(etaH)}.`, etaH };
  }
  if (c.status_level === 'alerta' && subindo) {
    return { ...base, nivel: 'critico', titulo: 'PONTO CRÍTICO', detalhe: `${onde}: em alerta e subindo (${m2(lvl)} m).`, etaH };
  }
  const falta = flood !== null ? ` Faltam ${m2(flood - lvl)} m para a cota.` : '';
  const mov = etaH !== null ? `subindo, chega à cota em cerca de ${fmtH(etaH)}` : c.trend === 'descendo' ? 'descendo' : subindo ? 'subindo' : 'estável';
  return { ...base, nivel: 'seguro', titulo: 'COM TEMPO', detalhe: `${onde}: ${mov}.${falta}`, etaH };
};
