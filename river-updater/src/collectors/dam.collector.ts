import { LoggerService } from '../logs/logger.service.js';
import { SupabaseService } from '../services/supabase.service.js';
import { fetchWithRetry } from './river.collector.js';

// Barragens do Complexo CERAN (rio das Antas), acima de Lajeado/Estrela. Cada usina publica uma
// página pública com leituras HORÁRIAS (HTML simples, sem JS), cobrindo as últimas ~48h.
export const DAM_STATIONS = [
  { name: 'Castro Alves', river: 'Rio das Antas', ceranCode: 'UHCA' },
  { name: 'Monte Claro', river: 'Rio das Antas', ceranCode: 'UHMC' },
  { name: '14 de Julho', river: 'Rio das Antas', ceranCode: 'UHQJ' }
];

export interface DamRow {
  dateStr: string;
  nivelMontante: number | null;
  nivelJusante: number | null;
  afluente: number | null;
  turbinada: number | null;
  vertida: number | null;
  remanescente: number | null;
  defluencia: number | null;
}

// Extrai as linhas <tr><td>...</td></tr> de "dados_hidrologicos_UHxx.php". Colunas: Data/Hora,
// Nível Montante, Nível Jusante, Vazão Afluente, Turbinada, Vertida, Remanescente, Defluência
// (todas em m³/s, exceto os níveis em m). Da leitura mais recente para a mais antiga.
export function parseCeranDamRows(html: string): DamRow[] {
  const stripTags = (s: string) => s.replace(/<[^>]*>/g, '').trim();
  const toNum = (s: string) => {
    const n = Number(stripTags(s).replace(',', '.'));
    return isNaN(n) ? null : n;
  };
  const rows: DamRow[] = [];
  for (const trMatch of html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...trMatch[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    if (cells.length < 8) continue; // linha de cabeçalho (<th>) não bate com <td>
    rows.push({
      dateStr: stripTags(cells[0]),
      nivelMontante: toNum(cells[1]),
      nivelJusante: toNum(cells[2]),
      afluente: toNum(cells[3]),
      turbinada: toNum(cells[4]),
      vertida: toNum(cells[5]),
      remanescente: toNum(cells[6]),
      defluencia: toNum(cells[7])
    });
  }
  return rows;
}

// "28/09/2026 16:00:00" (Horário de Brasília, sem indicação de fuso) -> ISO em UTC
export function parseCeranDate(dateStr: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const [, dd, mm, yyyy, hh, min, ss] = m;
  const iso = new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}-03:00`);
  return isNaN(iso.getTime()) ? null : iso.toISOString();
}

export async function fetchCeranDamRows(ceranCode: string): Promise<DamRow[]> {
  const url = `https://ceran.com.br/dados_hidrologicos/dados_hidrologicos_${ceranCode}.php`;
  const response = await fetchWithRetry(url, {}, 2, 1000, 15000);
  const html = await response.text();
  return parseCeranDamRows(html);
}

export class DamCollector {
  private static PREFIX = 'DamCollector';

  /**
   * Busca as leituras horárias das 3 barragens direto do site da CERAN e grava no Supabase
   * (tabela dam_levels), para alimentar o histórico "Vazão ao longo do dia" de cada barragem.
   * A CERAN só mantém ~48h no ar; guardamos nós mesmos para ter histórico mais longo.
   */
  public static async executeCollection(): Promise<{ success: boolean; rowsUpserted: number; errors: string[] }> {
    const errors: string[] = [];
    let rowsUpserted = 0;

    for (const station of DAM_STATIONS) {
      try {
        const rows = await fetchCeranDamRows(station.ceranCode);
        const readings = rows
          .map((r) => {
            const recordedAt = parseCeranDate(r.dateStr);
            if (!recordedAt) return null;
            return {
              station_code: station.ceranCode,
              recorded_at: recordedAt,
              nivel_montante: r.nivelMontante,
              nivel_jusante: r.nivelJusante,
              vazao_afluente: r.afluente,
              vazao_turbinada: r.turbinada,
              vazao_vertida: r.vertida,
              vazao_remanescente: r.remanescente,
              vazao_defluente: r.defluencia,
              source_origin: 'ceran.com.br'
            };
          })
          .filter((r): r is NonNullable<typeof r> => r !== null);

        if (readings.length === 0) continue;
        const ok = await SupabaseService.batchUpsertDamLevels(readings);
        if (ok) rowsUpserted += readings.length;
        else errors.push(`${station.name}: falha ao gravar no Supabase`);
      } catch (err: any) {
        const msg = `${station.name}: ${err?.message || err}`;
        LoggerService.warn(this.PREFIX, msg);
        errors.push(msg);
      }
    }

    return { success: errors.length < DAM_STATIONS.length, rowsUpserted, errors };
  }
}
