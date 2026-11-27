import React, { useMemo } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchRainForecast, type RainForecast } from './api-prev';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, fmt, fmtDateTime } from './stats';
import { AXIS, COLOR, Empty, GRID, GRID_DASH, Legend, MODEL_COLORS, MODEL_LABELS, Notice, Panel, Pill, Stat, TipBox } from './ui';

/** Chuva PREVISTA para os próximos dias de uma cidade, por modelo. Só soma o que os modelos publicam; não inventa hora faltante. */
const MODELS = Object.keys(MODEL_LABELS);
const DAY_NAMES = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
// Brasília é UTC-3 o ano todo (sem horário de verão desde 2019)
const dayKey = (t: number) => Math.floor((t - 3 * HOUR) / (24 * HOUR));
const dayLabel = (k: number) => { const d = new Date(k * 24 * HOUR); return `${DAY_NAMES[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };

export function PrevisaoChuvaPanel({ ctx }: { ctx: ViewCtx }) {
  const { city } = ctx;
  const data = useLoad<RainForecast>(city ? () => fetchRainForecast(city.id) : null, [city?.id]);
  const m = useMemo(() => (data ? build(data) : null), [data]);

  return (
    <Panel accent={COLOR.proj} kicker="Chuva prevista" title={city ? `em ${city.name}, próximos dias` : 'próximos dias'}
      subtitle="O que os modelos de tempo preveem para as próximas horas. Previsão não é medição: quando os modelos divergem, a chuva real pode ficar entre eles."
      right={data?.issuedAt ? <Pill>Coletada {fmtDateTime(new Date(data.issuedAt).getTime())}</Pill> : undefined}>
      {data === undefined && <Empty loading>Carregando a previsão…</Empty>}
      {data === null && <Empty>Sem previsão de chuva guardada para esta cidade agora.</Empty>}
      {data && !m && <Empty>A coleta de modelos ainda não gravou previsão para esta cidade.</Empty>}
      {m && (
        <div className="flex flex-col gap-3">
          <div className="grid auto-rows-fr grid-cols-2 gap-2.5 md:grid-cols-4">
            {m.tiles.map((t) => (
              <Stat key={t.label} tile center label={t.label} value={fmt(t.mean, 0)} unit="mm" color={t.color}
                hint={t.max - t.min >= 1 ? `modelos entre ${fmt(t.min, 0)} e ${fmt(t.max, 0)} mm` : 'modelos de acordo'} />
            ))}
          </div>
          {m.disagree && <Notice tone="warn">Os modelos divergem bastante ({m.disagree}): trate o valor como uma faixa, não como número exato.</Notice>}
          <div>
            <div className="mb-1 text-[12px] font-bold text-[var(--hm-soft)]">Chuva acumulada prevista (a partir de agora)</div>
            <Legend items={[...m.modelKeys.map((k) => ({ label: MODEL_LABELS[k], color: MODEL_COLORS[k] })), { label: 'Chuva de cada hora (média)', color: 'var(--hm-muted)', box: true }]} />
            <div style={{ height: 230 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={m.cum} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
                  <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} axisLine={false} tickLine={false} ticks={m.dayTicks} tickFormatter={(t) => dayLabel(dayKey(t))} />
                  <YAxis yAxisId="a" tick={AXIS} axisLine={false} tickLine={false} width={50} tickFormatter={(v) => `${Math.round(v)} mm`} />
                  <YAxis yAxisId="h" orientation="right" hide domain={[0, (max: number) => Math.max(5, max * 3)]} />
                  <Tooltip content={({ active, payload }: any) => active && payload?.length ? (
                    <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[
                      ...MODELS.filter((k) => payload[0].payload[k] != null).map((k) => ({ label: `${MODEL_LABELS[k]}: acumulado`, value: `${fmt(payload[0].payload[k], 1)} mm`, color: MODEL_COLORS[k] })),
                      { label: 'Chuva nesta hora (média)', value: `${fmt(payload[0].payload.hour, 1)} mm`, color: 'var(--hm-muted)' },
                    ]} />
                  ) : null} />
                  <Bar yAxisId="h" dataKey="hour" fill="var(--hm-muted)" fillOpacity={0.45} maxBarSize={6} isAnimationActive={false} />
                  {m.modelKeys.map((k) => <Line key={k} yAxisId="a" dataKey={k} type="monotone" stroke={MODEL_COLORS[k]} strokeWidth={2.4} dot={false} connectNulls isAnimationActive={false} />)}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--hm-muted)]">
                  <th className="py-1.5 pr-3">Dia</th>
                  {m.modelKeys.map((k) => <th key={k} className="px-2 py-1.5 text-right">{MODEL_LABELS[k]}</th>)}
                  <th className="px-2 py-1.5 text-right">Média</th>
                  {m.hasProb && <th className="px-2 py-1.5 text-right">Chance de chuva</th>}
                </tr>
              </thead>
              <tbody>
                {m.days.map((d) => (
                  <tr key={d.key} className={`border-t border-[var(--hm-line-soft)] ${d.key === m.wettest ? 'font-extrabold' : ''}`}>
                    <td className="py-1.5 pr-3">{dayLabel(d.key)}{d.partial && <span className="ml-1 text-[11px] font-normal text-[var(--hm-muted)]">(parcial)</span>}{d.key === m.wettest && <span className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-extrabold text-white" style={{ background: COLOR.rain }}>mais chuvoso</span>}</td>
                    {m.modelKeys.map((k) => <td key={k} className="px-2 py-1.5 text-right tabular-nums">{d.byModel[k] != null ? `${fmt(d.byModel[k], 1)} mm` : 'N/D'}</td>)}
                    <td className="px-2 py-1.5 text-right tabular-nums">{fmt(d.mean, 1)} mm</td>
                    {m.hasProb && <td className="px-2 py-1.5 text-right tabular-nums">{d.prob != null ? `${Math.round(d.prob)}%` : 'N/D'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Panel>
  );
}

function build(d: RainForecast) {
  const modelKeys = MODELS.filter((k) => d.models[k]?.length);
  if (!modelKeys.length) return null;
  const byT = new Map<number, Record<string, number>>();
  for (const k of modelKeys) for (const p of d.models[k]) byT.set(p.t, { ...(byT.get(p.t) || {}), [k]: p.mm });
  const times = [...byT.keys()].sort((a, b) => a - b);
  const run: Record<string, number> = {};
  const cum = times.map((t) => {
    const row: Record<string, number> = { t };
    const vals: number[] = [];
    for (const k of modelKeys) {
      const mm = byT.get(t)![k];
      if (mm != null) { run[k] = (run[k] ?? 0) + mm; vals.push(mm); }
      if (k in run) row[k] = run[k];
    }
    row.hour = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    return row;
  });
  const first = times[0];
  const upTo = (k: string, h: number) => { let s = 0; let any = false; for (const p of d.models[k]) if (p.t < first + h * HOUR) { s += p.mm; any = true; } return any ? s : null; };
  const colors = [COLOR.rain, COLOR.level, COLOR.flow, COLOR.proj];
  const tiles = [24, 48, 72, 120].map((h, i) => {
    const v = modelKeys.map((k) => upTo(k, h)).filter((x): x is number => x != null);
    const covered = (times[times.length - 1] - first) / HOUR + 1 >= h;
    return { label: h === 120 ? 'Próximos 5 dias' : `Próximas ${h} h`, mean: covered && v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN, min: Math.min(...v), max: Math.max(...v), color: colors[i] };
  });
  const bad = tiles.find((t) => Number.isFinite(t.mean) && t.mean >= 5 && (t.max - t.min) / t.mean > 0.5);
  const dayMap = new Map<number, { byModel: Record<string, number>; hours: number }>();
  for (const t of times) {
    const k = dayKey(t);
    const e = dayMap.get(k) ?? { byModel: {}, hours: 0 };
    for (const mk of modelKeys) { const mm = byT.get(t)![mk]; if (mm != null) e.byModel[mk] = (e.byModel[mk] ?? 0) + mm; }
    e.hours += 1;
    dayMap.set(k, e);
  }
  const probByDay = new Map<number, number>();
  for (const p of d.openMeteo) if (p.prob != null) probByDay.set(dayKey(p.t), Math.max(probByDay.get(dayKey(p.t)) ?? 0, p.prob));
  const days = [...dayMap.entries()].sort((a, b) => a[0] - b[0]).map(([key, e]) => {
    const v = Object.values(e.byModel);
    return { key, byModel: e.byModel, mean: v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0, prob: probByDay.get(key) ?? null, partial: e.hours < 20 };
  });
  const wet = days.filter((x) => !x.partial).sort((a, b) => b.mean - a.mean)[0];
  const dayTicks = times.filter((t) => (t - 3 * HOUR) % (24 * HOUR) === 0);
  return { cum, tiles, days, modelKeys, wettest: wet && wet.mean >= 1 ? wet.key : null, hasProb: probByDay.size > 0, dayTicks, disagree: bad ? bad.label.toLowerCase() : null };
}
