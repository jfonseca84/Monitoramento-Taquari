import React, { useMemo } from 'react';
import { HeadwaterRainSummary, fetchHeadwaterRain } from '../data/headwaterRainData';
import { RainRun, fetchRainRuns } from './api';
import { ModelRunsChart, RainAccumChart, RainBarsChart, RankedRain, TileChart } from './charts';
import { rainColor } from './situacao';
import { ViewCtx, useLoad } from './ctx';
import { PrevisaoChuvaPanel } from './meteo-previsao';
import { ChuvaPorRioPanel } from './chuva-por-rio';
import { ChuvaBaciaPanel } from './chuva-bacia';
import { ChuvaEnchentesPanel } from './chuva-enchentes';
import { HOUR, fmt, fmtDateTime, lastWith, rainBetween } from './stats';
import { COLOR, Empty, Legend, MiniBars, MODEL_COLORS, MODEL_LABELS, Notice, Panel, Pill, ScreenState, Stat, Strip, useBoxHeight, useFillHeight } from './ui';

/** Seções do Meteorológico: uma tela por seção (menu no alto da área, como no Fluviológico) */
export type MeteoSection = 'agora' | 'prevista' | 'bacia' | 'enchentes' | 'rio' | 'cabeceiras' | 'modelos';
export const METEO_SECTIONS: { id: MeteoSection; label: string }[] = [
  { id: 'agora', label: 'Chuva agora' },
  { id: 'prevista', label: 'Chuva prevista' },
  { id: 'bacia', label: 'Média da bacia' },
  { id: 'enchentes', label: 'Chuva nas enchentes' },
  { id: 'rio', label: 'Rio a rio' },
  { id: 'cabeceiras', label: 'Cabeceiras' },
  { id: 'modelos', label: 'O que os modelos previram' },
];
/** Seções que usam o seletor de período (24 h, 3 dias…) */
export const METEO_PERIOD_SECTIONS: MeteoSection[] = ['agora', 'modelos'];

export function MeteoView({ ctx, section = 'agora' }: { ctx: ViewCtx; section?: MeteoSection }) {
  // "Chuva agora" não tem dados embaixo: ocupa exatamente a altura da tela (notebook inclusive), sem rolagem
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(420, 0);
  if (section === 'agora') {
    return (
      <div ref={fillRef} className="ca-stack xl:h-[var(--fh)] xl:[grid-template-rows:auto_minmax(0,1fr)]" style={{ ['--fh' as string]: `${fillH}px` }}>
        <RainPanel ctx={ctx} fillH={fillH} />
      </div>
    );
  }
  return (
    <div className="ca-stack">
      {section === 'prevista' && <PrevisaoChuvaPanel ctx={ctx} />}
      {section === 'bacia' && <ChuvaBaciaPanel />}
      {section === 'enchentes' && <ChuvaEnchentesPanel />}
      {section === 'rio' && <ChuvaPorRioPanel />}
      {section === 'cabeceiras' && <HeadwaterPanel />}
      {section === 'modelos' && <RunsPanel ctx={ctx} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
function RainPanel({ ctx, fillH }: { ctx: ViewCtx; fillH: number }) {
  const { station, city, days } = ctx;
  const slim = fillH < 640; // notebook: indicadores mais baixos e sem mini-gráficos, para o gráfico principal caber inteiro
  const [barsRef, barsH] = useBoxHeight<HTMLDivElement>(48);
  const [accRef, accH] = useBoxHeight<HTMLDivElement>(48);
  const weather = station?.weather ?? [];
  const k = useMemo(() => ({
    r1: lastWith(weather, (w) => w.rain1h), r24: lastWith(weather, (w) => w.rain24h), r72: lastWith(weather, (w) => w.rain72h), r7: lastWith(weather, (w) => w.rain7d),
    src: lastWith(weather, (w) => (w.source ? 1 : null))?.row.source ?? null,
  }), [weather]);
  const measured = k.src ? /\+(ana|dcrs)$/.test(k.src) : null;
  const bars = useMemo(() => weather.filter((w) => w.rain1h !== null).map((w) => ({ t: Math.round(w.t / HOUR) * HOUR, mm: w.rain1h })), [weather]);
  // Minigráficos dos blocos: chuva de cada hora (24 h) e a evolução de cada acumulado no período
  const tiles = useMemo(() => ({
    bars: weather.filter((w) => w.rain1h !== null).slice(-24).map((w) => w.rain1h as number),
    a24: weather.map((w) => ({ t: w.t, v: w.rain24h })),
    a72: weather.map((w) => ({ t: w.t, v: w.rain72h })),
    a7: weather.map((w) => ({ t: w.t, v: w.rain7d })),
  }), [weather]);
  const accum = useMemo(() => weather.filter((w) => w.rain24h !== null).map((w) => ({ t: w.t, v: w.rain24h as number })), [weather]);

  if (station === undefined) return <ScreenState loading>Carregando dados…</ScreenState>;
  if (station === null || weather.length < 2) return <ScreenState>Sem leituras de chuva guardadas desta estação no período.</ScreenState>;

  return (
    <>
      <Panel accent={COLOR.level} kicker="Chuva agora" title={city ? `em ${city.name}` : 'na estação'} subtitle={slim ? undefined : 'Quanto choveu na última hora e quanto já acumulou.'}
        right={<span className="hidden xl:inline-block">{ctx.periodControl}</span>}>
      {!station.full && <div className="mb-2"><Notice tone="warn">Rotas novas ainda não publicadas: chuva só das últimas 30 h, sem acumulados de 72 h e 7 dias.</Notice></div>}
      <div className={`grid auto-rows-fr grid-cols-2 gap-2.5 md:grid-cols-4 ${slim ? '[&>div]:h-[68px]' : ''}`}>
        <Stat tile dense={slim} huge compactAside={slim} asideClass={slim ? 'lg:!w-[58%]' : undefined} label="Última hora" value={fmt(k.r1?.value, 1)} unit="mm" big color={rainColor(k.r1?.value, '1h')}
          aside={tiles.bars.length ? <div className="absolute inset-0" title={`Chuva de cada hora · últimas ${tiles.bars.length} h`}><MiniBars values={tiles.bars} color={rainColor(k.r1?.value, '1h')} /></div> : undefined} />
        <Stat tile dense={slim} huge compactAside={slim} asideClass={slim ? 'lg:!w-[58%]' : undefined} label="Últimas 24 h" value={fmt(k.r24?.value, 1)} unit="mm" big color={rainColor(k.r24?.value, '24h')}
          aside={<TileChart data={tiles.a24} color={rainColor(k.r24?.value, '24h')} title="Acumulado de 24 h ao longo do período" />} />
        <Stat tile dense={slim} huge compactAside={slim} asideClass={slim ? 'lg:!w-[58%]' : undefined} label="Últimas 72 h" value={fmt(k.r72?.value, 1)} unit="mm" big color={rainColor(k.r72?.value, '72h')}
          aside={<TileChart data={tiles.a72} color={rainColor(k.r72?.value, '72h')} title="Acumulado de 72 h ao longo do período" />} />
        <Stat tile dense={slim} huge compactAside={slim} asideClass={slim ? 'lg:!w-[58%]' : undefined} label="Últimos 7 dias" value={fmt(k.r7?.value, 1)} unit="mm" big color={rainColor(k.r7?.value, '7d')}
          aside={<TileChart data={tiles.a7} color={rainColor(k.r7?.value, '7d')} title="Acumulado de 7 dias ao longo do período" />} />
      </div>
      </Panel>
      <Panel accent={COLOR.level} className="flex min-h-0 flex-col" kicker="Chuva" title="hora a hora e acumulada em 24 h" subtitle={slim ? undefined : 'À esquerda, cada barra é a chuva de uma hora. À direita, o quanto já acumulou nas últimas 24 h.'}
        right={measured === null ? undefined : <Pill color={measured ? COLOR.level : COLOR.attention}>{measured ? 'Medida em pluviômetro' : 'Estimada por modelo'}</Pill>}>
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-x-5 gap-y-3 xl:grid-cols-2">
          <div className="flex min-h-0 flex-col">
            <div className="mb-1 shrink-0 text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]">Chuva de cada hora</div>
            <div ref={barsRef} className="h-[200px] min-h-0 xl:h-auto xl:flex-1"><RainBarsChart rows={bars} height={barsH} /></div>
          </div>
          <div className="flex min-h-0 flex-col">
            <div className="mb-1 shrink-0 text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]">Acumulado em 24 h</div>
            <div ref={accRef} className="h-[200px] min-h-0 xl:h-auto xl:flex-1">{accum.length >= 2 ? <RainAccumChart data={accum} height={accH} /> : <Empty height={80}>Sem acumulado de 24 h neste período.</Empty>}</div>
          </div>
        </div>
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
    <Panel accent={COLOR.level} kicker="Chuva" title="nas cabeceiras" subtitle="Últimas 72 h medidas (azul) e próximas 72 h previstas pelos modelos (laranja), nas estações das nascentes do Taquari-Antas.">
      {rows === undefined && <Empty loading>Carregando…</Empty>}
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
    <Panel accent={COLOR.level} kicker="O que os modelos previam" title="× quanto choveu" subtitle={`Para cada rodada de previsão${city ? ` em ${city.name}` : ''}, a chuva prevista para as 24 h seguintes por cada modelo e, em cinza, quanto realmente choveu depois. É o histórico que mostra qual modelo acerta mais.`}
      right={<span className="hidden xl:inline-block">{ctx.periodControl}</span>}>
      {runs === undefined && <Empty loading>Carregando…</Empty>}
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
