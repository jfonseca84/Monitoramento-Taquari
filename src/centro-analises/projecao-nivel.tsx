import { getCotaNormal } from '../data/cityThresholds';
import React, { useMemo, useState } from 'react';
import { Layers, Timer, TrendingDown, TrendingUp } from 'lucide-react';
import { Area, ComposedChart, CartesianGrid, Line, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { STATUS_COLORS } from '../components/homeTheme';
import { StationData, fetchStation } from './api';
import { AnalogProjection, HORIZON_H, analogProjection, errorAt } from './analogos';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, fmt, fmtDateTime, fmtSigned } from './stats';
import { AXIS, COLOR, Empty, GRID, GRID_DASH, Panel, Pill, Stat, TipBox } from './ui';

/** Até onde o gráfico projeta: depois de 9 h o erro típico passa de 1 m, então não se mostra */
const SHOW_H = 9;
/** Paleta do gráfico: azul para o que foi medido, verde para o que vem (projeção) */
const MEAS = '#2f7de1';
const PROJ = '#10b981';
const hh = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:00`;


/** EXEMPLO FICTÍCIO só para visualizar o gráfico: nada aqui vem das leituras reais */
function demoData(): { d: AnalogProjection; past: { t: number; level: number }[] } {
  const nowT = Math.floor(Date.now() / HOUR) * HOUR;
  const base = 17.6;
  const past = Array.from({ length: 13 }, (_, i) => ({ t: nowT + (i - 12) * HOUR, level: base - (12 - i) * 0.16 + Math.sin(i) * 0.03 }));
  const peaks = [5, 6, 7, 8, 8, 9, 10, 11];
  const rate = [0.55, 0.48, 0.42, 0.4, 0.5, 0.36, 0.33, 0.3];
  const analogs = peaks.map((pk, i) => ({
    t: nowT - (20 + i * 9) * 24 * HOUR, dist: 0.6 + i * 0.25,
    path: Array.from({ length: HORIZON_H }, (_, k) => { const h = k + 1; return rate[i] * h * (1 - h / (2 * pk)); }),
  }));
  const median = Array.from({ length: HORIZON_H }, (_, k) => { const v = analogs.map((a) => a.path[k]).sort((a, b) => a - b); return (v[3] + v[4]) / 2; });
  return { d: { nowT, base, median, analogs, pool: 1423 }, past };
}

/** Curva projetada do nível de Lajeado: o que aconteceu depois de situações parecidas, a partir do nível de agora */
const NOTA_COMPLETA = 'Teste com 573 horas de cheia de ago a nov/2026 (escondendo o evento testado): erro médio de 0,14 m em 3 h, 0,24 m em 6 h e 0,38 m em 9 h; em 9 de cada 10 casos o erro ficou abaixo de 0,33 m (3 h), 0,64 m (6 h) e 0,95 m (9 h). A faixa mostra a mediana dos casos parecidos mais ou menos esse erro. Só vale com Lajeado acima de 13,6 m e com situações parecidas guardadas; fora disso o site diz que não há referência. Não substitui a Defesa Civil.';

export function ProjecaoNivel({ ctx, fillH }: { ctx: ViewCtx; fillH: number }) {
  // Janela baixa: a nota fica curta (o gráfico nunca é comprimido; corta-se espaço dos outros elementos)
  const { city, bySlug } = ctx;
  const [demo, setDemo] = useState(false);
  const [cases, setCases] = useState(false);
  const demoSet = useMemo(() => (demo ? demoData() : null), [demo]);
  const slugs = ['lajeado', 'mucum', 'encantado'];
  const series = useLoad<Record<string, StationData | null>>(
    bySlug.size ? async () => Object.fromEntries(await Promise.all(slugs.map(async (s) => [s, bySlug.get(s) ? await fetchStation(bySlug.get(s)!.id, 60) : null] as const))) : null,
    [bySlug.size]
  );
  const lajCity = bySlug.get('lajeado');
  const res = useMemo(() => {
    if (!series) return null;
    const l = series.lajeado?.levels, m = series.mucum?.levels, e = series.encantado?.levels;
    if (!l || !m || !e) return { ok: false as const, reason: 'Faltam dados guardados de Lajeado, Muçum ou Encantado.' };
    return analogProjection(l, m, e);
  }, [series]);

  const body = () => {
    if (demoSet) return <Fan d={demoSet.d} th={{ attention: lajCity?.attention_level ?? 15, alert: lajCity?.alert_level ?? 17, flood: lajCity?.flood_level ?? 19 }} past={demoSet.past} compact={fillH < 560} cases={cases} />;
    if (city && city.slug !== 'lajeado') return <Empty height={200}>A projeção do nível está disponível para Lajeado. Escolha Lajeado em "Cidade selecionada".</Empty>;
    if (series === undefined || res === null) return <Empty loading height={200}>Comparando com as situações guardadas…</Empty>;
    if (!res.ok) return <Empty height={200}>{res.reason}</Empty>;
    return <Fan d={res.data} th={{ attention: lajCity?.attention_level, alert: lajCity?.alert_level, flood: lajCity?.flood_level, normal: lajCity ? getCotaNormal(lajCity) : null }} past={series.lajeado!.levels} compact={fillH < 560} cases={cases} />;
  };

  // Cor do painel = a pior situação projetada para 3, 6 e 9 h (verde normal, amarelo atenção, laranja alerta, vermelho inundação)
  const panelColor = (() => {
    const dd = demoSet ? demoSet.d : res && res.ok ? res.data : null;
    if (!dd) return COLOR.level;
    const m = Math.max(...[3, 6, 9].map((h) => dd.base + dd.median[h - 1]));
    const fl = lajCity?.flood_level, al = lajCity?.alert_level, at = lajCity?.attention_level;
    return fl != null && m >= fl ? STATUS_COLORS.inundacao : al != null && m >= al ? STATUS_COLORS.alerta : at != null && m >= at ? STATUS_COLORS.atencao : STATUS_COLORS.normal;
  })();
  return (
    <div className="grid min-h-0 grid-cols-1 gap-1.5 lg:grid-cols-[minmax(0,1fr)_330px]">
    <Panel date accent={panelColor} className="flex min-h-0 min-w-0 flex-col [&>header]:!mb-2" kicker="Projeção do nível de" title="Lajeado"
      right={<div className="flex items-center gap-2">{import.meta.env.DEV && <button type="button" onClick={() => setDemo((v) => !v)} className="rounded-md border border-[var(--hm-line)] bg-[var(--hm-chip)] px-3 py-1 text-[11.5px] font-extrabold text-[var(--hm-text)]">{demo ? 'Voltar aos dados reais' : 'Ver exemplo fictício'}</button>}<button type="button" onClick={() => setCases((v) => !v)} className="rounded-md border border-[var(--hm-line)] bg-[var(--hm-chip)] px-3 py-1 text-[11.5px] font-extrabold text-[var(--hm-text)]">{cases ? 'Esconder' : 'Mostrar'} as 8 situações do passado</button><Pill>Situações parecidas · 8 casos</Pill></div>}>
      {demo && <div className="mb-2 rounded-md px-3 py-1.5 text-center text-[12px] font-extrabold uppercase tracking-[0.06em]" style={{ background: 'color-mix(in srgb, var(--hm-warn) 18%, transparent)', color: 'var(--hm-warn)' }}>Exemplo com dados fictícios, só para visualizar. Não são leituras reais.</div>}
      {body()}
    </Panel>
    <Panel accent={COLOR.level} className="flex min-h-0 flex-col" title="Como funciona o cálculo">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 text-[12.5px] leading-snug text-[var(--hm-muted)]">
        <p>O site compara o retrato de agora (nível e variação de Lajeado, Muçum e Encantado) com todas as horas guardadas em que o rio estava parecido, e mostra o que aconteceu em Lajeado nas horas seguintes.</p>
        <p className="font-bold text-[var(--hm-text)]">Não é uma equação nem uma previsão.</p>
        <p>{NOTA_COMPLETA}</p>
      </div>
      <ul className="mt-2 shrink-0 space-y-1 border-t border-[var(--hm-line)] pt-2 text-left text-[13px] font-bold leading-tight text-[var(--hm-text)]">
        {([
          [<span key="a" className="h-1 w-7 shrink-0 rounded" style={{ background: MEAS }} />, 'Nível medido'],
          [<span key="b" className="h-0 w-7 shrink-0 border-t-4 border-dashed" style={{ borderColor: PROJ }} />, 'Mais provável (mediana)'],
          [<span key="c" className="h-4 w-7 shrink-0 rounded-sm" style={{ background: PROJ, opacity: 0.35 }} />, 'Faixa de erro (9 em 10 casos)'],
        ] as [React.ReactNode, string][]).map(([ic, t]) => <li key={t} className="flex items-center gap-2.5 rounded-lg bg-[var(--hm-chip)] px-2.5 py-1"><span className="flex w-9 shrink-0 justify-center">{ic}</span>{t}</li>)}
      </ul>
    </Panel>
    </div>
  );
}

/** A escala começa em 12 m */
const RULER_MIN = 12;

/** Marca de régua no eixo do nível: traço longo com número a cada 2 m, traço curto a cada 1 m */
function RulerTick({ x, y, payload }: any) {
  const v = Number(payload?.value);
  const major = Math.abs(v / 2 - Math.round(v / 2)) < 1e-6;
  return (
    <g>
      <line x1={x - (major ? 10 : 5)} x2={x} y1={y} y2={y} stroke={MEAS} strokeWidth={major ? 1.6 : 1} />
      {major && <text x={x - 14} y={y} dy={4} textAnchor="end" fill={MEAS} fontSize={11} fontWeight={700}>{`${Math.round(v)} m`}</text>}
    </g>
  );
}

function Fan({ d, th, past, compact, cases }: { cases: boolean; d: AnalogProjection; th: { normal?: number | null; attention?: number | null; alert?: number | null; flood?: number | null }; past: { t: number; level: number }[]; compact: boolean }) {
  const rows = useMemo(() => {
    const out: Record<string, number | null>[] = [];
    // últimas 12 h observadas (nível médio por hora)
    for (let i = -12; i <= 0; i++) {
      const t = d.nowT + i * HOUR;
      const pts = past.filter((p) => p.t >= t && p.t < t + HOUR && p.level < 40);
      out.push({ t, obs: pts.length ? pts.reduce((a, b) => a + b.level, 0) / pts.length : i === 0 ? d.base : null });
    }
    out[out.length - 1].obs = d.base;
    out[out.length - 1].med = d.base; out[out.length - 1].lo = d.base; out[out.length - 1].band = 0;
    d.analogs.forEach((_, i) => { out[out.length - 1][`a${i}`] = d.base; });
    for (let h = 1; h <= SHOW_H; h++) {
      const m = d.base + d.median[h - 1];
      const e = errorAt(h);
      const row: Record<string, number | null> = { t: d.nowT + h * HOUR, med: m, lo: m - e, band: 2 * e };
      d.analogs.forEach((a, i) => { row[`a${i}`] = d.base + a.path[h - 1]; });
      out.push(row);
    }
    return out;
  }, [d, past]);

  const all = rows.flatMap((r) => [r.obs, r.med, r.lo, r.lo !== null && r.band !== null ? (r.lo as number) + (r.band as number) : null]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  let lo = Math.floor(Math.min(...all) * 2) / 2 - 0.5;
  let hi = Math.ceil(Math.max(...all) * 2) / 2 + 0.5;
  const near = (v?: number | null) => v != null && v >= lo - 0.5 && v <= hi + 0.5;
  const marks = [[th.attention, COLOR.attention, 'Atenção'], [th.alert, COLOR.alert, 'Alerta'], [th.flood, COLOR.flood, 'Inundação']] as const;
  for (const [v] of marks) if (near(v)) { lo = Math.min(lo, (v as number) - 0.3); hi = Math.max(hi, (v as number) + 0.3); }
  // Régua ao lado dos números: a escala começa em 12 m, com uma marca a cada 1 m e o número a cada 2 m (12, 14, 16...)
  lo = RULER_MIN;
  hi = Math.max(Math.ceil(hi / 2) * 2 + 2, RULER_MIN + 8); // sempre até 20 m ou mais, para a curva não ficar colada no alto
  const rulerTicks = Array.from({ length: Math.round(hi - lo) + 1 }, (_, i) => lo + i);
  // Cor do cartão = situação do rio naquele horário (normal verde, atenção amarelo, alerta laranja, inundação vermelho)
  const statusColor = (m: number) => (th.flood != null && m >= th.flood ? STATUS_COLORS.inundacao : th.alert != null && m >= th.alert ? STATUS_COLORS.alerta : th.attention != null && m >= th.attention ? STATUS_COLORS.atencao : STATUS_COLORS.normal);
  const at = (h: number) => ({ m: d.base + d.median[h - 1], e: errorAt(h) });
  const t3 = at(3), t6 = at(6), t9 = at(9);
  const delta = (h: number) => d.median[h - 1];
  const tip = ({ active, payload }: any) => {
    if (!active || !payload?.length) return null;
    const r = payload[0].payload;
    return <TipBox title={fmtDateTime(r.t)} rows={[
      ...(r.obs != null && r.t <= d.nowT ? [{ label: 'Medido', value: `${fmt(r.obs)} m`, color: COLOR.level }] : []),
      ...(r.t > d.nowT ? [{ label: 'Mais provável', value: `${fmt(r.med)} m`, color: COLOR.level }, { label: 'Faixa de 9 em 10', value: `${fmt(r.lo)} a ${fmt(r.lo + r.band)} m`, color: COLOR.muted }] : []),
    ]} />;
  };
  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-2 grid shrink-0 grid-cols-2 gap-1.5 lg:grid-cols-4">
        {([[3, t3], [6, t6], [9, t9]] as const).map(([h, v]) => {
          const up = delta(h) > 0.05, down = delta(h) < -0.05;
          return (
            <Stat key={h} tile center iconCentered dense={compact} compactAside icon={<Timer size={12} />} label={`Lajeado em ${h} horas`} value={`${fmt(v.m)} m`} color={statusColor(v.m)}
              hint={<span className="inline-flex items-center gap-1 font-bold" style={{ color: up ? STATUS_COLORS.alerta : down ? STATUS_COLORS.normal : undefined }}>{up ? <TrendingUp size={12} /> : down ? <TrendingDown size={12} /> : null}{fmtSigned(delta(h)).replace('-', '−')} m <span className="font-medium text-[var(--hm-muted)]">· erro de até {fmt(v.e)} m</span></span>} />
          );
        })}
        <Stat tile center iconCentered dense={compact} compactAside icon={<Layers size={12} />} label="Casos parecidos" value={String(d.analogs.length)} color={d.analogs.length >= 10 ? STATUS_COLORS.normal : d.analogs.length >= 3 ? STATUS_COLORS.atencao : STATUS_COLORS.alerta} hint={`entre ${d.pool.toLocaleString('pt-BR')} horas comparadas`} />
      </div>
      <div className="relative min-h-[260px] flex-1">
      <div className="pn-glow absolute inset-0 rounded-lg">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 10, right: 6, bottom: 0, left: 0 }}>
            <defs>
              <style>{`.pn-glow .recharts-line-curve{filter:drop-shadow(0 0 5px #2f7de1)}`}</style>
              <linearGradient id="pn-obs" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={MEAS} stopOpacity={0.38} /><stop offset="100%" stopColor={MEAS} stopOpacity={0} /></linearGradient>
              <linearGradient id="pn-band" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={PROJ} stopOpacity={0.34} /><stop offset="100%" stopColor={PROJ} stopOpacity={0.12} /></linearGradient>
            </defs>
            <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
            <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} axisLine={{ stroke: GRID }} tickLine={false} tickFormatter={hh} ticks={rows.filter((_, i) => i % 3 === 0).map((r) => r.t as number)} />
            <YAxis width={54} domain={[lo, hi]} ticks={rulerTicks} allowDataOverflow tick={<RulerTick />} axisLine={{ stroke: MEAS, strokeWidth: 1.6 }} tickLine={false} tickSize={0} tickMargin={0} interval={0} />
            {/* Régua do lado direito, só com as marcas (sem números): fecha o gráfico e não deixa espaço vazio na borda do cartão */}
            <YAxis yAxisId="fecha" orientation="right" width={12} domain={[lo, hi]} ticks={rulerTicks} allowDataOverflow tick={false} axisLine={{ stroke: MEAS, strokeWidth: 1.6 }} tickLine={{ stroke: MEAS, strokeWidth: 1 }} tickSize={5} interval={0} />
            {marks.map(([v, c, l]) => near(v) && <ReferenceLine key={l} y={v as number} stroke={c} strokeWidth={1.4} strokeDasharray="5 4" />)}
            <ReferenceLine x={d.nowT} stroke="var(--hm-text)" strokeOpacity={0.45} strokeDasharray="3 4" label={{ value: 'AGORA', position: 'insideTopLeft', fill: 'var(--hm-text)', fontSize: 10, fontWeight: 800 }} />
            <Tooltip content={tip} />
            <Area dataKey="obs" stroke="none" fill="url(#pn-obs)" baseValue={lo} isAnimationActive={false} connectNulls />
            <Area dataKey="lo" stackId="b" stroke="none" fill="transparent" isAnimationActive={false} />
            <Area dataKey="band" stackId="b" stroke={PROJ} strokeOpacity={0.55} strokeDasharray="2 3" fill="url(#pn-band)" isAnimationActive={false} />
            {cases && d.analogs.map((_, i) => <Line key={i} dataKey={`a${i}`} stroke={PROJ} strokeOpacity={0.45} strokeWidth={1.4} dot={false} isAnimationActive={false} connectNulls />)}
            <Line dataKey="obs" stroke={MEAS} strokeWidth={3.2} dot={false} isAnimationActive={false} connectNulls />
            <Line dataKey="med" stroke={PROJ} strokeWidth={3} strokeDasharray="8 5" dot={false} isAnimationActive={false} connectNulls />
            <ReferenceDot x={d.nowT} y={d.base} r={6.5} fill={MEAS} stroke="var(--hm-a)" strokeWidth={2.5} ifOverflow="visible" />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      </div>
      <div className={`shrink-0 flex flex-wrap items-center justify-center gap-2 text-[11px] font-semibold text-[var(--hm-soft)] ${compact ? 'mt-1' : 'mt-1.5'}`}>
        {[['Normal', STATUS_COLORS.normal, th.normal != null ? `${fmt(th.normal, 1)} m` : null, false], ...marks.map(([v, c, l]) => [l, c, v != null ? `${fmt(v as number, 1)} m` : null, true] as const)]
          .filter(([, , txt]) => txt)
          .map(([l, c, txt, dashed]) => <span key={l as string} className={`inline-flex items-center gap-1.5 rounded-full border border-[var(--hm-line)] bg-[var(--hm-chip)] px-2.5 ${compact ? 'py-0.5' : 'py-1'}`}>{dashed ? <span className="h-0 w-5 border-t-2 border-dashed" style={{ borderColor: c as string }} /> : <span className="h-2.5 w-2.5 rounded-full" style={{ background: c as string }} />}{l} {txt}</span>)}
      </div>
    </div>
  );
}
