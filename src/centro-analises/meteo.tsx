import React, { useMemo } from 'react';
import { HeadwaterRainSummary, fetchHeadwaterRain } from '../data/headwaterRainData';
import { RainRun, fetchRainRuns } from './api';
import { ModelRunsChart, RainAccumChart, RainBarsChart, RankedRain } from './charts';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, fmt, fmtDateTime, lastWith, rainBetween } from './stats';
import { COLOR, Empty, Legend, MODEL_COLORS, MODEL_LABELS, Notice, Panel, Pill, Stat, Strip } from './ui';

export function MeteoView({ ctx }: { ctx: ViewCtx }) {
  return (
    <div className="ca-stack">
      <RainPanel ctx={ctx} />
      <HeadwaterPanel />
      <RunsPanel ctx={ctx} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
function RainPanel({ ctx }: { ctx: ViewCtx }) {
  const { station, city, days } = ctx;
  const weather = station?.weather ?? [];
  const k = useMemo(() => ({
    r1: lastWith(weather, (w) => w.rain1h), r24: lastWith(weather, (w) => w.rain24h), r72: lastWith(weather, (w) => w.rain72h), r7: lastWith(weather, (w) => w.rain7d),
    src: lastWith(weather, (w) => (w.source ? 1 : null))?.row.source ?? null,
  }), [weather]);
  const measured = k.src ? /\+(ana|dcrs)$/.test(k.src) : null;
  const bars = useMemo(() => weather.filter((w) => w.rain1h !== null).map((w) => ({ t: Math.round(w.t / HOUR) * HOUR, mm: w.rain1h })), [weather]);
  const accum = useMemo(() => weather.filter((w) => w.rain24h !== null).map((w) => ({ t: w.t, v: w.rain24h as number })), [weather]);

  if (station === undefined) return <Empty height={240}>Carregando dados guardados…</Empty>;
  if (station === null || weather.length < 2) return <Empty height={240}>Sem leituras de chuva guardadas desta estação no período.</Empty>;

  return (
    <>
      {!station.full && <Strip><Notice tone="warn">Rotas novas ainda não publicadas: chuva só das últimas 30 h, sem acumulados de 72 h e 7 dias.</Notice></Strip>}
      <Panel kicker="Chuva agora" title={city ? `em ${city.name}` : 'na estação'} subtitle="Quanto choveu na última hora e quanto já acumulou.">
      <div className="grid grid-cols-2 gap-x-5 gap-y-6 md:grid-cols-4">
        <Stat label="Última hora" value={fmt(k.r1?.value, 1)} unit="mm" big color={COLOR.rain} />
        <Stat label="Últimas 24 h" value={fmt(k.r24?.value, 1)} unit="mm" big color={COLOR.rain} />
        <Stat label="Últimas 72 h" value={fmt(k.r72?.value, 1)} unit="mm" big color={COLOR.rain} />
        <Stat label="Últimos 7 dias" value={fmt(k.r7?.value, 1)} unit="mm" big color={COLOR.rain} />
      </div>
      </Panel>
      <Panel kicker="Chuva" title="hora a hora" subtitle="Cada barra é a chuva de uma hora. Abaixo, o quanto já acumulou nas últimas 24 h."
        right={measured === null ? undefined : <Pill color={measured ? COLOR.level : COLOR.attention}>{measured ? 'Medida em pluviômetro' : 'Estimada por modelo'}</Pill>}>
        <RainBarsChart rows={bars} />
        <div className="mt-2 text-[12px] font-bold text-[var(--hm-soft)]">Acumulado em 24 h</div>
        {accum.length >= 2 ? <RainAccumChart data={accum} /> : <Empty height={80}>Sem acumulado de 24 h neste período.</Empty>}
      </Panel>
    </>
  );
}

/* ------------------------------------------------------------------ */
function HeadwaterPanel() {
  const rows = useLoad<HeadwaterRainSummary[]>(() => fetchHeadwaterRain().then((r) => (r.length ? r : null)), []);
  const list = useMemo(() => (rows ?? [])
    .map((r) => ({ name: r.name, measured: r.rain72h, forecast: r.forecast72h, estimated: !r.measured }))
    .sort((a, b) => (b.measured ?? -1) - (a.measured ?? -1)), [rows]);
  return (
    <Panel kicker="Chuva" title="nas cabeceiras" subtitle="Quanto choveu nas últimas 72 h (azul) e quanto os modelos preveem para as próximas 72 h (laranja), em cada estação das nascentes do Taquari-Antas.">
      {rows === undefined && <Empty>Carregando…</Empty>}
      {rows === null && <Empty>Sem dados das cabeceiras agora.</Empty>}
      {rows && (
        <>
          <Legend items={[{ label: 'Medida nas últimas 72 h', color: COLOR.level }, { label: 'Prevista nas próximas 72 h', color: COLOR.proj }]} />
          <RankedRain rows={list} />
        </>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
function RunsPanel({ ctx }: { ctx: ViewCtx }) {
  const { city, station, days } = ctx;
  const runs = useLoad<RainRun[]>(city ? () => fetchRainRuns(city.id, Math.max(days, 3)) : null, [city?.id, days]);
  const chart = useMemo(() => {
    if (!runs) return [];
    const byBucket = new Map<number, Record<string, number | null>>();
    for (const r of runs) {
      const t = new Date(r.bucket).getTime();
      byBucket.set(t, { ...(byBucket.get(t) || { t }), [r.model]: r.next24h });
    }
    const weather = station?.weather ?? [];
    const now = Date.now();
    const rows = [...byBucket.values()].sort((a, b) => (a.t as number) - (b.t as number));
    for (const row of rows) { const t = row.t as number; row.measured = t + 24 * HOUR <= now ? rainBetween(weather, t, t + 24 * HOUR) : null; }
    return rows;
  }, [runs, station]);

  return (
    <Panel kicker="O que os modelos previam" title="× quanto choveu" subtitle={`Para cada rodada de previsão${city ? ` em ${city.name}` : ''}, a chuva prevista para as 24 h seguintes por cada modelo e, em cinza, quanto realmente choveu depois. É o histórico que mostra qual modelo acerta mais.`}>
      {runs === undefined && <Empty>Carregando…</Empty>}
      {runs === null && <Notice tone="warn">As rodadas ficam em <code>rain_forecast_runs</code> (migração 033) e são lidas por <code>/api/analise/previsao-chuva</code>. Passam a aparecer depois que a migração for aplicada e o servidor novo publicado.</Notice>}
      {runs && chart.length === 0 && <Empty>Nenhuma rodada guardada ainda. A primeira entra na próxima coleta de modelos (a cada hora; uma linha por janela de 3 h).</Empty>}
      {runs && chart.length > 0 && (
        <>
          <Legend items={[...Object.keys(MODEL_LABELS).map((m) => ({ label: MODEL_LABELS[m], color: MODEL_COLORS[m] })), { label: 'Chuva medida depois', color: 'var(--hm-muted)', box: true }]} />
          <ModelRunsChart rows={chart} />
        </>
      )}
    </Panel>
  );
}
