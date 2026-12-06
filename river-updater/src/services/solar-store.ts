// Ambiente MEDIDO pela rede da Defesa Civil RS, guardado na memória do servidor a cada rodada do clima (15 min). O site usa para saber se o céu está mesmo nublado:
//  - radiação solar (W/m²) da estação da cidade: de dia, comparada com a do céu limpo;
//  - "chuva por perto": alguma estação medida a até 40 km marcou chuva (1 h >= 0,1 mm); à noite, o nublado fica por um tempo depois da última chuva.
// Sem dado (falha na fonte, servidor recém-iniciado): o site usa a regra antiga.
export interface SolarReading {
  wm2: number;
  atMs: number;
  station: string;
}

export interface ChuvaPerto {
  /** Quando a rede foi consultada pela última vez com sucesso */
  checkedMs: number;
  /** Última vez que alguma estação a até 40 km mediu chuva (desde que o servidor iniciou); null = ainda não */
  lastRainMs: number | null;
}

const solar = new Map<string, SolarReading>();
const perto = new Map<string, ChuvaPerto>();
const FRESH_MS = 45 * 60_000;

export const SolarStore = {
  set(cityId: string, r: SolarReading) {
    solar.set(cityId, r);
  },
  /** Só devolve leitura de até 45 min (mais velha que isso não descreve o céu de agora) */
  get(cityId: string): SolarReading | null {
    const r = solar.get(cityId);
    return r && Date.now() - r.atMs <= FRESH_MS ? r : null;
  }
};

export const ChuvaPertoStore = {
  /** Registra uma consulta bem-sucedida; `choveu` renova a data da última chuva, senão ela é mantida */
  mark(cityId: string, choveu: boolean, nowMs = Date.now()) {
    const prev = perto.get(cityId);
    perto.set(cityId, { checkedMs: nowMs, lastRainMs: choveu ? nowMs : prev?.lastRainMs ?? null });
  },
  get(cityId: string): ChuvaPerto | null {
    const r = perto.get(cityId);
    return r && Date.now() - r.checkedMs <= FRESH_MS ? r : null;
  }
};
