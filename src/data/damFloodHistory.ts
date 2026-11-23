// Histórico MANUAL das barragens do rio das Antas em cheias passadas.
//
// O Centro de Análises (aba Hidrológico, quadro "Barragens nas últimas cheias") calcula sozinho a maior vazão
// liberada por cada usina nas cheias que ainda estão dentro da janela guardada pelo servidor (60 dias).
// Cheias mais antigas, como a de maio de 2024, só aparecem com número se forem lançadas aqui.
//
// Regras:
//  - Só valores documentados (boletins da CERAN, ONS, ANA, relatórios oficiais). Nada estimado.
//  - Uma linha por usina e por cheia. `peakDate` = data do pico da cheia no rio (AAAA-MM-DD, horário de Brasília);
//    ela liga o registro à cheia da lista quando as datas ficam a até 4 dias uma da outra.
//  - `maxOutflowM3s` = maior vazão defluente (turbinada + vertida) da usina durante a cheia, em m³/s.
//  - `source` = de onde veio o número, para quem quiser conferir.

export type DamCode = 'UHCA' | 'UHMC' | 'UHQJ'; // Castro Alves, Monte Claro, 14 de Julho

export interface DamFloodRecord {
  /** Nome da cheia como deve aparecer no quadro, ex.: "Enchente de maio de 2024" */
  eventLabel: string;
  /** Data do pico da cheia no rio (AAAA-MM-DD) */
  peakDate: string;
  code: DamCode;
  /** Maior vazão defluente da usina durante a cheia (m³/s) */
  maxOutflowM3s: number;
  /** Data e hora do máximo da usina, se o documento trouxer (ISO, opcional) */
  maxAt?: string;
  source: string;
  /** Linha fixa de comparação: aparece sempre no topo do quadro, fora da lista de cheias da estação */
  reference?: boolean;
  /** O valor é o último publicado, não o máximo: a vazão continuou subindo depois (mostra "≥") */
  atLeast?: boolean;
}

// Enchente histórica de maio de 2024: a CERAN publicou boletins de hora em hora até a manhã de 01/05/2024.
// O último encontrado é o das 7h; depois as vazões continuaram subindo até o rompimento parcial da barragem
// 14 de Julho, às 13h40 de 02/05/2024, e não há boletim publicado com o máximo de cada usina.
// Quando houver o número oficial do pico (CERAN, ONS ou ANA), trocar aqui e tirar `atLeast`.
const BOLETIM_2024 = 'CERAN, boletim de 01/05/2024 às 7h (publicado pelo Grupo A Hora em 01/05/2024)';

export const DAM_FLOOD_HISTORY: DamFloodRecord[] = [
  { eventLabel: 'Enchente histórica de maio/2024', peakDate: '2024-05-02', code: 'UHCA', maxOutflowM3s: 2869, maxAt: '2024-05-01T07:00:00-03:00', source: BOLETIM_2024, reference: true, atLeast: true },
  { eventLabel: 'Enchente histórica de maio/2024', peakDate: '2024-05-02', code: 'UHMC', maxOutflowM3s: 4046, maxAt: '2024-05-01T07:00:00-03:00', source: BOLETIM_2024, reference: true, atLeast: true },
  { eventLabel: 'Enchente histórica de maio/2024', peakDate: '2024-05-02', code: 'UHQJ', maxOutflowM3s: 4938, maxAt: '2024-05-01T07:00:00-03:00', source: BOLETIM_2024, reference: true, atLeast: true },
];
