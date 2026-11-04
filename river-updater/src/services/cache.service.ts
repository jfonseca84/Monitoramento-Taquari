import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';
import { DAM_STATIONS, fetchCeranDamRows, parseCeranDate } from '../collectors/dam.collector.js';
import { TAQUARI_HEADWATER_CODES, fetchAnaRainWindow, OFFICIAL_CATALOG_CITIES } from '../collectors/river.collector.js';
import { fetchAnaFlowWindow } from '../collectors/flow.collector.js';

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

export class CacheService {
  private static PREFIX = 'CacheService';
  private static telemetryCache: TelemetryPayload | null = null;
  private static telemetryCacheTime = 0;
  private static TTL_MS = 5 * 60 * 1000; // 5 minutos de validade do cache no backend

  private static historyCache = new Map<string, { data: any[]; cachedAt: number }>();
  private static HISTORY_TTL_MS = 10 * 60 * 1000; // 10 minutos de cache para gráficos históricos

  /**
   * Retorna os dados consolidados do cache em memória ou realiza a busca se o cache estiver expirado.
   */
  public static async getTelemetryData(): Promise<TelemetryPayload> {
    const now = Date.now();
    if (this.telemetryCache && (now - this.telemetryCacheTime < this.TTL_MS)) {
      return this.telemetryCache;
    }

    return await this.refreshTelemetryCache();
  }

  /**
   * Força a renovação do cache buscando dados no Supabase e combinando os registros mais recentes.
   * Chamado automaticamente após cada ciclo do worker.
   */
  public static async refreshTelemetryCache(): Promise<TelemetryPayload> {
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

      const dbCities = citiesRes.data || [];
      const levels = levelsRes.data || [];
      const news = newsRes.data || [];
      const alerts = alertsRes.data || [];
      const sponsors = sponsorsRes.data || [];

      // Mapeia medições mais recentes por cidade
      const latestMap = new Map<string, any>();
      for (const row of levels) {
        if (row.city_id && !latestMap.has(String(row.city_id))) {
          latestMap.set(String(row.city_id), row);
        }
      }

      // Mescla cidades com as últimas leituras de nível
      const citiesMerged = dbCities.map((city: any) => {
        const latest = latestMap.get(String(city.id));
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

      // Invalida cache de gráficos históricos quando chegam novas medições
      this.historyCache.clear();

      LoggerService.info(this.PREFIX, `Cache de telemetria renovado com sucesso (${citiesMerged.length} cidades, ${news.length} notícias, ${alerts.length} alertas).`);
      return this.telemetryCache;
    } catch (err: any) {
      LoggerService.error(this.PREFIX, `Erro ao renovar cache: ${err?.message || err}`);
      if (this.telemetryCache) return this.telemetryCache; // Fallback para o cache anterior
      throw err;
    }
  }

  /**
   * Busca histórico de nível de rio para uma cidade com cache em memória por cityId + timeframe.
   */
  public static async getCityHistory(cityId: string, timeframe: string): Promise<any[]> {
    const key = `${cityId}_${timeframe}`;
    const now = Date.now();
    const cached = this.historyCache.get(key);
    if (cached && (now - cached.cachedAt < this.HISTORY_TTL_MS)) {
      return cached.data;
    }

    // Acessos simultâneos após o cache ser limpo compartilham UMA consulta ao banco
    const pending = this.inflight.get(`h_${key}`);
    if (pending) return pending;
    const job = this.loadCityHistory(cityId, timeframe, key).finally(() => this.inflight.delete(`h_${key}`));
    this.inflight.set(`h_${key}`, job);
    return job;
  }

  private static async loadCityHistory(cityId: string, timeframe: string, key: string): Promise<any[]> {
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
    const { data } = await query.order('recorded_at', { ascending: false }).limit(limit);

    const result = (data || [])
      .slice()
      .reverse()
      .map((row: any) => ({ ...row, source_origin: publicSourceLabel(row.source_origin), station_id: undefined }));
    this.historyCache.set(key, { data: result, cachedAt: now });
    return result;
  }

  private static readingsCache = new Map<string, { data: any; cachedAt: number }>();
  private static READINGS_TTL_MS = 5 * 60 * 1000; // 5 minutos para a aba Histórico
  private static READINGS_MAX_ROWS = 10000;
  private static READINGS_MAX_DAYS = 90;

  /**
   * Leituras brutas de uma cidade entre duas datas (dia inteiro no horário de Brasília), da mais recente
   * para a mais antiga, para a aba Histórico. Lê em páginas de 1000 linhas (sem o limite do /api/history).
   * from/to: "AAAA-MM-DD".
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
    const now = Date.now();
    const cached = this.readingsCache.get(key);
    if (cached && now - cached.cachedAt < this.READINGS_TTL_MS) return cached.data;

    // Muitos acessos ao mesmo tempo logo após o cache ser limpo compartilham UMA consulta ao banco
    const pending = this.inflight.get(`r_${key}`);
    if (pending) return pending;
    const job = this.loadCityReadings(cityId, from, to, fromMs, toMs, key).finally(() => this.inflight.delete(`r_${key}`));
    this.inflight.set(`r_${key}`, job);
    return job;
  }

  private static inflight = new Map<string, Promise<any>>();

  private static async loadCityReadings(cityId: string, from: string, to: string, fromMs: number, toMs: number, key: string): Promise<any> {
    const now = Date.now();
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

    const result = {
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
    this.readingsCache.set(key, { data: result, cachedAt: now });
    return result;
  }

  private static floodEventsCache = new Map<string, { data: any[]; cachedAt: number }>();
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
   */
  public static async getFloodEvents(cityId: string): Promise<any[]> {
    const now = Date.now();
    const cached = this.floodEventsCache.get(cityId);
    if (cached && now - cached.cachedAt < this.FLOOD_EVENTS_TTL_MS) {
      return cached.data;
    }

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

    this.floodEventsCache.set(cityId, { data: withRain, cachedAt: now });
    return withRain;
  }

  private static damFlowCache: { data: any[]; cachedAt: number } | null = null;
  private static DAM_FLOW_TTL_MS = 20 * 60 * 1000; // 20 minutos (a CERAN publica leituras novas a cada hora)
  private static damHistoryCache = new Map<string, { data: any[]; cachedAt: number }>();
  private static DAM_HISTORY_TTL_MS = 10 * 60 * 1000; // 10 minutos
  private static weatherHistoryCache = new Map<string, { data: any[]; cachedAt: number }>();
  private static WEATHER_HISTORY_TTL_MS = 10 * 60 * 1000; // 10 minutos

  /**
   * Vazão (Defluência, m³/s = turbinada + vertida + remanescente) de cada barragem do rio das Antas,
   * direto da página pública de dados hidrológicos da própria CERAN (operadora das usinas) —
   * leituras horárias, cobrindo as últimas ~48h. Sem leitura, o campo fica null (N/D) em vez de
   * inventar um valor. O status (normal/elevada) usa 1.000 m³/s como referência — valor informado
   * pelo usuário como o ponto em que a CERAN passa a emitir boletins públicos sobre a cheia; não é
   * um limite de segurança oficial documentado publicamente pela CERAN.
   */
  public static async getDamFlow(): Promise<any[]> {
    const now = Date.now();
    if (this.damFlowCache && now - this.damFlowCache.cachedAt < this.DAM_FLOW_TTL_MS) {
      return this.damFlowCache.data;
    }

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

    this.damFlowCache = { data: results, cachedAt: now };
    return results;
  }

  /**
   * Histórico de vazão de uma barragem ("Vazão ao longo do dia"), lido do dam_levels salvo pelo
   * DamCollector — que grava a cada ciclo o que a CERAN publica, já que a página da CERAN só
   * mantém ~48h no ar.
   */
  public static async getDamHistory(stationCode: string, hours = 30): Promise<any[]> {
    const now = Date.now();
    const cached = this.damHistoryCache.get(stationCode);
    if (cached && now - cached.cachedAt < this.DAM_HISTORY_TTL_MS) return cached.data;

    const client = SupabaseService.getClient();
    const since = new Date(now - hours * 60 * 60 * 1000).toISOString();
    const { data, error } = await client
      .from('dam_levels')
      .select('recorded_at, vazao_defluente, vazao_turbinada, vazao_vertida')
      .eq('station_code', stationCode)
      .gte('recorded_at', since)
      .order('recorded_at', { ascending: false });

    if (error) {
      LoggerService.warn(this.PREFIX, `Histórico da barragem ${stationCode} | falha ao ler dam_levels: ${error.message}`);
      return cached ? cached.data : [];
    }

    const rows = data || [];
    this.damHistoryCache.set(stationCode, { data: rows, cachedAt: now });
    return rows;
  }

  /**
   * Histórico horário de chuva de uma cidade (weather_readings), no mesmo padrão de getDamHistory:
   * usado pela lista "Chuva ao longo do dia" da aba Cabeceiras.
   */
  public static async getWeatherHistory(cityId: string, hours = 30): Promise<any[]> {
    const now = Date.now();
    const cached = this.weatherHistoryCache.get(cityId);
    if (cached && now - cached.cachedAt < this.WEATHER_HISTORY_TTL_MS) return cached.data;

    const client = SupabaseService.getClient();
    const since = new Date(now - hours * 60 * 60 * 1000).toISOString();
    const { data, error } = await client
      .from('weather_readings')
      .select('recorded_at, precipitation_mm, rain_1h_mm, rain_24h_mm, source')
      .eq('city_id', cityId)
      .gte('recorded_at', since)
      .order('recorded_at', { ascending: false });

    if (error) {
      LoggerService.warn(this.PREFIX, `Histórico de chuva ${cityId} | falha ao ler weather_readings: ${error.message}`);
      return cached ? cached.data : [];
    }

    const rows = data || [];
    this.weatherHistoryCache.set(cityId, { data: rows, cachedAt: now });
    return rows;
  }

  private static riverFlowCache: { data: any[]; cachedAt: number } | null = null;
  private static RIVER_FLOW_TTL_MS = 15 * 60 * 1000; // 15 minutos (a ANA publica leitura nova a cada 15 min)
  private static riverFlowHistoryCache = new Map<string, { data: any[]; cachedAt: number }>();
  private static RIVER_FLOW_HISTORY_TTL_MS = 10 * 60 * 1000; // 10 minutos

  /**
   * Histórico de vazão real do rio (ANA), lido de river_flow_readings — salvo pelo FlowCollector
   * a cada ciclo pra virar histórico permanente (não só cache de exibição).
   */
  public static async getRiverFlowHistory(cityId: string, hours = 48): Promise<any[]> {
    const now = Date.now();
    const cached = this.riverFlowHistoryCache.get(cityId);
    if (cached && now - cached.cachedAt < this.RIVER_FLOW_HISTORY_TTL_MS) return cached.data;

    const client = SupabaseService.getClient();
    const since = new Date(now - hours * 60 * 60 * 1000).toISOString();
    const { data, error } = await client
      .from('river_flow_readings')
      .select('recorded_at, vazao_m3s, nivel_m, chuva_mm')
      .eq('city_id', cityId)
      .gte('recorded_at', since)
      .order('recorded_at', { ascending: false });

    if (error) {
      LoggerService.warn(this.PREFIX, `Histórico de vazão ${cityId} | falha ao ler river_flow_readings: ${error.message}`);
      return cached ? cached.data : [];
    }

    const rows = data || [];
    this.riverFlowHistoryCache.set(cityId, { data: rows, cachedAt: now });
    return rows;
  }

  /**
   * Vazão real do rio (m³/s) direto da telemetria da ANA, pra toda cidade com estacao_ana
   * cadastrada (hoje só Lajeado). Independente do pipeline de nível: só lê e cacheia, não
   * escreve em cities/river_levels.
   */
  public static async getRiverFlow(): Promise<any[]> {
    const now = Date.now();
    if (this.riverFlowCache && now - this.riverFlowCache.cachedAt < this.RIVER_FLOW_TTL_MS) {
      return this.riverFlowCache.data;
    }
    try {
      const { FlowCollector } = await import('../collectors/flow.collector.js');
      const results = await FlowCollector.collectAll();
      this.riverFlowCache = { data: results, cachedAt: now };
      return results;
    } catch (err: any) {
      LoggerService.warn(this.PREFIX, `getRiverFlow | falha: ${err?.message || err}`);
      return this.riverFlowCache ? this.riverFlowCache.data : [];
    }
  }

  /**
   * Descarta só os caches de leituras/gráficos históricos (mantém os demais).
   * Chamado após cada coleta de níveis, para a aba Histórico mostrar a leitura mais recente.
   */
  public static invalidateReadings(): void {
    this.historyCache.clear();
    this.readingsCache.clear();
  }

  /**
   * Invalida todo o cache em memória
   */
  public static invalidate(): void {
    this.telemetryCache = null;
    this.telemetryCacheTime = 0;
    this.historyCache.clear();
    this.readingsCache.clear();
    this.floodEventsCache.clear();
    this.damFlowCache = null;
    this.damHistoryCache.clear();
    this.weatherHistoryCache.clear();
    this.riverFlowCache = null;
    this.riverFlowHistoryCache.clear();
  }
}
