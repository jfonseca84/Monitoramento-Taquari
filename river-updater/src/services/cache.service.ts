import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';
import { DAM_STATIONS, fetchCeranDamRows, parseCeranDate } from '../collectors/dam.collector.js';
import { TAQUARI_HEADWATER_CODES, fetchAnaRainWindow, OFFICIAL_CATALOG_CITIES } from '../collectors/river.collector.js';
import { fetchAnaFlowWindow } from '../collectors/flow.collector.js';
import { BoundedCache, SingleFlight, approxBytes, envMs, allCacheStats, logKeptLastGood } from './cache-kit.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export interface TelemetryPayload {
  cities: any[];
  news: any[];
  alerts: any[];
  sponsors: any[];
  cachedAt: string;
  expiresAt: string;
}

// A API pública não deve expor o domínio real de onde raspamos cada leitura (nivelguaiba.com.br,
// niveldosrios.guerreirosdohumaita.com.br) — isso equivale a publicar o "como replicar" da nossa
// coleta. Troca pelo nome da fonte oficial por trás do dado, sem mudar o que fica salvo no banco
// (a lógica de PREFERRED_SOURCE em river.collector.ts continua usando o valor real, internamente).
const SOURCE_LABELS: Record<string, string> = {
  'nivelguaiba.com.br': 'SGB/CPRM',
  'niveldosrios.guerreirosdohumaita.com.br': 'Rede de Sensores Automáticos',
  'telemetria.ana.gov.br': 'ANA',
  'ana.gov.br': 'ANA',
  'ceran.com.br': 'CERAN'
};
function publicSourceLabel(origin: string | null | undefined): string | null {
  if (!origin) return origin ?? null;
  for (const [domain, label] of Object.entries(SOURCE_LABELS)) {
    if (origin.includes(domain)) return label;
  }
  return 'Fonte oficial';
}

// Entrada de cache. `version` liga o dado à "versão das leituras" (última leitura gravada em river_levels):
// enquanto não chega leitura nova, o dado continua válido para todos, sem nova consulta ao banco.
type Entry<T> = { data: T; cachedAt: number; bytes: number; version?: string; retryAt?: number };
interface LoadOpts<T> {
  /** Validade (ms) quando o dado NÃO depende da versão das leituras. */
  ttlMs: number;
  /** Dado derivado das leituras de nível: vale até chegar leitura nova (com teto de segurança). */
  versioned?: boolean;
  /** Se falhar sem nenhum dado anterior, devolve isto (guardado por pouco tempo) em vez de erro. */
  fallback?: T;
  /** Rótulo para o registro de falhas. */
  label?: string;
  /**
   * Só quando NÃO há dado anterior e há `fallback`: espera a carga por no máximo este tempo (ms). Passado o prazo, responde o
   * fallback na hora e a carga segue em segundo plano preenchendo o cache. Evita que fonte externa lenta/fora do ar prenda os visitantes.
   */
  coldWaitMs?: number;
}

const SNAPSHOT_DIR = process.env.CACHE_SNAPSHOT_DIR || path.join(os.tmpdir(), 'taquari-cache');

export class CacheService {
  private static PREFIX = 'CacheService';
  private static telemetryCache: TelemetryPayload | null = null;
  private static telemetryCacheTime = 0;
  // Impressão do CONTEÚDO da última telemetria (sem as horas de renovação): se não mudou, o objeto é mantido
  private static telemetryContentKey = '';
  private static TTL_MS = envMs('TELEMETRY_TTL_MS', 5 * 60 * 1000); // 5 minutos de validade do cache no backend

  // Acessos simultâneos à mesma chave compartilham UMA consulta (single-flight)
  private static flight = new SingleFlight();
  // Versão das leituras: recorded_at da leitura mais recente de river_levels
  private static dataVersion = 'init';
  private static SAFETY_MAX_AGE_MS = envMs('CACHE_SAFETY_MAX_AGE_MS', 15 * 60 * 1000); // teto p/ dado versionado
  private static RETRY_AFTER_FAIL_MS = envMs('CACHE_RETRY_AFTER_FAIL_MS', 15_000);
  private static VERSION_POLL_MS = envMs('VERSION_POLL_MS', 30_000);
  private static versionTimer: NodeJS.Timeout | null = null;

  // Todos os caches abaixo têm teto de entradas e de memória (descarta o menos usado primeiro)
  private static historyCache = new BoundedCache<Entry<any[]>>('history', 400, 48);
  private static seriesCache = new BoundedCache<Entry<any[]>>('series', 400, 64);
  private static readingsCache = new BoundedCache<Entry<any>>('readings', 150, 64);
  private static floodEventsCache = new BoundedCache<Entry<any[]>>('flood-events', 100, 8);
  private static damFlowCache = new BoundedCache<Entry<any[]>>('dam-flow', 2, 1);
  private static damHistoryCache = new BoundedCache<Entry<any[]>>('dam-history', 50, 4);
  private static weatherHistoryCache = new BoundedCache<Entry<any[]>>('weather-history', 100, 8);
  private static weatherSeriesCache = new BoundedCache<Entry<any[]>>('weather-series', 200, 24);
  private static riverFlowCache = new BoundedCache<Entry<any[]>>('river-flow', 2, 1);
  private static riverFlowHistoryCache = new BoundedCache<Entry<any[]>>('river-flow-history', 50, 4);
  private static configCache = new BoundedCache<Entry<any>>('site-config', 2, 2);

  // ------------------------------------------------------------------------------------------
  // Núcleo: leitura com cache. Regras:
  //  - dado válido (mesma versão e dentro do prazo): devolve na hora, sem consultar nada;
  //  - só o prazo passou (mesma versão): devolve o dado atual e renova em segundo plano;
  //  - versão nova ou sem dado: UMA consulta compartilhada; quem chegou junto espera por ela;
  //  - falha ao renovar: mantém e devolve o último dado válido (nunca troca por vazio).
  // ------------------------------------------------------------------------------------------
  private static async cachedLoad<T>(
    store: BoundedCache<Entry<T>>,
    key: string,
    o: LoadOpts<T>,
    load: (prev?: T) => Promise<T>
  ): Promise<T> {
    const now = Date.now();
    const entry = store.get(key);
    if (entry) {
      if (entry.retryAt && now < entry.retryAt) return entry.data;
      const sameVersion = !o.versioned || entry.version === this.dataVersion;
      const maxAge = o.versioned ? this.SAFETY_MAX_AGE_MS : o.ttlMs;
      if (sameVersion && now - entry.cachedAt < maxAge) return entry.data;
      if (sameVersion) {
        // Só o tempo passou: ninguém espera, o dado atual segue sendo servido enquanto renova
        void this.refreshEntry(store, key, o, load, entry).catch(() => undefined);
        return entry.data;
      }
    }
    if (!entry && o.coldWaitMs && o.fallback !== undefined) {
      const job = this.refreshEntry(store, key, o, load, entry);
      job.catch(() => undefined);
      const quick = await Promise.race([job.then((data) => ({ data })), new Promise<null>((r) => setTimeout(() => r(null), o.coldWaitMs))]);
      if (quick) return quick.data;
      LoggerService.warn(this.PREFIX, `${o.label || store.name}: fonte lenta no primeiro pedido (>${o.coldWaitMs} ms); respondendo vazio por ora e carregando em segundo plano`);
      return o.fallback;
    }
    return this.refreshEntry(store, key, o, load, entry);
  }

  /** O dado já está em cache (de verdade)? Usado para não deixar a Cloudflare guardar uma resposta provisória. */
  public static hasCached(kind: 'riverFlow' | 'damFlow'): boolean {
    const store = kind === 'riverFlow' ? this.riverFlowCache : this.damFlowCache;
    const e = store.get('all');
    return !!e && !(e.bytes === 0 && e.retryAt); // entrada provisória (fallback após falha) não conta
  }

  private static refreshEntry<T>(
    store: BoundedCache<Entry<T>>,
    key: string,
    o: LoadOpts<T>,
    load: (prev?: T) => Promise<T>,
    prev?: Entry<T>
  ): Promise<T> {
    return this.flight.run(`${store.name}:${key}`, async () => {
      const version = o.versioned ? this.dataVersion : undefined;
      try {
        const data = await load(prev?.data);
        const bytes = approxBytes(data);
        store.set(key, { data, cachedAt: Date.now(), bytes, version }, bytes);
        return data;
      } catch (err: any) {
        const retryAt = Date.now() + this.RETRY_AFTER_FAIL_MS;
        if (prev) {
          logKeptLastGood(this.PREFIX, `${o.label || store.name} ${key}`, err);
          store.set(key, { ...prev, retryAt }, prev.bytes);
          return prev.data;
        }
        if (o.fallback !== undefined) {
          LoggerService.warn(this.PREFIX, `${o.label || store.name} ${key} | falha sem dado anterior | ${err?.message || err}`);
          store.set(key, { data: o.fallback, cachedAt: Date.now(), bytes: 0, retryAt }, 0);
          return o.fallback;
        }
        throw err;
      }
    });
  }

  // ---- Cópia em disco do último dado válido (melhor esforço): o site volta a responder mesmo se o
  // servidor reiniciar enquanto o banco estiver fora do ar.
  private static writeSnapshot(name: string, value: unknown): void {
    try {
      fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
      const file = path.join(SNAPSHOT_DIR, `${name}.json`);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFile(tmp, JSON.stringify(value), (err) => {
        if (err) return;
        fs.rename(tmp, file, () => undefined);
      });
    } catch {
      /* sem disco gravável: segue só com a memória */
    }
  }

  private static readSnapshot<T>(name: string): T | null {
    try {
      return JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, `${name}.json`), 'utf8')) as T;
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Telemetria (cidades + níveis atuais + notícias + alertas + patrocinadores)
  // ------------------------------------------------------------------------------------------

  /**
   * Retorna os dados consolidados do cache em memória. Passado o prazo, o dado atual continua sendo
   * servido enquanto a renovação acontece em segundo plano (ninguém espera pelo banco).
   */
  public static async getTelemetryData(): Promise<TelemetryPayload> {
    this.ensureVersionWatcher();
    if (this.telemetryCache) {
      if (Date.now() - this.telemetryCacheTime >= this.TTL_MS) {
        this.refreshTelemetryCache().catch(() => undefined);
      }
      return this.telemetryCache;
    }
    return this.refreshTelemetryCache();
  }

  /**
   * Força a renovação do cache buscando dados no Supabase e combinando os registros mais recentes.
   * Chamado automaticamente após cada ciclo do worker. Chamadas simultâneas compartilham a mesma consulta.
   */
  public static refreshTelemetryCache(): Promise<TelemetryPayload> {
    return this.flight.run('telemetry', () => this.doRefreshTelemetry());
  }

  private static async doRefreshTelemetry(): Promise<TelemetryPayload> {
    LoggerService.info(this.PREFIX, 'Atualizando cache em memória de dados hidrológicos...');
    try {
      const client = SupabaseService.getClient();

      // Executa consultas otimizadas ao Supabase em paralelo
      const [citiesRes, levelsRes, newsRes, alertsRes, sponsorsRes] = await Promise.all([
        client.from('cities').select('*').order('ordem', { ascending: true }),
        client.from('river_levels').select('*').order('recorded_at', { ascending: false }).limit(300),
        client.from('news').select('*').order('created_at', { ascending: false }),
        client.from('alerts').select('*').eq('active', true).order('created_at', { ascending: false }),
        client.from('sponsors').select('*').order('display_order', { ascending: true })
      ]);

      // Cidades e níveis são essenciais: com erro, mantém o último dado válido (nunca troca por vazio)
      const critical = citiesRes.error || levelsRes.error;
      if (critical) throw new Error(critical.message);

      const prev = this.telemetryCache;
      const dbCities = citiesRes.data || [];
      const levels = levelsRes.data || [];
      // Notícias, alertas e patrocinadores: se só eles falharem, reaproveita os anteriores
      const news = newsRes.error ? (prev?.news ?? []) : newsRes.data || [];
      const alerts = alertsRes.error ? (prev?.alerts ?? []) : alertsRes.data || [];
      const sponsors = sponsorsRes.error ? (prev?.sponsors ?? []) : sponsorsRes.data || [];

      // Mapeia medições mais recentes por cidade
      const latestMap = new Map<string, any>();
      for (const row of levels) {
        if (row.city_id && !latestMap.has(String(row.city_id))) {
          latestMap.set(String(row.city_id), row);
        }
      }

      // Cidade sem leitura entre as 300 mais recentes (estação parada há horas): busca a ÚLTIMA leitura dela, para mostrar o horário
      // REAL da medição e não o do último processamento (cities.updated_at é renovado a cada ciclo da coleta, mesmo sem leitura nova).
      const lastReadingOf = new Map<string, any>();
      const missing = dbCities.filter((c: any) => !latestMap.has(String(c.id))).slice(0, 12);
      if (missing.length > 0) {
        const found = await Promise.all(missing.map((c: any) =>
          client.from('river_levels').select('city_id, level, recorded_at, trend, rate_of_change').eq('city_id', c.id).order('recorded_at', { ascending: false }).limit(1)
            .then((r: any) => (r.error ? null : r.data?.[0] ?? null), () => null)
        ));
        for (const row of found) if (row?.city_id) lastReadingOf.set(String(row.city_id), row);
      }

      // Mescla cidades com as últimas leituras de nível
      const citiesMerged = dbCities.map((city: any) => {
        const latest = latestMap.get(String(city.id)) ?? lastReadingOf.get(String(city.id));
        return {
          ...city,
          current_level: latest?.level ?? city.current_level ?? 0,
          rate_of_change: latest?.rate_of_change ?? city.rate_of_change ?? 0,
          trend: latest?.trend ?? city.trend ?? 'estavel',
          last_updated: latest?.recorded_at || city.updated_at || city.last_updated,
          source_origin: publicSourceLabel(city.source_origin),
          estacao_ana: undefined // código interno da ANA: não expor na API pública
        };
      });

      const now = Date.now();

      // Nada mudou desde a última renovação: mantém o MESMO objeto. Assim o ETag, o corpo e a versão já
      // comprimida continuam iguais, e os navegadores que perguntam recebem 304 (sem corpo) em vez de um
      // corpo novo idêntico. "cachedAt" passa a ser a hora em que o conteúdo mudou pela última vez.
      const contentKey = JSON.stringify([citiesMerged, news, alerts, sponsors]);
      if (this.telemetryCache && contentKey === this.telemetryContentKey) {
        this.telemetryCacheTime = now;
        this.dataVersion = this.fingerprint(levels);
        LoggerService.info(this.PREFIX, 'Cache de telemetria conferido: sem mudança, resposta mantida.');
        return this.telemetryCache;
      }
      this.telemetryContentKey = contentKey;

      const cachedAt = new Date(now).toISOString();
      const expiresAt = new Date(now + this.TTL_MS).toISOString();

      this.telemetryCache = {
        cities: citiesMerged,
        news,
        alerts,
        sponsors,
        cachedAt,
        expiresAt
      };
      this.telemetryCacheTime = now;

      // A versão das leituras muda só quando chega leitura nova; os caches derivados (gráficos,
      // histórico) deixam de valer nesse momento e só nele. Antes eram descartados a cada ciclo.
      this.dataVersion = this.fingerprint(levels);
      this.writeSnapshot('telemetry', this.telemetryCache);

      LoggerService.info(this.PREFIX, `Cache de telemetria renovado com sucesso (${citiesMerged.length} cidades, ${news.length} notícias, ${alerts.length} alertas).`);
      return this.telemetryCache;
    } catch (err: any) {
      LoggerService.error(this.PREFIX, `Erro ao renovar cache: ${err?.message || err}`);
      // Próxima tentativa só depois de um intervalo, para não martelar um banco indisponível
      this.telemetryCacheTime = Date.now() - this.TTL_MS + this.RETRY_AFTER_FAIL_MS;
      if (this.telemetryCache) return this.telemetryCache; // Fallback para o cache anterior
      const snap = this.readSnapshot<TelemetryPayload>('telemetry');
      if (snap && Array.isArray(snap.cities)) {
        LoggerService.warn(this.PREFIX, 'Banco indisponível: servindo a cópia em disco do último dado válido.');
        this.telemetryCache = snap;
        return snap;
      }
      throw err;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Versão das leituras
  // ------------------------------------------------------------------------------------------

  /** Liga a verificação periódica (1 consulta leve a cada VERSION_POLL_MS). Não bloqueia o encerramento. */
  private static ensureVersionWatcher(): void {
    if (this.versionTimer || this.VERSION_POLL_MS <= 0) return;
    this.versionTimer = setInterval(() => {
      this.syncVersion().catch(() => undefined);
    }, this.VERSION_POLL_MS);
    this.versionTimer.unref?.();
  }

  /**
   * Confere se chegou leitura nova (uma consulta só, que pede apenas a data da última). Se chegou,
   * renova a telemetria e a versão; os gráficos e históricos passam a ser recarregados no próximo acesso.
   * Serve também para várias instâncias do servidor perceberem dado novo sem depender do ciclo de coleta.
   */
  public static syncVersion(): Promise<boolean> {
    return this.flight.run('version', async () => {
      const { data, error } = await SupabaseService.getClient()
        .from('river_levels')
        .select('id, recorded_at, level')
        .order('recorded_at', { ascending: false })
        .limit(this.FINGERPRINT_ROWS);
      if (error) throw new Error(error.message);
      if (this.fingerprint(data || []) === this.dataVersion) return false;
      await this.refreshTelemetryCache();
      return true;
    });
  }

  // Quantas leituras recentes entram na impressão digital (as mesmas que a telemetria já busca)
  private static FINGERPRINT_ROWS = 300;

  /**
   * Impressão digital das leituras mais recentes de river_levels. Muda quando entra leitura nova, inclusive uma
   * ATRASADA (com data mais antiga que a última leitura de outra estação), quando uma leitura é corrigida (nível
   * diferente) ou removida. Antes a versão era só a data da última leitura global, e uma leitura atrasada de uma
   * estação não era notada enquanto outra não avançasse. Linhas da fronteira (mesma data da última da lista) ficam
   * de fora, porque a ordem entre empates pode variar de uma consulta para outra.
   */
  private static fingerprint(rows: any[]): string {
    if (!rows || rows.length === 0) return 'none';
    let list = rows;
    if (rows.length >= this.FINGERPRINT_ROWS) {
      const boundary = String(rows[rows.length - 1].recorded_at);
      list = rows.filter((r) => String(r.recorded_at) > boundary);
    }
    const parts = list.map((r) => `${r.id}|${r.recorded_at}|${r.level}`).sort();
    return `${crypto.createHash('sha1').update(parts.join('\n')).digest('hex').slice(0, 16)}:${parts.length}`;
  }

  // ------------------------------------------------------------------------------------------
  // Gráficos e leituras de nível
  // ------------------------------------------------------------------------------------------

  /**
   * Busca histórico de nível de rio para uma cidade com cache em memória por cityId + timeframe.
   * Vale até chegar leitura nova.
   */
  public static getCityHistory(cityId: string, timeframe: string): Promise<any[]> {
    const key = `${cityId}_${timeframe}`;
    return this.cachedLoad(this.historyCache, key, { ttlMs: 0, versioned: true, fallback: [], label: 'Histórico' }, () =>
      this.loadCityHistory(cityId, timeframe)
    );
  }

  private static async loadCityHistory(cityId: string, timeframe: string): Promise<any[]> {
    const now = Date.now();
    const client = SupabaseService.getClient();
    let limit = 100;
    if (timeframe === '24h') limit = 48;
    else if (timeframe === '7d') limit = 200;
    else if (timeframe === '30d') limit = 500;
    else limit = 1000;

    // Leituras mais RECENTES da janela pedida (ordem decrescente + limit), devolvidas em ordem cronológica
    const windowMs: Record<string, number> = { '6h': 6, '12h': 12, '24h': 24, '7d': 168, '30d': 720 };
    let query = client.from('river_levels').select('*').eq('city_id', cityId);
    if (windowMs[timeframe]) {
      query = query.gte('recorded_at', new Date(now - windowMs[timeframe] * 60 * 60 * 1000).toISOString());
    }
    const { data, error } = await query.order('recorded_at', { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);

    return (data || [])
      .slice()
      .reverse()
      .map((row: any) => ({ ...row, source_origin: publicSourceLabel(row.source_origin), station_id: undefined }));
  }

  private static SERIES_WINDOWS: Record<string, { hours: number | null; limit: number }> = {
    '6h': { hours: 6, limit: 120 },
    '12h': { hours: 12, limit: 250 },
    '24h': { hours: 24, limit: 500 },
    '7d': { hours: 168, limit: 1500 },
    '30d': { hours: 720, limit: 3000 },
    all: { hours: null, limit: 5000 }
  };

  /**
   * Todos os ids existem na lista de cidades que já está em cache? Serve para recusar (404) pedidos com id inventado
   * ANTES de qualquer consulta ao banco. Id desconhecido com a lista velha (>60 s): renova a lista uma vez
   * (compartilhada) para não recusar uma cidade criada agora há pouco. Sem lista disponível (servidor recém-iniciado ou
   * banco fora e sem cópia): deixa passar, como era antes.
   */
  public static async areKnownCityIds(ids: string[]): Promise<boolean> {
    const idsOf = (cities: any[] | undefined) => new Set((cities || []).map((c: any) => String(c.id)));
    let set: Set<string> | null = this.telemetryCache ? idsOf(this.telemetryCache.cities) : null;

    if (!set) {
      // Servidor recém-iniciado. 1) cópia em disco da última telemetria válida (instantânea, não usa o banco);
      // 2) senão, espera a primeira telemetria por até 1,5 s; 3) senão (banco fora e sem cópia), deixa passar e não
      // volta a esperar por 30 s, para não atrasar nem duplicar a espera do pedido quando o banco está indisponível.
      const snap = this.readSnapshot<TelemetryPayload>('telemetry');
      if (snap && Array.isArray(snap.cities) && snap.cities.length > 0) {
        set = idsOf(snap.cities);
        this.getTelemetryData().catch(() => undefined); // renova em segundo plano
      } else if (Date.now() < this.cityGateBypassUntil) {
        return true;
      } else {
        await Promise.race([this.getTelemetryData().catch(() => undefined), new Promise((r) => setTimeout(r, 1500))]);
        if (!this.telemetryCache) {
          this.cityGateBypassUntil = Date.now() + 30_000;
          return true;
        }
        set = idsOf(this.telemetryCache.cities);
      }
    }
    if (ids.every((id) => set!.has(id))) return true;

    // Id desconhecido com a lista velha (>60 s): renova uma vez (compartilhada), para não recusar uma cidade criada agora
    if (this.telemetryCache && Date.now() - this.telemetryCacheTime > 60_000) {
      try { await this.refreshTelemetryCache(); } catch { /* segue com a lista atual */ }
      set = idsOf(this.telemetryCache?.cities);
    }
    return ids.every((id) => set!.has(id));
  }
  private static cityGateBypassUntil = 0;

  /** Códigos das barragens conhecidas (lista fixa do coletor, sem consultar o banco) */
  public static isKnownDamStation(code: string): boolean {
    return DAM_STATIONS.some((s) => s.ceranCode === code);
  }

  // Consultas de leituras por intervalo de datas que NÃO estavam em cache: no máximo RL_READINGS_CONCURRENT (padrão 3) ao mesmo tempo e RL_READINGS_MISSES_PER_MIN por
  // minuto no total (padrão 120). Pedidos já em cache não contam. Acima disso: erro "BUSY" (o servidor responde 503).
  private static readingsLoads = 0;
  private static readingsMissWindow = { start: 0, n: 0 };
  private static async guardedReadingsLoad<T>(run: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const max = Number(process.env.RL_READINGS_MISSES_PER_MIN) > 0 ? Number(process.env.RL_READINGS_MISSES_PER_MIN) : 120;
    if (now - this.readingsMissWindow.start > 60_000) this.readingsMissWindow = { start: now, n: 0 };
    const maxConc = Number(process.env.RL_READINGS_CONCURRENT) > 0 ? Number(process.env.RL_READINGS_CONCURRENT) : 3;
    if (this.readingsLoads >= maxConc || ++this.readingsMissWindow.n > max) {
      const e: any = new Error('Consulta de histórico ocupada. Tente novamente em instantes.');
      e.code = 'BUSY';
      throw e;
    }
    this.readingsLoads++;
    try { return await run(); } finally { this.readingsLoads--; }
  }

  public static isValidSeriesTimeframe(tf: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.SERIES_WINDOWS, tf);
  }

  /**
   * Leituras de nível (recorded_at, level) de uma cidade para o gráfico, da mais antiga para a mais
   * recente, com os mesmos limites que o site usava ao consultar o banco. Vale até chegar leitura nova.
   */
  public static getCitySeries(cityId: string, timeframe: string): Promise<any[]> {
    const key = `${cityId}_${timeframe}`;
    return this.cachedLoad(this.seriesCache, key, { ttlMs: 0, versioned: true, label: 'Série do gráfico' }, async () => {
      const win = this.SERIES_WINDOWS[timeframe];
      const client = SupabaseService.getClient();
      const query = (limit: number, since?: string) => {
        let q = client.from('river_levels').select('recorded_at, level').eq('city_id', cityId);
        if (since) q = q.gte('recorded_at', since);
        return q.order('recorded_at', { ascending: false }).limit(limit);
      };
      const since = win.hours ? new Date(Date.now() - win.hours * 60 * 60 * 1000).toISOString() : undefined;
      let { data, error } = await query(win.limit, since);
      if (error) throw new Error(error.message);
      // Sem leituras na janela (estação parada): devolve as mais recentes existentes
      if ((!data || data.length === 0) && since) {
        const fb = await query(100);
        if (fb.error) throw new Error(fb.error.message);
        data = fb.data;
      }
      return (data || []).slice().reverse();
    });
  }

  private static READINGS_MAX_ROWS = 10000;
  private static READINGS_MAX_DAYS = 90;

  /**
   * Leituras brutas de uma cidade entre duas datas (dia inteiro no horário de Brasília), da mais recente
   * para a mais antiga, para a aba Histórico. Lê em páginas de 1000 linhas (sem o limite do /api/history).
   * from/to: "AAAA-MM-DD". Períodos que incluem as últimas horas valem até chegar leitura nova; períodos
   * totalmente passados não mudam mais e ficam guardados por bem mais tempo.
   */
  public static async getCityReadings(cityId: string, from: string, to: string): Promise<any> {
    const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
    if (!isDay(from) || !isDay(to)) throw new Error('from e to devem estar no formato AAAA-MM-DD');
    const fromMs = new Date(`${from}T00:00:00-03:00`).getTime();
    const toMs = new Date(`${to}T23:59:59.999-03:00`).getTime();
    if (isNaN(fromMs) || isNaN(toMs)) throw new Error('Data inválida');
    if (fromMs > toMs) throw new Error('A data inicial é maior que a final');
    if (toMs - fromMs > this.READINGS_MAX_DAYS * 24 * 60 * 60 * 1000) {
      throw new Error(`O período máximo é de ${this.READINGS_MAX_DAYS} dias`);
    }

    const key = `${cityId}_${from}_${to}`;
    const settled = toMs < Date.now() - 3 * 60 * 60 * 1000;
    return this.cachedLoad(
      this.readingsCache,
      key,
      { ttlMs: settled ? 60 * 60 * 1000 : 0, versioned: !settled, label: 'Leituras' },
      () => this.guardedReadingsLoad(() => this.loadCityReadings(cityId, from, to, fromMs, toMs))
    );
  }

  private static async loadCityReadings(cityId: string, from: string, to: string, fromMs: number, toMs: number): Promise<any> {
    const client = SupabaseService.getClient();
    const PAGE = 1000;
    const rows: any[] = [];
    let truncated = false;
    for (let offset = 0; ; offset += PAGE) {
      if (rows.length >= this.READINGS_MAX_ROWS) { truncated = true; break; }
      const { data, error } = await client
        .from('river_levels')
        .select('recorded_at, level, trend, rate_of_change, station:stations(name)')
        .eq('city_id', cityId)
        .gte('recorded_at', new Date(fromMs).toISOString())
        .lte('recorded_at', new Date(toMs).toISOString())
        .order('recorded_at', { ascending: false })
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(error.message);
      if (!data || data.length === 0) break;
      rows.push(...data);
      if (data.length < PAGE) break;
    }

    return {
      from,
      to,
      truncated,
      rows: rows.map((r: any) => ({
        recorded_at: r.recorded_at,
        level: Number(r.level),
        trend: r.trend,
        rate_of_change: r.rate_of_change,
        station: r.station?.name ?? null
      }))
    };
  }

  // ------------------------------------------------------------------------------------------
  // Eventos de cheia
  // ------------------------------------------------------------------------------------------
  private static FLOOD_EVENTS_TTL_MS = 15 * 60 * 1000; // 15 minutos
  private static FLOOD_EVENTS_MAX_ROWS = 20000;
  // Gap entre duas leituras acima da cota que ainda conta como a MESMA cheia (o rio não teve tempo
  // de descer abaixo da cota entre elas, mesmo sem uma leitura registrada nesse intervalo exato).
  private static FLOOD_EVENT_GAP_MS = 40 * 60 * 1000; // 40 minutos
  // No máximo essa quantidade de chamadas à ANA (chuva + vazão, somando todos os eventos da cidade) em
  // andamento ao mesmo tempo, pra não competir com o resto do worker (níveis, clima) pela mesma API.
  private static FLOOD_ANA_CONCURRENCY = 3;

  /**
   * Detecta automaticamente os eventos de cheia de uma cidade a partir do próprio histórico salvo
   * em river_levels: sempre que o nível ultrapassa a cota de inundação da cidade, abre um evento;
   * quando volta a ficar abaixo da cota, fecha (Fim). Se subir de novo depois, conta como outra cheia.
   * Não inventa duração/chuva/vazão — só início, pico e fim, que são dados reais medidos.
   * Várias requisições simultâneas compartilham UMA execução; se a renovação falhar, o último resultado
   * válido continua sendo servido.
   */
  public static getFloodEvents(cityId: string): Promise<any[]> {
    return this.cachedLoad(this.floodEventsCache, cityId, { ttlMs: this.FLOOD_EVENTS_TTL_MS, label: 'Eventos de cheia' }, () =>
      this.loadFloodEvents(cityId)
    );
  }

  private static async loadFloodEvents(cityId: string): Promise<any[]> {
    const client = SupabaseService.getClient();

    const { data: city, error: cityErr } = await client
      .from('cities')
      .select('id, slug, flood_level, basin, estacao_ana')
      .eq('id', cityId)
      .single();
    if (cityErr || !city) throw new Error(cityErr?.message || 'Cidade não encontrada');

    // A coluna `cities.basin` do banco real vem NULL pra maioria das cidades (só o catálogo oficial do
    // worker, usado pra popular a tabela, tem o valor certo por slug) — por isso a bacia é resolvida
    // pelo catálogo primeiro, com a coluna do banco como último recurso.
    const cityBasin = OFFICIAL_CATALOG_CITIES.find((c) => c.slug === city.slug)?.basin ?? city.basin;

    const floodLevel = Number(city.flood_level);
    if (!isFinite(floodLevel) || floodLevel <= 0) {
      throw new Error('Cidade sem cota de inundação configurada');
    }

    // Só as leituras que já estavam ACIMA da cota (o resto do tempo não interessa pra esse cálculo).
    const PAGE = 1000;
    const rows: Array<{ recorded_at: string; level: number }> = [];
    for (let offset = 0; ; offset += PAGE) {
      if (rows.length >= this.FLOOD_EVENTS_MAX_ROWS) break;
      const { data, error } = await client
        .from('river_levels')
        .select('recorded_at, level')
        .eq('city_id', cityId)
        .gt('level', floodLevel)
        .order('recorded_at', { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) throw new Error(error.message);
      if (!data || data.length === 0) break;
      rows.push(...(data as any[]));
      if (data.length < PAGE) break;
    }

    // Agrupa leituras próximas no tempo em episódios; um espaçamento maior que FLOOD_EVENT_GAP_MS
    // indica que o nível caiu abaixo da cota entre elas e depois subiu de novo (outra cheia).
    // sumLevel/count acumulam só enquanto o evento está aberto, para o nível médio real do episódio
    // (média das leituras medidas acima da cota, sem estimar nada fora desse intervalo).
    const events: Array<{
      startAt: string;
      endAt: string;
      peakAt: string;
      peakLevel: number;
      startLevel: number;
      sumLevel: number;
      count: number;
      ongoing: boolean;
    }> = [];
    let current: { startAt: string; endAt: string; peakAt: string; peakLevel: number; startLevel: number; sumLevel: number; count: number } | null = null;
    let prevMs = -Infinity;

    for (const row of rows) {
      const level = Number(row.level);
      const ms = new Date(row.recorded_at).getTime();
      if (!current || ms - prevMs > this.FLOOD_EVENT_GAP_MS) {
        if (current) events.push({ ...current, ongoing: false });
        current = { startAt: row.recorded_at, endAt: row.recorded_at, peakAt: row.recorded_at, peakLevel: level, startLevel: level, sumLevel: level, count: 1 };
      } else {
        current.endAt = row.recorded_at;
        current.sumLevel += level;
        current.count += 1;
        if (level > current.peakLevel) {
          current.peakLevel = level;
          current.peakAt = row.recorded_at;
        }
      }
      prevMs = ms;
    }
    if (current) {
      // Se a última leitura acima da cota é recente (dentro do próprio gap), a cheia ainda está em curso.
      const ongoing = Date.now() - prevMs <= this.FLOOD_EVENT_GAP_MS;
      events.push({ ...current, ongoing });
    }

    // Duração, nível médio e elevação total: tudo calculado em cima das leituras reais do próprio
    // evento (início = quando cruzou a cota, fim = última leitura acima dela, ou agora, se em curso).
    const enriched = events.map((e) => {
      const startMs = new Date(e.startAt).getTime();
      const endMs = e.ongoing ? Date.now() : new Date(e.endAt).getTime();
      const durationMs = Math.max(0, endMs - startMs);
      const durationDays = Number((durationMs / 86400000).toFixed(2));
      const days = Math.floor(durationMs / 86400000);
      const hours = Math.floor((durationMs % 86400000) / 3600000);
      const durationFormatted = days > 0 ? `${days}d ${hours}h` : `${hours}h`;
      return {
        ...e,
        durationFormatted,
        durationDays,
        avgLevel: Number((e.sumLevel / e.count).toFixed(2)),
        totalElevation: Number((e.peakLevel - e.startLevel).toFixed(2))
      };
    });

    // Chuva medida nas cabeceiras do Vale do Taquari (bacia do Taquari) e vazão/volume reais (cidade
    // com estacao_ana) durante cada evento. Dado real medido, não estimado — fica ausente quando a ANA
    // não responde, em vez de inventar um número.
    //
    // Todas essas chamadas à ANA (até 5 pluviômetros + 1 estação de vazão, por evento) passam por uma
    // fila com no máximo FLOOD_ANA_CONCURRENCY em andamento ao mesmo tempo: a ANA já recebe muita coisa
    // do resto do worker (níveis, clima, vazão em tempo real) e, numa cidade com vários eventos, disparar
    // tudo de uma vez só gerava timeout bem na cheia mais recente — a mais importante de todas.
    const windowsByEvent = new Map<number, { rain: Awaited<ReturnType<typeof fetchAnaRainWindow>>[]; flow: Awaited<ReturnType<typeof fetchAnaFlowWindow>> | null }>();
    enriched.forEach((_, idx) => windowsByEvent.set(idx, { rain: [], flow: null }));

    type AnaJob = { eventIdx: number; kind: 'rain'; code: string } | { eventIdx: number; kind: 'flow' };
    const jobs: AnaJob[] = [];
    enriched.forEach((e, eventIdx) => {
      if (cityBasin === 'taquari') {
        for (const code of TAQUARI_HEADWATER_CODES) jobs.push({ eventIdx, kind: 'rain', code });
      }
      if (city.estacao_ana) jobs.push({ eventIdx, kind: 'flow' });
    });

    let next = 0;
    const runners = Array.from({ length: Math.min(this.FLOOD_ANA_CONCURRENCY, jobs.length) }, async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        const e = enriched[job.eventIdx];
        const fromMs = new Date(e.startAt).getTime();
        const toMs = e.ongoing ? Date.now() : new Date(e.endAt).getTime();
        const bucket = windowsByEvent.get(job.eventIdx)!;
        if (job.kind === 'rain') {
          const w = await fetchAnaRainWindow(job.code, fromMs, toMs);
          if (w) bucket.rain.push(w);
        } else {
          bucket.flow = await fetchAnaFlowWindow(city.estacao_ana as string, fromMs, toMs);
        }
      }
    });
    await Promise.all(runners);

    const withRain = enriched.map((e, idx) => {
      let out = { ...e } as typeof e & Record<string, any>;
      const { rain, flow } = windowsByEvent.get(idx)!;
      const windows = rain.filter((w): w is NonNullable<typeof w> => w !== null && w.samples > 0);

      if (windows.length > 0) {
        const accumulatedRainMm = Number((windows.reduce((a, w) => a + w.totalMm, 0) / windows.length).toFixed(1));
        const maxRain24hMm = Number((windows.reduce((a, w) => a + w.max24hMm, 0) / windows.length).toFixed(1));
        // Data da janela de 24h mais chuvosa: usa a da estação onde ela foi maior, só como referência
        const busiest = windows.reduce((best, w) => (w.max24hMm > best.max24hMm ? w : best), windows[0]);
        const fmtDay = (ms: number) => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        out = {
          ...out,
          accumulatedRainMm,
          accumulatedRainPeriod: `medida nas cabeceiras do Vale do Taquari (${windows.length}/${TAQUARI_HEADWATER_CODES.length} estações), durante o evento`,
          maxRain24hMm,
          maxRain24hDate: `${fmtDay(busiest.max24hStartMs)} – ${fmtDay(busiest.max24hStartMs + 24 * 60 * 60 * 1000)}`
        };
      }

      if (flow) {
        out = { ...out, avgFlowM3s: flow.avgM3s, volumeDischargedBillionM3: flow.volumeBillionM3 };
      }

      return out;
    });

    return withRain;
  }

  // ------------------------------------------------------------------------------------------
  // Barragens, vazão e clima (leituras de apoio)
  // ------------------------------------------------------------------------------------------
  private static DAM_FLOW_TTL_MS = 20 * 60 * 1000; // 20 minutos (a CERAN publica leituras novas a cada hora)
  private static DAM_HISTORY_TTL_MS = 10 * 60 * 1000; // 10 minutos
  private static WEATHER_HISTORY_TTL_MS = 10 * 60 * 1000; // 10 minutos
  private static RIVER_FLOW_TTL_MS = 15 * 60 * 1000; // 15 minutos (a ANA publica leitura nova a cada 15 min)
  private static RIVER_FLOW_HISTORY_TTL_MS = 10 * 60 * 1000; // 10 minutos

  /**
   * Vazão (Defluência, m³/s = turbinada + vertida + remanescente) de cada barragem do rio das Antas,
   * direto da página pública de dados hidrológicos da própria CERAN (operadora das usinas) —
   * leituras horárias, cobrindo as últimas ~48h. Sem leitura, o campo fica null (N/D) em vez de
   * inventar um valor. O status (normal/elevada) usa 1.000 m³/s como referência — valor informado
   * pelo usuário como o ponto em que a CERAN passa a emitir boletins públicos sobre a cheia; não é
   * um limite de segurança oficial documentado publicamente pela CERAN.
   * Várias requisições simultâneas compartilham UMA ida à CERAN; se uma usina falhar agora, mantém a
   * última leitura válida dela em vez de trocar por "indisponível".
   */
  public static getDamFlow(): Promise<any[]> {
    return this.cachedLoad(this.damFlowCache, 'all', { ttlMs: this.DAM_FLOW_TTL_MS, label: 'Vazão das barragens', fallback: [], coldWaitMs: envMs('COLD_WAIT_MS', 4000) }, async (prev) => {
    const BOLETIM_THRESHOLD_M3S = 1000;

    const results = await Promise.all(
      DAM_STATIONS.map(async (station) => {
        try {
          const rows = await fetchCeranDamRows(station.ceranCode);
          const withValue = rows.filter((r): r is typeof r & { defluencia: number } => r.defluencia !== null);
          const last = withValue[0] || null; // a CERAN já lista da leitura mais recente para a mais antiga
          const avg = withValue.length > 0 ? withValue.reduce((sum, r) => sum + r.defluencia, 0) / withValue.length : null;
          const status = !last ? 'indisponivel' : last.defluencia >= BOLETIM_THRESHOLD_M3S ? 'elevada' : 'normal';
          const recordedAt = last ? parseCeranDate(last.dateStr) : null;
          return {
            name: station.name,
            river: station.river,
            stationCode: station.ceranCode,
            vazaoM3s: last?.defluencia ?? null,
            turbinadaM3s: last?.turbinada ?? null,
            vertidaM3s: last?.vertida ?? null,
            avgM3s: avg,
            status,
            recordedAt
          };
        } catch (err: any) {
          LoggerService.warn(this.PREFIX, `Barragem ${station.name} (CERAN) | falha ao baixar/ler a página: ${err?.message || err}`);
          return { name: station.name, river: station.river, stationCode: station.ceranCode, vazaoM3s: null, turbinadaM3s: null, vertidaM3s: null, avgM3s: null, status: 'indisponivel', recordedAt: null };
        }
      })
    );

      // Falha momentânea de uma usina (página fora do ar): mantém a última leitura válida dela
      const prevByCode = new Map<string, any>((prev || []).map((p: any) => [p.stationCode, p]));
      return results.map((r: any) => (r.status === 'indisponivel' && prevByCode.get(r.stationCode)?.status !== undefined && prevByCode.get(r.stationCode)?.status !== 'indisponivel' ? prevByCode.get(r.stationCode) : r));
    });
  }

  /**
   * Histórico de vazão de uma barragem ("Vazão ao longo do dia"), lido do dam_levels salvo pelo
   * DamCollector — que grava a cada ciclo o que a CERAN publica, já que a página da CERAN só
   * mantém ~48h no ar.
   */
  public static getDamHistory(stationCode: string, hours = 30): Promise<any[]> {
    return this.cachedLoad(this.damHistoryCache, stationCode, { ttlMs: this.DAM_HISTORY_TTL_MS, fallback: [], label: 'Histórico da barragem' }, async () => {
      const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      const { data, error } = await SupabaseService.getClient()
        .from('dam_levels')
        .select('recorded_at, vazao_defluente, vazao_turbinada, vazao_vertida')
        .eq('station_code', stationCode)
        .gte('recorded_at', since)
        .order('recorded_at', { ascending: false });
      if (error) throw new Error(error.message);
      return data || [];
    });
  }

  /**
   * Histórico horário de chuva de uma cidade (weather_readings), no mesmo padrão de getDamHistory:
   * usado pela lista "Chuva ao longo do dia" da aba Cabeceiras.
   */
  public static getWeatherHistory(cityId: string, hours = 30): Promise<any[]> {
    return this.cachedLoad(this.weatherHistoryCache, cityId, { ttlMs: this.WEATHER_HISTORY_TTL_MS, fallback: [], label: 'Histórico de chuva' }, async () => {
      const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      const { data, error } = await SupabaseService.getClient()
        .from('weather_readings')
        .select('recorded_at, precipitation_mm, rain_1h_mm, rain_24h_mm, source')
        .eq('city_id', cityId)
        .gte('recorded_at', since)
        .order('recorded_at', { ascending: false });
      if (error) throw new Error(error.message);
      return data || [];
    });
  }

  /** Últimas leituras completas de clima (weather_readings) de uma cidade, da mais antiga para a mais recente. */
  public static getWeatherSeries(cityId: string, limit = 24): Promise<any[]> {
    const n = Math.min(Math.max(Math.floor(limit) || 24, 1), 48);
    return this.cachedLoad(this.weatherSeriesCache, `${cityId}_${n}`, { ttlMs: 5 * 60 * 1000, label: 'Série de clima' }, async () => {
      const { data, error } = await SupabaseService.getClient()
        .from('weather_readings')
        .select('*')
        .eq('city_id', cityId)
        .order('recorded_at', { ascending: false })
        .limit(n);
      if (error) throw new Error(error.message);
      return (data || []).slice().reverse();
    });
  }

  /**
   * Histórico de vazão real do rio (ANA), lido de river_flow_readings — salvo pelo FlowCollector
   * a cada ciclo pra virar histórico permanente (não só cache de exibição).
   */
  public static getRiverFlowHistory(cityId: string, hours = 48): Promise<any[]> {
    return this.cachedLoad(this.riverFlowHistoryCache, cityId, { ttlMs: this.RIVER_FLOW_HISTORY_TTL_MS, fallback: [], label: 'Histórico de vazão' }, async () => {
      const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
      const { data, error } = await SupabaseService.getClient()
        .from('river_flow_readings')
        .select('recorded_at, vazao_m3s, nivel_m, chuva_mm')
        .eq('city_id', cityId)
        .gte('recorded_at', since)
        .order('recorded_at', { ascending: false });
      if (error) throw new Error(error.message);
      return data || [];
    });
  }

  /**
   * Vazão real do rio (m³/s) direto da telemetria da ANA, pra toda cidade com estacao_ana
   * cadastrada (hoje só Lajeado). Independente do pipeline de nível: só lê e cacheia, não
   * escreve em cities/river_levels. Uma ida à ANA por vez, mesmo com milhares de acessos.
   */
  public static getRiverFlow(): Promise<any[]> {
    return this.cachedLoad(this.riverFlowCache, 'all', { ttlMs: this.RIVER_FLOW_TTL_MS, fallback: [], label: 'Vazão do rio', coldWaitMs: envMs('COLD_WAIT_MS', 4000) }, async () => {
      const { FlowCollector } = await import('../collectors/flow.collector.js');
      return FlowCollector.collectAll();
    });
  }

  // ------------------------------------------------------------------------------------------
  // Configuração pública do site (identidade, layout das páginas, câmeras)
  // ------------------------------------------------------------------------------------------
  private static CONFIG_TTL_MS = envMs('CONFIG_TTL_MS', 2 * 60 * 1000);

  /**
   * Configuração pública do site em uma única resposta cacheada, para o visitante não consultar essas
   * tabelas direto no Supabase. Se o banco falhar, serve o último dado válido (ou a cópia em disco).
   */
  public static async getPublicConfig(): Promise<any> {
    try {
      return await this.cachedLoad(this.configCache, 'all', { ttlMs: this.CONFIG_TTL_MS, label: 'Configuração pública' }, async () => {
        const client = SupabaseService.getClient();
        const [settings, layout, cameras] = await Promise.all([
          client.from('site_settings').select('*').eq('id', 'default').maybeSingle(),
          client.from('page_layout_config').select('*'),
          client.from('city_cameras').select('*').order('ordem_exibicao', { ascending: true })
        ]);
        // Cada tabela é independente (como era quando o site as lia direto): se UMA falhar (por exemplo, a tabela de layout
        // ainda não existe no banco real), as outras continuam sendo entregues. Só falha por inteiro se TODAS falharem.
        const parts = [['site_settings', settings], ['page_layout_config', layout], ['city_cameras', cameras]] as const;
        const failed = parts.filter(([, r]) => r.error);
        if (failed.length === parts.length) throw new Error(failed[0][1].error!.message);
        for (const [name, r] of failed) LoggerService.warn(this.PREFIX, `Configuração pública: tabela ${name} indisponível (${r.error!.message}); entregue sem ela`);
        const data = {
          site_settings: settings.error ? null : settings.data ?? null,
          layout: layout.error ? [] : layout.data ?? [],
          cameras: cameras.error ? [] : cameras.data ?? [],
          cachedAt: new Date().toISOString()
        };
        if (failed.length === 0) this.writeSnapshot('config', data); // a cópia em disco só guarda configuração completa
        return data;
      });
    } catch (err: any) {
      const snap = this.readSnapshot<any>('config');
      if (snap) {
        LoggerService.warn(this.PREFIX, 'Banco indisponível: servindo a cópia em disco da configuração pública.');
        return snap;
      }
      throw err;
    }
  }

  // ------------------------------------------------------------------------------------------
  // Manutenção e monitoramento
  // ------------------------------------------------------------------------------------------

  /**
   * O ciclo de coleta chama isto ao terminar. Antes descartava os caches a cada ciclo, mesmo sem leitura nova.
   * Agora não descarta nada: confere NA HORA se chegou leitura nova (inclusive atrasada) e, só nesse caso, troca a
   * versão, o que faz os gráficos e históricos serem recarregados no próximo acesso. Sem mudança, o cache continua.
   */
  public static invalidateReadings(): void {
    this.syncVersion().catch(() => undefined);
  }

  /** Números para acompanhamento (exibidos em /health). */
  public static getStats() {
    return {
      dataVersion: this.dataVersion,
      telemetryAgeSeconds: this.telemetryCache ? Math.round((Date.now() - this.telemetryCacheTime) / 1000) : null,
      inflightLoads: this.flight.pending,
      stores: allCacheStats()
    };
  }

  /**
   * Invalida todo o cache em memória
   */
  public static invalidate(): void {
    this.telemetryCache = null;
    this.telemetryCacheTime = 0;
    this.dataVersion = 'init';
    for (const s of [
      this.historyCache, this.seriesCache, this.readingsCache, this.floodEventsCache, this.damFlowCache,
      this.damHistoryCache, this.weatherHistoryCache, this.weatherSeriesCache, this.riverFlowCache,
      this.riverFlowHistoryCache, this.configCache
    ]) {
      s.clear();
    }
  }
}
