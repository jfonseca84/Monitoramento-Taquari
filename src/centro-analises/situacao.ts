import { STATUS_COLORS } from '../components/homeTheme';

/**
 * Cor de situação do Centro de Análises: um padrão só em todas as telas.
 * Verde = normal · amarelo = atenção · laranja = alerta · vermelho = crítico.
 * Cada cartão pega a cor da própria situação (nada é colorido só por enfeite). Exceção: gráficos que mostram uma curva por cidade/usina,
 * que usam uma cor por série para distinguir as linhas.
 */
export const SIT = { ok: STATUS_COLORS.normal, att: STATUS_COLORS.atencao, alert: STATUS_COLORS.alerta, crit: STATUS_COLORS.inundacao, none: '#8A9199' } as const;
export type Sit = 0 | 1 | 2 | 3;
export const SIT_COLORS: Record<Sit, string> = { 0: SIT.ok, 1: SIT.att, 2: SIT.alert, 3: SIT.crit };
export const SIT_LABELS: Record<Sit, string> = { 0: 'Normal', 1: 'Atenção', 2: 'Alerta', 3: 'Crítico' };

/** Nível 0..3 a partir de um valor e dos três cortes (atenção, alerta, crítico). Valor ausente = normal (0). */
export function sitFrom(v: number | null | undefined, cuts: [number, number, number]): Sit {
  if (v === null || v === undefined || !Number.isFinite(v)) return 0;
  return v >= cuts[2] ? 3 : v >= cuts[1] ? 2 : v >= cuts[0] ? 1 : 0;
}
export const sitColor = (v: number | null | undefined, cuts: [number, number, number]) => SIT_COLORS[sitFrom(v, cuts)];

/**
 * Subida do rio (metros) numa janela de horas. Subir um pouco é normal (verde); subida forte é atenção. Descer é verde.
 * Cortes por janela (atenção / alerta / crítico), pensados para o ritmo das cheias do Taquari.
 */
const RISE_CUTS: Record<number, [number, number, number]> = {
  1: [0.25, 0.5, 0.9],
  3: [0.3, 0.7, 1.3],
  6: [0.3, 0.8, 1.5],
  12: [0.3, 1.0, 2.0],
  24: [0.5, 1.5, 3.0],
};
export function riseSit(deltaM: number | null | undefined, hours: number): Sit {
  const cuts = RISE_CUTS[hours] ?? RISE_CUTS[24].map((c) => (c * hours) / 24) as [number, number, number];
  return sitFrom(deltaM, cuts);
}
export const riseColor = (deltaM: number | null | undefined, hours: number) => SIT_COLORS[riseSit(deltaM, hours)];

/** Nível do rio em relação às cotas da cidade: abaixo da atenção = verde; atenção, alerta e inundação sobem de cor. */
export function levelSit(level: number | null | undefined, th: { attention?: number | null; alert?: number | null; flood?: number | null }): Sit {
  if (level === null || level === undefined) return 0;
  if (typeof th.flood === 'number' && level >= th.flood) return 3;
  if (typeof th.alert === 'number' && level >= th.alert) return 2;
  if (typeof th.attention === 'number' && level >= th.attention) return 1;
  return 0;
}
export const levelColor = (level: number | null | undefined, th: { attention?: number | null; alert?: number | null; flood?: number | null }) => SIT_COLORS[levelSit(level, th)];

/** Chuva acumulada (mm) em cada janela: cortes de atenção / alerta / crítico. */
const RAIN_CUTS: Record<string, [number, number, number]> = {
  '1h': [10, 25, 50],
  '3h': [20, 40, 70],
  '6h': [30, 60, 100],
  '12h': [40, 80, 130],
  '24h': [50, 90, 150],
  '48h': [70, 120, 190],
  '72h': [80, 140, 220],
  '5d': [100, 180, 280],
  '7d': [110, 190, 300],
  '15d': [160, 260, 400],
  '30d': [250, 400, 600],
};
export function rainSit(mm: number | null | undefined, win: keyof typeof RAIN_CUTS | string): Sit {
  return sitFrom(mm, RAIN_CUTS[win] ?? RAIN_CUTS['24h']);
}
export const rainColor = (mm: number | null | undefined, win: string) => SIT_COLORS[rainSit(mm, win)];

/** Posição em relação ao próprio histórico (0 a 100%): serve para umidade do solo, chuva antecedente etc. */
export const pctSit = (p: number | null | undefined): Sit => sitFrom(p, [55, 75, 90]);
export const pctColor = (p: number | null | undefined) => SIT_COLORS[pctSit(p)];

/** O pior (maior) de vários níveis */
export const worstSit = (...s: Sit[]): Sit => s.reduce<Sit>((a, b) => (b > a ? b : a), 0);
