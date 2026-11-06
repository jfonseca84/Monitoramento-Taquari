import { LoggerService } from '../logs/logger.service.js';
import { SupabaseService } from '../services/supabase.service.js';
import { anaGate, ANA_BASE_URL } from '../services/source-gates.js';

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
  const url = `${ANA_BASE_URL}/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${codEstacao}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;
  // Mesmo portão da ANA usado pelo nível e pela chuva: limite de consultas simultâneas, fila, backoff e disjuntor
  const xml = await anaGate.fetchText(url, {}, { priority: 1 });
  const latest = parseAnaLatest(xml);
  if (!latest) return null;
  return {
    vazao: latest.vazao,
    nivel: latest.nivel,
    chuva: latest.chuva,
    recordedAt: latest.dateStr ? parseAnaDate(latest.dateStr) : null
  };
}

export interface AnaFlowWindow {
  avgM3s: number;
  volumeBillionM3: number;
  samples: number;
}

/**
 * Vazão MEDIDA pela ANA (curva-chave oficial) de UMA estação num intervalo de datas já encerrado
 * (ex.: o período de uma cheia passada). Igual a fetchAnaRainWindow (river.collector.ts), mas pra
 * vazão: devolve a média e o volume escoado no período, integrando por trapézios entre leituras
 * sucessivas — nunca estimado, só o que a ANA mediu de fato.
 */
export async function fetchAnaFlowWindow(stationCode: string, fromMs: number, toMs: number, status?: { failed?: boolean }): Promise<AnaFlowWindow | null> {
  const brDate = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const dataInicio = brDate(fromMs - 24 * 60 * 60 * 1000);
  const dataFim = brDate(toMs + 24 * 60 * 60 * 1000);
  const url = `${ANA_BASE_URL}/ServiceANA.asmx/DadosHidrometeorologicos?CodEstacao=${stationCode}&DataInicio=${encodeURIComponent(dataInicio)}&DataFim=${encodeURIComponent(dataFim)}`;

  try {
    const xml = await anaGate.fetchText(url, {}, { priority: 2 });
    const samples: { ms: number; vazao: number }[] = [];
    for (const block of xml.matchAll(/<DadosHidrometereologicos[^>]*>([\s\S]*?)<\/DadosHidrometereologicos>/g)) {
      const dt = /<DataHora>\s*([^<]*?)\s*<\/DataHora>/.exec(block[1])?.[1];
      const vazaoStr = /<Vazao>\s*([^<]*?)\s*<\/Vazao>/.exec(block[1])?.[1];
      if (!dt || !vazaoStr) continue;
      const vazao = Number(vazaoStr);
      const ms = new Date(dt.replace(' ', 'T') + '-03:00').getTime();
      if (isNaN(vazao) || isNaN(ms) || vazao < 0 || ms < fromMs || ms > toMs) continue;
      samples.push({ ms, vazao });
    }
    if (samples.length < 2) return null;
    samples.sort((a, b) => a.ms - b.ms);

    // Integração por trapézios: volume (m³) = soma, entre leituras seguidas, da vazão média × o
    // tempo (s) entre elas. A média do período sai do próprio volume (mais correto que uma média
    // simples quando o intervalo entre leituras varia por causa de alguma falha pontual da ANA).
    let volumeM3 = 0;
    for (let i = 1; i < samples.length; i++) {
      const dtSeconds = (samples[i].ms - samples[i - 1].ms) / 1000;
      volumeM3 += ((samples[i].vazao + samples[i - 1].vazao) / 2) * dtSeconds;
    }
    const durationSeconds = (samples[samples.length - 1].ms - samples[0].ms) / 1000;
    if (durationSeconds <= 0) return null;

    return {
      avgM3s: Number((volumeM3 / durationSeconds).toFixed(1)),
      volumeBillionM3: Number((volumeM3 / 1e9).toFixed(3)),
      samples: samples.length
    };
  } catch {
    if (status) status.failed = true;
    return null;
  }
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

    // Busca uma estação de cada vez (não em paralelo): disparar todas juntas contra a mesma API
    // da ANA gera picos de requisição que ela derruba/limita em momentos de alta demanda (como
    // durante uma enchente, quando várias fontes consultam a ANA ao mesmo tempo) — resultado:
    // algumas estações vinham com vazão null num ciclo só por causa disso, não por falta do dado.
    const results: RiverFlowReading[] = [];
    for (const city of cities) {
      try {
        const flow = await fetchAnaFlow(city.estacao_ana);
        results.push({
          cityId: city.id,
          cityName: city.name,
          vazaoM3s: flow?.vazao ?? null,
          nivelM: flow?.nivel ?? null,
          chuvaMm: flow?.chuva ?? null,
          recordedAt: flow?.recordedAt ?? null
        });
      } catch (err: any) {
        LoggerService.warn(this.PREFIX, `${city.name} (ANA ${city.estacao_ana}) | falha ao buscar vazão: ${err?.message || err}`);
        results.push({ cityId: city.id, cityName: city.name, vazaoM3s: null, nivelM: null, chuvaMm: null, recordedAt: null });
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return results;
  }

  // Grava o histórico em river_flow_readings — pra ter o dado salvo pra sempre (análise futura de
  // cheias), não só em cache de memória. Roda de forma independente do pipeline de nível.
  public static async executeCollection(): Promise<{ success: boolean; rowsUpserted: number; errors: string[] }> {
    const errors: string[] = [];
    const readings = await this.collectAll();

    const rows = readings
      .filter((r) => r.vazaoM3s !== null && r.recordedAt !== null)
      .map((r) => ({
        city_id: r.cityId,
        recorded_at: r.recordedAt as string,
        vazao_m3s: r.vazaoM3s,
        nivel_m: r.nivelM,
        chuva_mm: r.chuvaMm,
        source_origin: 'telemetria.ana.gov.br'
      }));

    if (rows.length === 0) {
      if (readings.length > 0) errors.push('Nenhuma leitura de vazão válida pra gravar neste ciclo.');
      return { success: errors.length === 0, rowsUpserted: 0, errors };
    }

    const ok = await SupabaseService.batchUpsertRiverFlow(rows);
    if (!ok) errors.push('Erro na inserção em lote de river_flow_readings.');

    return { success: ok, rowsUpserted: ok ? rows.length : 0, errors };
  }
}
