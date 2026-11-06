import React from 'react';
import type { City } from '../types';
import { readingSourceNote, SHOW_SOURCE_NOTES } from '../lib/readingSource';

interface ReadingSourceNoteProps {
  city: Pick<City, 'slug' | 'reading_source' | 'reading_fallback' | 'shared_gauge'> | null | undefined;
  /** Mostra também "Fonte: ANA" (use onde a fonte ainda não aparece de outra forma) */
  showSource?: boolean;
  className?: string;
}

/**
 * Origem da medição, de forma discreta e igual em todas as telas: régua compartilhada (Lajeado, Estrela e Cruzeiro do Sul usam a mesma
 * régua física, ANA 86879300, em Estrela) e aviso de fonte alternativa em uso. Não renderiza nada quando não há o que informar.
 */
export const ReadingSourceNote: React.FC<ReadingSourceNoteProps> = ({ city, showSource = false, className = '' }) => {
  if (!SHOW_SOURCE_NOTES) return null;
  const n = readingSourceNote(city as any);
  const lines = [showSource ? n.sourceLine : null, n.sharedGaugeLine, n.fallbackLine].filter((l): l is string => !!l);
  if (lines.length === 0) return null;
  return (
    <div className={className} data-testid="reading-source-note">
      {lines.map((l) => (
        <div key={l}>{l}</div>
      ))}
    </div>
  );
};
