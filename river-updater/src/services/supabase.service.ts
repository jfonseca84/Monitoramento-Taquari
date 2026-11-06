import { createClient, SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { LoggerService } from '../logs/logger.service.js';
import { isQueryStamped } from './reading-time.js';

try {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  dotenv.config({ path: path.resolve(__dirname, '../../.env') });
  dotenv.config({ path: path.resolve(process.cwd(), 'river-updater/.env') });
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
} catch {
  dotenv.config();
}

export interface DBCity {
  id: string;
  name: string;
  slug: string;
  river?: string;
  basin?: string;
  normal_level?: number;
  attention_level?: number;
  alert_level?: number;
  flood_level?: number;
  latitude: number;
  longitude: number;
  active: boolean;
  ordem?: number;
  source_origin?: string;
  current_level?: number;
  trend?: string;
  rate_of_change?: number;
  status_level?: string;
  last_updated?: string;
  updated_at?: string;
}

export interface DBStation {
  id: string;
  city_id: string;
  name: string;
  code: string | null;
  latitude: number;
  longitude: number;
  normal_level: number;
  attention_level: number;
  alert_level: number;
  flood_level: number;
  active: boolean;
  city?: DBCity | null;
}

export class SupabaseService {
  private static PREFIX = 'SupabaseService';
  private static clientInstance: SupabaseClient | null = null;

  public static getClient(): SupabaseClient {
    if (this.clientInstance) {
      return this.clientInstance;
    }

    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';

    if (!url || !serviceKey) {
      throw new Error('SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY precisam estar configuradas no ambiente.');
    }

    this.clientInstance = createClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    return this.clientInstance;
  }

  public static async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      const client = this.getClient();
      const { error } = await client.from('cities').select('id').limit(1);
      if (error) {
        return { ok: false, message: `Erro ao consultar tabela 'cities': ${error.message}` };
      }
      return { ok: true, message: 'Conexão com Supabase restabelecida e validada com sucesso.' };
    } catch (err: any) {
      return { ok: false, message: err.message || 'Erro de conexão com Supabase' };
    }
  }

  public static async fetchExistingCities(): Promise<DBCity[]> {
    const client = this.getClient();
    const { data, error } = await client.from('cities').select('*');
    if (error) {
      LoggerService.error(this.PREFIX, `Erro ao buscar cidades: ${error.message}`);
      throw error;
    }
    return (data as DBCity[]) || [];
  }

  public static async upsertCatalogCity(catalogCity: Omit<DBCity, 'id'>): Promise<DBCity | null> {
    const client = this.getClient();
    const { data, error } = await client
      .from('cities')
      .upsert(
        {
          name: catalogCity.name,
          slug: catalogCity.slug,
          river: catalogCity.river,
          latitude: catalogCity.latitude,
          longitude: catalogCity.longitude,
          active: true,
          ordem: catalogCity.ordem,
        },
        { onConflict: 'slug' }
      )
      .select()
      .single();

    if (error) {
      LoggerService.warn(this.PREFIX, `Aviso ao upsert de cidade ${catalogCity.slug}: ${error.message}`);
      return null;
    }
    return data as DBCity;
  }

  public static async ensureStations(catalogCities: { name: string; slug: string; latitude: number; longitude: number; normal_level?: number; attention_level?: number; alert_level?: number; flood_level?: number }[], citiesBySlugMap: Map<string, DBCity>): Promise<void> {
    const client = this.getClient();
    for (const catalogCity of catalogCities) {
      const dbCity = citiesBySlugMap.get(catalogCity.slug);
      if (!dbCity || !dbCity.id) continue;

      const stationCode = `${catalogCity.slug}-st1`;
      await client.from('stations').upsert(
        {
          city_id: dbCity.id,
          name: `${catalogCity.name} - Estação Central`,
          code: stationCode,
          latitude: catalogCity.latitude,
          longitude: catalogCity.longitude,
          normal_level: catalogCity.normal_level || 3.0,
          attention_level: catalogCity.attention_level || 5.0,
          alert_level: catalogCity.alert_level || 7.0,
          flood_level: catalogCity.flood_level || 9.0,
          active: true,
        },
        { onConflict: 'code' }
      );
    }
  }

  public static async fetchActiveStations(): Promise<DBStation[]> {
    const client = this.getClient();
    const { data, error } = await client.from('stations').select('*').eq('active', true);
    if (error) {
      LoggerService.error(this.PREFIX, `Erro ao carregar estações ativas: ${error.message}`);
      return [];
    }
    return (data as DBStation[]) || [];
  }

  public static async fetchRecentStationReadings(stationId: string, limit: number = 30): Promise<any[]> {
    const client = this.getClient();
    const { data, error } = await client
      .from('river_levels')
      .select('level, recorded_at')
      .eq('station_id', stationId)
      .order('recorded_at', { ascending: false })
      .limit(limit);

    if (error) return [];
    return data || [];
  }

  /**
   * Última leitura REAL já gravada de cada estação (horário da medição e nível). Serve para nunca deixar uma leitura mais antiga
   * substituir uma mais nova e para conferir a coerência de uma fonte alternativa.
   * Linhas antigas da niveldosrios carimbadas com a hora da CONSULTA (com segundos ou milissegundos) não são medição real e ficam
   * de fora; as novas dessa fonte usam o horário real da medição (sempre em minuto cheio).
   */
  public static async fetchLatestReadingsByStation(stationIds: string[]): Promise<Map<string, { tsMs: number; level: number; sourceOrigin: string }>> {
    const out = new Map<string, { tsMs: number; level: number; sourceOrigin: string }>();
    if (stationIds.length === 0) return out;
    const client = this.getClient();
    const { data, error } = await client
      .from('river_levels')
      .select('station_id, recorded_at, level, source_origin')
      .in('station_id', stationIds)
      .order('recorded_at', { ascending: false })
      .limit(2000);
    if (error || !data) return out;
    for (const row of data as any[]) {
      if (!row.station_id || !row.recorded_at || out.has(row.station_id)) continue;
      const ms = new Date(row.recorded_at).getTime();
      const level = Number(row.level);
      if (isNaN(ms) || isNaN(level)) continue;
      const legacyQueryStamp = isQueryStamped(row);
      if (legacyQueryStamp) continue;
      out.set(row.station_id, { tsMs: ms, level, sourceOrigin: String(row.source_origin || '') });
    }
    return out;
  }

  public static async fetchRecentReadingsSet(stationIds: string[]): Promise<Set<string>> {
    const existingSet = new Set<string>();
    if (stationIds.length === 0) return existingSet;

    const client = this.getClient();
    const { data, error } = await client
      .from('river_levels')
      .select('station_id, recorded_at')
      .in('station_id', stationIds)
      .order('recorded_at', { ascending: false })
      .limit(2000);

    if (!error && data) {
      for (const row of data) {
        if (!row.recorded_at) continue;
        existingSet.add(`${row.station_id}_${row.recorded_at}`);
        try {
          const isoDate = new Date(row.recorded_at).toISOString();
          existingSet.add(`${row.station_id}_${isoDate}`);
        } catch {
          // Ignore parse errors
        }
      }
    }
    return existingSet;
  }

  /**
   * Registra SÓ o horário da última consulta bem-sucedida da estação (cities.updated_at), sem tocar em nível, tendência nem status.
   * Usado quando a fonte respondeu com leitura válida mas ela não é mais nova que a já gravada (a régua ainda não mediu de novo):
   * o nível e o horário da medição ficam como estão, e o site mostra que continuamos consultando.
   */
  public static async touchCityCheckTime(cityId: string, isoTime: string): Promise<boolean> {
    const { error } = await this.getClient().from('cities').update({ updated_at: isoTime }).eq('id', cityId);
    if (error) {
      LoggerService.warn(this.PREFIX, `Erro ao registrar a hora da consulta da cidade ${cityId}: ${error.message}`);
      return false;
    }
    return true;
  }

  public static async updateCityState(cityId: string, payload: {
    current_level: number;
    trend: string;
    rate_of_change: number;
    status_level: string;
    last_updated: string;
    updated_at: string;
    river?: string;
    basin?: string;
    source_origin?: string;
  }): Promise<boolean> {
    const client = this.getClient();
    const { error } = await client
      .from('cities')
      .update(payload)
      .eq('id', cityId);

    if (error) {
      LoggerService.warn(this.PREFIX, `Erro ao atualizar cidade ${cityId}: ${error.message}`);
      return false;
    }
    return true;
  }

  public static async batchInsertRiverLevels(readings: any[]): Promise<boolean> {
    if (readings.length === 0) return true;
    const client = this.getClient();
    const { error } = await client.from('river_levels').upsert(readings, {
      onConflict: 'station_id, recorded_at',
      ignoreDuplicates: true,
    });
    if (error) {
      const { error: fallbackErr } = await client.from('river_levels').insert(readings);
      if (fallbackErr) {
        LoggerService.error(this.PREFIX, `Erro na inserção em lote de river_levels: ${fallbackErr.message}`);
        return false;
      }
    }
    return true;
  }

  public static async batchUpsertDamLevels(readings: any[]): Promise<boolean> {
    if (readings.length === 0) return true;
    const client = this.getClient();
    const { error } = await client.from('dam_levels').upsert(readings, {
      onConflict: 'station_code, recorded_at',
      ignoreDuplicates: true
    });
    if (error) {
      LoggerService.error(this.PREFIX, `Erro na inserção em lote de dam_levels: ${error.message}`);
      return false;
    }
    return true;
  }

  public static async batchUpsertRiverFlow(readings: any[]): Promise<boolean> {
    if (readings.length === 0) return true;
    const client = this.getClient();
    const { error } = await client.from('river_flow_readings').upsert(readings, {
      onConflict: 'city_id, recorded_at',
      ignoreDuplicates: true
    });
    if (error) {
      LoggerService.error(this.PREFIX, `Erro na inserção em lote de river_flow_readings: ${error.message}`);
      return false;
    }
    return true;
  }

  /**
   * Linhas de weather_readings (cidade, hora) que já têm chuva MEDIDA gravada (source terminando em +ana ou +dcrs), para as cidades e horas pedidas,
   * com a origem e os valores de chuva de cada uma (a regra de gravação precisa saber o que já está lá e de quem). Uma consulta por ciclo.
   * Em erro devolve mapa vazio (e registra o aviso): nesse caso o ciclo segue como antes, sem a proteção.
   */
  public static async fetchMeasuredRainRows(cityIds: string[], recordedAts: string[]): Promise<Map<string, { source: string; rain_1h_mm: number | null; rain_6h_mm: number | null; rain_24h_mm: number | null; rain_72h_mm: number | null; rain_7d_mm: number | null }>> {
    const out = new Map<string, any>();
    if (cityIds.length === 0 || recordedAts.length === 0) return out;
    const { data, error } = await this.getClient()
      .from('weather_readings')
      .select('city_id, recorded_at, source, rain_1h_mm, rain_6h_mm, rain_24h_mm, rain_72h_mm, rain_7d_mm')
      .in('city_id', [...new Set(cityIds)])
      .in('recorded_at', recordedAts);
    if (error) {
      LoggerService.warn(this.PREFIX, `Não foi possível conferir medições já gravadas (weather_readings): ${error.message}`);
      return out;
    }
    const num = (v: any) => (v === null || v === undefined ? null : Number(v));
    for (const r of (data || []) as any[]) {
      if (!/\+(ana|dcrs)$/.test(String(r.source || ''))) continue;
      out.set(`${r.city_id}|${new Date(r.recorded_at).toISOString()}`, {
        source: String(r.source), rain_1h_mm: num(r.rain_1h_mm), rain_6h_mm: num(r.rain_6h_mm), rain_24h_mm: num(r.rain_24h_mm), rain_72h_mm: num(r.rain_72h_mm), rain_7d_mm: num(r.rain_7d_mm)
      });
    }
    return out;
  }

  public static async batchUpsertWeatherReadings(readings: any[]): Promise<boolean> {
    if (readings.length === 0) return true;
    const client = this.getClient();
    const { error } = await client.from('weather_readings').upsert(readings, {
      onConflict: 'city_id, recorded_at',
    });
    if (error) {
      LoggerService.error(this.PREFIX, `Erro na inserção em lote de weather_readings: ${error.message}`);
      return false;
    }
    return true;
  }

  public static async batchUpsertWeatherForecasts(forecasts: any[]): Promise<boolean> {
    if (forecasts.length === 0) return true;
    const client = this.getClient();
    const { error } = await client.from('weather_forecasts').upsert(forecasts, {
      onConflict: 'city_id, forecast_for',
    });
    if (error) {
      LoggerService.error(this.PREFIX, `Erro na inserção em lote de weather_forecasts: ${error.message}`);
      return false;
    }
    return true;
  }

  // Previsão de chuva por modelo (tabela weather_model_forecasts, migração 030). Independente de weather_forecasts.
  public static async batchUpsertWeatherModelForecasts(rows: any[]): Promise<boolean> {
    if (rows.length === 0) return true;
    const client = this.getClient();
    const { error } = await client.from('weather_model_forecasts').upsert(rows, {
      onConflict: 'city_id, model, forecast_for',
    });
    if (error) {
      LoggerService.error(this.PREFIX, `Erro na inserção em lote de weather_model_forecasts: ${error.message}`);
      return false;
    }
    return true;
  }

  public static async deleteOldWeatherModelForecasts(beforeIso: string): Promise<void> {
    const client = this.getClient();
    const { error } = await client.from('weather_model_forecasts').delete().lt('forecast_for', beforeIso);
    if (error) LoggerService.warn(this.PREFIX, `Limpeza de weather_model_forecasts falhou: ${error.message}`);
  }

  public static async insertSyncLog(syncData: {
    sync_time: string;
    duration_ms: number;
    updated_count: number;
    status: 'sucesso' | 'warning' | 'erro';
    message: string;
    details: Record<string, any>;
  }): Promise<void> {
    try {
      const client = this.getClient();
      await client.from('sync_logs').insert(syncData);
    } catch (err: any) {
      LoggerService.warn(this.PREFIX, `Falha ao gravar sync_logs: ${err.message}`);
    }
  }
}
