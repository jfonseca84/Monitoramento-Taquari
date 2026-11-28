import { RULER_AX, axisRuler, numVals } from './charts';
import React, { useMemo } from 'react';
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BASIN_STATIONS } from '../components/homeTheme';
import { fetchStation, type LevelPoint } from './api';
import { fetchWind, type WindSeries } from './api-prev';
import { ViewCtx, useLoad } from './ctx';
import { STATUS_COLORS } from '../components/homeTheme';
import { SIT_COLORS, sitFrom } from './situacao';
import { AXIS, COLOR, Empty, GRID, GRID_DASH, Notice, Panel, Pill, Stat, TipBox } from './ui';
import { analyzeDestination, loadGuaibaGeo } from './rios-grafo';
import { HOUR, estimateLag, fmt, fmtDateTime } from './stats';

/**
 * Porto Alegre e o Guaíba: nível, vento (direção e velocidade) e, para cada estação rio acima, o tempo que a variação do nível leva
 * para aparecer em Porto Alegre, MEDIDO nos dados guardados (o SGB não publica tempo para o Guaíba). Nada é estimado sem dado.
 */
const DEST = 'portoalegre';
const DAYS = 60;
const POINTS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
const compass = (deg: number) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export function PortoAlegrePanel({ ctx }: { ctx: ViewCtx }) {
  const { bySlug } = ctx;
  const pa = bySlug.get(DEST);
  const wind = useLoad<WindSeries>(pa ? () => fetchWind(pa.id, 2) : null, [pa?.id]);
  const rows = useLoad<{ slug: string; name: string; river: string; km: number; lag: ReturnType<typeof estimateLag> }[]>(pa && bySlug.size ? async () => {
    const geo = await loadGuaibaGeo();
    const cand = [...BASIN_STATIONS.guaiba, ...BASIN_STATIONS.taquari].filter((s) => s !== DEST).map((s) => bySlug.get(s)).filter((c) => c && c.latitude != null && c.longitude != null);
    const an = analyzeDestination(geo, DEST, [pa.longitude as number, pa.latitude as number], cand.map((c) => ({ slug: c!.slug, lat: c!.latitude as number, lon: c!.longitude as number })));
    const paL = (await fetchStation(pa.id, DAYS))?.levels ?? [];
    const out = await Promise.all(an.stations.filter((s) => bySlug.has(s.slug)).sort((a, b) => a.km - b.km).map(async (s) => {
      const c = bySlug.get(s.slug)!;
      const lv: LevelPoint[] = (await fetchStation(c.id, DAYS))?.levels ?? [];
      return { slug: s.slug, name: c.name, river: c.river ?? '', km: s.km, lag: estimateLag(lv, paL, 72) };
    }));
    return out;
  } : null, [pa?.id, bySlug.size]);

  const w = useMemo(() => {
    const pts = (wind?.points ?? []).filter((p) => p.speed !== null);
    if (!pts.length) return null;
    const last = pts[pts.length - 1];
    const gustMax = Math.max(...pts.map((p) => p.gust ?? 0));
    return { pts, last, gustMax };
  }, [wind]);

  if (!pa) return null;
  const lvl = pa.current_level;
  const paColor = STATUS_COLORS[(pa.status_level || 'normal') as keyof typeof STATUS_COLORS] ?? STATUS_COLORS.normal;

  return (
    <Panel accent={COLOR.level} kicker="Porto Alegre" title="e o Guaíba"
      subtitle="O Guaíba recebe o Jacuí, o Sinos, o Caí e o Gravataí e é um lago: o vento e o nível da lagoa mudam o nível em Porto Alegre. Abaixo, o nível, o vento e o tempo medido que cada estação leva para chegar até lá.">
      <div className="flex flex-col gap-3">
        <div className="grid auto-rows-fr grid-cols-2 gap-2.5 md:grid-cols-4">
          <Stat tile center label="Nível agora" value={lvl != null ? fmt(lvl, 2) : 'N/D'} unit="m" color={paColor} hint={pa.measured_at ? `leitura de ${fmtDateTime(new Date(pa.measured_at).getTime())}` : undefined} />
          <Stat tile center label="Vento agora" value={w?.last.speed != null ? fmt(w.last.speed, 0) : 'N/D'} unit="km/h" color={SIT_COLORS[sitFrom(w?.last.speed, [40, 60, 90])]} hint={w?.last.dir != null ? `vindo do ${compass(w.last.dir)} (${Math.round(w.last.dir)}°)` : 'direção sem leitura'} />
          <Stat tile center label="Rajada máxima 48 h" value={w && w.gustMax > 0 ? fmt(w.gustMax, 0) : 'N/D'} unit="km/h" color={SIT_COLORS[sitFrom(w?.gustMax, [50, 80, 110])]} />
          <Stat tile center label="Estações rio acima" value={rows ? String(rows.length) : '…'} color={paColor} hint="com nível guardado" />
        </div>
        {wind === undefined && <Empty loading height={80}>Carregando o vento…</Empty>}
        {wind === null && <Notice tone="warn">A rota <code>/api/analise/vento</code> ainda não foi publicada no servidor.</Notice>}
        {w && (
          <div>
            <div className="mb-1 text-[12px] font-bold text-[var(--hm-soft)]">Vento nas últimas 48 h (km/h)</div>
            <div style={{ height: 150 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={w.pts} margin={{ top: 6, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
                  <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} minTickGap={60} tickFormatter={(t) => fmtDateTime(t)} />
                  <YAxis {...axisRuler(numVals(w.pts as any), { zero: true, width: 44, format: (v) => `${Math.round(v)}` })} />
                  <Tooltip content={({ active, payload }: any) => active && payload?.length ? (
                    <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[
                      { label: 'Vento', value: `${fmt(payload[0].payload.speed, 0)} km/h${payload[0].payload.dir != null ? ` do ${compass(payload[0].payload.dir)}` : ''}`, color: COLOR.rain },
                      { label: 'Rajada', value: payload[0].payload.gust != null ? `${fmt(payload[0].payload.gust, 0)} km/h` : 'N/D', color: COLOR.proj },
                    ]} />
                  ) : null} />
                  <Line dataKey="gust" type="monotone" stroke={COLOR.proj} strokeWidth={1.6} strokeDasharray="4 3" dot={false} connectNulls isAnimationActive={false} />
                  <Line dataKey="speed" type="monotone" stroke={COLOR.rain} strokeWidth={2.4} dot={false} connectNulls isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="text-[11.5px] text-[var(--hm-muted)]">Em geral, vento do sul e do sudeste empurra a água para dentro do Guaíba e eleva o nível em Porto Alegre; vento do norte ajuda a escoar. O painel mostra o vento; não calcula esse efeito.</div>
          </div>
        )}
        <div>
          <div className="mb-1.5 flex items-center gap-2 text-[13px] font-extrabold">Tempo até Porto Alegre, medido <Pill>só dados guardados</Pill></div>
          {rows === undefined && <Empty loading height={80}>Medindo…</Empty>}
          {rows && rows.length === 0 && <Empty height={80}>Sem estações rio acima com dados guardados.</Empty>}
          {rows && rows.length > 0 && (
            <div className="grid gap-x-6 md:grid-cols-2">
              {rows.map((r) => (
                <div key={r.slug} className="flex items-center gap-2 border-b border-[var(--hm-line-soft)] py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-bold">{r.name}</div>
                    <div className="truncate text-[11px] text-[var(--hm-muted)]">{r.river} · {r.km} km pelo rio</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[13px] font-extrabold tabular-nums">{r.lag ? `${r.lag.lagHours} h` : 'N/D'}</div>
                    <div className="text-[10.5px] text-[var(--hm-muted)]">{r.lag ? `correlação ${r.lag.correlation.toFixed(2).replace('.', ',')}` : 'dados insuficientes'}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
