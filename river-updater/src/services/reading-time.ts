// Horário de medição CONFIRMADO x horário de consulta.
//
// A niveldosrios (Nível dos Rios) carimbava as leituras com a hora em que o servidor FEZ A CONSULTA (com segundos e milissegundos),
// não com a hora da medição (ela informa a medição em `readingAt`). Esses registros antigos continuam no banco e NÃO são alterados
// nem apagados, mas o horário deles não é o da régua: por isso não podem ser exibidos como "horário da medição".
//
// Critério: linha cuja origem é a niveldosrios E cujo horário não está em minuto cheio (segundos ou milissegundos diferentes de zero).
// As leituras novas dessa fonte usam o `readingAt` (sempre em minuto cheio) e são tratadas como confirmadas.

export function isQueryStamped(row: { source_origin?: string | null; recorded_at?: string | null } | null | undefined): boolean {
  if (!row || !row.recorded_at) return false;
  if (!/guerreiros|niveldosrios/i.test(String(row.source_origin || ''))) return false;
  const ms = new Date(row.recorded_at).getTime();
  return !isNaN(ms) && ms % 60_000 !== 0;
}
