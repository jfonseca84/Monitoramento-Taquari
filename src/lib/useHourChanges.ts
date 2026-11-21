import { useEffect, useState } from 'react';
import { City } from '../types';
import { fetchHourlyReadings, hourChangeSummary, HourChange, HOUR_CHANGE_CACHE } from './hourlyLevels';

/**
 * Variação REAL da última hora de cada estação da lista (a mesma regra do topo, do menu e da tabela "Nível ao longo do dia").
 * Busca as leituras das últimas 12 h (respostas já guardadas em cache pelo servidor) em lotes de 6 e guarda o resultado enquanto a leitura da estação não muda.
 */
export function useHourChanges(cities: City[]): Record<string, HourChange> {
  const [changes, setChanges] = useState<Record<string, HourChange>>({});
  const keyOf = (c: City) => `${c.id}:${c.updated_at ?? ''}:${c.current_level}`;
  const listKey = cities.map(keyOf).join('|');
  useEffect(() => {
    let alive = true;
    const publish = () => {
      const next: Record<string, HourChange> = {};
      for (const c of cities) {
        const v = HOUR_CHANGE_CACHE.get(keyOf(c));
        if (v) next[c.id] = v;
      }
      setChanges(next);
    };
    (async () => {
      publish();
      const todo = cities.filter((c) => !HOUR_CHANGE_CACHE.has(keyOf(c)));
      for (let i = 0; i < todo.length; i += 6) {
        await Promise.all(
          todo.slice(i, i + 6).map(async (c) => {
            const readings = await fetchHourlyReadings(c.id, `${c.updated_at ?? ''}|${c.current_level}`, '12h');
            if (readings && readings.length > 0) HOUR_CHANGE_CACHE.set(keyOf(c), hourChangeSummary(readings));
          })
        );
        if (!alive) return;
        publish();
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);
  return changes;
}
