import { LoggerService } from '../logs/logger.service.js';
import { SupabaseService } from '../services/supabase.service.js';
import { fetchWithRetry } from './river.collector.js';

// Vazão real do rio (m³/s), direto da telemetria da ANA. A mesma API já usada pras barragens
// também devolve <Vazao> pras estações de nível dos rios, calculada pela curva-chave oficial da
// ANA/CPRM — só precisa do código da estação (coluna cities.estacao_ana). Isso é INDEPENDENTE do
// pipeline de nível (river.collector.ts): não escreve em cities/river_levels, só enriquece a
// leitura com a vazão quando o código existe, sem risco de repetir o bug da Cachoeira do Sul.
export interface RiverFlowReading {
  cityId: string;
  cityName: string;
  vazaoM3s: number | null;
  nivelM: number | null;
  chuvaMm: number | null;
  recordedAt: string | null;
}

export function parseAnaLatest(xml: string): { vazao: number | null; nivel: number | null; chuva: number | null; dateStr: string | null } | null {
  const block = /<DadosHidrometereologicos[^>]*>([\s\S]*?)<\/DadosHidrometereologicos>/.exec(xml);
  if (!block) return null;
  const dt = /<DataHora>\s*([^<]*?)\s*<\/DataHora>/.exec(block[1])?.[1] || null;
  const vazaoStr = /<Vazao>\s*([^<]*?)\s*<\/Vazao>/.exec(block[1])?.[1];
  const nivelStr = /<Nivel>\s*([^<]*?)\s*<\/Nivel>/.exec(block[1])?.[1];
  const chuvaStr = /<Chuva>\s*([^<]*?)\s*<\/Chuva>/.exec(block[1])?.[1];
  const vazao = vazaoStr ? Number(vazaoStr) : NaN;
  const nivelCm = nivelStr ? Number(nivelStr) : NaN;
  const chuva = chuvaStr ? Number(chuvaStr) : NaN;
  return {
    vazao: isNaN(vazao) ? null : vazao,
    nivel: isNaN(nivelCm) ? null : Number((nivelCm / 100).toFixed(2)),
    chuva: isNaN(chuva) ? null : chuva,
    dateStr: dt
  };
}

// "2026-09-29 11:00:00" (hora de Brasília) -> ISO em UTC
export function parseAnaDate(dateStr: string): string | null {
  const t = new Date(`${dateStr.trim().replace(' ', 'T')}-03:00`).getTime();
  return isNaN(t) ? null : new Date(t).toISOString();
}

export async function fetchAnaFlow(codEstacao: string): Promise<{ vazao: number | null; nivel: number | null; chuva: number | null; recordedAt: string | null } | null> {
  const brDate = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const dataFim = brDate(new Date());
  const dataInicio = brDate(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const url = `https://telemetriaws1.ana.gov.br/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${codEstacao}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;
  const response = await fetchWithRetry(url, {}, 2, 800, 15000);
  const xml = await response.text();
  const latest = parseAnaLatest(xml);
  if (!latest) return null;
  return {
    vazao: latest.vazao,
    nivel: latest.nivel,
    chuva: latest.chuva,
    recordedAt: latest.dateStr ? parseAnaDate(latest.dateStr) : null
  };
}

export class FlowCollector {
  private static PREFIX = 'FlowCollector';

  // Busca a vazão de toda cidade que já tenha um código de estação ANA cadastrado
  // (cities.estacao_ana) — hoje só Lajeado (86879300), mas é extensível: basta preencher a
  // coluna pra qualquer outra cidade que a coleta passa a incluir ela automaticamente.
  public static async collectAll(): Promise<RiverFlowReading[]> {
    const client = SupabaseService.getClient();
    const { data, error } = await client
      .from('cities')
      .select('id, name, estacao_ana')
      .not('estacao_ana', 'is', null);

    if (error) {
      LoggerService.warn(this.PREFIX, `Falha ao listar cidades com estação ANA: ${error.message}`);
      return [];
    }

    const cities = (data || []) as { id: string; name: string; estacao_ana: string }[];
    const results = await Promise.all(
      cities.map(async (city): Promise<RiverFlowReading> => {
        try {
          const flow = await fetchAnaFlow(city.estacao_ana);
          return {
            cityId: city.id,
            cityName: city.name,
            vazaoM3s: flow?.vazao ?? null,
            nivelM: flow?.nivel ?? null,
            chuvaMm: flow?.chuva ?? null,
            recordedAt: flow?.recordedAt ?? null
          };
        } catch (err: any) {
          LoggerService.warn(this.PREFIX, `${city.name} (ANA ${city.estacao_ana}) | falha ao buscar vazão: ${err?.message || err}`);
          return { cityId: city.id, cityName: city.name, vazaoM3s: null, nivelM: null, chuvaMm: null, recordedAt: null };
        }
      })
    );
    return results;
  }
}
