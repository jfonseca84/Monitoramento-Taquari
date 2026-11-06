// Época dos dados em cache do servidor. Muda SEMPRE que algum cache público ganha conteúdo novo (telemetria, vazão, barragens, chuva,
// previsão, modelos, eventos de cheia). O navegador pergunta só por ela (GET /api/epoch) e busca/redesenha as telas apenas quando muda.
// Módulo separado para que qualquer serviço possa avisar a mudança sem depender dos outros (sem importação circular).
const bootId = Date.now().toString(36);
let counter = 0;

export function getDataEpoch(): string {
  return `${bootId}.${counter}`;
}

export function bumpDataEpoch(): void {
  counter++;
}
