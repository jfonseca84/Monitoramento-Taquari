import { useEffect, useMemo, useState } from 'react';
import { useRefreshTick } from './refreshBus';
import { City } from '../types';
import { HISTORICAL_FLOODS_BY_CITY, HistoricalFloodEvent } from '../data/historicalFloodsData';

const TZ = 'America/Sao_Paulo';
const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

interface FloodEventRow {
  startAt: string;
  endAt: string;
  peakAt: string;
  peakLevel: number;
  ongoing: boolean;
  /** de onde veio a leitura do pico (ex.: 'Prefeitura de Lajeado / Defesa Civil'); count = leituras acima da cota que formam o evento */
  peakSource?: string;
  count?: number;
  durationFormatted?: string;
  durationDays?: number;
  avgLevel?: number;
  totalElevation?: number;
  accumulatedRainMm?: number;
  accumulatedRainPeriod?: string;
  maxRain24hMm?: number;
  maxRain24hDate?: string;
  avgFlowM3s?: number;
  volumeDischargedBillionM3?: number;
  /** 'parcial' = chuva e vazão da ANA ainda incompletas; a tela refaz a busca a cada batida até ficar 'completo' */
  enrichment?: 'completo' | 'parcial';
}

// Converte um episódio detectado pelo /api/flood-events (dados reais do river_levels: o nível
// ultrapassou a cota de inundação da cidade) para o formato usado no gráfico de histórico. Só usa
// campos medidos de verdade (início, pico, fim) — nada de chuva/vazão/duração estimadas.
const floodEventRowToEvent = (row: FloodEventRow, city: City): HistoricalFloodEvent => {
  const peak = new Date(row.peakAt);
  // Pico lançado por uma fonte oficial, com uma só leitura e sem acompanhamento: não há início nem fim medidos (a hora é a do próprio pico)
  const picoUnico = (row.count ?? 2) < 2 && !row.ongoing;
  const fmt = (iso: string) =>
    new Date(iso)
      .toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      .replace(', ', ' ');
  const monthIdx = Number(peak.toLocaleString('en-US', { timeZone: TZ, month: 'numeric' })) - 1;
  const year = Number(peak.toLocaleString('en-US', { timeZone: TZ, year: 'numeric' }));
  return {
    id: `live-${city.id}-${row.peakAt}`,
    stationId: city.slug,
    stationName: city.name,
    riverName: city.river || 'Rio Taquari',
    monthYear: `${MONTHS_PT[monthIdx]}/${year}`,
    year,
    month: MONTHS_PT[monthIdx],
    maxLevel: Number(row.peakLevel),
    peakDateTime: fmt(row.peakAt),
    shortPeak: fmt(row.peakAt),
    startDateTime: picoUnico ? undefined : fmt(row.startAt),
    endDateTime: picoUnico ? undefined : row.ongoing ? 'Em acompanhamento' : fmt(row.endAt),
    durationFormatted: row.durationFormatted,
    durationDays: row.durationDays,
    avgLevel: row.avgLevel,
    totalElevation: row.totalElevation,
    accumulatedRainMm: row.accumulatedRainMm,
    accumulatedRainPeriod: row.accumulatedRainPeriod,
    maxRain24hMm: row.maxRain24hMm,
    maxRain24hDate: row.maxRain24hDate,
    avgFlowM3s: row.avgFlowM3s,
    volumeDischargedBillionM3: row.volumeDischargedBillionM3,
    description: (() => {
      const cota = `${city.flood_level} m`;
      // Uma só leitura acima da cota: o pico foi informado por uma fonte oficial, sem medições ao longo do evento no banco
      if (picoUnico) {
        const quem = row.peakSource ? `informado por ${row.peakSource}` : 'registrado uma única vez';
        return `Pico ${quem} (passou da cota de inundação de ${cota}). Não há medições do nível ao longo deste evento no banco do site, por isso duração, nível médio e elevação não são calculados; chuva e vazão também ficam sem registro.`;
      }
      const parts: string[] = ['Duração, nível médio e elevação vêm das leituras reais do nível durante o evento'];
      if (row.accumulatedRainMm !== undefined) parts.push('a chuva, da medição por pluviômetro nas cabeceiras');
      if (row.avgFlowM3s !== undefined) parts.push('a vazão e o volume, da curva-chave oficial da ANA/CPRM na própria estação');
      const medidos = parts.join('; ') + '.';
      const faltando =
        row.avgFlowM3s === undefined
          ? ' Vazão e volume não aparecem aqui: esta cidade não tem estação de vazão própria cadastrada.'
          : '';
      return `Enchente detectada pelo monitoramento do site: começa na primeira leitura acima da cota de inundação (${cota}), o pico é acompanhado e ela termina na primeira leitura de volta na cota ou abaixo; voltar a passar da cota depois é outra enchente (repique). ${medidos}${faltando}`;
    })()
  };
};

const toTime = (peakDateTime: string) => {
  const datePart = peakDateTime.split(' ')[0];
  const [d, m, y] = datePart.split('/');
  return new Date(`${y}-${m}-${d}`).getTime();
};

/**
 * Histórico de cheias de uma cidade: catálogo oficial estático (fontes verificadas, até maio/2024)
 * + cheias reais detectadas depois disso pelo próprio monitoramento (river_levels), buscadas em
 * /api/flood-events. Assim o histórico nunca fica "parado no tempo": uma cheia nova aparece sozinha,
 * sem depender de alguém atualizar um arquivo manualmente.
 */
export function useFloodEvents(city: City | null | undefined): HistoricalFloodEvent[] {
  const [liveEvents, setLiveEvents] = useState<HistoricalFloodEvent[]>([]);
  const [partial, setPartial] = useState(false);
  const cityId = city?.id;
  // Evento com enriquecimento parcial: refaz a busca a cada batida até ficar completo. Completo: confere de vez em quando (a cada 5 batidas).
  const refreshTick = useRefreshTick(partial ? 1 : 5);

  useEffect(() => {
    setLiveEvents([]);
    setPartial(false);
  }, [cityId]);

  useEffect(() => {
    if (!city) return;
    let alive = true;
    fetch(`/api/flood-events?cityId=${encodeURIComponent(city.id)}`, { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((rows: FloodEventRow[]) => {
        if (!alive || !Array.isArray(rows)) return;
        setLiveEvents(rows.map((row) => floodEventRowToEvent(row, city)));
        setPartial(rows.some((row) => row.enrichment === 'parcial'));
      })
      .catch(() => {
        // falha de rede/servidor: mantém os últimos eventos válidos que já estão na tela
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cityId, refreshTick]);

  const catalogEvents = city ? HISTORICAL_FLOODS_BY_CITY[city.slug] ?? [] : [];

  return useMemo(() => {
    if (catalogEvents.length === 0) return liveEvents;
    const lastCatalogDate = Math.max(...catalogEvents.map((e) => toTime(e.peakDateTime)));
    const freshLive = liveEvents.filter((e) => toTime(e.peakDateTime) > lastCatalogDate);
    return [...catalogEvents, ...freshLive];
  }, [catalogEvents, liveEvents]);
}
