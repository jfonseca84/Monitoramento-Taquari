// Agenda da atualização automática dos visitantes (separada do React para poder ser testada).
//
// Regras:
//  - Funcionando: 1 busca a cada 60 s. O PRIMEIRO disparo é sorteado dentro do próprio intervalo (0 a 60 s),
//    então milhares de visitantes ficam espalhados uniformemente por todo o minuto, sem picos.
//  - Falhando (servidor fora do ar ou sobrecarregado): o intervalo dobra a cada falha seguida (2, 4, 5 min no máximo)
//    com sorteio de ±25%, para milhares de navegadores não voltarem juntos a um servidor que está se recuperando.
//  - Voltou para a aba / a internet voltou: atualiza com atraso sorteado de até 15 s.
export const REFRESH_MS = 60_000;
export const MAX_BACKOFF_MS = 5 * 60_000;
export const WAKE_SPREAD_MS = 15_000;

/** Atraso do primeiro disparo: uniforme em [0, 60 s). */
export function firstRefreshDelay(random: () => number = Math.random): number {
  return random() * REFRESH_MS;
}

/** Espera até a próxima busca, conforme o número de falhas seguidas (0 = última deu certo). */
export function nextRefreshDelay(failures: number, random: () => number = Math.random): number {
  if (failures <= 0) return REFRESH_MS;
  const base = Math.min(REFRESH_MS * 2 ** failures, MAX_BACKOFF_MS);
  return base + (random() - 0.5) * 0.5 * base; // ±25%
}

/** Atraso sorteado ao voltar para a aba: uniforme em [0, 15 s). */
export function wakeDelay(random: () => number = Math.random): number {
  return random() * WAKE_SPREAD_MS;
}
