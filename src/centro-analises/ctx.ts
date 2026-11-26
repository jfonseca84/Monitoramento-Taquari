import { useEffect, useState, type DependencyList, type ReactNode } from 'react';
import type { CityLite, CoverageRow, DamsData, StationData } from './api';

export interface ViewCtx {
  city: CityLite | null;
  days: number;
  station: StationData | null | undefined;
  dams: DamsData | null | undefined;
  coverage: CoverageRow[] | null | undefined;
  bySlug: Map<string, CityLite>;
  onPickSlug: (slug: string) => void;
  /** Seletor de período (24 h, 3 dias…), para as seções que o mostram dentro do próprio cartão em telas largas */
  periodControl?: ReactNode;
  /** Rótulo da área + "Cidade selecionada" com a caixa para trocar de cidade (telas largas, no alto da coluna da esquerda) */
  cityHeader?: ReactNode;
}

// Busca assíncrona com cancelamento: `undefined` enquanto carrega, `null` se não há dado.
export function useLoad<T>(load: (() => Promise<T | null>) | null, deps: DependencyList): T | null | undefined {
  const [state, setState] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    if (!load) { setState(null); return; }
    let alive = true;
    setState(undefined);
    load().then((v) => { if (alive) setState(v); }).catch(() => { if (alive) setState(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}
