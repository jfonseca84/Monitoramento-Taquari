// Estimativa de quanto da água de montante chega em Lajeado (régua de Porto Estrela), com as curvas-chave e
// as equações de propagação publicadas pelo SGB/CPRM.
// Fonte: CPRM/SGB, "Relatório Sistema de Alerta da Bacia do Rio do Taquari" (Porto Alegre, 2014):
//  - Anexo I e seção 5.4 (curvas-chave: Q = a·(h − h0)^n, trechos por faixa de cota);
//  - seção 5.6 (modelos de propagação de vazões, calibrados com cheias de 2003 a 2013).
// São referências oficiais, mas as curvas de Linha José Júlio e de Porto Estrela são "preliminares" segundo o próprio
// relatório, e a equação de Estrela só vale acima de 13,60 m (abaixo disso a barragem de Bom Retiro governa o nível).

interface Segment { from: number; to: number; h0: number; n: number; a: number }

/** Curva-chave por estação: cota em METROS. Cada trecho vale para from ≤ h ≤ to. */
const CURVES: Record<'linhajosejulio' | 'mucum' | 'encantado' | 'estrela', Segment[]> = {
  // Linha José Júlio (86472000): o relatório dá a cota em cm (Q = 0,39·(h − 248,75)^1,32, 400 a 1800 cm)
  linhajosejulio: [{ from: 4.0, to: 18.0, h0: 2.4875, n: 1.32, a: 0.39 * Math.pow(100, 1.32) }],
  mucum: [
    { from: 0.5, to: 2.8, h0: -0.42, n: 2.77, a: 17.15 },
    { from: 2.8, to: 20.0, h0: 0.12, n: 1.67, a: 84.32 },
  ],
  encantado: [
    { from: 1.2, to: 4.07, h0: 0.93, n: 1.84, a: 143.29 },
    { from: 4.07, to: 19.2, h0: 0.53, n: 1.47, a: 184.87 },
  ],
  // Porto Estrela / Lajeado (86870001): só acima de 13,60 m
  estrela: [{ from: 13.6, to: 35.7, h0: 7.06, n: 1.63, a: 93.85 }],
};

export type CurveKey = keyof typeof CURVES;

/** Faixa de cota em que a curva-chave é válida (m) */
export const curveRange = (k: CurveKey): [number, number] => [CURVES[k][0].from, CURVES[k][CURVES[k].length - 1].to];

/** Vazão (m³/s) para uma cota (m); null fora da faixa válida da curva */
export function discharge(k: CurveKey, h: number): number | null {
  const segs = CURVES[k];
  if (h < segs[0].from - 1e-9 || h > segs[segs.length - 1].to + 1e-9) return null;
  const s = segs.find((x) => h >= x.from - 1e-9 && h <= x.to + 1e-9) ?? segs[segs.length - 1];
  return s.a * Math.pow(h - s.h0, s.n);
}

/** Cota (m) para uma vazão (m³/s), invertendo a curva por bisecção; null fora da faixa */
export function levelFor(k: CurveKey, q: number): number | null {
  const [lo0, hi0] = curveRange(k);
  const qlo = discharge(k, lo0) as number;
  const qhi = discharge(k, hi0) as number;
  if (q < qlo || q > qhi) return null;
  let lo = lo0, hi = hi0;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if ((discharge(k, mid) as number) < q) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Tempos de viagem adotados pelo SGB entre as etapas da cadeia (horas) */
export const CHAIN_HOURS = { linhaToMucum: 4, usinaToMucum: 6, mucumToEncantado: 0, encantadoToEstrela: 6 } as const;

export interface ChainInput {
  /** Vazão agora na Usina 14 de Julho OU em Linha José Júlio (m³/s); a de Linha José Júlio vale 2 h depois da usina */
  upstreamQ: number;
  upstreamIs: 'usina' | 'linha';
  /** Vazão agora em Muçum (m³/s); o modelo usa a de 4 a 6 h atrás — usar a atual é a aproximação possível sem série longa */
  mucumQ: number;
  /** Vazão agora em Estrela (m³/s) */
  estrelaQ: number;
}

export interface ChainResult {
  mucumQ: number;
  encantadoQ: number;
  estrelaQ: number;
  estrelaLevel: number | null;
  hours: number;
}

/**
 * Cadeia oficial (seção 5.6 do relatório):
 *  Muçum(t+4)     = 1,45·Q_linha(t) − 0,20·Q_muçum(t−4) + 190        (com a usina: Muçum(t+6), mesmos coeficientes)
 *  Encantado(t)   = 1,15·Q_muçum(t)                                  (modelo 2; o modelo 1 soma Santa Lúcia 12 h antes, que o site não tem)
 *  Estrela(t)     = 0,5·Q_estrela(t−6) + 0,5·Q_encantado(t−6) + 1000 (modelo 2; o modelo 1 soma ainda Passo Coimbra + 500)
 */
export function projectToLajeado(inp: ChainInput): ChainResult {
  const mucumQ = Math.max(0, 1.45 * inp.upstreamQ - 0.2 * inp.mucumQ + 190);
  const encantadoQ = 1.15 * mucumQ;
  const estrelaQ = 0.5 * inp.estrelaQ + 0.5 * encantadoQ + 1000;
  const hours = (inp.upstreamIs === 'usina' ? CHAIN_HOURS.usinaToMucum : CHAIN_HOURS.linhaToMucum) + CHAIN_HOURS.mucumToEncantado + CHAIN_HOURS.encantadoToEstrela;
  return { mucumQ, encantadoQ, estrelaQ, estrelaLevel: levelFor('estrela', estrelaQ), hours };
}
