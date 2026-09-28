export interface HistoricalFloodEvent {
  id: string;
  stationId: string;
  stationName: string;
  riverName: string;
  monthYear: string;
  year: number;
  month: string;
  maxLevel: number; // metros, na régua equivalente do posto fluviométrico atual (86879300 - Estrela)
  peakDateTime: string;
  shortPeak: string;
  // Campos abaixo NÃO existem em nenhuma fonte oficial por evento (duração, chuva, vazão, volume
  // e propagação da onda entre cidades não são documentados para cheias históricas). Ficam
  // opcionais e ausentes de propósito — não preencher com estimativas ou números inventados.
  startDateTime?: string;
  endDateTime?: string;
  shortStart?: string;
  shortEnd?: string;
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
  isRecord?: boolean;
  is1941Cheia?: boolean;
  description?: string;
}

const SGB_2024 = 'Marcuzzo et al., "Inundação de Maio de 2024 no Rio Grande do Sul" (SGB/CPRM, 2024) — rigeo.sgb.gov.br/handle/doc/24939.11';
const UNIVATES_SGB_2024 = 'Moraes, Collischonn, Buffon, Eckhardt, "Revisão e consolidação da série histórica dos níveis das cheias do rio Taquari em Lajeado de 1939 a 2023" (SGB/UFRGS/Univates, 2024)';

// Níveis já convertidos para a régua equivalente do posto fluviométrico atual (86879300 - Estrela),
// que também serve de referência para Lajeado (a cidade não tem régua própria). Fonte de cada
// evento indicada em `description`. Nada aqui foi estimado — só datas e cotas documentadas.
export const LAJEADO_HISTORICAL_FLOODS: HistoricalFloodEvent[] = [
  {
    id: 'lajeado-2024-05',
    stationId: 'lajeado',
    stationName: 'Lajeado',
    riverName: 'Rio Taquari',
    monthYear: 'Mai/2024',
    year: 2024,
    month: 'Mai',
    maxLevel: 33.67,
    peakDateTime: '02/05/2024',
    shortPeak: '02/05/2024',
    isRecord: true,
    description: `Recorde histórico absoluto da série (desde 1939). Cota nivelada oficialmente pelo SGB a partir da estação de Estrela (86879300), usada como referência para Lajeado. Superou a cheia de setembro/2023 em 4,14 m e a de maio/1941 em 4,80 m. Fonte: ${SGB_2024}.`
  },
  {
    id: 'lajeado-2023-09',
    stationId: 'lajeado',
    stationName: 'Lajeado',
    riverName: 'Rio Taquari',
    monthYear: 'Set/2023',
    year: 2023,
    month: 'Set',
    maxLevel: 29.53,
    peakDateTime: '05/09/2023',
    shortPeak: '05/09/2023',
    description: `Até maio/2024, era a maior cheia da série desde 1939 — superou a marca de 1941 (66 cm a mais, segundo o monitoramento sistemático). Provocou 52 mortes ao longo do rio Taquari. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2023-11',
    stationId: 'lajeado',
    stationName: 'Lajeado',
    riverName: 'Rio Taquari',
    monthYear: 'Nov/2023',
    year: 2023,
    month: 'Nov',
    maxLevel: 28.94,
    peakDateTime: '19/11/2023',
    shortPeak: '19/11/2023',
    description: `Segunda grande cheia de 2023, 74 dias após a de setembro. Ficou praticamente empatada com a cheia histórica de 1941. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1941-05',
    stationId: 'lajeado',
    stationName: 'Lajeado',
    riverName: 'Rio Taquari',
    monthYear: 'Mai/1941',
    year: 1941,
    month: 'Mai',
    maxLevel: 28.87,
    peakDateTime: '05/05/1941',
    shortPeak: '05/05/1941',
    is1941Cheia: true,
    description: `Cheia histórica que foi o maior registro da bacia por mais de 80 anos, até ser superada em 2023 e 2024. Valor corrigido: o número de 29,92 m repetido por décadas em diversas publicações estava errado (erro na estimativa do zero da régua do antigo posto 86870000) — o nível real, confirmado por marcas físicas de inundação, foi 28,87 m na régua equivalente atual. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1956-04',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Abr/1956', year: 1956, month: 'Abr', maxLevel: 27.81,
    peakDateTime: '05/04/1956', shortPeak: '05/04/1956',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2020-07',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jul/2020', year: 2020, month: 'Jul', maxLevel: 27.39,
    peakDateTime: '09/07/2020', shortPeak: '09/07/2020',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2001-10',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Out/2001', year: 2001, month: 'Out', maxLevel: 26.90,
    peakDateTime: '02/10/2001', shortPeak: '02/10/2001',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2011-07',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jul/2011', year: 2011, month: 'Jul', maxLevel: 26.85,
    peakDateTime: '22/07/2011', shortPeak: '22/07/2011',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2008-10',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Out/2008', year: 2008, month: 'Out', maxLevel: 26.65,
    peakDateTime: '27/10/2008', shortPeak: '27/10/2008',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1990-06',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jun/1990', year: 1990, month: 'Jun', maxLevel: 26.45,
    peakDateTime: '01/06/1990', shortPeak: '01/06/1990',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1946-01',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jan/1946', year: 1946, month: 'Jan', maxLevel: 26.35,
    peakDateTime: '26/01/1946', shortPeak: '26/01/1946',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1954-09',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Set/1954', year: 1954, month: 'Set', maxLevel: 26.30,
    peakDateTime: '22/09/1954', shortPeak: '22/09/1954',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2007-09',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Set/2007', year: 2007, month: 'Set', maxLevel: 26.25,
    peakDateTime: '24/09/2007', shortPeak: '24/09/2007',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2001-07',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jul/2001', year: 2001, month: 'Jul', maxLevel: 26.20,
    peakDateTime: '21/07/2001', shortPeak: '21/07/2001',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1965-08',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Ago/1965', year: 1965, month: 'Ago', maxLevel: 25.85,
    peakDateTime: '21/08/1965', shortPeak: '21/08/1965',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1989-09',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Set/1989', year: 1989, month: 'Set', maxLevel: 25.85,
    peakDateTime: '25/09/1989', shortPeak: '25/09/1989',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1997-08',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Ago/1997', year: 1997, month: 'Ago', maxLevel: 25.60,
    peakDateTime: '04/08/1997', shortPeak: '04/08/1997',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1959-06',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jun/1959', year: 1959, month: 'Jun', maxLevel: 25.58,
    peakDateTime: '23/06/1959', shortPeak: '23/06/1959',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1967-09',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Set/1967', year: 1967, month: 'Set', maxLevel: 25.55,
    peakDateTime: '20/09/1967', shortPeak: '20/09/1967',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1940-07',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jul/1940', year: 1940, month: 'Jul', maxLevel: 25.35,
    peakDateTime: '17/07/1940', shortPeak: '17/07/1940',
    description: `Fonte: ${UNIVATES_SGB_2024}.`
  }
];

// Histórico de cheias por cidade (chave = slug). Só há registros catalogados para Lajeado; as demais cidades
// aparecem sem dados na aba Histórico até serem incluídas aqui, com fonte oficial verificável.
export const HISTORICAL_FLOODS_BY_CITY: Record<string, HistoricalFloodEvent[]> = {
  lajeado: LAJEADO_HISTORICAL_FLOODS
};
