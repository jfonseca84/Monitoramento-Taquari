// Textos de transparência sobre a ORIGEM da medição exibida (puro, sem React, para poder ser testado).
//
//  - "Fonte: ANA | Nível Guaíba (SGB) | Nível dos Rios": a fonte que realmente forneceu a leitura (gravada em river_levels.source_origin).
//  - Aviso discreto quando uma fonte alternativa está em uso (a prioritária falhou).
//  - Régua compartilhada: Lajeado, Estrela e Cruzeiro do Sul usam a mesma régua física (estação ANA 86879300, em Estrela). As três
//    continuam sendo localidades distintas na tela; só a origem da medição é identificada.
import type { City } from '../types';

/** As linhas de origem da medição (fonte, régua compartilhada, fonte alternativa) NÃO são exibidas no site (decisão do produto). Os dados continuam na API; mude para true só se for pedido. */
export const SHOW_SOURCE_NOTES = false;

export interface ReadingSourceNote {
  /** "Fonte: ANA" (ou null se a leitura não tem fonte identificada) */
  sourceLine: string | null;
  /** "Fonte alternativa em uso (a ANA está indisponível no momento)" ou null */
  fallbackLine: string | null;
  /** "Medição da régua de Estrela — ANA 86879300" ou null */
  sharedGaugeLine: string | null;
}

export function readingSourceNote(city: Pick<City, 'reading_source' | 'reading_fallback' | 'shared_gauge' | 'slug'> | null | undefined, primaryLabel = 'a fonte principal'): ReadingSourceNote {
  const sourceLine = city?.reading_source ? `Fonte: ${city.reading_source}` : null;
  const fallbackLine = city?.reading_source && city.reading_fallback ? `Fonte alternativa em uso: ${primaryLabel} está indisponível no momento` : null;
  const g = city?.shared_gauge;
  const sharedGaugeLine = g && g.code ? `Medição da régua de ${g.name} — ANA ${g.code}` : null;
  return { sourceLine, fallbackLine, sharedGaugeLine };
}
