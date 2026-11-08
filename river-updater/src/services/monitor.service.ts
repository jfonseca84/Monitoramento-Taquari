import { LoggerService } from '../logs/logger.service.js';
import { HealthService, STATION_STALE_MINUTES } from './health.service.js';
import { AlertService } from './alert.service.js';
import { RainGridService, isRainGridEnabled } from './rain-grid.service.js';
import { RainRadarService, isRainRadarEnabled } from './rain-radar.service.js';
import { allGates } from './source-gates.js';

/**
 * Vigia interno do worker (a cada 5 min): transforma condições persistentes em alertas com deduplicação (AlertService).
 *  - ciclo de coleta do worker parado;
 *  - muitas estações sem leitura nova;
 *  - previsão/radar de chuva desatualizados ou indisponíveis (só se ligados).
 * A entrada e a saída do modo alternativo e as falhas de cada fonte (401/403/429/5xx/timeout) são avisadas na origem (rain-*.service.ts e source-gates.ts).
 * A queda do próprio worker é detectada por fora: .github/workflows/monitor-site.yml.
 */
const PREFIX = 'MONITOR';
const EVERY_MS = 5 * 60_000;
const FIRST_AFTER_MS = 3 * 60_000;
const CYCLE_STALE_MIN = 30;
/** Uma queda de estações só é anunciada se persistir por este tempo (ALERT_STATION_PERSIST_MIN); oscilações curtas não geram e-mail */
const stationPersistMs = (): number => (Number(process.env.ALERT_STATION_PERSIST_MIN) > 0 ? Number(process.env.ALERT_STATION_PERSIST_MIN) : 20) * 60_000;

/** Fonte (portão) a que pertence a origem da leitura da estação: 'telemetria.ana.gov.br' → ana, 'nivelguaiba.com.br' → nivelguaiba, etc. */
export function gateIdFromOrigin(origin: string): string | null {
  const o = (origin || '').toLowerCase();
  if (o.includes('ana.gov')) return 'ana';
  if (o.includes('nivelguaiba')) return 'nivelguaiba';
  if (o.includes('niveldosrios')) return 'niveldosrios';
  return null;
}

/** A fonte desta leitura já tem incidente (alerta anunciado ou disjuntor aberto/em teste)? Então a estação atrasada é consequência, não novo problema. */
export function sourceHasIncident(origin: string): boolean {
  const id = gateIdFromOrigin(origin);
  if (!id) return false;
  if (AlertService.isOpen(`fonte:${id}`)) return true;
  const g = allGates.find((x) => x.id === id);
  return !!g && g.snapshot().state !== 'closed';
}

let timer: ReturnType<typeof setInterval> | null = null;
let first: ReturnType<typeof setTimeout> | null = null;
const bootedAt = Date.now();

export class MonitorService {
  static check(now: number = Date.now()): void {
    // 1. ciclo de coleta (cron */5): sem sucesso há mais de 30 min depois de 15 min no ar
    const h = HealthService.getHealth();
    const last = h.lastSuccessAt ? new Date(h.lastSuccessAt).getTime() : null;
    const ageMin = last ? (now - last) / 60000 : (now - bootedAt) / 60000;
    if (now - bootedAt > 15 * 60_000 && ageMin > CYCLE_STALE_MIN) {
      AlertService.down('worker:ciclo', 'Coleta do worker sem sucesso', `Última coleta bem-sucedida: ${h.lastSuccessAt || 'nenhuma desde a partida'} (há ${Math.round(ageMin)} min). Status: ${h.status}.`, now);
    } else if (last && ageMin <= CYCLE_STALE_MIN) {
      AlertService.up('worker:ciclo', 'Coleta do worker voltou ao normal', `Última coleta bem-sucedida há ${Math.round(ageMin)} min.`, now);
    }

    // 2. estações sem leitura nova
    const st = HealthService.getStations();
    if (st.length > 0) {
      const stale = st.filter((s) => s.ageMinutes > STATION_STALE_MINUTES);
      // Atrasos explicados por uma fonte com incidente (ANA fora, por exemplo) pertencem a ESSE incidente: não geram um segundo alerta
      const own = stale.filter((s) => !sourceHasIncident(s.source));
      if (own.length >= Math.max(5, Math.ceil(st.length * 0.4))) {
        AlertService.down('dados:estacoes', 'Estações sem leitura nova', `${own.length} de ${st.length} estações sem leitura nova há mais de ${STATION_STALE_MINUTES} min (sem incidente de fonte aberto): ${own.slice(0, 12).map((s) => `${s.slug} (${s.ageMinutes} min, ${s.source})`).join('; ')}${own.length > 12 ? '…' : ''}`, now, { afterMs: stationPersistMs() });
      } else if (stale.length < Math.ceil(st.length * 0.2)) {
        AlertService.up('dados:estacoes', 'Estações voltaram a atualizar', `${stale.length} de ${st.length} ainda atrasadas.`, now);
      } else {
        AlertService.clearPending('dados:estacoes'); // a condição passou antes da persistência: a contagem recomeça se voltar
      }
    }

    // 3. chuva na bacia (só se ligada): sem dado válido ou desatualizada
    if (isRainGridEnabled()) {
      const b = RainGridService.getBody(now);
      if (b.status !== 200 || b.body.stale) AlertService.down('chuva:previsao:dados', 'Previsão de chuva indisponível ou desatualizada', b.status !== 200 ? `A rota respondeu ${b.status} (${b.body?.reason}).` : `Fonte: ${b.body.source}; atualizada em ${b.body.updatedAt}.`, now);
      else AlertService.up('chuva:previsao:dados', 'Previsão de chuva voltou a atualizar', `Fonte: ${b.body.source}.`, now);
    }
    if (isRainRadarEnabled()) {
      const b = RainRadarService.getList(now);
      if (b.status !== 200 || b.body.stale) AlertService.down('chuva:radar:dados', 'Chuva observada indisponível ou desatualizada', b.status !== 200 ? `A rota respondeu ${b.status} (${b.body?.reason}).` : `Fonte: ${b.body.source}; atualizada em ${b.body.updatedAt}.`, now);
      else AlertService.up('chuva:radar:dados', 'Chuva observada voltou a atualizar', `Fonte: ${b.body.source}.`, now);
    }
    void AlertService.flushBacklog(now);
  }

  static start(): void {
    if (timer) return;
    const a = AlertService.getStats();
    LoggerService.info(PREFIX, `Vigia ativo (a cada 5 min). E-mail de alerta: ${a.enabled ? 'configurado' : `NÃO configurado (faltam: ${a.missing.join(', ')}); os alertas ficam só no log e em /health`}`);
    first = setTimeout(() => { try { this.check(); } catch (e: any) { LoggerService.warn(PREFIX, `Falha no vigia: ${e?.message || e}`); } }, FIRST_AFTER_MS);
    timer = setInterval(() => { try { this.check(); } catch (e: any) { LoggerService.warn(PREFIX, `Falha no vigia: ${e?.message || e}`); } }, EVERY_MS);
    timer.unref?.();
  }

  static stop(): void {
    if (first) { clearTimeout(first); first = null; }
    if (timer) { clearInterval(timer); timer = null; }
  }
}
