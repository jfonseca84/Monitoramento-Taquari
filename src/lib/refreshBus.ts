// "Batida" de atualização compartilhada pelas telas.
//
// O App já busca a telemetria 1 vez por minuto (com sorteio e recuo por falha, ver refreshSchedule.ts) e só quando a aba está visível. A cada
// busca bem-sucedida ele chama emitRefresh(). As telas que carregam dados próprios (chuva das cabeceiras, barragens, vazão, eventos de cheia,
// previsão, histórico) assinam a batida com useRefreshTick() e refazem a busca dela: os intervalos, o sorteio e a regra de só atualizar com a
// aba visível continuam sendo os do App, e as consultas seguem pelas rotas do servidor (nenhum acesso direto ao banco).
// As funções de busca de cada tela já guardam a resposta por 60 s, então uma batida não vira consulta repetida.
import { useSyncExternalStore } from 'react';

let tick = 0;
const listeners = new Set<() => void>();

/** Chamada pelo App depois de uma atualização bem-sucedida da telemetria */
export function emitRefresh(): void {
  tick++;
  listeners.forEach((l) => l());
}

export function currentRefreshTick(): number {
  return tick;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Número da batida atual. Com `every` > 1, só muda a cada `every` batidas (para dados que mudam devagar). Use o valor como dependência
 * de useEffect: o efeito roda de novo a cada mudança.
 */
export function useRefreshTick(every = 1): number {
  const t = useSyncExternalStore(subscribe, currentRefreshTick, () => 0);
  return Math.floor(t / Math.max(1, every));
}
