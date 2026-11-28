import React, { useEffect, useId, useMemo } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Line, LineChart, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { COLOR, AXIS, GRID, GRID_DASH, TipBox, MODEL_COLORS, MODEL_LABELS, DAM_COLORS } from './ui';
import { HOUR, HourRow, Projection, fmt, fmtDateTime, fmtInt, fmtSigned, fmtTick, timeTicks } from './stats';

export interface Thresholds { attention?: number | null; alert?: number | null; flood?: number | null }

const CURSOR = { stroke: 'var(--hm-muted)', strokeDasharray: '3 4', strokeWidth: 1 };
const MARGIN = { top: 10, right: 12, bottom: 0, left: 0 };

function Gradient({ id, color, top = 0.26, bottom = 0 }: { key?: React.Key; id: string; color: string; top?: number; bottom?: number }) {
  return (
    <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={color} stopOpacity={top} />
      <stop offset="100%" stopColor={color} stopOpacity={bottom} />
    </linearGradient>
  );
}

/** Ponto "agora": círculo cheio com anel que pulsa */
const NowDot = (color: string) => (props: any) => {
  const { cx, cy } = props;
  if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
  return (
    <g color={color}>
      <circle className="ca-pulse" cx={cx} cy={cy} r={6} fill={color} />
      <circle cx={cx} cy={cy} r={5} fill={color} stroke="var(--hm-a)" strokeWidth={2} />
    </g>
  );
};


/** Régua padrão de todos os gráficos: linha do eixo + marcas + números em divisões redondas (nada de número solto sem régua) */
const RULER_COLOR = 'var(--hm-muted)';
export const RULER_AX = { axisLine: { stroke: RULER_COLOR, strokeOpacity: 0.55 }, tickLine: { stroke: RULER_COLOR, strokeOpacity: 0.55 }, tickSize: 5 } as const;

function rulerStep(min: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(min, 1e-9))));
  // 2,5 só entra quando o passo continua inteiro (25, 250...): "42,5" arredondado para "43" enganaria quem lê a régua
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= min - 1e-9 && (k !== 2.5 || p >= 10)) return k * p;
  return 10 * p;
}

/**
 * Props prontas para um eixo com régua: domínio e marcas em passos redondos (1, 2, 2,5, 5 × 10ⁿ), sempre com o mesmo número de divisões.
 * Use `<YAxis {...axisRuler(valores, { zero: true, width: 50, format: (v) => `${v} mm` })} />`. Em eixo X numérico, passe `x: true` (sem largura).
 */
export function axisRuler(values: (number | null | undefined)[], o: { zero?: boolean; div?: number; width?: number; format?: (v: number) => string; x?: boolean } = {}) {
  const div = o.div ?? 4;
  const v = values.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  let lo = 0, hi = 1, step = 0.25;
  if (v.length) {
    const min = Math.min(...v), max = Math.max(...v);
    if (o.zero) {
      lo = Math.min(0, min);
      const range = Math.max(max - lo, 1e-6);
      step = rulerStep((range * 1.04) / div);
      lo = Math.floor(lo / step) * step;
      hi = lo + step * div;
      while (hi < max - 1e-9) { step = rulerStep(step * 1.01); lo = Math.floor(Math.min(0, min) / step) * step; hi = lo + step * div; }
    } else {
      const range = Math.max(max - min, 0.4);
      step = rulerStep((range * 1.2) / div);
      lo = Math.floor((min - range * 0.05) / step) * step;
      hi = lo + step * div;
      while (hi < max + range * 0.03) { step = rulerStep(step * 1.01); lo = Math.floor((min - range * 0.05) / step) * step; hi = lo + step * div; }
    }
  } else { lo = 0; hi = 4; step = 1; }
  const ticks = Array.from({ length: div + 1 }, (_, i) => +(lo + i * step).toFixed(6));
  return {
    ...RULER_AX, tick: AXIS, domain: [ticks[0], ticks[ticks.length - 1]] as [number, number], ticks, allowDataOverflow: true, interval: 0 as const,
    ...(o.x ? {} : { width: o.width ?? 50 }), ...(o.format ? { tickFormatter: o.format } : {}),
  };
}

/** Todos os valores numéricos de linhas {t, a, b...} (exceto o tempo) */
export const numVals = (rows: Record<string, any>[], skip: string[] = ['t']) =>
  rows.flatMap((r) => Object.entries(r).filter(([k, v]) => !skip.includes(k) && typeof v === 'number').map(([, v]) => v as number));

const spanOf = (rows: { t: number }[]) => (rows.length ? rows[rows.length - 1].t - rows[0].t : 0);
const tick = (span: number) => (t: number) => fmtTick(t, span);
/** Marcas em horários redondos para eixo numérico de tempo */
const numTicks = (rows: { t: number }[]) => (rows.length > 1 ? timeTicks(rows[0].t, rows[rows.length - 1].t) : undefined);
/** Mesmas marcas para eixo de categorias (barras): só as horas que existem nos dados */
const catTicks = (rows: { t: number }[]) => { const has = new Set(rows.map((r) => r.t)); return numTicks(rows)?.filter((t) => has.has(t)); };

/** Limites do eixo Y: ajusta ao dado e inclui a cota de atenção só quando ela está perto. */
function levelDomain(values: number[], th: Thresholds): [number, number] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(max - min, 0.6);
  let lo = Math.floor((min - range * 0.15) * 2) / 2;
  let hi = Math.ceil((max + range * 0.15) * 2) / 2;
  const near = (v?: number | null) => v != null && v <= max + range * 0.45;
  for (const v of [th.attention, th.alert, th.flood]) if (near(v)) hi = Math.max(hi, Math.ceil((v as number) + range * 0.1));
  return [lo, hi];
}

function ThresholdMarks({ domain, th, axisId, labels = true }: { domain: [number, number]; th: Thresholds; axisId?: string; labels?: boolean }) {
  const [lo, hi] = domain;
  const items: { y1: number; y2: number; color: string; label: string; v: number }[] = [];
  const { attention: a, alert: l, flood: f } = th;
  const top = (v: number | null | undefined, next: number | null | undefined) => (next != null ? next : Math.max(hi, (v ?? hi) + 1));
  if (a != null) items.push({ y1: a, y2: top(a, l), color: COLOR.attention, label: 'Atenção', v: a });
  if (l != null) items.push({ y1: l, y2: top(l, f), color: COLOR.alert, label: 'Alerta', v: l });
  if (f != null) items.push({ y1: f, y2: top(f, null), color: COLOR.flood, label: 'Inundação', v: f });
  return (
    <>
      {items.filter((i) => i.y1 < hi && i.y2 > lo).map((i) => (
        <React.Fragment key={i.label}>
          <ReferenceArea yAxisId={axisId} y1={Math.max(i.y1, lo)} y2={Math.min(i.y2, hi)} ifOverflow="hidden" {...({ fill: i.color, fillOpacity: 0.09, stroke: 'none' } as any)} />
          {i.v >= lo && i.v <= hi && (
            <ReferenceLine yAxisId={axisId} y={i.v} stroke={i.color} strokeDasharray="6 5" strokeOpacity={0.9} ifOverflow="hidden"
              label={labels ? { value: `${i.label} ${fmt(i.v, 1)} m`, position: 'insideTopRight', fill: i.color, fontSize: 10.5, fontWeight: 700 } : undefined} />
          )}
        </React.Fragment>
      ))}
    </>
  );
}

/** Passo "redondo" (1, 2, 2,5 ou 5 × potência de 10) que seja pelo menos `min` */
function niceStep(min: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(min, 1e-9))));
  for (const k of [1, 2, 2.5, 5, 10]) if (k * p >= min - 1e-9) return k * p;
  return 10 * p;
}

/** As duas réguas têm o mesmo número de divisões, para os números da esquerda e da direita ficarem na mesma linha */
const RULER_DIV = 4;

/** Régua do rio: ajustada ao período, em 4 divisões redondas; inclui a cota de atenção/alerta/inundação quando ela está perto */
function levelRuler(values: number[], th: Thresholds): number[] {
  const min = Math.min(...values);
  let max = Math.max(...values);
  const range0 = Math.max(max - min, 0.6);
  for (const v of [th.attention, th.alert, th.flood]) if (v != null && v <= max + range0 * 0.45) max = Math.max(max, v);
  const range = Math.max(max - min, 0.6);
  let step = niceStep((range * 1.25) / RULER_DIV);
  let lo = Math.floor((min - range * 0.08) / step) * step;
  while (lo + step * RULER_DIV < max + range * 0.06) { step = niceStep(step * 1.01); lo = Math.floor((min - range * 0.08) / step) * step; }
  if (min >= 0 && lo < 0) lo = 0;
  return Array.from({ length: RULER_DIV + 1 }, (_, i) => +(lo + i * step).toFixed(4));
}

/** Régua da chuva: do zero, 4 divisões; a maior chuva ocupa no máximo a metade de baixo do gráfico */
function rainRuler(rains: number[]): number[] {
  const step = niceStep(Math.max(0.5, Math.max(0, ...rains) / 2));
  return Array.from({ length: RULER_DIV + 1 }, (_, i) => +(i * step).toFixed(4));
}

/** Próxima cota acima do nível atual que ficou fora da régua (para mostrar quanto falta) */
function nextThreshold(level: number, th: Thresholds, top: number): { label: string; v: number; color: string } | null {
  const list = [
    { label: 'Cota de atenção', v: th.attention, color: COLOR.attention },
    { label: 'Cota de alerta', v: th.alert, color: COLOR.alert },
    { label: 'Cota de inundação', v: th.flood, color: COLOR.flood },
  ].filter((t): t is { label: string; v: number; color: string } => t.v != null && t.v > level);
  const next = list[0];
  return next && next.v > top ? next : null;
}

/* ------------------------------------------------------------------ */
/* Nível do rio e chuva de cada hora no mesmo gráfico:                  */
/* régua do rio à esquerda (m, azul) e da chuva à direita (mm, verde)   */
/* ------------------------------------------------------------------ */
export function LevelRainChart({ rows, th, height = 320, showRain = true }: { rows: HourRow[]; th: Thresholds; height?: number; showRain?: boolean }) {
  const gid = useId().replace(/:/g, '');
  const span = spanOf(rows);
  const levels = rows.map((r) => r.level).filter((v): v is number => v !== null);
  const rains = rows.map((r) => r.rain).filter((v): v is number => v !== null);
  if (levels.length < 2) return null;
  // Rios grandes (cota de inundação de 8 m para cima, como Lajeado): régua de 10 a 34 m, com marcas de 2 em 2 m.
  // Se algum nível passar de 34 m, o topo sobe (de 2 em 2) para a cheia caber. Rios pequenos continuam com a régua ajustada aos dados.
  const bigRiver = typeof th.flood === 'number' && th.flood >= 8;
  const bigTop = Math.max(34, Math.ceil(Math.max(...levels) / 2) * 2);
  const bigTicks = Array.from({ length: (bigTop - 10) / 2 + 1 }, (_, i) => 10 + i * 2);
  const lvTicks = bigRiver ? bigTicks : levelRuler(levels, th);
  const domain: [number, number] = bigRiver ? [10, bigTop] : [lvTicks[0], lvTicks[RULER_DIV]];
  const lvStep = lvTicks[1] - lvTicks[0];
  const lvDigits = lvStep >= 1 && Number.isInteger(lvStep) && Number.isInteger(lvTicks[0]) ? 0 : lvStep * 10 === Math.round(lvStep * 10) ? 1 : 2;
  const rnTicks = rainRuler(rains);
  const rnDigits = rnTicks.every(Number.isInteger) ? 0 : 1;
  const last = [...rows].reverse().find((r) => r.level !== null)!;
  const lvAxis = { stroke: COLOR.level, strokeOpacity: 0.55 };
  const rnAxis = { stroke: COLOR.rain, strokeOpacity: 0.55 };
  const tip = ({ active, payload }: any) => {
    if (!active || !payload?.length) return null;
    const r: HourRow = payload[0].payload;
    return <TipBox title={fmtDateTime(r.t)} rows={[
      ...(r.level !== null ? [{ label: 'Nível', value: `${fmt(r.level)} m`, color: COLOR.level }] : []),
      ...(r.rain !== null ? [{ label: 'Chuva na hora', value: `${fmt(r.rain, 1)} mm`, color: COLOR.rain }] : []),
    ]} />;
  };
  const head = 'text-[10.5px] font-extrabold uppercase tracking-[0.08em]';
  return (
    <div>
      {/* Nome de cada régua na vertical, ao lado dela */}
      <div className="flex items-stretch gap-1" style={{ height }}>
        <span className={`${head} shrink-0 self-center whitespace-nowrap [writing-mode:vertical-rl] rotate-180`} style={{ color: COLOR.level }}>Nível do rio (m)</span>
        <div className="min-w-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: showRain ? 0 : 12, bottom: 0, left: 0 }} barCategoryGap="25%">
            <defs><Gradient id={`lv${gid}`} color={COLOR.level} /></defs>
            {/* Linhas de grade nas divisões da régua do rio; a da chuva tem as mesmas divisões, então cai nas mesmas linhas */}
            <CartesianGrid yAxisId="lvl" stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
            <XAxis dataKey="t" tick={AXIS} axisLine={{ stroke: GRID }} tickLine={false} tickFormatter={tick(span)} ticks={catTicks(rows)} interval="preserveStartEnd" minTickGap={14} />
            <YAxis yAxisId="lvl" width={40} domain={domain} ticks={lvTicks} interval={0} allowDataOverflow
              axisLine={lvAxis} tickLine={lvAxis} tickSize={5}
              tick={{ fontSize: 11, fontWeight: 700, fill: COLOR.level }} tickFormatter={(v) => `${fmt(v, lvDigits)} m`} />
            {showRain && (
              <YAxis yAxisId="rain" orientation="right" width={26} domain={[0, rnTicks[RULER_DIV]]} ticks={rnTicks} interval={0}
                axisLine={rnAxis} tickLine={rnAxis} tickSize={5}
                tick={{ fontSize: 11, fontWeight: 700, fill: COLOR.rain }} tickFormatter={(v) => fmt(v, rnDigits)} />
            )}
            <ThresholdMarks domain={domain} th={th} axisId="lvl" labels={false} />
            <Tooltip content={tip} cursor={CURSOR} />
            {showRain && <Bar yAxisId="rain" dataKey="rain" fill={COLOR.rain} fillOpacity={0.75} radius={[3, 3, 0, 0]} maxBarSize={12} isAnimationActive={false} />}
            <Area yAxisId="lvl" dataKey="level" type="monotone" baseValue={domain[0]} stroke={COLOR.level} strokeWidth={2.6} fill={`url(#lv${gid})`} dot={false} activeDot={{ r: 5, stroke: 'var(--hm-a)', strokeWidth: 2 }} isAnimationActive={false} />
            <ReferenceDot yAxisId="lvl" x={last.t} y={last.level as number} shape={NowDot('var(--c-level)')} ifOverflow="visible" />
          </ComposedChart>
        </ResponsiveContainer>
        </div>
        {showRain && <span className={`${head} shrink-0 self-center whitespace-nowrap [writing-mode:vertical-rl]`} style={{ color: COLOR.rain }}>Chuva na hora (mm)</span>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Mini gráfico de área (cartões)                                       */
/* ------------------------------------------------------------------ */
export function Spark({ data, color = COLOR.level, height = 44 }: { data: { t: number; v: number | null }[]; color?: string; height?: number | string }) {
  const gid = useId().replace(/:/g, '');
  const values = data.map((d) => d.v).filter((v): v is number => v !== null);
  if (values.length < 3) return <div style={{ height }} className="flex items-center text-[11px] text-[var(--hm-muted)]">sem série</div>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * 0.2, 0.05);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 3, right: 2, bottom: 2, left: 2 }}>
          <defs><Gradient id={`sp${gid}`} color={color} top={0.45} bottom={0} /></defs>
          <YAxis hide domain={[min - pad, max + pad]} />
          <XAxis dataKey="t" hide />
          <Area dataKey="v" type="monotone" stroke={color} strokeWidth={2} fill={`url(#sp${gid})`} dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Minigráfico que ocupa o espaço livre de um bloco (Stat aside). O texto aparece ao passar o mouse. */
export function TileChart({ data, color = COLOR.level, title }: { data: { t: number; v: number | null }[]; color?: string; title?: string }) {
  return (
    <div className="absolute inset-0" title={title}>
      <Spark data={data} color={color} height="100%" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Vazão                                                                */
/* ------------------------------------------------------------------ */
export function FlowChart({ data, height = 220 }: { data: { t: number; flow: number }[]; height?: number }) {
  const gid = useId().replace(/:/g, '');
  const span = spanOf(data);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={MARGIN}>
          <defs><Gradient id={`fl${gid}`} color={COLOR.flow} /></defs>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(data)} minTickGap={24} />
          <YAxis {...axisRuler(data.map((d) => d.flow), { zero: true, width: 52, format: (v) => fmtInt(Math.round(v)) })} />
          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => active && payload?.length ? <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[{ label: 'Vazão', value: `${fmt(payload[0].payload.flow, 1)} m³/s`, color: COLOR.flow }]} /> : null} />
          <Area dataKey="flow" type="monotone" stroke={COLOR.flow} strokeWidth={2.4} fill={`url(#fl${gid})`} dot={false} activeDot={{ r: 5, stroke: 'var(--hm-a)', strokeWidth: 2 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Umidade do solo: uma cor, quatro profundidades (do claro ao escuro)  */
/* ------------------------------------------------------------------ */
export const SOIL_RAMP = ['#e9c46a', '#d9a13a', '#b98223', '#8a5f17'];
export const SOIL_LABELS = ['0–1 cm', '1–3 cm', '3–9 cm', '9–27 cm'];

export function SoilChart({ data, height = 220 }: { data: { t: number; s: (number | null)[] }[]; height?: number }) {
  const rows = useMemo(() => data.map((d) => ({ t: d.t, s0: d.s[0], s1: d.s[1], s2: d.s[2], s3: d.s[3] })), [data]);
  const span = spanOf(rows);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={MARGIN}>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(rows)} minTickGap={24} />
          <YAxis {...axisRuler(numVals(rows), { width: 44, format: (v) => `${Math.round(v)}%` })} />
          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => active && payload?.length ? (
            <TipBox title={fmtDateTime(payload[0].payload.t)} rows={SOIL_LABELS.map((l, i) => ({ label: l, value: payload[0].payload[`s${i}`] != null ? `${fmt(payload[0].payload[`s${i}`], 0)}%` : 'N/D', color: SOIL_RAMP[i] }))} />
          ) : null} />
          {SOIL_RAMP.map((c, i) => <Line key={i} dataKey={`s${i}`} type="monotone" stroke={c} strokeWidth={2.2} dot={false} activeDot={{ r: 4, stroke: 'var(--hm-a)', strokeWidth: 2 }} connectNulls isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Barragens                                                            */
/* ------------------------------------------------------------------ */
// Três séries na mesma unidade: só linhas (áreas sobrepostas misturam as cores e escondem a de trás)
export function DamsChart({ rows, codes, names, height = 260 }: { rows: Record<string, number>[]; codes: string[]; names: Record<string, string>; height?: number }) {
  const span = spanOf(rows as any);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={MARGIN}>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(rows as any)} minTickGap={24} />
          <YAxis {...axisRuler(numVals(rows as any), { zero: true, width: 52, format: (v) => fmtInt(Math.round(v)) })} />
          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => active && payload?.length ? (
            <TipBox title={fmtDateTime(payload[0].payload.t)} rows={codes.filter((c) => payload[0].payload[c] != null).map((c) => ({ label: names[c], value: `${fmtInt(Math.round(payload[0].payload[c]))} m³/s`, color: DAM_COLORS[c] }))} />
          ) : null} />
          {codes.map((c) => <Line key={c} dataKey={c} type="monotone" stroke={DAM_COLORS[c]} strokeWidth={2.2} dot={false} activeDot={{ r: 5, stroke: 'var(--hm-a)', strokeWidth: 2 }} connectNulls isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Composição da água liberada por uma usina: turbinada + vertida (empilhado, mesma unidade) */
export function DamMixChart({ data, height = 200 }: { data: { t: number; turbined: number | null; spilled: number | null }[]; height?: number }) {
  const gid = useId().replace(/:/g, '');
  const span = spanOf(data);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={MARGIN}>
          <defs><Gradient id={`tb${gid}`} color={COLOR.level} top={0.5} bottom={0.1} /><Gradient id={`sp${gid}`} color={COLOR.proj} top={0.6} bottom={0.15} /></defs>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(data)} minTickGap={24} />
          <YAxis {...axisRuler(data.map((d) => (d.turbined ?? 0) + (d.spilled ?? 0)), { zero: true, width: 52, format: (v) => fmtInt(Math.round(v)) })} />
          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => active && payload?.length ? (
            <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[
              { label: 'Turbinada', value: `${fmtInt(Math.round(payload[0].payload.turbined ?? 0))} m³/s`, color: COLOR.level },
              { label: 'Vertida', value: `${fmtInt(Math.round(payload[0].payload.spilled ?? 0))} m³/s`, color: COLOR.proj },
            ]} />
          ) : null} />
          <Area dataKey="turbined" stackId="m" type="monotone" stroke={COLOR.level} strokeWidth={1.8} fill={`url(#tb${gid})`} dot={false} isAnimationActive={false} />
          <Area dataKey="spilled" stackId="m" type="monotone" stroke={COLOR.proj} strokeWidth={1.8} fill={`url(#sp${gid})`} dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Chuva                                                                */
/* ------------------------------------------------------------------ */
export function RainBarsChart({ rows, height = 230 }: { rows: { t: number; mm: number | null }[]; height?: number }) {
  const span = spanOf(rows);
  const max = Math.max(5, Math.ceil(Math.max(0, ...rows.map((r) => r.mm ?? 0))));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={MARGIN}>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={catTicks(rows)} interval={0} />
          <YAxis {...axisRuler([...rows.map((r) => r.mm), max], { zero: true, width: 50, format: (v) => `${+v.toFixed(1)} mm` })} />
          <Tooltip cursor={{ fill: 'var(--hm-line-soft)', opacity: 0.6 }} content={({ active, payload }: any) => active && payload?.length ? <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[{ label: 'Chuva na hora', value: payload[0].payload.mm != null ? `${fmt(payload[0].payload.mm, 1)} mm` : 'N/D', color: COLOR.rain }]} /> : null} />
          <Bar dataKey="mm" fill={COLOR.rain} radius={[4, 4, 0, 0]} maxBarSize={10} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Chuva acumulada em 24 h ao longo do tempo (uma série, uma unidade) */
export function RainAccumChart({ data, height = 190 }: { data: { t: number; v: number }[]; height?: number }) {
  const gid = useId().replace(/:/g, '');
  const span = spanOf(data);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={MARGIN}>
          <defs><Gradient id={`ra${gid}`} color={COLOR.rain} /></defs>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(data)} minTickGap={24} />
          <YAxis {...axisRuler(data.map((d) => d.v), { zero: true, width: 50, format: (v) => `${+v.toFixed(1)} mm` })} />
          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => active && payload?.length ? <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[{ label: 'Chuva em 24 h', value: `${fmt(payload[0].payload.v, 1)} mm`, color: COLOR.rain }]} /> : null} />
          <Area dataKey="v" type="monotone" stroke={COLOR.rain} strokeWidth={2.4} fill={`url(#ra${gid})`} dot={false} activeDot={{ r: 5, stroke: 'var(--hm-a)', strokeWidth: 2 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Previsão de cada modelo em cada rodada × chuva realmente medida depois (barras neutras) */
export function ModelRunsChart({ rows, height = 270 }: { rows: Record<string, number | null>[]; height?: number }) {
  const span = spanOf(rows as any);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={MARGIN}>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(rows as any)} minTickGap={24} />
          <YAxis {...axisRuler(numVals(rows), { zero: true, width: 50, format: (v) => `${+v.toFixed(1)} mm` })} />
          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => active && payload?.length ? (
            <TipBox title={`Rodada de ${fmtDateTime(payload[0].payload.t)}`} rows={[
              ...Object.keys(MODEL_LABELS).map((m) => ({ label: MODEL_LABELS[m], value: payload[0].payload[m] != null ? `${fmt(payload[0].payload[m], 1)} mm` : 'N/D', color: MODEL_COLORS[m] })),
              { label: 'Medido depois', value: payload[0].payload.measured != null ? `${fmt(payload[0].payload.measured, 1)} mm` : 'ainda não', color: 'var(--hm-muted)' },
            ]} />
          ) : null} />
          <Bar dataKey="measured" fill="var(--hm-muted)" fillOpacity={0.4} radius={[4, 4, 0, 0]} barSize={12} isAnimationActive={false} />
          {Object.keys(MODEL_LABELS).map((m) => <Line key={m} dataKey={m} type="monotone" stroke={MODEL_COLORS[m]} strokeWidth={2.4} dot={{ r: 2.5, strokeWidth: 0, fill: MODEL_COLORS[m] }} activeDot={{ r: 5, stroke: 'var(--hm-a)', strokeWidth: 2 }} connectNulls isAnimationActive={false} />)}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Barras horizontais por estação: chuva medida (72 h) e prevista (72 h), como no painel de cabeceiras */
export function RankedRain({ rows }: { rows: { name: string; measured: number | null; forecast: number | null; estimated: boolean }[] }) {
  const max = Math.max(10, ...rows.flatMap((r) => [r.measured ?? 0, r.forecast ?? 0]));
  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.name} className="grid grid-cols-[minmax(110px,170px)_1fr] items-center gap-3">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-bold text-[var(--hm-text)]">{r.name}</div>
            <div className="text-[11px] text-[var(--hm-muted)]">{r.estimated ? 'estimada por modelo' : 'medida em pluviômetro'}</div>
          </div>
          <div className="space-y-1">
            {[
              { v: r.measured, c: COLOR.level, label: 'medida' },
              { v: r.forecast, c: COLOR.proj, label: 'prevista' },
            ].map((b) => (
              <div key={b.label} className="flex items-center gap-2">
                <div className="h-[9px] flex-1 overflow-hidden rounded-full bg-[var(--hm-chip)]">
                  {b.v !== null && <div className="ca-grow h-full rounded-full" style={{ width: `${Math.max(2, (b.v / max) * 100)}%`, background: b.c, opacity: r.estimated && b.label === 'medida' ? 0.55 : 1 }} />}
                </div>
                <span className="w-[74px] text-right text-[11.5px] font-bold tabular-nums text-[var(--hm-soft)]">{b.v !== null ? `${fmt(b.v, 0)} mm` : 'N/D'}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Comparação entre estações: variação do nível desde o começo da janela */
/* ------------------------------------------------------------------ */
export const STATION_COLORS: Record<string, string> = {
  linhajosejulio: 'var(--c-level)',
  santatereza: '#d08b3c',
  passocarreiro: 'var(--c-proj)',
  linhacolombo: '#3fa0a8',
  mucum: 'var(--c-rain)',
  encantado: 'var(--c-flow)',
  rocasales: 'var(--c-pink)',
  lajeado: 'var(--c-soil)',
  bomretirodosul: 'var(--c-red)',
  portomariante: '#5fb3c4',
  taquari: '#9aa3ad',
};

/** Avisa quem está de fora qual linha do gráfico está sob o mouse (no lugar do balãozinho); não desenha nada */
function HoverReporter({ active, payload, onHover }: { active?: boolean; payload?: any[]; onHover: (row: Record<string, number | null> | null) => void }) {
  const row = active && payload?.length ? (payload[0].payload as Record<string, number | null>) : null;
  useEffect(() => { onHover(row); }, [row, onHover]);
  return null;
}

export function CompareChart({ rows, series, height = 280, onHover }: { rows: Record<string, number | null>[]; series: { slug: string; label: string }[]; height?: number; onHover?: (row: Record<string, number | null> | null) => void }) {
  const span = spanOf(rows as any);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={MARGIN}>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(rows as any)} minTickGap={24} />
          <YAxis {...axisRuler(numVals(rows as any), { width: 52, format: (v) => `${fmtSigned(v, 1)} m` })} />
          <ReferenceLine y={0} stroke="var(--hm-muted)" strokeOpacity={0.5} />
          {onHover ? (
            <Tooltip cursor={CURSOR} content={(p: any) => <HoverReporter active={p.active} payload={p.payload} onHover={onHover} />} />
          ) : (
            <Tooltip cursor={CURSOR} content={({ active, payload }: any) => active && payload?.length ? (
              <TipBox title={fmtDateTime(payload[0].payload.t)} rows={series.filter((s) => payload[0].payload[s.slug] != null).map((s) => ({ label: s.label, value: `${fmtSigned(payload[0].payload[s.slug], 2)} m`, color: STATION_COLORS[s.slug] }))} />
            ) : null} />
          )}
          {series.map((s) => <Line key={s.slug} dataKey={s.slug} type="monotone" stroke={STATION_COLORS[s.slug]} strokeWidth={2.4} dot={false} activeDot={{ r: 5, stroke: 'var(--hm-a)', strokeWidth: 2 }} connectNulls isAnimationActive={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Projeção: observado (azul), projeção central (laranja tracejada), faixa */
/* ------------------------------------------------------------------ */
export function ProjectionChart({ observed, projection, th, height = 300, compact = false, hoursBack = 30 }: { observed: { t: number; v: number }[]; projection: Projection; th: Thresholds; height?: number; compact?: boolean; hoursBack?: number }) {
  const gid = useId().replace(/:/g, '');
  const rows = useMemo(() => {
    const t0 = projection.nowT - hoursBack * HOUR;
    const byHour = new Map<number, number>();
    for (const p of observed) if (p.t >= t0 - HOUR && p.t <= projection.nowT + HOUR) byHour.set(Math.ceil(p.t / HOUR) * HOUR, p.v);
    const out: Record<string, any>[] = [];
    for (let t = t0; t <= projection.nowT; t += HOUR) out.push({ t, obs: byHour.get(t) ?? null });
    const nowRow = out[out.length - 1];
    nowRow.proj = projection.nowLevel;
    nowRow.band = [projection.nowLevel, projection.nowLevel];
    nowRow.obs = nowRow.obs ?? projection.nowLevel;
    for (const p of projection.points) out.push({ t: p.t, proj: p.central, band: [p.low, p.high], obs: null });
    return out;
  }, [observed, projection, hoursBack]);
  const all = rows.flatMap((r) => [r.obs, r.proj, ...(r.band ?? [])]).filter((v): v is number => typeof v === 'number');
  const domain = levelDomain(all, th);
  const lastP = projection.points[projection.points.length - 1];
  const span = spanOf(rows as any);
  const tipC = ({ active, payload }: any) => {
    if (!active || !payload?.length) return null;
    const r = payload[0].payload;
    const future = r.band && r.t > projection.nowT;
    return <TipBox title={fmtDateTime(r.t)} rows={[
      ...(r.obs != null ? [{ label: 'Observado', value: `${fmt(r.obs)} m`, color: COLOR.level }] : []),
      ...(future ? [{ label: 'Projeção', value: `${fmt(r.proj)} m`, color: COLOR.proj }, { label: 'Faixa (80%)', value: `${fmt(r.band[0])} a ${fmt(r.band[1])} m`, color: COLOR.proj }] : []),
    ]} />;
  };
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 22, right: compact ? 30 : 46, bottom: 0, left: 0 }}>
          <defs><Gradient id={`pb${gid}`} color={COLOR.proj} top={0.38} bottom={0.16} /></defs>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(rows as any)} minTickGap={compact ? 20 : 24} />
          <YAxis {...axisRuler(domain, { div: compact ? 3 : 5, width: compact ? 38 : 44, format: (v) => fmt(v, 1) })} />
          <ThresholdMarks domain={domain} th={th} />
          <ReferenceLine x={projection.nowT} stroke="var(--hm-muted)" strokeDasharray="3 4" label={{ value: 'agora', position: 'top', fill: 'var(--hm-muted)', fontSize: 11, fontWeight: 700 }} />
          <Tooltip content={tipC} cursor={CURSOR} />
          <Area dataKey="band" stroke="none" fill={`url(#pb${gid})`} isAnimationActive={false} connectNulls={false} activeDot={false} />
          <Line dataKey="obs" type="monotone" stroke={COLOR.level} strokeWidth={2.8} dot={false} connectNulls={false} isAnimationActive={false} activeDot={{ r: 5, stroke: 'var(--hm-a)', strokeWidth: 2 }} />
          <Line dataKey="proj" type="monotone" stroke={COLOR.proj} strokeWidth={2.6} strokeDasharray="7 5" dot={false} connectNulls isAnimationActive={false} activeDot={{ r: 5, stroke: 'var(--hm-a)', strokeWidth: 2 }} />
          <ReferenceDot x={projection.nowT} y={projection.nowLevel} shape={NowDot('var(--c-level)')} />
          <ReferenceDot x={lastP.t} y={lastP.central} r={5} fill={COLOR.proj} stroke="var(--hm-a)" strokeWidth={2}
            label={{ value: `${fmt(lastP.central)} m`, position: 'right', fill: 'var(--c-proj)', fontSize: 12, fontWeight: 800 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Chuva média da bacia hora a hora (acumulado de 72 h e de 24 h) com uma linha para cada enchente registrada (valor na escala das nossas estações) */
export function BasinRainHistoryChart({ data, refs, height = 280 }: {
  data: { t: number; v72: number | null; v24: number }[];
  refs: { label: string; mm: number; flood: boolean }[];
  height?: number;
}) {
  const gid = useId().replace(/:/g, '');
  const span = spanOf(data);
  const top = Math.max(60, ...data.map((d) => d.v72 ?? 0), ...data.map((d) => d.v24));
  const yMax = Math.ceil((Math.max(top, ...refs.filter((r) => r.mm <= top * 1.4).map((r) => r.mm)) * 1.08) / 10) * 10;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ ...MARGIN, right: 44 }}>
          <defs><Gradient id={`bh${gid}`} color={COLOR.rain} /></defs>
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} tickFormatter={tick(span)} ticks={numTicks(data)} minTickGap={24} />
          <YAxis {...axisRuler([0, yMax], { zero: true, width: 50, format: (v) => `${Math.round(v)} mm` })} />
          {refs.filter((r) => r.mm <= yMax).map((r, i, arr) => (
            <ReferenceLine key={r.label} y={r.mm} stroke={r.flood ? '#C0392B' : '#8A929B'} strokeDasharray="5 4" strokeOpacity={0.75}
              label={{ value: r.label, position: 'right', dy: i > 0 && r.mm - arr[i - 1].mm < 8 ? -6 * ((i % 3) + 1) : 0, fill: r.flood ? '#C0392B' : '#8A929B', fontSize: 10, fontWeight: 700 }} />
          ))}
          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => active && payload?.length ? (
            <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[
              { label: 'Média da bacia, últimas 72 h', value: payload[0].payload.v72 === null ? 'N/D' : `${fmt(payload[0].payload.v72, 1)} mm`, color: COLOR.rain },
              { label: 'Média da bacia, últimas 24 h', value: `${fmt(payload[0].payload.v24, 1)} mm`, color: COLOR.proj }
            ]} />
          ) : null} />
          <Area dataKey="v72" type="monotone" stroke={COLOR.rain} strokeWidth={2.2} fill={`url(#bh${gid})`} dot={false} connectNulls activeDot={{ r: 4, stroke: 'var(--hm-a)', strokeWidth: 2 }} isAnimationActive={false} />
          <Line dataKey="v24" type="monotone" stroke={COLOR.proj} strokeWidth={1.6} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Chuva de uma enchente por sub-bacia: média (azul) e maior estação (laranja), com a média da bacia tracejada */
export function SubBasinRainChart({ rows, basinAvg, height = 260 }: { rows: { name: string; avg: number; max: number; maxName: string }[]; basinAvg: number; height?: number }) {
  const yMax = Math.ceil((Math.max(...rows.map((r) => r.max), basinAvg) * 1.12) / 25) * 25;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ ...MARGIN, right: 54, top: 18 }} barGap={3} barCategoryGap="22%">
          <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
          <XAxis dataKey="name" tick={AXIS} {...RULER_AX} interval={0} />
          <YAxis {...axisRuler([0, yMax], { zero: true, width: 50, format: (v) => `${Math.round(v)} mm` })} />
          <ReferenceLine y={basinAvg} stroke="var(--hm-text)" strokeDasharray="5 4" strokeOpacity={0.7}
            label={{ value: `média ${Math.round(basinAvg)}`, position: 'right', fill: 'var(--hm-text)', fontSize: 10.5, fontWeight: 700 }} />
          <Tooltip cursor={{ fill: 'var(--hm-line)', opacity: 0.35 }} content={({ active, payload }: any) => active && payload?.length ? (
            <TipBox title={payload[0].payload.name} rows={[
              { label: 'Média da sub-bacia', value: `${Math.round(payload[0].payload.avg)} mm`, color: COLOR.rain },
              { label: `Maior estação · ${payload[0].payload.maxName}`, value: `${Math.round(payload[0].payload.max)} mm`, color: COLOR.proj }
            ]} />
          ) : null} />
          <Bar dataKey="avg" fill={COLOR.rain} radius={[4, 4, 0, 0]} isAnimationActive={false} label={{ position: 'top', fontSize: 10.5, fontWeight: 700, fill: 'var(--hm-text)', formatter: (v: number) => Math.round(v) }} />
          <Bar dataKey="max" fill={COLOR.proj} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
