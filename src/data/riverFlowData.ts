// Vazão real do rio (m³/s), direto da telemetria da ANA (curva-chave oficial), via /api/river-flow.
// Só existe pra cidades com o código da estação ANA cadastrado (cities.estacao_ana) — hoje só
// Lajeado. Sem o código, a cidade simplesmente não aparece na resposta (não é erro).
export interface RiverFlowReading {
  cityId: string;
  cityName: string;
  vazaoM3s: number | null;
  nivelM: number | null;
  chuvaMm: number | null;
  recordedAt: string | null;
}

export const riverFlowFmt = (v: number | null) =>
  typeof v === 'number' && isFinite(v) ? v.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) : 'N/D';

let riverFlowMemo: { promise: Promise<RiverFlowReading[]>; at: number } | null = null;
const RIVER_FLOW_MEMO_MS = 20 * 1000;

export function fetchRiverFlow(): Promise<RiverFlowReading[]> {
  const now = Date.now();
  if (riverFlowMemo && now - riverFlowMemo.at < RIVER_FLOW_MEMO_MS) return riverFlowMemo.promise;
  const promise = fetch('/api/river-flow', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : []))
    .then((data) => (Array.isArray(data) ? (data as RiverFlowReading[]) : []))
    .catch(() => []);
  riverFlowMemo = { promise, at: now };
  return promise;
}
