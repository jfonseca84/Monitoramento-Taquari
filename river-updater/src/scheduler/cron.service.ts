import { PushService } from '../services/push.service.js';
import cron, { ScheduledTask } from 'node-cron';
import { LoggerService } from '../logs/logger.service.js';
import { RiverCollector } from '../collectors/river.collector.js';
import { WeatherCollector } from '../collectors/weather.collector.js';
import { WeatherModelsCollector } from '../collectors/weather-models.collector.js';
import { WeatherCacheService } from '../services/weather-cache.service.js';
import { HealthService } from '../services/health.service.js';
import { CacheService } from '../services/cache.service.js';
import { NewsCollector } from '../collectors/news.collector.js';
import { SupabaseService } from '../services/supabase.service.js';
import { DamCollector } from '../collectors/dam.collector.js';
import { FlowCollector } from '../collectors/flow.collector.js';
import { RainGridService, isRainGridEnabled } from '../services/rain-grid.service.js';
import { RainRadarService, isRainRadarEnabled } from '../services/rain-radar.service.js';

const WEATHER_CRON_EXPRESSION = '*/15 * * * *';
// Modelos globais (ECMWF/ICON/GFS) atualizam a cada 6-12h: de hora em hora basta
const MODELS_CRON_EXPRESSION = '20 * * * *';
const DAM_CRON_EXPRESSION = '*/30 * * * *';
// A ANA publica leitura nova a cada 15 min. Continua a cada 15 min, mas nos minutos 2, 17, 32 e 47: o ciclo de nível (*/5) cai nos minutos
// 0, 15, 30 e 45 e, juntos, os dois estouravam o tempo da ANA ao mesmo tempo (a abertura do disjuntor coincidia com esses minutos).
const FLOW_CRON_EXPRESSION = '2-59/15 * * * *';

// Partida do worker (cada deploy reinicia): as coletas saem em sequência, não todas no mesmo segundo. Tempos contados a partir do fim do ciclo
// inicial de nível. A grade de chuva e o radar mantêm a primeira coleta original (~30 s, não alterada): a grade (Open-Meteo, 11 requisições)
// termina antes do clima, e os modelos (Open-Meteo) saem depois do clima. A vazão (ANA) só depois de a ANA já ter sido consultada.
export const BOOT_DELAYS_MS = {
  dam: 40_000,
  weather: 60_000,
  models: 120_000,
  flow: 150_000
} as const;
// Chuva na bacia (desligadas por padrão): previsão em grade a cada 3 h; radar a cada 10 min
const RAIN_GRID_CRON_EXPRESSION = '10 */3 * * *';
const RAIN_RADAR_CRON_EXPRESSION = '*/10 * * * *';

export class CronService {
  private static PREFIX = 'CronService';
  private static cronTask: ScheduledTask | null = null;
  private static weatherCronTask: ScheduledTask | null = null;
  private static damCronTask: ScheduledTask | null = null;
  private static rainGridCronTask: ScheduledTask | null = null;
  private static rainRadarCronTask: ScheduledTask | null = null;
  private static rainTimers: ReturnType<typeof setTimeout>[] = [];
  private static flowCronTask: ScheduledTask | null = null;
  private static bootTimers: ReturnType<typeof setTimeout>[] = [];
  private static isExecuting = false;
  private static isWeatherExecuting = false;
  private static isModelsExecuting = false;
  private static modelsCronTask: ScheduledTask | null = null;
  private static isDamExecuting = false;
  private static isFlowExecuting = false;

  public static getCronExpression(): string {
    return process.env.CRON_INTERVAL || '*/5 * * * *';
  }

  public static isTaskRunning(): boolean {
    return this.isExecuting;
  }

  /**
   * Executa um ciclo completo de coleta com proteção de concorrência (mutex)
   */
  public static async runOnce(isManual: boolean = false): Promise<{
    success: boolean;
    durationMs: number;
    updatedCount: number;
    skippedCount: number;
    citiesUpdatedCount: number;
    errorsCount: number;
    errors: string[];
    status: 'sucesso' | 'warning' | 'erro' | 'locked';
  }> {
    if (this.isExecuting) {
      const msg = 'BLOQUEIO DE CONCORRÊNCIA: Uma coleta anterior ainda está em andamento. Nova execução ignorada.';
      LoggerService.warn(this.PREFIX, msg);
      HealthService.setLocked(true);
      return {
        success: false,
        durationMs: 0,
        updatedCount: 0,
        skippedCount: 0,
        citiesUpdatedCount: 0,
        errorsCount: 1,
        errors: [msg],
        status: 'locked'
      };
    }

    this.isExecuting = true;
    HealthService.markExecutionStart();

    const triggerType = isManual ? '[MODO MANUAL]' : '[SCHEDULER]';
    LoggerService.info('SYNC', 'Buscando dados hidrológicos');

    try {
      const result = await RiverCollector.executeCollection();

      if (result.success) {
        LoggerService.info('SYNC', 'Dados salvos no Supabase com sucesso');
        HealthService.markExecutionSuccess(result.durationMs);

        // Executar verificação programada de fontes de notícias ativas
        try {
          await NewsCollector.checkAndCollectNews();
        } catch (newsErr: any) {
          LoggerService.warn('SYNC', `Aviso na coleta de notícias: ${newsErr?.message || newsErr}`);
        }

        // Leituras e gráficos históricos em cache ficariam até 5-10 min atrás da coleta: descarta agora
        CacheService.invalidateReadings();
      } else {
        LoggerService.error('ERROR', `Falha na sincronização: ${result.errors.join('; ')}`);
        HealthService.markExecutionFailure(result.errors.join('; '), result.durationMs);
      }

      // Renovação do cache em memória depois de QUALQUER ciclo concluído (também com erro em alguma estação): as estações que responderam
      // já tiveram nível e/ou horário da consulta gravados, e o site precisa vê-los. Se nada mudou, o cache mantém o mesmo conteúdo (e a época).
      try {
        await CacheService.refreshTelemetryCache();
      } catch (cacheErr: any) {
        LoggerService.warn('SYNC', `Erro ao renovar cache pós-coleta: ${cacheErr?.message || cacheErr}`);
      }

      // Avisos no celular: confere mudança de situação do rio e chuva forte (nunca derruba o ciclo; sem as chaves VAPID não faz nada)
      PushService.checkAndNotify().catch(() => undefined);

      this.isExecuting = false;
      return result;
    } catch (err: any) {
      this.isExecuting = false;
      const errMsg = err.message || 'Erro desconhecido na execução do coletor';
      LoggerService.error('ERROR', `Falha na sincronização: ${errMsg}`);
      HealthService.markExecutionFailure(errMsg, 0);
      return {
        success: false,
        durationMs: 0,
        updatedCount: 0,
        skippedCount: 0,
        citiesUpdatedCount: 0,
        errorsCount: 1,
        errors: [errMsg],
        status: 'erro'
      };
    }
  }

  /**
   * Executa um ciclo de coleta de dados meteorológicos (chuva, umidade do solo, previsão).
   * Roda em intervalo próprio, mais espaçado que a coleta de nível dos rios.
   */
  public static async runWeatherOnce(): Promise<void> {
    if (this.isWeatherExecuting) {
      LoggerService.warn(this.PREFIX, 'Coleta de clima anterior ainda em andamento. Ciclo ignorado.');
      return;
    }

    this.isWeatherExecuting = true;
    LoggerService.info('WEATHER', 'Buscando dados meteorológicos (chuva, umidade do solo, previsão)');

    try {
      const cities = await WeatherCollector.loadCities();
      const result = await WeatherCollector.executeCollection(cities);

      if (result.errorsCount > 0) {
        LoggerService.warn('WEATHER', `Coleta concluída com avisos: ${result.errors.join('; ')}`);
      }
      LoggerService.info(
        'WEATHER',
        `Clima atualizado para ${result.citiesProcessed}/${cities.length} cidades, ${result.forecastsInserted} pontos de previsão (${result.durationMs}ms)`
      );

      // O site lê a previsão deste cache em memória, não do Supabase
      try {
        await WeatherCacheService.refresh(cities);
      } catch (cacheErr: any) {
        LoggerService.warn('WEATHER', `Cache do clima não renovado: ${cacheErr?.message || cacheErr}`);
      }
    } catch (err: any) {
      LoggerService.error('WEATHER', `Falha na coleta meteorológica: ${err.message || err}`);
    } finally {
      this.isWeatherExecuting = false;
    }
  }

  /**
   * Previsão de chuva por modelo (europeu, alemão, americano). Opt-in: só roda com WEATHER_MODELS_ENABLED=true
   * (depois de aplicar a migração 030). Independente do coletor de clima: falha aqui não afeta o site.
   */
  public static async runModelsOnce(): Promise<void> {
    if (process.env.WEATHER_MODELS_ENABLED !== 'true') return;
    if (this.isModelsExecuting) {
      LoggerService.warn(this.PREFIX, 'Coleta de modelos anterior ainda em andamento. Ciclo ignorado.');
      return;
    }
    this.isModelsExecuting = true;
    try {
      const cities = await WeatherCollector.loadCities();
      await WeatherModelsCollector.executeCollection(cities);
    } catch (err: any) {
      LoggerService.error('MODELOS', `Falha na coleta de modelos: ${err?.message || err}`);
    } finally {
      this.isModelsExecuting = false;
    }
  }

  public static startModelsScheduler(): void {
    if (process.env.WEATHER_MODELS_ENABLED !== 'true') {
      LoggerService.info('MODELOS', 'Coleta de modelos desativada (defina WEATHER_MODELS_ENABLED=true para ativar)');
      return;
    }
    LoggerService.info('MODELOS', `Agendador de modelos iniciado com intervalo: ${MODELS_CRON_EXPRESSION}`);
    this.modelsCronTask = cron.schedule(MODELS_CRON_EXPRESSION, async () => {
      await this.runModelsOnce();
    });
  }

  public static startWeatherScheduler(): void {
    LoggerService.info('WEATHER', `Agendador de clima iniciado com intervalo: ${WEATHER_CRON_EXPRESSION}`);
    this.weatherCronTask = cron.schedule(WEATHER_CRON_EXPRESSION, async () => {
      await this.runWeatherOnce();
    });
  }

  /**
   * Coleta as leituras horárias das barragens do rio das Antas (site da CERAN) e grava em
   * dam_levels, para o histórico "Vazão ao longo do dia" de cada barragem.
   */
  public static async runDamOnce(): Promise<void> {
    if (this.isDamExecuting) {
      LoggerService.warn(this.PREFIX, 'Coleta de barragens anterior ainda em andamento. Ciclo ignorado.');
      return;
    }
    this.isDamExecuting = true;
    LoggerService.info('DAM', 'Buscando dados hidrológicos das barragens (CERAN)');
    try {
      const result = await DamCollector.executeCollection();
      if (result.errors.length > 0) {
        LoggerService.warn('DAM', `Coleta concluída com avisos: ${result.errors.join('; ')}`);
      }
      LoggerService.info('DAM', `Barragens: ${result.rowsUpserted} leituras gravadas`);
    } catch (err: any) {
      LoggerService.error('DAM', `Falha na coleta de barragens: ${err?.message || err}`);
    } finally {
      this.isDamExecuting = false;
    }
  }

  public static startDamScheduler(): void {
    LoggerService.info('DAM', `Agendador de barragens iniciado com intervalo: ${DAM_CRON_EXPRESSION}`);
    this.damCronTask = cron.schedule(DAM_CRON_EXPRESSION, async () => {
      await this.runDamOnce();
    });
  }

  /** Grade de previsão de chuva (aba "Chuva na bacia"). Só com RAIN_GRID_ENABLED=true; a primeira coleta sai ~30 s depois de ligar. */
  public static startRainGridScheduler(): void {
    if (!isRainGridEnabled()) {
      LoggerService.info('CHUVA-GRADE', 'Coleta da grade de chuva desativada (defina RAIN_GRID_ENABLED=true para ativar)');
      return;
    }
    LoggerService.info('CHUVA-GRADE', `Agendador da grade de chuva iniciado com intervalo: ${RAIN_GRID_CRON_EXPRESSION}`);
    const g: any = RainGridService.getStats();
    LoggerService.info('CHUVA-GRADE', `Fontes: Open-Meteo (principal) ${g.failover.primaryEnabled ? 'ligada' : 'DESLIGADA'}; ECMWF (alternativa) ${g.failover.alternateEnabled ? 'ligada' : 'desligada'}`);
    if (g.warning) LoggerService.warn('CHUVA-GRADE', g.warning);
    this.rainTimers.push(setTimeout(() => { void RainGridService.refresh(); }, 30_000));
    this.rainGridCronTask = cron.schedule(RAIN_GRID_CRON_EXPRESSION, () => { void RainGridService.refresh(); });
  }

  /** Radar de chuva (aba "Chuva na bacia"). Só com RAIN_RADAR_ENABLED=true; a primeira coleta sai ~30 s depois de ligar. */
  public static startRainRadarScheduler(): void {
    if (!isRainRadarEnabled()) {
      LoggerService.info('CHUVA-RADAR', 'Coleta do radar de chuva desativada (defina RAIN_RADAR_ENABLED=true para ativar)');
      return;
    }
    LoggerService.info('CHUVA-RADAR', `Agendador do radar de chuva iniciado com intervalo: ${RAIN_RADAR_CRON_EXPRESSION}`);
    const r: any = RainRadarService.getStats();
    LoggerService.info('CHUVA-RADAR', `Fontes: RainViewer (principal) ${r.failover.primaryEnabled ? 'ligado' : 'DESLIGADO'}; MERGE/INPE, estimativa por satélite (alternativa) ${r.failover.alternateEnabled ? 'ligada' : 'desligada'}`);
    if (r.warning) LoggerService.warn('CHUVA-RADAR', r.warning);
    this.rainTimers.push(setTimeout(() => { void RainRadarService.refresh(); }, 30_000));
    this.rainRadarCronTask = cron.schedule(RAIN_RADAR_CRON_EXPRESSION, () => { void RainRadarService.refresh(); });
  }

  /** Encerra os agendadores da chuva (e a 1ª coleta, se ainda não saiu). Chamado no desligamento do worker. */
  public static stopRainSchedulers(): void {
    for (const t of this.rainTimers) clearTimeout(t);
    this.rainTimers = [];
    if (this.rainGridCronTask) { this.rainGridCronTask.stop(); this.rainGridCronTask = null; LoggerService.info('CHUVA-GRADE', 'Agendador da grade de chuva interrompido.'); }
    if (this.rainRadarCronTask) { this.rainRadarCronTask.stop(); this.rainRadarCronTask = null; LoggerService.info('CHUVA-RADAR', 'Agendador do radar de chuva interrompido.'); }
  }

  /**
   * Coletas da partida, escalonadas (uma de cada vez): clima → barragens → modelos → vazão. Cada uma já tem a sua trava contra execução
   * simultânea. Falha em uma não impede as seguintes. A grade de chuva usa o próprio atraso (startRainGridScheduler).
   */
  public static scheduleBootCollections(delays: { weather: number; dam: number; models: number; flow: number } = BOOT_DELAYS_MS): void {
    const jobs: Array<[string, number, () => Promise<void>]> = [
      ['clima', delays.weather, () => this.runWeatherOnce()],
      ['barragens', delays.dam, () => this.runDamOnce()],
      ['modelos', delays.models, () => this.runModelsOnce()],
      ['vazão', delays.flow, () => this.runFlowOnce()]
    ];
    for (const [name, delay, run] of jobs) {
      this.bootTimers.push(setTimeout(() => {
        run().catch((err: any) => LoggerService.warn('WORKER', `Falha na coleta inicial de ${name}: ${err?.message || err}`));
      }, delay));
    }
    LoggerService.info('WORKER', `Coletas da partida escalonadas: ${jobs.map(([n, d]) => `${n} +${Math.round(d / 1000)}s`).join(', ')}`);
  }

  public static stopBootTimers(): void {
    for (const t of this.bootTimers) clearTimeout(t);
    this.bootTimers = [];
  }

  public static stopDamScheduler(): void {
    if (this.damCronTask) {
      this.damCronTask.stop();
      LoggerService.info('DAM', 'Agendador de barragens interrompido.');
    }
  }

  /**
   * Coleta a vazão real do rio (ANA) pras cidades com estacao_ana cadastrada e grava em
   * river_flow_readings — histórico permanente, independente do cache de exibição.
   */
  public static async runFlowOnce(): Promise<void> {
    if (this.isFlowExecuting) {
      LoggerService.warn(this.PREFIX, 'Coleta de vazão anterior ainda em andamento. Ciclo ignorado.');
      return;
    }
    this.isFlowExecuting = true;
    LoggerService.info('FLOW', 'Buscando vazão real dos rios (ANA)');
    try {
      const result = await FlowCollector.executeCollection();
      if (result.errors.length > 0) {
        LoggerService.warn('FLOW', `Coleta concluída com avisos: ${result.errors.join('; ')}`);
      }
      LoggerService.info('FLOW', `Vazão: ${result.rowsUpserted} leituras gravadas`);
    } catch (err: any) {
      LoggerService.error('FLOW', `Falha na coleta de vazão: ${err?.message || err}`);
    } finally {
      this.isFlowExecuting = false;
    }
  }

  public static startFlowScheduler(): void {
    LoggerService.info('FLOW', `Agendador de vazão iniciado com intervalo: ${FLOW_CRON_EXPRESSION}`);
    this.flowCronTask = cron.schedule(FLOW_CRON_EXPRESSION, async () => {
      await this.runFlowOnce();
    });
  }

  public static stopFlowScheduler(): void {
    if (this.flowCronTask) {
      this.flowCronTask.stop();
      LoggerService.info('FLOW', 'Agendador de vazão interrompido.');
    }
  }

  public static stopWeatherScheduler(): void {
    if (this.weatherCronTask) {
      this.weatherCronTask.stop();
      LoggerService.info('WEATHER', 'Agendador de clima interrompido.');
    }
  }

  /**
   * Inicializa o agendador interno node-cron (padrão: a cada 5 minutos)
   */
  public static startScheduler(): void {
    const cronExpr = this.getCronExpression();

    if (!cron.validate(cronExpr)) {
      LoggerService.error('ERROR', `Expressão cron inválida no CRON_INTERVAL: "${cronExpr}". Usando padrão "*/5 * * * *"`);
    }

    const validExpression = cron.validate(cronExpr) ? cronExpr : '*/5 * * * *';

    LoggerService.info('SCHEDULER', `Agendador iniciado com intervalo: ${validExpression}`);

    this.cronTask = cron.schedule(validExpression, async () => {
      await this.runOnce(false);
      this.updateNextExecutionTime();
    });

    this.updateNextExecutionTime();
  }

  public static stopScheduler(): void {
    if (this.cronTask) {
      this.cronTask.stop();
      LoggerService.info('SCHEDULER', 'Agendador cron interrompido.');
    }
  }

  private static updateNextExecutionTime(): void {
    const nextRun = new Date(Date.now() + 5 * 60 * 1000);
    HealthService.setNextRunAt(nextRun);
    LoggerService.info(
      'SCHEDULER',
      'Próxima sincronização em 5 minutos'
    );
  }
}
