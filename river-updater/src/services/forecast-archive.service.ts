import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';

/**
 * Arquivo das previsões horárias de chuva (tabela rain_forecast_archive): uma linha por cidade, modelo e rodada de 6 h.
 * Chamado pelo coletor de modelos DEPOIS de gravar a previsão normal; qualquer falha aqui é só registrada e nunca afeta o resto.
 * A primeira coleta de cada janela de 6 h fica guardada; as seguintes da mesma janela são ignoradas.
 */
const PREFIX = 'ARQUIVO-PREV';
const HOUR_MS = 3600_000;
const BUCKET_MS = 6 * HOUR_MS;
const HOURS = 72;

export type SeriesByCity = Map<string, Map<string, { t: number; mm: number }[]>>;

export class ForecastArchiveService {
  public static async archive(seriesByCity: SeriesByCity, issuedAtIso: string): Promise<number> {
    const issued = new Date(issuedAtIso).getTime();
    const bucket = new Date(Math.floor(issued / BUCKET_MS) * BUCKET_MS).toISOString();
    const rows: any[] = [];
    for (const [cityId, models] of seriesByCity) {
      for (const [model, pts] of models) {
        if (!pts.length) continue;
        const sorted = [...pts].sort((a, b) => a.t - b.t);
        const first = Math.ceil(sorted[0].t / HOUR_MS) * HOUR_MS;
        const mm: (number | null)[] = Array.from({ length: HOURS }, () => null);
        for (const p of sorted) {
          const idx = Math.round((p.t - first) / HOUR_MS);
          if (idx >= 0 && idx < HOURS && Number.isFinite(p.mm)) mm[idx] = Math.round(p.mm * 100) / 100;
        }
        if (mm.every((v) => v === null)) continue;
        rows.push({ city_id: cityId, model, run_bucket: bucket, issued_at: issuedAtIso, first_hour: new Date(first).toISOString(), mm });
      }
    }
    if (!rows.length) return 0;
    const client = SupabaseService.getClient();
    let stored = 0;
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await client.from('rain_forecast_archive').upsert(rows.slice(i, i + 200), { onConflict: 'city_id,model,run_bucket', ignoreDuplicates: true });
      if (error) { LoggerService.warn(PREFIX, `Gravação do arquivo falhou: ${error.message}`); break; }
      stored += Math.min(200, rows.length - i);
    }
    return stored;
  }
}
