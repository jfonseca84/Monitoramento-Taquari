// Projeção do nível de Lajeado por SITUAÇÕES PARECIDAS ("análogos"): o site compara o retrato de agora com todas as horas
// guardadas em que o rio estava parecido e mostra o que aconteceu em Lajeado nas horas seguintes.
// Não usa equação: usa só o que aconteceu de verdade. Retrato = nível agora e variação em 6 h de Lajeado, Muçum e Encantado.
//
// Teste (jul-nov/2026, 573 a 579 horas de cheia com Lajeado ≥ 13,6 m, escondendo ±96 h do evento testado, 8 casos parecidos):
//   horizonte | erro médio | 90% dos erros abaixo de
//      3 h    |   0,14 m   |  0,33 m
//      6 h    |   0,24 m   |  0,64 m
//      9 h    |   0,38 m   |  0,95 m
//     12 h    |   0,53 m   |  1,36 m
// A faixa mostrada na tela é a mediana dos casos parecidos ± esse erro de 90%, não a dispersão dos casos.

import type { LevelPoint } from './api';

const HOUR = 3_600_000;
export const HORIZON_H = 12;
export const MIN_LEVEL = 13.6; // só testamos em subida/cheia
const MIN_CANDIDATE = 12.5;
const K = 8;
/** Escala de cada medida (m): quanto vale uma "diferença de 1" na comparação */
const SCALE = { laj: 1.0, laj6: 0.5, muc: 1.5, muc6: 0.8, enc: 1.5, enc6: 0.8 };

/** Erro com 90% de confiança por horizonte (m), medido no teste acima; interpola entre os horizontes testados */
const ERR_ANCHORS: [number, number][] = [[0, 0], [3, 0.33], [6, 0.64], [9, 0.95], [12, 1.36]];
export const errorAt = (h: number): number => {
  for (let i = 1; i < ERR_ANCHORS.length; i++) {
    const [h1, e1] = ERR_ANCHORS[i];
    const [h0, e0] = ERR_ANCHORS[i - 1];
    if (h <= h1) return e0 + ((e1 - e0) * (h - h0)) / (h1 - h0);
  }
  return ERR_ANCHORS[ERR_ANCHORS.length - 1][1];
};

const hourKey = (t: number) => Math.floor(t / HOUR);
function hourly(levels: LevelPoint[]): Map<number, number> {
  const sum = new Map<number, { s: number; n: number }>();
  for (const p of levels) {
    if (!(p.level < 40)) continue; // leituras absurdas
    const k = hourKey(p.t);
    const e = sum.get(k) ?? { s: 0, n: 0 };
    e.s += p.level; e.n += 1; sum.set(k, e);
  }
  return new Map([...sum].map(([k, v]) => [k, v.s / v.n]));
}

export interface Analog { t: number; dist: number; path: number[] }
export interface AnalogProjection {
  nowT: number;
  base: number;
  /** variação mediana desde agora, para h = 1..HORIZON_H */
  median: number[];
  analogs: Analog[];
  /** quantos retratos do passado foram comparados */
  pool: number;
}
export type AnalogResult = { ok: true; data: AnalogProjection } | { ok: false; reason: string };

export function analogProjection(lajL: LevelPoint[], mucL: LevelPoint[], encL: LevelPoint[]): AnalogResult {
  const L = hourly(lajL), M = hourly(mucL), E = hourly(encL);
  if (!L.size) return { ok: false, reason: 'Sem leituras de Lajeado.' };
  const lastK = Math.max(...L.keys());
  const feat = (k: number) => {
    const v = [L.get(k), L.get(k - 6), M.get(k), M.get(k - 6), E.get(k), E.get(k - 6)];
    if (v.some((x) => x === undefined)) return null;
    const [laj, laj0, muc, muc0, enc, enc0] = v as number[];
    return { laj, laj6: laj - laj0, muc, muc6: muc - muc0, enc, enc6: enc - enc0 };
  };
  // retrato de agora: a hora mais recente que tem todos os dados (no máximo 3 h atrás)
  let nowK = lastK;
  let now = feat(nowK);
  while (!now && lastK - nowK < 3) { nowK--; now = feat(nowK); }
  if (!now) return { ok: false, reason: 'Faltam leituras recentes de Muçum ou Encantado.' };
  if (now.laj < MIN_LEVEL) return { ok: false, reason: `A projeção só vale com Lajeado acima de ${MIN_LEVEL.toLocaleString('pt-BR', { minimumFractionDigits: 1 })} m: só foi testada em subida e cheia.` };

  const cands: Analog[] = [];
  let pool = 0;
  for (const k of L.keys()) {
    if (k > nowK - HORIZON_H) continue; // precisa ter as 12 h seguintes
    const f = feat(k);
    if (!f || f.laj < MIN_CANDIDATE) continue;
    const path: number[] = [];
    for (let h = 1; h <= HORIZON_H; h++) {
      const v = L.get(k + h);
      if (v === undefined) break;
      path.push(v - f.laj);
    }
    if (path.length < HORIZON_H) continue;
    pool++;
    const d2 = ((now.laj - f.laj) / SCALE.laj) ** 2 + ((now.laj6 - f.laj6) / SCALE.laj6) ** 2 + ((now.muc - f.muc) / SCALE.muc) ** 2
      + ((now.muc6 - f.muc6) / SCALE.muc6) ** 2 + ((now.enc - f.enc) / SCALE.enc) ** 2 + ((now.enc6 - f.enc6) / SCALE.enc6) ** 2;
    cands.push({ t: k * HOUR, dist: Math.sqrt(d2), path });
  }
  if (cands.length < K) return { ok: false, reason: 'Ainda há poucas situações guardadas para comparar.' };
  // Os K mais parecidos, exatamente como no teste que mediu o erro (sem escolher entre vizinhos de horas seguidas)
  cands.sort((a, b) => a.dist - b.dist);
  const picked = cands.slice(0, K);
  if (picked.length < 5 || picked[Math.min(picked.length, K) - 1].dist > 4) return { ok: false, reason: 'Não há situação parecida o bastante guardada. Sem referência para projetar.' };
  const median = Array.from({ length: HORIZON_H }, (_, i) => {
    const v = picked.map((p) => p.path[i]).sort((a, b) => a - b);
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  });
  return { ok: true, data: { nowT: nowK * HOUR, base: now.laj, median, analogs: picked, pool } };
}

/* ------------------------------------------------------------------ */
/* Versão GERAL (qualquer cidade). Mesma ideia do método de Lajeado, mas com a própria cidade e até duas estações de montante.
 * O método de Lajeado acima NÃO foi alterado. Aqui a faixa de erro ainda NÃO foi medida: mostra-se a faixa dos próprios casos parecidos
 * (menor e maior valor entre eles), dita assim na tela, e a cidade só projeta acima de um nível mínimo (90% da cota de atenção, como em Lajeado). */

export interface AnalogAudit {
  /** horas com leitura (média horária) na janela lida */
  hours: number;
  /** horas em que a cidade esteve em subida/cheia (nível ≥ 92% do mínimo) */
  eventHours: number;
  /** situações do passado com as 12 h seguintes completas e retrato completo (o "estoque" para comparar) */
  candidates: number;
  firstT: number | null;
  lastT: number | null;
}
export interface GenericAnalogProjection extends AnalogProjection {
  /** menor e maior variação entre os casos parecidos, para h = 1..HORIZON_H */
  caseLow: number[];
  caseHigh: number[];
}
export type GenericAnalogResult = { ok: true; data: GenericAnalogProjection; audit: AnalogAudit } | { ok: false; reason: string; audit: AnalogAudit };

export function analogProjectionGeneric(target: LevelPoint[], refs: LevelPoint[][], o: { minLevel: number; scale: number }): GenericAnalogResult {
  const T = hourly(target);
  const R = refs.map(hourly);
  const keys = [...T.keys()];
  const minCand = o.minLevel * 0.92;
  const audit: AnalogAudit = {
    hours: T.size, eventHours: keys.filter((k) => (T.get(k) as number) >= minCand).length, candidates: 0,
    firstT: keys.length ? Math.min(...keys) * HOUR : null, lastT: keys.length ? Math.max(...keys) * HOUR : null,
  };
  if (!T.size) return { ok: false, reason: 'Sem leituras guardadas desta cidade.', audit };
  const S = [{ l: 1.0, d: 0.5 }, ...refs.map(() => ({ l: 1.5, d: 0.8 }))].map((s) => ({ l: s.l * o.scale, d: s.d * o.scale }));
  const feat = (k: number): number[] | null => {
    const out: number[] = [];
    for (const m of [T, ...R]) {
      const a = m.get(k), b = m.get(k - 6);
      if (a === undefined || b === undefined) return null;
      out.push(a, a - b);
    }
    return out;
  };
  const lastK = Math.max(...keys);
  let nowK = lastK;
  let now = feat(nowK);
  while (!now && lastK - nowK < 3) { nowK--; now = feat(nowK); }
  if (!now) return { ok: false, reason: 'Faltam leituras recentes desta cidade ou das estações de montante.', audit };
  const cands: Analog[] = [];
  for (const k of keys) {
    if (k > nowK - HORIZON_H) continue;
    const f = feat(k);
    if (!f || f[0] < minCand) continue;
    const path: number[] = [];
    for (let h = 1; h <= HORIZON_H; h++) { const v = T.get(k + h); if (v === undefined) break; path.push(v - f[0]); }
    if (path.length < HORIZON_H) continue;
    audit.candidates++;
    let d2 = 0;
    for (let i = 0; i < S.length; i++) d2 += ((now[2 * i] - f[2 * i]) / S[i].l) ** 2 + ((now[2 * i + 1] - f[2 * i + 1]) / S[i].d) ** 2;
    cands.push({ t: k * HOUR, dist: Math.sqrt(d2), path });
  }
  if (now[0] < o.minLevel) return { ok: false, reason: `Só projeta com a cidade acima de ${o.minLevel.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m (subida ou cheia): é onde o método faz sentido. Agora: ${now[0].toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m.`, audit };
  if (cands.length < K) return { ok: false, reason: `Ainda há poucas situações de cheia guardadas desta cidade (${cands.length} de ${K} necessárias).`, audit };
  cands.sort((a, b) => a.dist - b.dist);
  const picked = cands.slice(0, K);
  if (picked[K - 1].dist > 4) return { ok: false, reason: 'Não há situação parecida o bastante guardada. Sem referência para projetar.', audit };
  const med = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const cols = Array.from({ length: HORIZON_H }, (_, i) => picked.map((p) => p.path[i]));
  return {
    ok: true, audit,
    data: { nowT: nowK * HOUR, base: now[0], median: cols.map(med), analogs: picked, pool: audit.candidates, caseLow: cols.map((c) => Math.min(...c)), caseHigh: cols.map((c) => Math.max(...c)) },
  };
}
