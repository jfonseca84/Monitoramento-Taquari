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
    description: `Recorde absoluto da série de Lajeado: 33,67 m na régua equivalente do posto atual (86879300), nivelado pelo SGB. Pico em 2 de maio de 2024. Superou a cheia de setembro de 2023 em 4,14 m e a de maio de 1941 em 4,80 m. Um relatório técnico da Defesa Civil estadual, apresentado ao Ministério Público (MPRS), contabilizou 47 mortes por enchente e deslizamentos em 14 municípios do Vale do Taquari. Duração, nível médio, chuva e vazão desta cheia não constam no catálogo. Fonte: ${SGB_2024}.`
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
    description: `1ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 28,98 m). Nível observado: 29,53 m no posto atual 86879300 (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Superou a cheia de maio de 1941 em cerca de 66 cm pelo monitoramento sistemático (ou cerca de 51 cm pelas marcas históricas do prédio do CEAT); muito provavelmente foi a maior em Lajeado desde pelo menos 1873. O nível de 29,53 m foi confirmado pelo SGB em levantamento topográfico. Segundo a Defesa Civil estadual, as enchentes de setembro de 2023 no Vale do Taquari deixaram 52 mortos (balanço de outubro de 2023, divulgado em estado.rs.gov.br). Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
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
    description: `2ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 28,39 m). Nível observado: 28,94 m no posto atual 86879300 (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Pico em 19/11/2023 (o SGB cita também 18/11 em uma das tabelas), 75 dias depois da de setembro. Ficou 7 cm acima da de 1941 na régua equivalente (28,94 m contra 28,87 m). Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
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
    description: `3ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 28,32 m). Nível observado: 22,72 m no posto antigo 86870000 (zero da régua a +5,60 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Foi o maior registro do monitoramento sistemático até 2023. O número de 29,92 m repetido por décadas estava errado (estimativa equivocada do zero da régua do antigo posto): o nível real, confirmado por marcas físicas de inundação, é 28,87 m na régua equivalente atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1956-04',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Abr/1956', year: 1956, month: 'Abr', maxLevel: 27.81,
    peakDateTime: '05/04/1956', shortPeak: '05/04/1956',
    description: `4ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 27,26 m). Nível observado: 21,66 m no posto antigo 86870000 (zero da régua a +5,60 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2020-07',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jul/2020', year: 2020, month: 'Jul', maxLevel: 27.39,
    peakDateTime: '09/07/2020', shortPeak: '09/07/2020',
    description: `5ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 26,84 m). Nível observado: 27,39 m no posto atual 86879300 (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2001-10',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Out/2001', year: 2001, month: 'Out', maxLevel: 26.90,
    peakDateTime: '02/10/2001', shortPeak: '02/10/2001',
    description: `6ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 26,35 m). Nível observado: 26,90 m no Porto Fluvial de Estrela (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2011-07',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jul/2011', year: 2011, month: 'Jul', maxLevel: 26.85,
    peakDateTime: '22/07/2011', shortPeak: '22/07/2011',
    description: `7ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 26,30 m). Nível observado: 26,85 m no Porto Fluvial de Estrela (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2008-10',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Out/2008', year: 2008, month: 'Out', maxLevel: 26.65,
    peakDateTime: '27/10/2008', shortPeak: '27/10/2008',
    description: `8ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 26,10 m). Nível observado: 26,65 m no Porto Fluvial de Estrela (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1990-06',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jun/1990', year: 1990, month: 'Jun', maxLevel: 26.45,
    peakDateTime: '01/06/1990', shortPeak: '01/06/1990',
    description: `9ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,90 m). Nível observado: 26,45 m no Porto Fluvial de Estrela (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1946-01',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jan/1946', year: 1946, month: 'Jan', maxLevel: 26.35,
    peakDateTime: '26/01/1946', shortPeak: '26/01/1946',
    description: `10ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,80 m). Nível observado: 20,20 m no posto antigo 86870000 (zero da régua a +5,60 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1954-09',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Set/1954', year: 1954, month: 'Set', maxLevel: 26.30,
    peakDateTime: '22/09/1954', shortPeak: '22/09/1954',
    description: `11ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,75 m). Nível observado: 20,15 m no posto antigo 86870000 (zero da régua a +5,60 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2007-09',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Set/2007', year: 2007, month: 'Set', maxLevel: 26.25,
    peakDateTime: '24/09/2007', shortPeak: '24/09/2007',
    description: `12ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,70 m). Nível observado: 26,25 m no Porto Fluvial de Estrela (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-2001-07',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jul/2001', year: 2001, month: 'Jul', maxLevel: 26.20,
    peakDateTime: '21/07/2001', shortPeak: '21/07/2001',
    description: `13ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,65 m). Nível observado: 26,20 m no Porto Fluvial de Estrela (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1965-08',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Ago/1965', year: 1965, month: 'Ago', maxLevel: 25.85,
    peakDateTime: '21/08/1965', shortPeak: '21/08/1965',
    description: `14ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,30 m). Nível observado: 18,70 m no posto antigo 86870000 (zero da régua a +6,60 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1989-09',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Set/1989', year: 1989, month: 'Set', maxLevel: 25.85,
    peakDateTime: '25/09/1989', shortPeak: '25/09/1989',
    description: `15ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,30 m). Nível observado: 25,85 m no Porto Fluvial de Estrela (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1997-08',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Ago/1997', year: 1997, month: 'Ago', maxLevel: 25.60,
    peakDateTime: '04/08/1997', shortPeak: '04/08/1997',
    description: `16ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,05 m). Nível observado: 25,60 m no Porto Fluvial de Estrela (zero da régua a −0,55 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1959-06',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jun/1959', year: 1959, month: 'Jun', maxLevel: 25.58,
    peakDateTime: '23/06/1959', shortPeak: '23/06/1959',
    description: `17ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,03 m). Nível observado: 19,43 m no posto antigo 86870000 (zero da régua a +5,60 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1967-09',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Set/1967', year: 1967, month: 'Set', maxLevel: 25.55,
    peakDateTime: '20/09/1967', shortPeak: '20/09/1967',
    description: `18ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 25,00 m). Nível observado: 18,40 m no posto antigo 86870000 (zero da régua a +6,60 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  },
  {
    id: 'lajeado-1940-07',
    stationId: 'lajeado', stationName: 'Lajeado', riverName: 'Rio Taquari',
    monthYear: 'Jul/1940', year: 1940, month: 'Jul', maxLevel: 25.35,
    peakDateTime: '17/07/1940', shortPeak: '17/07/1940',
    description: `19ª maior cheia do rio Taquari em Lajeado entre 1939 e 2023 (ranking do SGB, por altitude ortométrica: 24,80 m). Nível observado: 19,20 m no posto antigo 86870000 (zero da régua a +5,60 m); o gráfico usa o nível convertido para a régua equivalente do posto atual. Duração, nível médio, chuva e vazão não constam nas fontes oficiais desta cheia. Fonte: ${UNIVATES_SGB_2024}.`
  }
];

// Histórico de cheias por cidade (chave = slug). Só há registros catalogados para Lajeado; as demais cidades
// aparecem sem dados na aba Histórico até serem incluídas aqui, com fonte oficial verificável.
export const HISTORICAL_FLOODS_BY_CITY: Record<string, HistoricalFloodEvent[]> = {
  lajeado: LAJEADO_HISTORICAL_FLOODS
};
