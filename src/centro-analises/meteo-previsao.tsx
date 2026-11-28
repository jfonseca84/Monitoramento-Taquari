import { RULER_AX, axisRuler, numVals } from './charts';
import React, { useMemo } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchRainForecast, type RainForecast } from './api-prev';
import { ViewCtx, useLoad } from './ctx';
import { fetchRainRuns, fetchStation, type RainRun, type WeatherPoint } from './api';
import { rainColor } from './situacao';
import { HOUR, fmt, fmtDateTime, rainBetween } from './stats';
import { AXIS, COLOR, Empty, GRID, GRID_DASH, Legend, MODEL_COLORS, MODEL_LABELS, Notice, Panel, Pill, Stat, TipBox } from './ui';

/** Chuva PREVISTA para os próximos dias de uma cidade, por modelo. Só soma o que os modelos publicam; não inventa hora faltante. */
const MODELS = Object.keys(MODEL_LABELS);
const DAY_NAMES = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
// Brasília é UTC-3 o ano todo (sem horário de verão desde 2019)
const dayKey = (t: number) => Math.floor((t - 3 * HOUR) / (24 * HOUR));
const dayLabel = (k: number) => { const d = new Date(k * 24 * HOUR); return `${DAY_NAMES[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };


/* ------------------------------------------------------------------ */
/* Acompanhamento dos modelos: cada previsão guardada (rain_forecast_runs) é comparada, quando o período passa, com a chuva medida na estação. */
const HORIZONS = [24, 48, 72] as const;
const MIN_CONFERENCES = 24; // só se aponta o "mais perto" com pelo menos isto de conferências
interface ModelScore { n: number; mae: number; bias: number }
type ScoreTable = Record<string, Record<number, ModelScore | null>>;

function scoreModels(runs: RainRun[], weather: WeatherPoint[]): { table: ScoreTable; leader: Record<number, string | null>; since: number | null } {
  const lastT = weather.length ? weather[weather.length - 1].t : 0;
  const acc: Record<string, Record<number, { e: number[] }>> = {};
  let since: number | null = null;
  for (const r of runs) {
    const t = new Date(r.bucket).getTime();
    if (!Number.isFinite(t)) continue;
    since = since === null ? t : Math.min(since, t);
    for (const h of HORIZONS) {
      const fc = h === 24 ? r.next24h : h === 48 ? r.next48h : r.next72h;
      if (fc === null || fc === undefined || t + h * HOUR > lastT) continue;
      const obs = rainBetween(weather, t, t + h * HOUR);
      if (obs === null) continue;
      ((acc[r.model] ??= {})[h] ??= { e: [] }).e.push(fc - obs);
    }
  }
  const table: ScoreTable = {};
  for (const [model, byH] of Object.entries(acc)) {
    table[model] = {};
    for (const h of HORIZONS) {
      const e = byH[h]?.e ?? [];
      table[model][h] = e.length ? { n: e.length, mae: e.reduce((a, b) => a + Math.abs(b), 0) / e.length, bias: e.reduce((a, b) => a + b, 0) / e.length } : null;
    }
  }
  const leader: Record<number, string | null> = {};
  for (const h of HORIZONS) {
    const ok = Object.entries(table).map(([k, v]) => [k, v[h]] as const).filter(([, sc]) => sc && sc.n >= MIN_CONFERENCES) as [string, ModelScore][];
    leader[h] = ok.length >= 2 ? ok.sort((a, b) => a[1].mae - b[1].mae)[0][0] : null;
  }
  return { table, leader, since };
}

const SHORT = (k: string) => (MODEL_LABELS[k] ?? k).split(' (')[0];
const NICK = (k: string) => { const m = (MODEL_LABELS[k] ?? '').match(/\((.+)\)/); return m ? m[1] : ''; };

export function PrevisaoChuvaPanel({ ctx }: { ctx: ViewCtx }) {
  const { city } = ctx;
  const data = useLoad<RainForecast>(city ? () => fetchRainForecast(city.id) : null, [city?.id]);
  const m = useMemo(() => (data ? build(data) : null), [data]);
  // previsões guardadas e a chuva medida depois (últimos 30 dias) para acompanhar qual modelo acerta mais
  const hist = useLoad<{ runs: RainRun[]; weather: WeatherPoint[] }>(city ? async () => {
    const [runs, st] = await Promise.all([fetchRainRuns(city.id, 30), fetchStation(city.id, 30)]);
    return runs && st ? { runs, weather: st.weather } : null;
  } : null, [city?.id]);
  const sc = useMemo(() => (hist ? scoreModels(hist.runs, hist.weather) : null), [hist]);

  return (
    <Panel accent={COLOR.proj} kicker="Chuva prevista" title={city ? `em ${city.name}, próximos dias` : 'próximos dias'}
      subtitle="O que os modelos de tempo preveem para as próximas horas. Previsão não é medição: quando os modelos divergem, a chuva real pode ficar entre eles."
      right={data?.issuedAt ? <Pill>Coletada {fmtDateTime(new Date(data.issuedAt).getTime())}</Pill> : undefined}>
      {data === undefined && <Empty loading>Carregando a previsão…</Empty>}
      {data === null && <Empty>Sem previsão de chuva guardada para esta cidade agora.</Empty>}
      {data && !m && <Empty>A coleta de modelos ainda não gravou previsão para esta cidade.</Empty>}
      {m && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-4">
            {m.horizons.map((hz) => (
              <div key={hz.h} className="ca-card px-3 pb-2.5 pt-2" style={{ borderTop: `3px solid ${rainColor(Number.isFinite(hz.max) ? hz.max : null, hz.h === 120 ? '5d' : `${hz.h}h`)}` }}>
                <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[var(--hm-muted)]">
                  <span>{hz.label}</span>
                  {sc?.leader[hz.h] && <span title="O modelo que mais se aproximou da chuva medida até agora neste horizonte" className="normal-case tracking-normal" style={{ color: 'var(--hm-warn)' }}>★ {SHORT(sc.leader[hz.h] as string)}</span>}
                </div>
                <div className="grid grid-cols-3 divide-x divide-[var(--hm-line)] text-center">
                  {m.modelKeys.map((k) => {
                    const v = hz.values[k];
                    const crowned = sc?.leader[hz.h] === k;
                    return (
                      <div key={k} className="px-1">
                        <div className="text-[10px] font-extrabold uppercase tracking-[0.04em]" style={{ color: MODEL_COLORS[k] }}>{SHORT(k)}</div>
                        <div className={`mt-0.5 flex items-baseline justify-center gap-0.5 font-black leading-none tabular-nums ${crowned ? 'underline decoration-[var(--hm-warn)] decoration-2 underline-offset-4' : ''}`}>
                          <span className="text-[26px] text-[var(--hm-text)]">{v != null ? fmt(v, 0) : '—'}</span>
                          <span className="text-[11px] font-bold text-[var(--hm-muted)]">mm</span>
                        </div>
                        <div className="mt-0.5 text-[9.5px] text-[var(--hm-muted)]">{NICK(k)}</div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1.5 text-center text-[10.5px] text-[var(--hm-muted)]">{hz.covered && Number.isFinite(hz.max) ? (hz.max - hz.min >= 1 ? `diferença entre modelos: ${fmt(hz.max - hz.min, 0)} mm` : 'modelos de acordo') : 'previsão não cobre todo o período'}</div>
              </div>
            ))}
          </div>
          <p className="m-0 text-[11.5px] leading-snug text-[var(--hm-muted)]">Cada modelo mostra o seu próprio valor: <strong className="text-[var(--hm-soft)]">não fazemos média</strong>, porque uma média esconde qual deles está certo. A ★ marca o modelo que mais se aproximou da chuva medida até agora (quadro abaixo).</p>
          {/* Acompanhamento: qual modelo se mostra mais preciso */}
          <div className="rounded-xl border border-[var(--hm-line)] p-3">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="m-0 text-[13px] font-extrabold">Acompanhamento · qual modelo está acertando mais?</h3>
              <span className="text-[11px] text-[var(--hm-muted)]">{sc?.since ? `previsões guardadas desde ${new Date(sc.since).toLocaleDateString('pt-BR')}` : ''}</span>
            </div>
            <p className="mb-2 mt-0 text-[11.5px] leading-snug text-[var(--hm-muted)]">Cada previsão guardada é comparada, quando o período passa, com a chuva que a estação mediu. Erro médio = diferença média entre o previsto e o medido (quanto menor, melhor). Viés = tendência de prever a menos (−) ou a mais (+). Verde = mais perto da chuva medida, amarelo = no meio, vermelho = mais longe.</p>
            {hist === undefined && <Empty loading height={80}>Conferindo as previsões guardadas…</Empty>}
            {hist === null && <Empty height={80}>Ainda não há previsões guardadas e medições suficientes para conferir.</Empty>}
            {sc && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-[12.5px]">
                  <thead className="text-[10.5px] uppercase tracking-[0.06em] text-[var(--hm-muted)]">
                    <tr><th className="py-1.5 pr-3 font-extrabold">Modelo</th>{HORIZONS.map((h) => <th key={h} className="px-2 py-1.5 text-right font-extrabold">Próximas {h} h</th>)}</tr>
                  </thead>
                  <tbody>
                    {m.modelKeys.map((k) => (
                      <tr key={k} className="border-t border-[var(--hm-line)]">
                        <td className="py-2 pr-3 font-bold"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: MODEL_COLORS[k] }} />{SHORT(k)} <span className="font-normal text-[var(--hm-muted)]">{NICK(k)}</span></td>
                        {HORIZONS.map((h) => {
                          const x = sc.table[k]?.[h];
                          const ranked = m.modelKeys.map((q) => sc.table[q]?.[h]).filter((v): v is ModelScore => !!v).map((v) => v.mae).sort((a, b) => a - b);
                          const pos = x ? ranked.indexOf(x.mae) : -1;
                          const tone = !x || ranked.length < 2 ? null : pos === 0 ? 'var(--c-ok)' : pos === ranked.length - 1 ? 'var(--c-flood)' : 'var(--c-att)';
                          const crowned = sc.leader[h] === k;
                          return (
                            <td key={h} className="px-2 py-2 text-right tabular-nums" style={tone ? { background: `color-mix(in srgb, ${tone} 22%, transparent)`, boxShadow: `inset 3px 0 0 ${tone}` } : undefined}>
                              {x ? <><strong>{crowned ? '★ ' : ''}{fmt(x.mae, 1)} mm</strong><div className="text-[10.5px] text-[var(--hm-muted)]">viés {x.bias >= 0 ? '+' : '−'}{fmt(Math.abs(x.bias), 1)} · {x.n} conf.</div></> : <span className="text-[var(--hm-muted)]">sem conferência</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {sc && HORIZONS.some((h) => !sc.leader[h]) && <p className="mb-0 mt-2 text-[11px] leading-snug text-[var(--hm-warn)]">Ainda em avaliação: só se aponta o modelo mais perto (★) depois de {MIN_CONFERENCES} conferências por modelo. As conferências vizinhas se sobrepõem (as rodadas saem a cada 3 h), então mais dias valem mais que mais linhas. A &ldquo;chuva medida&rdquo; vem da leitura guardada da estação, que em algumas é estimativa de modelo, não pluviômetro.</p>}
          </div>
          {m.disagree && <Notice tone="warn">Os modelos divergem bastante ({m.disagree}): trate o valor como uma faixa, não como número exato.</Notice>}
          <div>
            <div className="mb-1 text-[12px] font-bold text-[var(--hm-soft)]">Chuva acumulada prevista (a partir de agora)</div>
            <Legend items={[...m.modelKeys.map((k) => ({ label: MODEL_LABELS[k], color: MODEL_COLORS[k] }))]} />
            <div style={{ height: 230 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={m.cum} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} strokeDasharray={GRID_DASH} vertical={false} />
                  <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={AXIS} {...RULER_AX} ticks={m.dayTicks} tickFormatter={(t) => dayLabel(dayKey(t))} />
                  <YAxis yAxisId="a" {...axisRuler(numVals(m.cum as any), { zero: true, width: 50, format: (v) => `${+v.toFixed(1)} mm` })} />
                  <Tooltip content={({ active, payload }: any) => active && payload?.length ? (
                    <TipBox title={fmtDateTime(payload[0].payload.t)} rows={[
                      ...MODELS.filter((k) => payload[0].payload[k] != null).map((k) => ({ label: `${MODEL_LABELS[k]}: acumulado`, value: `${fmt(payload[0].payload[k], 1)} mm`, color: MODEL_COLORS[k] })),
                    ]} />
                  ) : null} />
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
                  {m.hasProb && <th className="px-2 py-1.5 text-right">Chance de chuva</th>}
                </tr>
              </thead>
              <tbody>
                {m.days.map((d) => (
                  <tr key={d.key} className={`border-t border-[var(--hm-line-soft)] ${d.key === m.wettest ? 'font-extrabold' : ''}`}>
                    <td className="py-1.5 pr-3">{dayLabel(d.key)}{d.partial && <span className="ml-1 text-[11px] font-normal text-[var(--hm-muted)]">(parcial)</span>}{d.key === m.wettest && <span className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-extrabold text-white" style={{ background: COLOR.rain }}>mais chuvoso</span>}</td>
                    {m.modelKeys.map((k) => <td key={k} className="px-2 py-1.5 text-right tabular-nums">{d.byModel[k] != null ? `${fmt(d.byModel[k], 1)} mm` : 'N/D'}</td>)}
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
  const horizons = [24, 48, 72, 120].map((h, i) => {
    const covered = (times[times.length - 1] - first) / HOUR + 1 >= h;
    const values: Record<string, number | null> = {};
    for (const k of modelKeys) values[k] = covered ? upTo(k, h) : null;
    const v = Object.values(values).filter((x): x is number => x != null);
    return { h, label: h === 120 ? 'Próximos 5 dias' : `Próximas ${h} h`, covered, values, min: v.length ? Math.min(...v) : NaN, max: v.length ? Math.max(...v) : NaN, mean: v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN, color: colors[i] };
  });
  // só para o aviso de divergência (a média NÃO é mostrada)
  const bad = horizons.find((t) => t.covered && Number.isFinite(t.mean) && t.mean >= 5 && (t.max - t.min) / t.mean > 0.5);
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
    return { key, byModel: e.byModel, mean: v.length ? Math.max(...v) : 0, prob: probByDay.get(key) ?? null, partial: e.hours < 20 }; // 'mean' guarda o MAIOR valor entre os modelos (só para marcar o dia mais chuvoso)
  });
  const wet = days.filter((x) => !x.partial).sort((a, b) => b.mean - a.mean)[0];
  const dayTicks = times.filter((t) => (t - 3 * HOUR) % (24 * HOUR) === 0);
  return { cum, horizons, days, modelKeys, wettest: wet && wet.mean >= 1 ? wet.key : null, hasProb: probByDay.size > 0, dayTicks, disagree: bad ? bad.label.toLowerCase() : null };
}
