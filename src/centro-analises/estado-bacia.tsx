import React, { useMemo } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchStation, type StationData } from './api';
import { ViewCtx, useLoad } from './ctx';
import { RULER_AX, TileChart, axisRuler } from './charts';
import { HOUR, fmt } from './stats';
import { STATUS_COLORS } from '../components/homeTheme';
import { AXIS, COLOR, Empty, GRID, GRID_DASH, Legend, Notice, Panel, Pill, Stat, TipBox, useFillHeight } from './ui';

/**
 * Estado da bacia: o quanto a chuva dos dias anteriores ainda "pesa" e a umidade do solo, comparados com os últimos 60 dias guardados.
 * Índice de chuva antecedente (IPA): soma da chuva de cada dia, com peso que cai 15% por dia (k = 0,85), fórmula clássica de hidrologia.
 * Não há limite calibrado para "solo saturado" nesta bacia: por isso o painel compara com o próprio histórico guardado, sem rotular saturação.
 */
const K = 0.85;
const WINDOW_DAYS = 60;
const SHOW_DAYS = 30;

// Brasília é UTC-3 o ano todo (sem horário de verão desde 2019)
const dayKey = (t: number) => Math.floor((t - 3 * HOUR) / (24 * HOUR));

/** Estado da bacia: o maior entre o quanto a chuva antecedente e o solo estão "acima" do próprio histórico guardado (sem limite calibrado de saturação). */
function basinState(apiPct: number, soilPct: number | null): { label: string; color: string; level: number } {
  const v = Math.max(apiPct, soilPct ?? 0);
  if (v >= 90) return { label: 'Crítico', color: STATUS_COLORS.inundacao, level: 3 };
  if (v >= 75) return { label: 'Alerta', color: STATUS_COLORS.alerta, level: 2 };
  if (v >= 55) return { label: 'Atenção', color: STATUS_COLORS.atencao, level: 1 };
  return { label: 'Baixo', color: STATUS_COLORS.normal, level: 0 };
}

export function EstadoBaciaPanel({ ctx }: { ctx: ViewCtx }) {
  const { city } = ctx;
  // sem nada embaixo: o gráfico usa o que sobra da tela depois dos cartões (notebook inclusive)
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(260, 0);
  const slim = fillH < 520;
  const chartH = Math.min(900, Math.max(130, fillH - (slim ? 104 : 150) - (fillH > 600 ? 118 : 82)));
  const st = useLoad<StationData>(city ? () => fetchStation(city.id, WINDOW_DAYS) : null, [city?.id]);
  const m = useMemo(() => (st ? build(st) : null), [st]);
  const state = m ? basinState(m.apiPct, m.soilPct) : null;

  return (
    <Panel accent={state?.color ?? COLOR.soil} right={state ? <Pill color={state.color}>Estado da bacia: {state.label}</Pill> : undefined} kicker="Estado" title={city ? `da bacia em ${city.name}` : 'da bacia'}
      subtitle={slim ? undefined : "A chuva dos últimos dias está aqui porque é ela que deixa o solo úmido: solo úmido faz a mesma chuva virar mais água no rio. Tudo comparado com os últimos 60 dias guardados."}>
      {st === undefined && <Empty loading>Calculando…</Empty>}
      {st === null && <Empty>Sem dados guardados desta estação.</Empty>}
      {st && !m && <Empty>Poucos dias de chuva guardados para calcular. São necessários pelo menos 15 dias.</Empty>}
      {st && !st.full && <Notice tone="warn">Rotas novas ainda não publicadas: a janela de dados é curta e este painel não tem base para calcular.</Notice>}
      {m && (
        <div className="flex flex-col gap-3">
          <div ref={fillRef} className={`grid grid-cols-2 gap-2.5 md:grid-cols-4 ${slim ? 'md:[&>div]:h-[104px]' : 'md:[&>div]:h-[150px]'}`}>
            <Stat tile center huge label="Chuva antecedente" value={fmt(m.api, 0)} unit="mm" color={state!.color}
              hint={`mais úmido que ${fmt(m.apiPct, 0)}% dos últimos ${m.apiDays} dias`} />
            <Stat tile center huge label="Chuva em 7 dias" value={fmt(m.r7, 0)} unit="mm" color={state!.color} hint="soma dos últimos 7 dias" />
            <Stat tile center huge label="Chuva em 15 dias" value={fmt(m.r15, 0)} unit="mm" color={state!.color} hint="soma dos últimos 15 dias" />
            <Stat tile center huge label="Solo profundo (9–27 cm)" value={m.soil != null ? fmt(m.soil, 0) : 'N/D'} unit="%" color={state!.color}
              hint={m.soilPct != null ? `mais úmido que ${fmt(m.soilPct, 0)}% das leituras dos últimos ${WINDOW_DAYS} dias` : 'sem leitura de solo'} />
          </div>
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-bold text-[var(--hm-soft)]">Chuva de cada dia, chuva antecedente e umidade do solo · últimos {m.daily.length} dias</span>
              <Legend items={[{ label: 'Chuva do dia (mm)', color: COLOR.rain, box: true }, { label: 'Chuva antecedente (mm)', color: state?.color ?? COLOR.soil }, { label: 'Solo profundo (%)', color: COLOR.flow, dashed: true }]} />
            </div>
            <div style={{ height: chartH }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={m.daily} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
                  <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} minTickGap={28} tickFormatter={(t) => new Date(t).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })} />
                  <YAxis yAxisId="mm" {...axisRuler(m.daily.flatMap((d) => [d.rain, d.api]), { zero: true, width: 54, format: (v) => `${Math.round(v)} mm` })} />
                  <YAxis yAxisId="soil" orientation="right" {...axisRuler(m.daily.map((d) => d.soil), { width: 40, format: (v) => `${Math.round(v)}%` })} />
                  <Tooltip content={({ active, payload }: any) => active && payload?.length ? (
                    <TipBox title={new Date(payload[0].payload.t).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit' })} rows={[
                      { label: 'Chuva do dia', value: `${fmt(payload[0].payload.rain, 1)} mm`, color: COLOR.rain },
                      { label: 'Chuva antecedente', value: payload[0].payload.api != null ? `${fmt(payload[0].payload.api, 0)} mm` : 'N/D', color: COLOR.soil },
                      { label: 'Solo profundo', value: payload[0].payload.soil != null ? `${fmt(payload[0].payload.soil, 0)} %` : 'N/D', color: COLOR.flow },
                    ]} />
                  ) : null} />
                  <Bar yAxisId="mm" dataKey="rain" fill={COLOR.rain} fillOpacity={0.75} maxBarSize={16} isAnimationActive={false} />
                  <Line yAxisId="mm" dataKey="api" type="monotone" stroke={state?.color ?? COLOR.soil} strokeWidth={2.6} dot={false} connectNulls isAnimationActive={false} />
                  <Line yAxisId="soil" dataKey="soil" type="monotone" stroke={COLOR.flow} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className={`text-[11.5px] leading-snug text-[var(--hm-muted)] ${slim ? 'hidden' : ''}`}>
            O estado (cor de todos os cartões) vem do maior entre a chuva antecedente e o solo profundo comparados com o histórico guardado: abaixo de 55% verde (baixo), 55% a 75% amarelo (atenção), 75% a 90% laranja (alerta), acima de 90% vermelho (crítico). Como é calculado: a chuva de cada dia entra com peso 1 hoje, 0,85 ontem, 0,72 anteontem e assim por diante. O número em milímetros é essa soma. A porcentagem compara o dia de hoje com os outros {m.apiDays} dias guardados: não é um limite de saturação, é uma comparação com o que já aconteceu aqui.
          </div>
        </div>
      )}
    </Panel>
  );
}

function build(s: StationData) {
  // chuva de cada dia = soma das chuvas horárias (só dias com pelo menos 20 horas de leitura)
  const byDay = new Map<number, { mm: number; n: number }>();
  for (const w of s.weather) {
    if (w.rain1h === null) continue;
    const k = dayKey(w.t);
    const e = byDay.get(k) ?? { mm: 0, n: 0 };
    e.mm += w.rain1h; e.n += 1; byDay.set(k, e);
  }
  const keys = [...byDay.keys()].sort((a, b) => a - b);
  if (keys.length < 15) return null;
  const todayKey = keys[keys.length - 1];
  // índice de cada dia (dia sem leitura completa quebra a sequência: não é preenchido com zero)
  const apiAt = (k: number): number | null => {
    let sum = 0;
    for (let i = 0; i < WINDOW_DAYS; i++) {
      const e = byDay.get(k - i);
      if (!e || e.n < 20) { if (i < 15) return null; break; }
      sum += e.mm * Math.pow(K, i);
    }
    return sum;
  };
  const series = keys.slice(-SHOW_DAYS).map((k) => ({ k, v: apiAt(k) })).filter((p): p is { k: number; v: number } => p.v !== null);
  if (series.length < 8) return null;
  const today = series[series.length - 1];
  const below = series.filter((p) => p.v < today.v).length;
  const sum = (d: number) => { let t = 0; for (let i = 0; i < d; i++) t += byDay.get(todayKey - i)?.mm ?? 0; return t; };
  const soils = s.weather.map((w) => w.soil9_27).filter((v): v is number => v !== null);
  const soil = soils.length ? soils[soils.length - 1] * 100 : null; // o banco guarda fração (0,3); a tela mostra %
  const soilPct = soil != null && soils.length > 24 ? (soils.filter((v) => v * 100 < soil).length / soils.length) * 100 : null;
  // série diária para o gráfico: chuva do dia, índice antecedente e média do solo profundo do dia
  const soilByDay = new Map<number, number[]>();
  for (const w of s.weather) { if (w.soil9_27 === null) continue; const k = dayKey(w.t); (soilByDay.get(k) ?? soilByDay.set(k, []).get(k)!).push(w.soil9_27 * 100); }
  const apiBy = new Map(series.map((p) => [p.k, p.v]));
  const daily = series.map((p) => { const sv = soilByDay.get(p.k); return { t: (p.k * 24 + 15) * HOUR, rain: byDay.get(p.k)?.mm ?? 0, api: apiBy.get(p.k) ?? null, soil: sv?.length ? sv.reduce((a, b) => a + b, 0) / sv.length : null }; });
  return {
    api: today.v, apiPct: (below / series.length) * 100, apiDays: series.length, r7: sum(7), r15: sum(15), soil, soilPct,
    apiSeries: series.map((p) => ({ t: (p.k * 24 + 3) * HOUR, v: p.v })),
    daily,
  };
}
