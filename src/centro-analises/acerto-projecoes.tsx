import { RULER_AX, axisRuler, numVals } from './charts';
import React, { useMemo, useState } from 'react';
import { CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchProjectionScore, type ProjectionScore } from './api-prev';
import { ViewCtx, useLoad } from './ctx';
import { fmt, fmtDateTime } from './stats';
import { SIT_COLORS, sitFrom } from './situacao';
import { AXIS, COLOR, Empty, GRID, GRID_DASH, Notice, Panel, Pill, Stat, TipBox } from './ui';

/** "Quanto acertamos": cada projeção de nível feita pelo site é guardada e, quando a hora chega, comparada com o nível medido. */
export function AcertoProjecoesPanel({ ctx }: { ctx: ViewCtx }) {
  const laj = ctx.bySlug.get('lajeado');
  const [days, setDays] = useState(30);
  const data = useLoad<ProjectionScore>(laj ? () => fetchProjectionScore(laj.id, days) : null, [laj?.id, days]);
  const [h, setH] = useState(6);
  const rows = useMemo(() => (data?.recent ?? []).filter((r) => r.h === h).map((r) => ({ t: new Date(r.madeAt).getTime() + h * 3600_000, predicted: r.predicted, observed: r.observed, error: r.error })), [data, h]);
  const sel = data?.byHorizon.find((x) => x.h === h) ?? data?.byHorizon[0];

  return (
    <Panel accent={COLOR.proj} kicker="Quanto" title="acertamos nas projeções de Lajeado"
      subtitle="Cada projeção de nível é guardada na hora em que é feita. Quando a hora prevista chega, ela é comparada com o nível medido. Só entram projeções já conferidas; nada é estimado."
      right={<div className="flex gap-1.5">{[7, 30, 90].map((d) => <button key={d} type="button" onClick={() => setDays(d)} className={`rounded-md border px-2.5 py-1 text-[11.5px] font-extrabold ${days === d ? 'border-transparent bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)]' : 'border-[var(--hm-line)] bg-[var(--hm-chip)] text-[var(--hm-text)]'}`}>{d} dias</button>)}</div>}>
      {data === undefined && <Empty loading>Conferindo as projeções guardadas…</Empty>}
      {data === null && <Notice tone="warn">O registro de projeções (tabela <code>level_projection_log</code>) ainda não existe ou o servidor novo não foi publicado.</Notice>}
      {data && data.byHorizon.length === 0 && <Empty>Ainda não há projeção conferida. O registro começa a valer quando Lajeado passa de 13,6 m; cada projeção é conferida depois que a hora prevista passa{data.pending ? ` (${data.pending} aguardando)` : ''}.</Empty>}
      {data && data.byHorizon.length > 0 && sel && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-bold text-[var(--hm-muted)]">Horizonte:</span>
            {data.byHorizon.map((x) => <button key={x.h} type="button" onClick={() => setH(x.h)} className={`rounded-full border px-3 py-1 text-[12px] font-extrabold ${x.h === sel.h ? 'border-transparent bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)]' : 'border-[var(--hm-line)] bg-[var(--hm-chip)]'}`}>{x.h} h</button>)}
            <Pill>{sel.n} projeções conferidas</Pill>
          </div>
          <div className="grid auto-rows-fr grid-cols-2 gap-2.5 md:grid-cols-4">
            <Stat tile center label="Erro médio" value={fmt(sel.mae, 2)} unit="m" color={SIT_COLORS[sitFrom(sel.mae * 100, [15, 30, 60])]} hint="diferença média entre o previsto e o medido" />
            <Stat tile center label="9 em 10 erros abaixo de" value={fmt(sel.p90, 2)} unit="m" color={SIT_COLORS[sitFrom(sel.p90 * 100, [30, 60, 100])]} hint="o pior erro típico" />
            <Stat tile center label="Dentro da faixa anunciada" value={fmt(sel.withinBand * 100, 0)} unit="%" color={SIT_COLORS[sitFrom(100 - sel.withinBand * 100, [15, 30, 45])]} hint="a faixa mostrada na tela é a de 9 em 10" />
            <Stat tile center label="Tendência" value={`${sel.bias > 0 ? '+' : ''}${fmt(sel.bias, 2)}`} unit="m" color={SIT_COLORS[sitFrom(Math.abs(sel.bias) * 100, [10, 20, 35])]} hint={Math.abs(sel.bias) < 0.05 ? 'sem viés' : sel.bias > 0 ? 'o rio costuma subir mais que o previsto' : 'o rio costuma subir menos que o previsto'} />
          </div>
          {sel.withinBand < 0.85 && sel.n >= 20 && <Notice tone="warn">Neste horizonte menos de 85% das medições caíram dentro da faixa anunciada: a faixa está estreita demais para o que aconteceu de verdade.</Notice>}
          <div style={{ height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
                <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} minTickGap={70} tickFormatter={(t) => fmtDateTime(t)} />
                <YAxis {...axisRuler(numVals(rows as any), { width: 54, format: (v) => `${Number(v).toFixed(1)} m` })} />
                <Tooltip content={({ active, payload }: any) => active && payload?.length ? (
                  <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[
                    { label: 'Previsto', value: `${fmt(payload[0].payload.predicted, 2)} m`, color: COLOR.proj },
                    { label: 'Medido', value: `${fmt(payload[0].payload.observed, 2)} m`, color: COLOR.level },
                    { label: 'Erro', value: `${payload[0].payload.error > 0 ? '+' : ''}${fmt(payload[0].payload.error, 2)} m`, color: 'var(--hm-muted)' },
                  ]} />
                ) : null} />
                <Line dataKey="observed" type="monotone" stroke={COLOR.level} strokeWidth={2.6} dot={false} isAnimationActive={false} />
                <Line dataKey="predicted" type="monotone" stroke={COLOR.proj} strokeWidth={2.2} strokeDasharray="6 4" dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="text-[11px] text-[var(--hm-muted)]">Linha azul: nível medido na hora prevista. Linha laranja tracejada: o que foi previsto {sel.h} h antes para essa mesma hora.</div>
        </div>
      )}
    </Panel>
  );
}
