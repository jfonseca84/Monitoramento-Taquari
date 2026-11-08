// Portões das três fontes de nível (e da ANA para vazão, chuva e eventos de cheia).
// Os limites vêm de variáveis de ambiente OPCIONAIS; sem elas valem os padrões abaixo (não há variável nova obrigatória).
import { LoggerService } from '../logs/logger.service.js';
import { SourceGate, GateEvent } from './source-gate.js';
import { AlertService } from './alert.service.js';

const num = (name: string, d: number): number => {
  const v = process.env[name];
  return v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d;
};

/**
 * Registro estruturado em uma linha (JSON). Só estados e falhas são registrados: as consultas bem-sucedidas ficam apenas nos
 * contadores (aparecem no /health), para não encher o log. Nunca entram URL, cabeçalhos, chaves nem o corpo da resposta.
 */
export function logGateEvent(e: GateEvent): void {
  if (e.event === 'request' && e.result === 'ok') return;
  // Alertas por e-mail (com deduplicação): circuito aberto = fonte indisponível/bloqueada; circuito fechado = recuperou
  if (e.event === 'circuit_open') {
    const motivo = e.status === 401 || e.status === 403 ? `acesso negado/bloqueio (HTTP ${e.status})` : e.status === 429 ? 'limite de requisições (HTTP 429)' : e.status && e.status >= 500 ? `erro do servidor da fonte (HTTP ${e.status})` : e.result === 'timeout' ? 'tempo esgotado (timeout)' : `falha (${e.result}${e.status ? ` HTTP ${e.status}` : ''})`;
    AlertService.down(`fonte:${e.source}`, `Fonte ${e.source} indisponível`, `Motivo: ${motivo}. Falhas seguidas: ${e.consecutiveFailures}. Nova tentativa em ${Math.round((e.backoffMs || 0) / 1000)} s. O site continua mostrando a última leitura válida de cada estação.`, Date.now(), { afterMs: num('ALERT_SOURCE_PERSIST_MIN', 10) * 60_000 });
  } else if (e.event === 'circuit_closed') {
    AlertService.up(`fonte:${e.source}`, `Fonte ${e.source} voltou a responder`);
  }
  const line = JSON.stringify({
    fonte: e.source,
    evento: e.event,
    estacao: e.station,
    resultado: e.result,
    http: e.status,
    ms: e.durationMs,
    esperaMs: e.backoffMs,
    falhasSeguidas: e.consecutiveFailures
  });
  if (e.event === 'circuit_closed') LoggerService.info('FONTE', line);
  else LoggerService.warn('FONTE', line);
}

// ANA: lenta (7 a 27 s observados) e com limite de requisições (HTTP 429). Poucas consultas ao mesmo tempo e tempo maior.
export const anaGate = new SourceGate({
  id: 'ana',
  maxConcurrent: num('ANA_MAX_CONCURRENT', 3),
  timeoutMs: num('ANA_TIMEOUT_MS', 25_000),
  failThreshold: num('ANA_FAIL_THRESHOLD', 3),
  backoffBaseMs: num('ANA_BACKOFF_BASE_MS', 30_000),
  backoffMaxMs: num('ANA_BACKOFF_MAX_MS', 15 * 60_000),
  onEvent: logGateEvent
});

export const guaibaGate = new SourceGate({
  id: 'nivelguaiba',
  maxConcurrent: num('GUAIBA_MAX_CONCURRENT', 4),
  timeoutMs: num('GUAIBA_TIMEOUT_MS', 10_000),
  failThreshold: num('GUAIBA_FAIL_THRESHOLD', 3),
  backoffBaseMs: num('GUAIBA_BACKOFF_BASE_MS', 30_000),
  backoffMaxMs: num('GUAIBA_BACKOFF_MAX_MS', 10 * 60_000),
  onEvent: logGateEvent
});

export const riosGate = new SourceGate({
  id: 'niveldosrios',
  maxConcurrent: num('RIOS_MAX_CONCURRENT', 2),
  timeoutMs: num('RIOS_TIMEOUT_MS', 10_000),
  failThreshold: num('RIOS_FAIL_THRESHOLD', 3),
  backoffBaseMs: num('RIOS_BACKOFF_BASE_MS', 30_000),
  backoffMaxMs: num('RIOS_BACKOFF_MAX_MS', 10 * 60_000),
  onEvent: logGateEvent
});

export const allGates = [anaGate, guaibaGate, riosGate];

/** Para o /health */
export function gatesSnapshot() {
  return allGates.map((g) => g.snapshot());
}

/** Endereço da ANA. Só os testes trocam (ANA_BASE_URL) para apontar para uma fonte falsa local; em produção vale o endereço oficial. */
export const ANA_BASE_URL = (process.env.ANA_BASE_URL || 'https://telemetriaws1.ana.gov.br').replace(/\/$/, '');
