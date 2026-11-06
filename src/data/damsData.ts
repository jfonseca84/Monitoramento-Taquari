// Barragens do Complexo CERAN no rio das Antas, acima de Lajeado/Estrela (montante -> jusante).
// Coordenadas aproximadas da barragem de cada usina (fonte: Wikipédia). `stationCode` é o código
// usado pela própria CERAN em suas páginas de dados hidrológicos (dados_hidrologicos_UHxx.php).
export interface DamLocation { name: string; lon: number; lat: number; stationCode: string; river: string; municipality: string }
export const DAM_LOCATIONS: DamLocation[] = [
  { name: 'Castro Alves', lon: -51.3844, lat: -29.0056, stationCode: 'UHCA', river: 'Rio das Antas', municipality: 'Nova Roma do Sul' },
  { name: 'Monte Claro', lon: -51.5222, lat: -29.0308, stationCode: 'UHMC', river: 'Rio das Antas', municipality: 'Bento Gonçalves' },
  { name: '14 de Julho', lon: -51.6750, lat: -29.0694, stationCode: 'UHQJ', river: 'Rio das Antas', municipality: 'Cotiporã' }
];

export type DamFlowStatus = 'normal' | 'elevada' | 'muito_elevada' | 'indisponivel';

// Vazão (Defluência, m³/s) de cada barragem, vinda de /api/dam-flow (leitura horária direto do
// site da CERAN, operadora das usinas). `status` usa 1.000 m³/s como referência — valor informado
// pelo usuário como o ponto em que a CERAN passa a emitir boletins públicos sobre a cheia.
export interface DamFlow {
  name: string;
  river: string;
  stationCode: string;
  vazaoM3s: number | null;
  turbinadaM3s: number | null;
  vertidaM3s: number | null;
  avgM3s: number | null;
  status: DamFlowStatus;
  recordedAt: string | null;
}

export const damFlowFmt = (v: number | null) => (typeof v === 'number' && isFinite(v) ? v.toFixed(1).replace('.', ',') : 'N/D');

// A CERAN publica leitura horária com data e hora reais.
export const damFlowDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(', ', ' ')
    : 'N/D';

export const DAM_STATUS_LABELS: Record<DamFlowStatus, string> = {
  normal: 'Normal',
  elevada: 'Elevada',
  muito_elevada: 'Muito elevada',
  indisponivel: 'N/D'
};

let damFlowMemo: { promise: Promise<DamFlow[]>; at: number } | null = null;
// A janela de reaproveitamento é MENOR que a batida de atualização (60 s): uma batida nunca cai dentro da janela e deixa de buscar
const DAM_FLOW_MEMO_MS = 20 * 1000;

// Busca /api/dam-flow com um pequeno cache em memória do lado do cliente (evita refetch repetido
// quando o mapa e o painel central pedem os mesmos dados quase ao mesmo tempo).
export function fetchDamFlow(): Promise<DamFlow[]> {
  const now = Date.now();
  if (damFlowMemo && now - damFlowMemo.at < DAM_FLOW_MEMO_MS) return damFlowMemo.promise;
  const promise = fetch('/api/dam-flow', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : []))
    .then((data) => (Array.isArray(data) ? (data as DamFlow[]) : []))
    .catch(() => []);
  damFlowMemo = { promise, at: now };
  return promise;
}

// Leitura horária salva em dam_levels (histórico "Vazão ao longo do dia"), a partir de /api/dam-history.
export interface DamHistoryRow {
  recorded_at: string;
  vazao_defluente: number | null;
  vazao_turbinada: number | null;
  vazao_vertida: number | null;
}

export function fetchDamHistory(stationCode: string): Promise<DamHistoryRow[]> {
  return fetch(`/api/dam-history?stationCode=${encodeURIComponent(stationCode)}`)
    .then((r) => (r.ok ? r.json() : []))
    .then((data) => (Array.isArray(data) ? (data as DamHistoryRow[]) : []))
    .catch(() => []);
}
