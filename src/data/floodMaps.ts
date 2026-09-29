// Manchas de inundação por cota (nível da régua do posto Estrela, ANA 86879300), para Lajeado.
// Imagens em public/geo/mancha/<cidade>/. Duas fontes:
//  - 'sgb': mancha oficial do Serviço Geológico do Brasil (extraída dos PDFs "Nível XXm"); só as cotas que existirem
//  - 'proto': protótipo calculado a partir do modelo de elevação Copernicus de 30 m (aproximação, não oficial)

export type ManchaSource = 'sgb' | 'proto';

export interface Bounds {
  south: number;
  north: number;
  west: number;
  east: number;
}

export interface CityFloodMaps {
  center: [number, number];
  zoom: number;
  minCota: number;
  maxCota: number;
  sgb: { cotas: number[]; bounds: Bounds };
  proto: { cotas: number[]; bounds: Bounds };
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

export const FLOOD_MAPS: Record<string, CityFloodMaps> = {
  lajeado: {
    center: [-29.4735, -51.9745],
    zoom: 14,
    minCota: 19,
    maxCota: 34,
    sgb: {
      cotas: [19],
      bounds: { south: -29.491291606527085, north: -29.456143894003077, west: -51.9990564701429, east: -51.95057444642156 }
    },
    proto: {
      cotas: range(19, 34),
      bounds: { south: -29.56, north: -29.379722222222224, west: -52, east: -51.84 }
    }
  }
};

// A aba de cotas está ESCONDIDA no site publicado enquanto não é finalizada: só aparece em modo de
// desenvolvimento local ou onde a variável VITE_COTAS_ENABLED=true estiver configurada (ex: ambiente
// de teste no Railway), sem afetar produção. Para liberar ao público de vez, troque por true.
export const COTAS_ENABLED: boolean = import.meta.env.DEV || import.meta.env.VITE_COTAS_ENABLED === 'true';

export const hasFloodMaps = (slug?: string): boolean => COTAS_ENABLED && !!slug && !!FLOOD_MAPS[slug];

export const floodMapUrl = (slug: string, source: ManchaSource, cota: number): string => `/geo/mancha/${slug}/${source}-${cota}.png`;
