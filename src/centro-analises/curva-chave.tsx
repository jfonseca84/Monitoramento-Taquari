import React, { useMemo } from 'react';
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchStation, type StationData } from './api';
import { ViewCtx, useLoad } from './ctx';
import { fmt } from './stats';
import { axisRuler } from './charts';
import { AXIS, COLOR, Empty, GRID, GRID_DASH, Notice, Panel, Pill, Stat, TipBox, useFillHeight } from './ui';

/**
 * Curva cota-vazão ajustada aos pares (nível, vazão) medidos pela telemetria da ANA e guardados: Q = a · (h − h0)^b.
 * Serve para estimar a vazão em níveis que ainda não apareceram nos dados (cotas de alerta e inundação). Vazão estimada NÃO é medida:
 * o painel diz o quanto a curva se ajusta (R²) e marca como "fora do medido" qualquer valor acima do maior nível já registrado.
 * Só aparece onde há pares suficientes; sem eles, não inventa curva.
 */
const WINDOW_DAYS = 60;
const MIN_PAIRS = 60;
const MIN_R2 = 0.9;
const MIN_RANGE_M = 0.8;

interface Fit { a: number; b: number; h0: number; r2: number; n: number; hMin: number; hMax: number; pts: { h: number; q: number }[] }

function fitRating(pairs: { h: number; q: number }[]): Fit | null {
  const pts = pairs.filter((p) => p.q > 0 && Number.isFinite(p.h));
  if (pts.length < MIN_PAIRS) return null;
  const hMin = Math.min(...pts.map((p) => p.h)), hMax = Math.max(...pts.map((p) => p.h));
  if (hMax - hMin < MIN_RANGE_M) return null;
  let best: Fit | null = null;
  for (let h0 = hMin - 4; h0 < hMin - 0.04; h0 += 0.05) {
    const xs = pts.map((p) => Math.log(p.h - h0)), ys = pts.map((p) => Math.log(p.q));
    const n = xs.length, mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
    if (sxx === 0 || syy === 0) continue;
    const b = sxy / sxx, r2 = (sxy * sxy) / (sxx * syy);
    if (b <= 0) continue;
    if (!best || r2 > best.r2) best = { a: Math.exp(my - b * mx), b, h0, r2, n, hMin, hMax, pts };
  }
  return best && best.r2 >= MIN_R2 ? best : null;
}
const qAt = (f: Fit, h: number) => (h > f.h0 ? f.a * Math.pow(h - f.h0, f.b) : null);

export function CurvaChavePanel({ ctx, chartHeight, compact }: { ctx: ViewCtx; chartHeight?: number; compact?: boolean }) {
  // sem nada embaixo: o gráfico usa o que sobra da tela depois dos indicadores (sem rolagem)
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(260, 0);
  const chartH = chartHeight ?? Math.min(300, Math.max(150, fillH - 215));
  const { city } = ctx;
  const st = useLoad<StationData>(city ? () => fetchStation(city.id, WINDOW_DAYS) : null, [city?.id]);
  const fit = useMemo(() => (st ? fitRating(st.flow.filter((f) => f.level !== null && f.flowM3s !== null).map((f) => ({ h: f.level as number, q: f.flowM3s as number }))) : null), [st]);
  const curve = useMemo(() => {
    if (!fit) return [];
    const top = Math.max(fit.hMax, city?.flood_level ?? 0) + 0.3;
    const out: { h: number; q: number }[] = [];
    for (let h = fit.hMin; h <= top; h += (top - fit.hMin) / 60) { const q = qAt(fit, h); if (q !== null) out.push({ h, q }); }
    return out;
  }, [fit, city?.flood_level]);
  const marks = fit && city ? ([['Atenção', city.attention_level], ['Alerta', city.alert_level], ['Inundação', city.flood_level]] as const).filter(([, v]) => v != null).map(([label, v]) => ({ label, h: v as number, q: qAt(fit, v as number), outside: (v as number) > fit.hMax })) : [];

  return (
    <Panel accent={COLOR.flow} kicker="Curva" title={city ? `cota-vazão em ${city.name}` : 'cota-vazão'}
      subtitle={compact ? undefined : `Ajustada aos pares de nível e vazão que a telemetria da ANA mediu nos últimos ${WINDOW_DAYS} dias. Serve para estimar a vazão em níveis que ainda não apareceram. Vazão estimada não é medida.`}>
      {st === undefined && <Empty loading>Ajustando a curva…</Empty>}
      {st === null && <Empty>Sem dados guardados desta estação.</Empty>}
      {st && !fit && <Empty>Esta estação não tem pares de nível e vazão suficientes para uma curva confiável (mínimo {MIN_PAIRS} pares, variação de {String(MIN_RANGE_M).replace(".", ",")} m e ajuste R² ≥ {String(MIN_R2).replace('.', ',')}). Nada é estimado.</Empty>}
      {fit && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5"><Pill>{fit.n} pares medidos</Pill><Pill>ajuste R² {fit.r2.toFixed(3).replace('.', ',')}</Pill><Pill>níveis medidos: {fmt(fit.hMin, 1)} a {fmt(fit.hMax, 1)} m</Pill></div>
          {marks.some((m) => m.outside) && <Notice tone="warn">Valores acima do maior nível medido ({fmt(fit.hMax, 1)} m) são extrapolação da curva: quanto mais longe do medido, menos confiável.</Notice>}
          <div ref={fillRef} className="grid grid-cols-1 gap-3 lg:grid-cols-[250px_minmax(0,1fr)]">
            <div className="flex flex-col gap-2" style={{ height: chartH }}>
              {marks.map((m, i) => compact ? (
                <div key={m.label} className="flex flex-1 items-center justify-between gap-2 rounded-l-[4px] border-l-[3px] px-2.5 text-[#14212F]"
                  style={{ borderLeftColor: [COLOR.attention, COLOR.alert, COLOR.flood][i], background: `linear-gradient(100deg, color-mix(in srgb, ${[COLOR.attention, COLOR.alert, COLOR.flood][i]} 96%, #fff) 0%, ${[COLOR.attention, COLOR.alert, COLOR.flood][i]} 38%, color-mix(in srgb, ${[COLOR.attention, COLOR.alert, COLOR.flood][i]} 70%, #000) 100%)` }}
                  title={m.outside ? 'estimada: acima do maior nível medido' : 'estimada, dentro do medido'}>
                  <span className="text-[10px] font-extrabold uppercase leading-tight tracking-[0.03em]">{m.label}<br /><span className="font-semibold normal-case tracking-normal opacity-80">{fmt(m.h, 1)} m</span></span>
                  <span className="text-[19px] font-black tabular-nums leading-none">{m.q !== null ? fmt(m.q, 0) : 'N/D'}<span className="ml-0.5 text-[10px] font-bold">m³/s</span></span>
                </div>
              ) : (
                <div key={m.label} className="flex-1 [&>div]:h-full">
                  <Stat tile center dense label={`Vazão em ${m.label.toLowerCase()} (${fmt(m.h, 1)} m)`} value={m.q !== null ? fmt(m.q, 0) : 'N/D'} unit="m³/s" color={[COLOR.attention, COLOR.alert, COLOR.flood][i]}
                    hint={m.outside ? 'estimada: acima do maior nível medido' : 'estimada, dentro do medido'} />
                </div>
              ))}
            </div>
            <div style={{ height: chartH }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} />
                  <XAxis dataKey="h" type="number" {...axisRuler([...fit.pts.map((p) => p.h), ...curve.map((p: any) => p.h)], { x: true, div: 5, format: (v) => `${Number(v).toFixed(1)} m` })} />
                  <YAxis dataKey="q" type="number" {...axisRuler([...fit.pts.map((p) => p.q), ...curve.map((p: any) => p.q)], { zero: true, width: 56, format: (v) => `${Math.round(v)}` })} label={{ value: 'm³/s', angle: -90, position: 'insideLeft', fill: 'var(--hm-muted)', fontSize: 11 }} />
                  <Tooltip content={({ active, payload }: any) => active && payload?.length ? <TipBox title={`${fmt(payload[0].payload.h, 2)} m`} rows={[{ label: 'Vazão', value: `${fmt(payload[0].payload.q, 0)} m³/s`, color: COLOR.flow }]} /> : null} />
                  <Scatter data={fit.pts} fill={COLOR.level} fillOpacity={0.5} isAnimationActive={false} />
                  <Line data={curve} dataKey="q" type="monotone" stroke={COLOR.flow} strokeWidth={2.6} dot={false} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className={`text-[11.5px] text-[var(--hm-muted)] ${compact ? 'hidden' : ''}`}>Pontos azuis: pares medidos. Linha: curva ajustada, Q = {fmt(fit.a, 2)} × (nível − {fmt(fit.h0, 2)})<sup>{fmt(fit.b, 2)}</sup>.</div>
        </div>
      )}
    </Panel>
  );
}
