// Histórico de chuvas volumosas e cotas máximas da bacia Taquari-Antas.
// Fonte: registros públicos do perfil @enchentesnotaquari (trabalho voluntário). Dados de chuva = estações do
// CEMADEN (exceto "afluentes menores"); cotas = Ceran, SGB ou réguas das prefeituras. Digitado em 28/11/2026.
// Serve de régua para calibrar os avisos de chuva (média da bacia) e fica disponível em /api/flood-history.

export type SubBasin = 'Rio das Antas' | 'Rio da Prata' | 'Rio Carreiro' | 'Rio Guaporé' | 'Rio Forqueta' | 'Rio Taquari' | 'Afluentes menores';

/** [sub-bacia, estação, mm acumulados na janela do evento] */
export type RainRow = [SubBasin, string, number];

export interface FloodEvent {
  id: string;
  /** dia do pico/ocorrência */
  date: string;
  title: string;
  flood: boolean;
  /** janela da chuva registrada */
  window: string;
  windowHours: number;
  rain: RainRow[];
  /** cotas máximas em metros; vazões das PCHs em m³/s; null = sem dados */
  peaks: Record<string, number | null>;
  notes?: string;
}

const A: SubBasin = 'Rio das Antas', P: SubBasin = 'Rio da Prata', C: SubBasin = 'Rio Carreiro', G: SubBasin = 'Rio Guaporé',
  F: SubBasin = 'Rio Forqueta', T: SubBasin = 'Rio Taquari', M: SubBasin = 'Afluentes menores';

export const PEAK_LABELS: Record<string, string> = {
  castroAlvesM3s: 'PCH Castro Alves (m³/s)', quatorzeJulhoM3s: 'PCH 14 de Julho (m³/s)', guapore: 'Rio Guaporé', carreiro: 'Rio Carreiro',
  forqueta: 'Rio Forqueta (Barra do Fão)', antas: 'Rio das Antas (Santa Tereza/Linha José Júlio)', santaTereza: 'Santa Tereza', mucum: 'Muçum',
  encantado: 'Encantado', rocaSales: 'Roca Sales', colinas: 'Colinas', arroioDoMeio: 'Arroio do Meio', lajeado: 'Lajeado', estrela: 'Estrela',
  bomRetiro: 'Bom Retiro do Sul', mariante: 'Porto Mariante', taquari: 'Taquari'
};

export const FLOOD_HISTORY: FloodEvent[] = [
  {
    id: '2025-06-19', date: '2025-06-19', title: 'Enchente de 19/06/2025', flood: true,
    window: 'noite de 16/06 ao meio-dia de 19/06/2025 (com pausa de muitas horas entre terça e quarta)', windowHours: 60,
    rain: [
      [F, 'Soledade', 250], [G, 'Guaporé', 220], [F, 'Fontoura Xavier', 220], [C, 'Serafina Corrêa', 205], [G, 'Veranópolis', 190],
      [P, 'Antônio Prado', 190], [M, 'Nova Bréscia', 180], [T, 'Lajeado', 180], [T, 'Colinas', 170], [T, 'Muçum', 150], [A, 'São Marcos', 130],
      [A, 'Vacaria', 105], [T, 'Santa Tereza', 100], [A, 'Passo Fundo', 90], [T, 'Encantado', 70]
    ],
    peaks: { castroAlvesM3s: 1295, quatorzeJulhoM3s: 3414, forqueta: 6.14, antas: 12.56, santaTereza: 10.89, mucum: 13.06, encantado: 11.72, rocaSales: 13.55, colinas: 30.98, arroioDoMeio: 27.5, lajeado: null, estrela: 22.65, bomRetiro: 17.07, mariante: 13.89, taquari: 9.22 },
    notes: 'Pico em Estrela 18 h após o pico de vazão na Castro Alves e 11 h após o pico em Encantado (normalmente é menos; desta vez as cabeceiras contribuíram menos). Vacaria aparece duas vezes na fonte (105 e 85 mm).'
  },
  {
    id: '2026-05-01', date: '2026-05-02', title: 'Chuva volumosa de 01–02/05/2026 (sem enchente)', flood: false,
    window: '16h de 01/05 às 08h de 02/05/2026', windowHours: 16,
    rain: [
      [A, 'Jaquirana', 50], [A, 'São Francisco de Paula', 62], [A, 'Vacaria', 42], [A, 'Flores da Cunha', 82], [A, 'Ipê', 87],
      [P, 'Muitos Capões', 30], [P, 'André da Rocha', 62], [P, 'Antônio Prado', 87],
      [C, 'David Canabarro', 41], [C, 'Nova Bassano', 79], [C, 'Serafina Corrêa', 43],
      [G, 'Marau', 42], [G, 'Guaporé', 109], [G, 'Dois Lajeados', 110],
      [F, 'Soledade', 70], [F, 'Arvorezinha', 129], [F, 'Fontoura Xavier', 88],
      [T, 'Cotiporã', 78], [T, 'Santa Tereza', 85], [T, 'Muçum', 86], [T, 'Roca Sales', 74], [T, 'Arroio do Meio', 61], [T, 'Cruzeiro do Sul', 95],
      [M, 'Nova Bréscia', 90], [M, 'Boa Vista do Sul', 67], [M, 'Poço das Antas', 62], [M, 'Boqueirão do Leão', 84], [M, 'Mato Leitão', 107]
    ],
    peaks: {},
    notes: 'Chuva forte e concentrada sem enchente: referência do limite entre "chuva forte" e "cheia".'
  },
  {
    id: '2026-07-22', date: '2026-07-22', title: 'Enchente de 22/07/2026', flood: true,
    window: '00h de 20/07 às 00h de 22/07/2026', windowHours: 48,
    rain: [
      [A, 'Jaquirana', 166], [A, 'São Francisco de Paula', 161], [A, 'Vacaria', 170], [A, 'Flores da Cunha', 143], [A, 'Ipê', 173],
      [P, 'Muitos Capões', 192], [P, 'André da Rocha', 212], [P, 'Antônio Prado', 172],
      [C, 'David Canabarro', 205], [C, 'Nova Bassano', 178], [C, 'Serafina Corrêa', 136],
      [G, 'Marau', 222], [G, 'Guaporé', 155], [G, 'Dois Lajeados', 137],
      [F, 'Soledade', 136], [F, 'Arvorezinha', 188], [F, 'Fontoura Xavier', 120],
      [T, 'Cotiporã', 157], [T, 'Santa Tereza', 138], [T, 'Muçum', 116], [T, 'Roca Sales', 112], [T, 'Arroio do Meio', 126], [T, 'Cruzeiro do Sul', 111],
      [M, 'Ilópolis', 162], [M, 'Boa Vista do Sul', 130], [M, 'Poço das Antas', 140], [M, 'Boqueirão do Leão', 128]
    ],
    peaks: { castroAlvesM3s: 5620, quatorzeJulhoM3s: 9387, guapore: 7.02, carreiro: null, antas: 20.32, santaTereza: 17.46, mucum: 19.29, encantado: 17.08, rocaSales: 18.95, colinas: 35.9, arroioDoMeio: 29.23, lajeado: 24.77, estrela: 24.77, mariante: 14.48, taquari: 9.67 }
  },
  {
    id: '2026-07-29', date: '2026-07-29', title: 'Enchente de 29/07/2026', flood: true,
    window: '18h de 27/07 às 06h de 29/07/2026', windowHours: 36,
    rain: [
      [A, 'Jaquirana', 104], [A, 'São Francisco de Paula', 97], [A, 'Vacaria', 149], [A, 'Flores da Cunha', 102], [A, 'Ipê', 67],
      [P, 'Muitos Capões', 115], [P, 'André da Rocha', 145], [P, 'Antônio Prado', 149],
      [C, 'David Canabarro', 109], [C, 'Nova Bassano', 146], [C, 'Serafina Corrêa', 105],
      [G, 'Marau', 132], [G, 'Guaporé', 200], [G, 'Dois Lajeados', 98],
      [F, 'Soledade', 233], [F, 'Arvorezinha', 253], [F, 'Fontoura Xavier', 172],
      [T, 'Cotiporã', 145], [T, 'Santa Tereza', 152], [T, 'Muçum', 152], [T, 'Roca Sales', 109], [T, 'Arroio do Meio', 125], [T, 'Cruzeiro do Sul', 103],
      [M, 'Ilópolis', 212], [M, 'Boa Vista do Sul', 119], [M, 'Poço das Antas', 112], [M, 'Boqueirão do Leão', 160]
    ],
    peaks: { castroAlvesM3s: 3343, quatorzeJulhoM3s: 6211, guapore: null, carreiro: 7.92, forqueta: 7.32, antas: 15.94, santaTereza: 13.4, mucum: 15.2, encantado: 13.72, rocaSales: 15.53, colinas: 33.2, arroioDoMeio: 28.13, lajeado: 23.99, estrela: 24.6, bomRetiro: 18.16, mariante: 14.24, taquari: 9.84 }
  },
  {
    id: '2026-09-22', date: '2026-09-22', title: 'Enchente de 22/09/2026', flood: true,
    window: 'principalmente das 5h às 15h de 21/09/2026', windowHours: 10,
    rain: [
      [A, 'Jaquirana', 168], [A, 'São Francisco de Paula', 121], [A, 'Vacaria', 52], [A, 'Flores da Cunha', 170], [A, 'Ipê', 109],
      [P, 'Muitos Capões', 54], [P, 'André da Rocha', 40], [P, 'Antônio Prado', 133],
      [C, 'David Canabarro', 17], [C, 'Nova Bassano', 117], [C, 'Serafina Corrêa', 105],
      [G, 'Marau', 50], [G, 'Guaporé', 133], [G, 'Dois Lajeados', 103],
      [F, 'Soledade', 110], [F, 'Arvorezinha', 134], [F, 'Fontoura Xavier', 84],
      [T, 'Cotiporã', 117], [T, 'Santa Tereza', 167], [T, 'Muçum', 135], [T, 'Roca Sales', 94], [T, 'Arroio do Meio', 105], [T, 'Cruzeiro do Sul', 107],
      [M, 'Ilópolis', 122], [M, 'Boa Vista do Sul', 111], [M, 'Poço das Antas', 119], [M, 'Boqueirão do Leão', 122]
    ],
    peaks: { castroAlvesM3s: 9832, quatorzeJulhoM3s: 11764, guapore: 6.62, carreiro: 5.66, forqueta: 5.6, antas: 20.2, santaTereza: 17.16, mucum: 18.6, encantado: 16.43, rocaSales: 18.26, colinas: 35.34, arroioDoMeio: 29.4, lajeado: 24.46, estrela: 24.46, bomRetiro: 18.4, mariante: 14.27, taquari: 9.02 },
    notes: 'Chuva curta e intensa: 107 mm de média em apenas 10 h nos pluviômetros do CEMADEN (as nossas estações mediram 105 mm em 72 h e 46 mm em 24 h).'
  },
  {
    id: '2026-09-29', date: '2026-09-29', title: 'Enchente de 29/09/2026', flood: true,
    window: '27/09 a 29/09/2026, três episódios separados por intervalos de cerca de 10 h (60 h de instabilidade)', windowHours: 60,
    rain: [
      [A, 'Jaquirana', 106], [A, 'São Francisco de Paula', 77], [A, 'Vacaria', 114], [A, 'Flores da Cunha', 132], [A, 'Ipê', 175],
      [P, 'Muitos Capões', 135], [P, 'André da Rocha', 172], [P, 'Antônio Prado', 159],
      [C, 'David Canabarro', 131], [C, 'Nova Bassano', 183], [C, 'Serafina Corrêa', 137],
      [G, 'Marau', 157], [G, 'Guaporé', 166], [G, 'Dois Lajeados', 161],
      [F, 'Soledade', 188], [F, 'Arvorezinha', 235], [F, 'Fontoura Xavier', 189],
      [T, 'Cotiporã', 153], [T, 'Santa Tereza', 140], [T, 'Muçum', 137], [T, 'Roca Sales', 154], [T, 'Arroio do Meio', 146], [T, 'Cruzeiro do Sul', 135],
      [M, 'Ilópolis', 198], [M, 'Boa Vista do Sul', 131], [M, 'Poço das Antas', 102], [M, 'Boqueirão do Leão', 194]
    ],
    peaks: { castroAlvesM3s: 3295, quatorzeJulhoM3s: 6155, guapore: 6.08, carreiro: 7.18, forqueta: 5.97, antas: 15.88, santaTereza: 13.29, mucum: 15.39, encantado: 13.52, rocaSales: 15.48, colinas: 32.86, arroioDoMeio: 27.55, lajeado: 23.32, estrela: 23.32, bomRetiro: 17.7, mariante: 14.03, taquari: 9.33 }
  }
];

/** Média de chuva (mm) de todas as estações listadas do evento */
export function eventRainAverage(ev: FloodEvent): number {
  return ev.rain.reduce((s, r) => s + r[2], 0) / ev.rain.length;
}
