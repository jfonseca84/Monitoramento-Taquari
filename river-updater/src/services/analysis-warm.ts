import { CacheService } from './cache.service.js';
import { startAnalysisRefresher } from './analysis-cache.js';
import { LoggerService } from '../logs/logger.service.js';

/**
 * Aquecimento do cache.
 *  - Página inicial: o histórico de nível de todas as cidades fica SEMPRE pronto (renovado pelo servidor quando chega leitura nova).
 *  - Centro de Análises: NÃO é pré-carregado. Com o site parado (rio normal, ninguém olhando) ele não consulta o banco. A primeira
 *    pessoa que abre uma tela gera a consulta; daí em diante todos usam a mesma cópia, que o servidor mantém renovada enquanto ela for
 *    usada (e esfria depois de 30 min sem uso, ver analysis-cache.ts).
 * Nada aqui altera coleta ou banco; só lê o que já está guardado.
 */
export function startAnalysisWarmup(delayMs = 15_000): void {
  startAnalysisRefresher(); // renova só o que o Centro está usando agora; parado, não faz nada
  startCityCacheWarmer(delayMs);
}

/**
 * Página inicial: mantém o histórico de nível de todas as cidades sempre pronto. Quando chega leitura nova (a "época dos dados" muda),
 * o servidor renova esses históricos sozinho, no máximo a cada 5 min, em vez de esperar o primeiro visitante pedir.
 */
function startCityCacheWarmer(firstDelayMs: number): void {
  const EVERY_MS = 5 * 60 * 1000;
  let lastEpoch = '';
  let lastRun = 0;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    const epoch = CacheService.getEpoch();
    if (epoch === lastEpoch && Date.now() - lastRun < 15 * 60 * 1000) return; // nada novo e ainda dentro do teto
    if (Date.now() - lastRun < EVERY_MS) return;
    busy = true;
    try {
      const telemetry = await CacheService.getTelemetryData();
      const ids: string[] = (telemetry.cities || []).filter((c: any) => c?.id).map((c: any) => c.id);
      lastEpoch = epoch;
      lastRun = Date.now();
      await CacheService.warmCityCaches(ids);
    } catch (err: any) {
      LoggerService.warn('AnalysisWarm', `histórico das cidades: ${err?.message || err}`);
    } finally {
      busy = false;
    }
  };
  const first = setTimeout(() => { void tick(); }, firstDelayMs);
  first.unref?.();
  const timer = setInterval(() => { void tick(); }, 30_000);
  timer.unref?.();
}
