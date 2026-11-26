import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, CalendarClock, Clock3, Database, Gauge, History, MapPin, Minus, Mountain, Route, Timer, TrendingUp } from 'lucide-react';
import { STATUS_COLORS, STATUS_INK } from '../components/homeTheme';
import type { LevelStatus } from '../types';
import { discharge, projectToLajeado } from '../data/estimativaSGB';
import { SimuladorCheia } from './simulador';
import { ProjecaoNivel } from './projecao-nivel';
import { PROPAGATION_STATIONS, STATION_RIVER, lagsToDestination, upstreamOf } from '../data/propagacaoSGB';
import { DAM_CODES, StationData, fetchStation } from './api';
import { CompareChart, LevelRainChart, STATION_COLORS, Spark } from './charts';
import { conditionFor, fmtTemp } from '../components/CityWeatherForecast';
import { WeatherBundle, fetchWeatherBundle } from '../lib/supabase';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, changeOver, estimateLag, fmt, fmtDateTime, fmtSigned, levelAt, peakOf, toHourly } from './stats';
import { AnimatedText, COLOR, Empty, Legend, MiniBars, Notice, Panel, Pill, RingGauge, Stat, Strip, useBoxHeight, useFillHeight } from './ui';

const STATUS_LABEL: Record<string, string> = { normal: 'Normal', atencao: 'Atenção', alerta: 'Alerta', inundacao: 'Inundação' };

/** Submenu da aba Fluviológico: cada item mostra uma seção ocupando a tela toda (no lugar de rolar a página) */
/** Estimativa de quanto chega em Lajeado: desligada até o erro ficar pequeno o bastante para publicar (teste com a cheia de set/2026: erro típico de 1,6 m, alto demais) */
const SHOW_ESTIMATE = false;

export type FluvioSection = 'agora' | 'onda' | 'lado' | 'nivel';
export const FLUVIO_SECTIONS: { id: FluvioSection; label: string }[] = [
  { id: 'agora', label: 'Nível agora e chuva por hora' },
  { id: 'onda', label: 'Projeção da onda' },
  { id: 'nivel', label: 'Projeção do nível' },
  { id: 'lado', label: 'Ondas lado a lado' },
];

export function FluvioView({ ctx, section = 'agora' }: { ctx: ViewCtx; section?: FluvioSection }) {
  const { city, station, days } = ctx;
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(420);
  const [chartRef, chartH] = useBoxHeight<HTMLDivElement>(120);
  // Tela alta (1920x1080): os indicadores ganham altura e os minigráficos vão para baixo dos números, em vez de ficarem ao lado
  // Quadros altos (a grade dos indicadores tem espaço de sobra): minigráficos embaixo dos números e fontes maiores. Medido na própria grade, não na janela
  const [tilesRef, tilesH] = useBoxHeight<HTMLDivElement>(0);
  const tall = tilesH >= 250;
  const levels = station?.levels ?? [];
  const weather = station?.weather ?? [];
  const k = useMemo(() => {
    const last = levels[levels.length - 1];
    // Última hora: só compara com uma leitura de até 1 h de diferença (changeOver aceitaria até 3 h)
    const before1 = last ? levelAt(levels, last.t - HOUR, 1) : null;
    const c1 = last && before1 !== null ? { delta: last.level - before1, from: before1, to: last.level } : null;
    return { last, peak: peakOf(levels), c1, c6: changeOver(levels, 6), c12: changeOver(levels, 12) };
  }, [levels]);
  // Minigráficos dos blocos: o nível medido em cada janela e quantas leituras entraram em cada hora
  const sparks = useMemo(() => {
    const last = levels[levels.length - 1];
    const since = (h: number) => (last ? levels.filter((p) => p.t >= last.t - h * HOUR).map((p) => ({ t: p.t, v: p.level })) : []);
    const hoursN = Math.min(24, Math.max(1, Math.round((days * 24) as number)));
    const perHour: number[] = [];
    if (last) {
      const end = Math.floor(last.t / HOUR) * HOUR;
      for (let i = hoursN - 1; i >= 0; i--) { const a = end - i * HOUR; perHour.push(levels.filter((p) => p.t >= a && p.t < a + HOUR).length); }
    }
    return { h3: since(3), h6: since(6), h12: since(12), all: levels.map((p) => ({ t: p.t, v: p.level })), perHour };
  }, [levels, days]);
  const rows = useMemo(() => (levels.length ? toHourly(levels, weather, levels[0].t, levels[levels.length - 1].t) : []), [levels, weather]);
  const status = (city?.status_level || 'normal') as LevelStatus;
  const th = { attention: city?.attention_level, alert: city?.alert_level, flood: city?.flood_level };
  // Cor da tendência: descendo = verde; subindo = laranja (atenção); subindo com a cidade em inundação = vermelho
  const d6 = k.c6?.delta;
  const trendColor = d6 === undefined ? undefined
    : d6 < -0.05 ? STATUS_COLORS.normal
    : d6 > 0.05 ? (status === 'inundacao' ? STATUS_COLORS.inundacao : STATUS_COLORS.alerta)
    : undefined;
  const trendIcon = (d: number | undefined) => (d === undefined ? <Minus size={16} /> : d > 0.05 ? <ArrowUpRight size={16} /> : d < -0.05 ? <ArrowDownRight size={16} /> : <Minus size={16} />);

  // Projeção da onda e ondas lado a lado carregam os próprios dados: não dependem da estação escolhida ter série
  if (section === 'nivel') {
    return <div ref={fillRef} className="ca-stack lg:min-h-[var(--fh)]" style={{ ['--fh' as string]: `${fillH}px` }}><ProjecaoNivel ctx={ctx} fillH={fillH} /></div>;
  }
  if (section === 'onda' || section === 'lado') {
    return <div ref={fillRef} className="ca-stack lg:min-h-[var(--fh)] xl:!px-2.5 xl:!pb-2 xl:!pt-2.5" style={{ ['--fh' as string]: `${fillH}px` }}><WavePanel ctx={ctx} part={section} fillH={fillH} /></div>;
  }

  if (station === undefined) return <Empty height={260}>Carregando dados guardados…</Empty>;
  if (station === null || levels.length < 2) return <Empty height={260}>Sem leituras de nível guardadas desta estação no período.</Empty>;

  const notice = !station.full && <Strip><Notice tone="warn">Rotas novas ainda não publicadas: chuva e vazão aparecem só das últimas 30 a 48 h. O banco guarda mais.</Notice></Strip>;

  return (
    <div ref={fillRef} className="ca-stack xl:h-[var(--fh)] xl:[grid-template-rows:minmax(0,1fr)_auto]" style={{ minHeight: 0, ['--fh' as string]: `${fillH}px` }}>
      {notice}

      {/* Nível agora (esquerda) e indicadores do período (direita) */}
      {/* Área e cidade selecionada, no alto da coluna da esquerda (telas largas); o gráfico da direita começa mais acima */}

      <Panel className="flex min-h-0 flex-col ca-left xl:!py-2 xl:!px-3 xl:[&>header]:!mb-1.5" title="Indicadores do período" right={<Pill>{days === 1 ? 'Últimas 24 h' : `Últimos ${days} dias`}</Pill>}>
        <div ref={tilesRef} className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-3 xl:[grid-template-rows:repeat(2,minmax(0,1fr))]">
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={<Clock3 size={12} />} label="Variação 1 h" value={fmtSigned(k.c1?.delta)} unit="m" color={k.c1 && k.c1.delta > 0.02 ? COLOR.alert : COLOR.level} valueColor={k.c1 && k.c1.delta > 0.02 ? COLOR.alert : COLOR.level} hint={k.c1 ? <FromTo from={k.c1.from} to={k.c1.to} color={k.c1.delta > 0.02 ? COLOR.alert : COLOR.level} /> : 'sem leitura de 1 h atrás'}
            aside={<TileSpark data={sparks.h3} color={k.c1 && k.c1.delta > 0.02 ? COLOR.alert : COLOR.level} note="3 h" />} />
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={<Timer size={12} />} label="Variação 6 h" value={fmtSigned(k.c6?.delta)} unit="m" color={k.c6 && k.c6.delta > 0.05 ? COLOR.alert : COLOR.level} valueColor={k.c6 && k.c6.delta > 0.05 ? COLOR.alert : COLOR.level} hint={k.c6 ? <FromTo from={k.c6.from} to={k.c6.to} color={k.c6.delta > 0.05 ? COLOR.alert : COLOR.level} /> : undefined}
            aside={<TileSpark data={sparks.h6} color={k.c6 && k.c6.delta > 0.05 ? COLOR.alert : COLOR.level} note="6 h" />} />
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={<History size={12} />} label="Variação 12 h" value={fmtSigned(k.c12?.delta)} unit="m" color={COLOR.level} valueColor={COLOR.level} hint={k.c12 ? <FromTo from={k.c12.from} to={k.c12.to} color={COLOR.level} /> : undefined}
            aside={<TileSpark data={sparks.h12} color={COLOR.level} note="12 h" />} />
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={<Mountain size={12} />} label={`Pico ${days === 1 ? '24 h' : days + ' dias'}`} value={fmt(k.peak?.level)} unit="m" color={COLOR.alert} valueColor={COLOR.alert} hint={k.peak ? fmtDateTime(k.peak.t) : undefined}
            aside={<TileSpark data={sparks.all} color={COLOR.alert} note={days === 1 ? '24 h' : `${days} d`} />} />
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={<Database size={12} />} label={`Leituras ${days === 1 ? '24 h' : days + ' dias'}`} value={String(levels.length)} color={COLOR.rain} valueColor={COLOR.rain} hint={`desde ${fmtDateTime(levels[0].t)}`}
            aside={<div className="absolute inset-0" title={`Leituras por hora · últimas ${sparks.perHour.length} h`}><MiniBars values={sparks.perHour} color={COLOR.rain} /></div>} />
          <WeatherNowTile cityId={city?.id ?? null} cityName={city?.name ?? ''} large={tall} />
        </div>
      </Panel>

      <Panel accent={STATUS_COLORS[status]} className="flex min-h-0 flex-col ca-left xl:!py-3 xl:[&>header]:!mb-1" kicker="Nível agora" title={city?.name}>
        {(() => {
          const att = city?.attention_level, alr = city?.alert_level, fl = city?.flood_level;
          const lvl = k.last?.level ?? null;
          const miss = typeof fl === 'number' && lvl !== null ? fl - lvl : null;
          return (
            <div className="flex min-h-0 flex-1 flex-col gap-1">
            <div className="flex min-h-0 flex-1 flex-wrap items-center justify-center gap-x-[clamp(14px,2.4vw,70px)] gap-y-2 px-2 xl:flex-nowrap">
              <RingGauge width="clamp(130px, 22vh, 190px)" level={lvl} attention={att} alert={alr} flood={fl}>
                <span className="flex items-start leading-[0.85]" style={{ color: STATUS_COLORS[status] }}>
                  <span className="text-[clamp(22px,4vh,40px)] font-black tracking-[-0.05em] tabular-nums"><AnimatedText text={fmt(lvl)} /></span>
                  <span className="ml-1 mt-0.5 text-[clamp(11px,1.6vh,16px)] font-extrabold">m</span>
                </span>
                <span className="mt-1 text-[clamp(10px,1.4vh,12px)] font-semibold tabular-nums text-[var(--hm-muted)]">{k.last ? fmtDateTime(k.last.t) : 'N/D'}</span>
              </RingGauge>
              <div className="flex w-[clamp(150px,18vw,300px)] min-w-0 shrink flex-col gap-1.5 self-center">
                <div className="rounded-md px-3 py-1.5 text-center uppercase" style={{ backgroundColor: STATUS_COLORS[status], color: STATUS_INK[status] }}>
                  <div className="text-[9px] font-bold tracking-[0.1em] opacity-80">Situação</div>
                  <div className="text-[clamp(14px,2.2vh,20px)] font-black leading-tight tracking-[0.02em]">{STATUS_LABEL[status]}</div>
                </div>
                <div className="rounded-md bg-[var(--hm-chip)] px-3 py-1.5 text-center uppercase">
                  <div className="text-[9px] font-bold tracking-[0.1em] text-[var(--hm-muted)]">Tendência 6 h</div>
                  <div className="flex items-center justify-center gap-1.5 text-[clamp(13px,2vh,18px)] font-black leading-tight tracking-[0.02em]" style={{ color: trendColor }}>{trendIcon(k.c6?.delta)} {k.c6 ? (k.c6.delta > 0.05 ? 'Subindo' : k.c6.delta < -0.05 ? 'Descendo' : 'Estável') : 'Sem dado'}</div>
                </div>
                {miss !== null && (() => {
                  const above = miss < 0;
                  const pctC = Math.round(((lvl as number) / (fl as number)) * 100);
                  const toneC = above ? COLOR.flood : status === 'normal' ? COLOR.ok : STATUS_COLORS[status];
                  return (
                    <div className="grid grid-cols-2 rounded-md border px-1 py-[5px] text-center uppercase" style={{ borderColor: toneC, background: `color-mix(in srgb, ${toneC} 18%, transparent)` }}
                      title={above ? `${fmt(-miss, 2)} m acima da cota de inundação` : `${fmt(miss, 2)} m para a cota de inundação`}>
                      <div className="min-w-0 border-r border-[var(--hm-line)] px-1">
                        <div className="text-[9px] font-bold tracking-[0.1em] text-[var(--hm-muted)]">% da cota</div>
                        <div className="text-[clamp(14px,2.2vh,20px)] font-black leading-tight tracking-[0.02em]" style={{ color: toneC }}><AnimatedText text={String(pctC)} />%</div>
                      </div>
                      <div className="min-w-0 px-1">
                        <div className="text-[9px] font-bold tracking-[0.1em] text-[var(--hm-muted)]">{above ? 'Acima da cota' : 'Faltam p/ a cota'}</div>
                        <div className="whitespace-nowrap text-[clamp(14px,2.2vh,20px)] font-black leading-tight tracking-[0.02em]" style={{ color: toneC }}>{fmt(Math.abs(miss), 2)}<span className="ml-0.5 text-[0.6em] font-bold">m</span></div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-0.5 pt-1 text-[clamp(10px,1.5vh,12px)] font-semibold text-[var(--hm-soft)]">
              {([['Atenção', att, COLOR.attention], ['Alerta', alr, COLOR.alert], ['Inundação', fl, COLOR.flood]] as const).map(([name, v, c]) => (
                <span key={name} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: c }} />{name} {typeof v === 'number' ? `${fmt(v, 1)} m` : 'N/D'}</span>
              ))}
            </div>
            </div>
          );
        })()}
      </Panel>

      {/* Mesmo quadro: o gráfico ocupa o que sobra da tela abaixo dos dois painéis */}
      <Panel accent={COLOR.level} className="flex min-h-0 flex-col ca-right3 xl:!px-2.5 xl:!py-3 xl:[&>header]:!mb-2" kicker="Nível do rio" title="e chuva por hora" subtitle={<span className="[@media(max-height:860px)]:hidden">Régua azul (esquerda): nível do rio. Régua verde (direita): chuva de cada hora. Faixas: atenção, alerta e inundação, quando estão perto.</span>}
        right={<span className="hidden xl:inline-block">{ctx.periodControl}</span>}
        >
        <div ref={chartRef} className="ca-glow min-h-[230px] flex-1 lg:min-h-0">
          <LevelRainChart rows={rows} th={th} height={Math.max(120, chartH)} />
        </div>
        {/* Legenda embaixo, centralizada no cartão (as linhas tracejadas ficam sem texto) */}
        <div className="mt-1.5 flex shrink-0 justify-center">
          <Legend items={[
            { label: 'Nível', color: COLOR.level },
            { label: 'Chuva', color: COLOR.rain, box: true },
            { label: typeof th.attention === 'number' ? `Atenção ${fmt(th.attention, 1)} m` : 'Atenção', color: COLOR.attention, dashed: true },
            { label: typeof th.alert === 'number' ? `Alerta ${fmt(th.alert, 1)} m` : 'Alerta', color: COLOR.alert, dashed: true },
            { label: typeof th.flood === 'number' ? `Inundação ${fmt(th.flood, 1)} m` : 'Inundação', color: COLOR.flood, dashed: true },
          ]} />
        </div>
      </Panel>
    </div>
  );
}

/** Quadro "Cota de inundação": metros acima (ou faltando) e, em número grande, quanto da cota o nível já ocupa */
const WEATHER_STALE_MIN = 45; // igual à página inicial: 3 coletas seguidas sem atualizar

function WeatherNowTile({ cityId, cityName, large = false }: { cityId: string | null; cityName: string; large?: boolean }) {
  const bundle = useLoad<WeatherBundle>(cityId ? () => fetchWeatherBundle(cityId) : null, [cityId]);
  const reading = bundle?.reading ?? null;
  const now = Date.now();
  const nearest = (bundle?.forecast ?? []).reduce<WeatherBundle['forecast'][number] | null>((best, r) => {
    const t = new Date(r.forecast_for).getTime();
    if (isNaN(t)) return best;
    return !best || Math.abs(t - now) < Math.abs(new Date(best.forecast_for).getTime() - now) ? r : best;
  }, null);
  const brtHour = Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false })) % 24;
  const night = brtHour < 6 || brtHour >= 18;
  const rain1h = typeof reading?.rain_1h_mm === 'number' ? reading.rain_1h_mm : null;
  const raining = rain1h !== null && rain1h >= 0.2;
  const cond = raining
    ? conditionFor(rain1h as number, 100, night)
    : conditionFor(nearest?.precipitation_mm ?? 0, nearest?.precipitation_probability ?? 0, night);
  const temp = typeof reading?.temperature === 'number' ? reading.temperature : nearest?.temperature_2m ?? null;
  const ageMin = reading?.recorded_at ? Math.round((now - new Date(reading.recorded_at).getTime()) / 60000) : null;
  const stale = ageMin !== null && ageMin > WEATHER_STALE_MIN;
  const Icon = cond.Icon;
  // Temperatura prevista para as próximas 12 h (mesma previsão do card da página inicial)
  const next12 = (bundle?.forecast ?? [])
    .map((r) => ({ t: new Date(r.forecast_for).getTime(), v: r.temperature_2m }))
    .filter((p) => p.t >= now - HOUR && p.t <= now + 12 * HOUR);

  return (
    <div className="ca-tile relative flex min-w-0 flex-col border-l-[3px] py-2.5 pl-3 pr-3 lg:py-1.5" style={{ borderLeftColor: raining ? COLOR.rain : 'var(--hm-line)' }}>
      {bundle === undefined ? <span className="my-auto text-[11px] text-[var(--hm-muted)]">Carregando o tempo…</span> : !bundle ? (
        <span className="my-auto text-[11px] leading-snug text-[var(--hm-muted)]">Tempo agora indisponível</span>
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2.5" title={`${cityName ? cityName + ': ' : ''}${cond.label}`}>
            <Icon className={`shrink-0 ${large ? 'h-9 w-9 2xl:h-14 2xl:w-14' : 'h-9 w-9 lg:h-7 lg:w-7'}`} strokeWidth={1.4} style={{ color: raining ? COLOR.rain : 'var(--hm-muted)' }} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)] lg:text-[9.5px] lg:tracking-[0.03em]" style={large ? { fontSize: 'clamp(11px, 0.8vw, 14px)' } : undefined}>Tempo agora</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className={`font-extrabold leading-none tracking-[-0.03em] tabular-nums text-[var(--hm-text)] ${large ? 'text-[34px] 2xl:text-[52px]' : 'text-[30px] lg:text-[24px] 2xl:text-[28px]'}`}>{fmtTemp(temp)}</span>
                {typeof reading?.apparent_temperature === 'number' && <span className="truncate text-[11px] text-[var(--hm-muted)] lg:hidden">sens. {fmtTemp(reading.apparent_temperature)}</span>}
              </div>
            </div>
          </div>
          <div className={`mt-1 truncate font-semibold lg:pr-[30%] ${large ? 'text-[12px] 2xl:text-[15px]' : 'text-[11px]'}`} style={{ color: stale ? 'var(--hm-warn)' : raining ? COLOR.rain : 'var(--hm-soft)' }}>
            {stale ? 'Leitura desatualizada' : raining ? `Chovendo · ${fmt(rain1h, 1)} mm/h` : `${cond.label} · sem chuva`}
          </div>
          {next12.filter((p) => p.v !== null).length >= 3 && (
            <div className="relative mt-2 min-h-[34px] flex-1 lg:absolute lg:right-2 lg:top-2 lg:mt-0 lg:h-8 lg:w-[34%] lg:min-h-0 lg:flex-none" title="Temperatura prevista para as próximas 12 h">
              <div className="absolute inset-0"><Spark data={next12} color={raining ? COLOR.rain : COLOR.soil} height="100%" /></div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function FloodTile({ above, miss, pct, tone }: { above: boolean; miss: number; pct: number; tone: string; tall?: boolean }) {
  // O formato (alto ou compacto) vem da altura real do próprio quadro, não da janela
  const [boxRef, boxH] = useBoxHeight<HTMLDivElement>(0);
  const tall = boxH >= 120;
  return (
    <div ref={boxRef} className={`ca-tile flex min-h-0 min-w-0 flex-col items-center overflow-hidden border-l-[3px] px-2 pb-1.5 text-center ${tall ? 'pt-1.5' : 'pt-1'}`} style={{ borderLeftColor: tone }}>
      {/* Título colado no alto do quadro, como nos outros */}
      <span className="flex items-center gap-1.5 truncate font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]" style={{ fontSize: tall ? 'clamp(10.5px,1.5vh,14px)' : '9.5px' }}>
        <span className="shrink-0" style={{ color: tone }}><Gauge size={12} /></span><span className="truncate">Cota de inundação</span>
      </span>
      <div className="mt-1 flex min-h-0 flex-1 flex-col items-center justify-start gap-0.5">
        <span className="font-extrabold leading-none tracking-[-0.02em] tabular-nums" style={{ color: tone, fontSize: tall ? 'clamp(24px,4.1vh,52px)' : '20px' }}>
          {above ? '+' : '−'}<AnimatedText text={fmt(miss, 2)} /><span className="ml-1 font-bold text-[var(--hm-muted)]" style={{ fontSize: '0.55em' }}>m</span>
        </span>
        {tall ? (
          <>
            <span className="font-semibold text-[var(--hm-soft)]" style={{ fontSize: 'clamp(11px,1.6vh,15px)' }}>{above ? 'acima da cota' : 'para a cota'}</span>
            <span className="font-black leading-none tracking-[-0.03em] tabular-nums" style={{ color: tone, fontSize: 'clamp(17px,2.9vh,38px)' }}>{pct}%</span>
          </>
        ) : (
          <span className="text-[11px] font-semibold leading-none text-[var(--hm-soft)]"><span className="text-[13px] font-black" style={{ color: tone }}>{pct}%</span> {above ? 'acima da cota' : 'para a cota'}</span>
        )}
        {/* Barra da cota: cheia quando o nível chegou a 100% ou passou da cota; fica logo abaixo do número, longe da borda do quadro */}
        <div className={`${tall ? 'mt-2' : 'mt-1'} ${tall ? 'h-[clamp(5px,0.9vh,9px)]' : 'h-1'} w-[78%] shrink-0 overflow-hidden rounded-full bg-[var(--hm-chip)]`} role="img" aria-label={`${pct}% da cota de inundação`}>
          <div className="ca-grow h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, background: tone }} />
        </div>
      </div>
    </div>
  );
}

/** "de X para Y m" com cor: o valor de partida apagado, a seta e o valor de chegada na cor do quadro */
function FromTo({ from, to, color }: { from: number; to: number; color: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className="font-semibold text-[var(--hm-soft)]">{fmt(from)}</span>
      <span className="mx-1 font-extrabold" style={{ color }}>→</span>
      <span className="font-extrabold" style={{ color }}>{fmt(to)} m</span>
    </span>
  );
}

/** Minigráfico de nível dentro de um bloco, com a janela escrita embaixo */
function TileSpark({ data, color, note }: { data: { t: number; v: number | null }[]; color: string; note: string }) {
  return (
    <div className="absolute inset-0" title={`Nível medido · ${note}`}>
      <Spark data={data} color={color} height="100%" />
    </div>
  );
}


/** Linha de detalhe dos cartões: ícone + rótulo à esquerda, valor à direita, observação pequena embaixo */
/** Pontos subindo, um de cada vez: nome, quanto variou na última hora e o nível de agora. Troca sozinho; pausa com o mouse em cima */
function RisingTicker({ items }: { items: { key: string; label: string; delta1: number | null; value: number | null; unit: string; digits: number }[] }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (items.length < 2 || paused) return;
    const t = setInterval(() => setI((x) => x + 1), 3200);
    return () => clearInterval(t);
  }, [items.length, paused]);
  const c = items[i % items.length];
  return (
    <span className="block min-h-[2.2em]" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} data-testid="rising-ticker">
      <span key={c.key} className="hm-swap flex flex-col items-center">
        <span className="max-w-full truncate text-[17px] font-extrabold leading-tight text-[var(--hm-text)]">{c.label}</span>
        <span className="text-[13px] font-extrabold uppercase tabular-nums leading-tight" style={{ color: c.delta1 !== null && c.delta1 < -0.005 ? STATUS_COLORS.normal : STATUS_COLORS.alerta }}>{c.delta1 === null ? 'sem leitura de 1 h' : `${fmtSigned(c.delta1, c.digits).replace('-', '−')} ${c.unit}/h`}</span>
      </span>
    </span>
  );
}

function DetailRow({ icon, label, value, note, title, dense }: { key?: React.Key; icon: React.ReactNode; label: string; value: React.ReactNode; note?: string; title?: string; dense?: boolean }) {
  return (
    <div className={dense ? 'py-px' : 'py-1'} title={title}>
      <div className="flex items-start justify-between gap-2">
        <dt className="flex min-w-0 items-start gap-1.5 text-[var(--hm-muted)]"><span className="mt-px shrink-0 opacity-80">{icon}</span><span className="whitespace-nowrap">{label}</span></dt>
        <dd className="whitespace-nowrap text-right font-extrabold tabular-nums text-[var(--hm-text)]">{value}</dd>
      </div>
      {note && <div className="mt-0.5 pl-5 text-[10.5px] leading-snug text-[var(--hm-muted)]">{note}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Projeção da onda                                                     */
/* ------------------------------------------------------------------ */
function WavePanel({ ctx, part, fillH }: { ctx: ViewCtx; part: 'onda' | 'lado'; fillH: number }) {
  const { city, bySlug, days, dams } = ctx;
  const dest = city && lagsToDestination(city.slug).length ? city.slug : 'lajeado';
  const destLabel = PROPAGATION_STATIONS.find((s) => s.slug === dest)?.label ?? dest;
  // Pontos rio acima: os do SGB e os que ficam entre eles; só os que têm estação no site (ou a usina)
  const upstream = useMemo(() => upstreamOf(dest).filter((u) => u.slug.startsWith('dam:') || bySlug.has(u.slug)), [dest, bySlug]);
  const slugs = useMemo(() => [dest, ...upstream.filter((u) => !u.slug.startsWith('dam:')).map((u) => u.slug)], [dest, upstream]);
  const window = Math.max(days, 3);
  // Ondas lado a lado: linha do gráfico sob o mouse (mostrada no cartão da direita)
  const [hoverRow, setHoverRow] = useState<Record<string, number | null> | null>(null);
  // Pouca altura livre (tela de 1366x768 ou janela baixa): tudo se compacta para a projeção caber inteira, sem rolar
  const compact = fillH < 700;
  // Altura ainda menor (janela baixa + menu fixo embaixo): mais um passo de compactação
  const tight = fillH < 500;

  const series = useLoad<Record<string, StationData | null>>(
    bySlug.size ? async () => Object.fromEntries(await Promise.all(slugs.map(async (s) => [s, bySlug.get(s) ? await fetchStation(bySlug.get(s)!.id, window) : null] as const))) : null,
    [slugs.join(','), window, bySlug.size]
  );

  const cards = useMemo(() => {
    if (!series) return [];
    const destLv = series[dest]?.levels ?? [];
    return upstream.map((u) => {
      const base = { slug: u.slug, min: u.min, max: u.max, published: u.published, distanceKm: u.distanceKm, basis: u.basis, river: STATION_RIVER[u.slug] ?? '' };
      if (u.slug.startsWith('dam:')) {
        const code = u.slug.slice(4);
        const pts = (dams?.byCode[code] ?? []).filter((p) => p.outflow !== null);
        const last = pts[pts.length - 1];
        const before = last ? pts.filter((p) => p.t <= last.t - 6 * HOUR).pop() : undefined;
        const before1 = last ? pts.filter((p) => p.t <= last.t - HOUR).pop() : undefined;
        return {
          ...base, label: `Usina ${DAM_CODES.find((d) => d.code === code)?.name ?? code}`, kind: 'dam' as const,
          value: last?.outflow ?? null, unit: 'm³/s', digits: 0, delta: last && before ? (last.outflow as number) - (before.outflow as number) : null, delta1: last && before1 && last.t - before1.t <= 1.5 * HOUR ? (last.outflow as number) - (before1.outflow as number) : null, lastAt: last?.t ?? null,
          spark: pts.slice(-48).map((p) => ({ t: p.t, v: p.outflow })), measured: null as ReturnType<typeof estimateLag>, threshold: 50,
        };
      }
      const lv = series[u.slug]?.levels ?? [];
      const last = lv[lv.length - 1];
      return {
        ...base, label: PROPAGATION_STATIONS.find((s) => s.slug === u.slug)?.label ?? bySlug.get(u.slug)?.name ?? u.slug, kind: 'station' as const,
        value: last?.level ?? null, unit: 'm', digits: 2, delta: changeOver(lv, 6)?.delta ?? null, delta1: last ? (() => { const b = levelAt(lv, last.t - HOUR, 1); return b === null ? null : last.level - b; })() : null, lastAt: last?.t ?? null,
        spark: lv.filter((p) => p.t >= (last?.t ?? 0) - 48 * HOUR).map((p) => ({ t: p.t, v: p.level })), measured: estimateLag(lv, destLv), threshold: 0.1,
      };
    }).sort((a, b) => {
      // Ordem do rio: da nascente para o destino (usina primeiro, depois as estações de montante para jusante), igual ao menu de estações
      const idx = (slug: string) => (slug.startsWith('dam:') ? -1 : PROPAGATION_STATIONS.findIndex((x) => x.slug === slug));
      return idx(a.slug) - idx(b.slug);
    });
  }, [series, upstream, dest, dams, bySlug]);

  const compare = useMemo(() => {
    if (!series) return null;
    const names = [dest, ...upstream.filter((u) => !u.slug.startsWith('dam:')).map((u) => u.slug)];
    const list = names.map((s) => ({ slug: s, label: PROPAGATION_STATIONS.find((x) => x.slug === s)?.label ?? s, lv: series[s]?.levels ?? [] })).filter((s) => s.lv.length > 10);
    if (list.length < 2) return null;
    const end = Math.max(...list.map((s) => s.lv[s.lv.length - 1].t));
    const start = end - window * 24 * HOUR;
    const grid: Record<string, number | null>[] = [];
    const base: Record<string, number | null> = {};
    for (const s of list) base[s.slug] = levelAt(s.lv, Math.max(start, s.lv[0].t), 6);
    for (let t = Math.ceil(start / HOUR) * HOUR; t <= end; t += HOUR) {
      const row: Record<string, number | null> = { t };
      for (const s of list) { const v = levelAt(s.lv, t, 3); row[s.slug] = v !== null && base[s.slug] !== null ? v - (base[s.slug] as number) : null; }
      grid.push(row);
    }
    return { grid, list };
  }, [series, dest, upstream, window]);

  // Texto do tempo até o destino: exato quando o SGB publica; intervalo quando é deduzido da posição
  const lagShort = (c: { min: number; max: number | null }) =>
    c.max === null ? `≥ ${c.min} h` : c.min === c.max ? (c.min === 0 ? '< 1 h' : `${c.min} h`) : c.min === 0 ? `até ${c.max} h` : `${c.min}–${c.max} h`;
  const lagLong = (c: { min: number; max: number | null }) =>
    c.max === null ? `pelo menos ${c.min} h` : c.min === c.max ? (c.min === 0 ? 'menos de 1 h' : `${c.min} h`) : c.min === 0 ? `até ${c.max} h` : `de ${c.min} a ${c.max} h`;
  const trendOf = (c: { delta: number | null; threshold: number }) =>
    c.delta === null ? 'none' : Math.abs(c.delta) < c.threshold ? 'flat' : c.delta > 0 ? 'up' : 'down';
  const TREND_COLOR = { up: STATUS_COLORS.alerta, down: STATUS_COLORS.normal, flat: 'var(--hm-muted)', none: 'var(--hm-muted)' } as const;

  const kpi = useMemo(() => {
    if (!cards.length) return null;
    const rising = cards.filter((c) => trendOf(c) === 'up');
    const first = [...cards].sort((a, b) => a.min - b.min || (a.max ?? 999) - (b.max ?? 999))[0]; // a que chega primeiro
    const firstSame = cards.filter((c) => c.min === first.min && c.max === first.max).map((c) => c.label);
    const far = [...cards].sort((a, b) => (b.max ?? b.min) - (a.max ?? a.min))[0];
    return { n: cards.length, rising, first, firstSame, far };
  }, [cards]);

  // Estimativa oficial (SGB) de quanto da água de montante chega em Lajeado: só para Lajeado e só em cheia (acima de 13,60 m)
  const [simOpen, setSimOpen] = useState(false);
  const est = useMemo(() => {
    if (!SHOW_ESTIMATE || dest !== 'lajeado' || !series) return null;
    const last = (slug: string) => { const lv = series[slug]?.levels ?? []; return lv.length ? lv[lv.length - 1].level : null; };
    const hL = last('lajeado'), hM = last('mucum');
    const qU = cards.find((c) => c.kind === 'dam')?.value ?? null;
    const qM = hM !== null ? discharge('mucum', hM) : null;
    const qE = hL !== null ? discharge('estrela', hL) : null;
    if (qU === null || qM === null || qE === null) return { ok: false as const, hL, hM, qU };
    const r = projectToLajeado({ upstreamQ: qU, upstreamIs: 'usina', mucumQ: qM, estrelaQ: qE });
    return { ok: true as const, hL, hM, qU, ...r };
  }, [dest, series, cards]);

  if (part === 'lado') {
    // Sem o mouse no gráfico, o cartão mostra a leitura mais recente
    const shown = hoverRow ?? (compare ? compare.grid[compare.grid.length - 1] : null);
    return (
      <>
        <Panel className="ca-c9 flex min-h-0 flex-col [&>header_h2]:!text-[clamp(18px,2.8vh,28px)]" kicker="Ondas" title="lado a lado" subtitle={`Quanto o nível de cada ponto variou desde o início da janela, na mesma escala. A onda aparece primeiro nos pontos de montante e chega depois em ${destLabel}.`}
          right={compare ? <span className="xl:hidden"><Legend items={compare.list.map((s) => ({ label: s.label, color: STATION_COLORS[s.slug] }))} /></span> : undefined}>
          {series === undefined ? <Empty>Calculando com os dados guardados…</Empty>
            : !compare ? <Empty>Poucas leituras guardadas nos pontos rio acima para comparar as ondas.</Empty>
            : <CompareChart rows={compare.grid} series={compare.list} height={Math.max(300, fillH - 130)} onHover={setHoverRow} />}
        </Panel>
        {compare && shown && (
          <Panel className="ca-c3 flex min-h-0 flex-col" title="Todas as cidades"
            subtitle={<span className="tabular-nums">{hoverRow ? fmtDateTime(shown.t as number) : `Última leitura · ${fmtDateTime(shown.t as number)}`}</span>}>
            <ul className="m-0 flex min-h-0 flex-1 list-none flex-col gap-1.5 p-0" aria-live="polite">
              {compare.list.map((s) => {
                const v = shown[s.slug];
                const c = STATION_COLORS[s.slug];
                return (
                  <li key={s.slug} className="flex min-h-0 flex-1 items-center justify-between gap-2 rounded-[8px] border-l-[4px] px-3"
                    style={{ borderLeftColor: c, background: `color-mix(in srgb, ${c} 16%, transparent)` }}>
                    <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-[var(--hm-text)]">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: c }} />
                      <span className="truncate">{s.label}</span>
                    </span>
                    <span className="shrink-0 text-[15px] font-extrabold tabular-nums" style={{ color: c }}>{typeof v === 'number' ? `${fmtSigned(v, 2)} m` : 'N/D'}</span>
                  </li>
                );
              })}
            </ul>
            {!hoverRow && <p className="mb-0 mt-2 text-[10.5px] leading-snug text-[var(--hm-muted)]">Passe o mouse sobre as ondas para ver os valores de cada hora.</p>}
          </Panel>
        )}
      </>
    );
  }

  return (
    <>
      <Panel className={`flex min-h-0 flex-col [&>header_h2]:!text-[clamp(18px,2.8vh,28px)] ${compact ? '!px-3 !py-2.5 [&>header]:!mb-2' : '!px-4'}`} kicker="Projeção da onda para" title={destLabel}
        subtitle={<span className="[@media(max-height:860px)]:hidden">Toda a água medida rio acima que ainda vai passar por {destLabel}, em ordem de chegada. Tempos de viagem do SGB/CPRM; quando há dados suficientes, também o atraso que aparece nos <strong>nossos</strong> registros.</span>}
        right={<div className="flex items-center gap-2">{SHOW_ESTIMATE && dest === 'lajeado' && <button type="button" onClick={() => setSimOpen(true)} className="rounded-md px-3 py-1 text-[11.5px] font-extrabold text-white shadow" style={{ background: 'linear-gradient(160deg, var(--c-level), color-mix(in srgb, var(--c-level) 70%, #000))' }}>Simular cheia</button>}<span title="Chegada = tempo de viagem somado à hora da última leitura: é uma referência, não uma previsão. Passe o mouse em Chega em para ver a base."><Pill>Tempos: SGB/CPRM, Tabela 5.9</Pill></span></div>}>
        {series === undefined && <Empty>Calculando com os dados guardados…</Empty>}
        {series && cards.length === 0 && <Empty>Esta estação não tem pontos a montante cadastrados.</Empty>}
        {series && kpi && (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Resumo: números grandes, lidos em segundos */}
            <div className={`grid grid-cols-2 gap-2 lg:grid-cols-4 ${compact ? 'mb-2' : 'mb-2.5'}`}>
              {est ? (
                <Stat tile center compactAside icon={<Route size={12} />} label={est.ok ? `Lajeado em cerca de ${est.hours} h` : 'Lajeado nas próximas horas'}
                  value={est.ok && est.estrelaLevel !== null ? `${fmt(est.estrelaLevel)} m` : 'sem estimativa'} color={COLOR.level}
                  hint={est.ok ? 'equações do SGB · erro típico ± 1,6 m' : 'vale só com Lajeado > 13,60 m'} />
              ) : (
                <Stat tile center dense={compact} compactAside icon={<MapPin size={12} />} label={`A caminho de ${destLabel}`} value={String(kpi.n)} color={COLOR.level} hint={<span className="text-[9px] font-normal uppercase tracking-[0.04em]">estações e usinas</span>} />
              )}
              <Stat tile center dense={compact} compactAside icon={<Clock3 size={12} />} label="Primeira água" value={lagShort(kpi.first)} color={COLOR.level} hint={<span className="text-[9px] font-normal uppercase tracking-[0.04em]">{kpi.firstSame.join(', ')}</span>} />
              <Stat tile center dense={compact} compactAside icon={<TrendingUp size={12} />} label="Subindo" small value={`${kpi.rising.length} de ${kpi.n}`} color={kpi.rising.length ? STATUS_COLORS.alerta : STATUS_COLORS.normal}
                hint={kpi.rising.length ? <RisingTicker items={kpi.rising.map((c) => ({ key: c.slug, label: c.label, delta1: c.delta1, value: c.value, unit: c.unit, digits: c.digits }))} /> : 'nenhum ponto subindo'} />
              {est ? (
                <Stat tile center compactAside icon={<TrendingUp size={12} />} label="Variação esperada em Lajeado"
                  value={est.ok && est.estrelaLevel !== null && est.hL !== null ? `${est.estrelaLevel - est.hL >= 0 ? '+' : '−'}${fmt(Math.abs(est.estrelaLevel - est.hL))} m` : 'N/D'}
                  color={est.ok && est.estrelaLevel !== null && est.hL !== null && est.estrelaLevel - est.hL >= 0 ? STATUS_COLORS.alerta : STATUS_COLORS.normal}
                  hint={est.ok ? `de ${fmt(est.hL)} m agora` : 'teste em "Simular cheia"'} />
              ) : (
                <Stat tile center dense={compact} compactAside icon={<Route size={12} />} label="Mais distante" value={lagShort(kpi.far)} color={COLOR.muted} hint={<span className="text-[9px] font-normal uppercase tracking-[0.04em]">{kpi.far.label}</span>} />
              )}
            </div>

            {/* Cartões das estações dentro de uma moldura azul com a borda de cima mais grossa e os cantos arredondados, separando-os do resumo */}
            <div className={`flex min-h-0 flex-1 flex-col rounded-[12px] ${tight ? 'p-1.5 pt-2.5' : compact ? 'p-2 pt-3' : 'p-3 pt-4'}`}
              style={{ border: `1px solid color-mix(in srgb, ${COLOR.level} 45%, var(--hm-line))`, boxShadow: `inset 0 3px 0 ${COLOR.level}, 0 0 0 1px color-mix(in srgb, ${COLOR.level} 30%, transparent)` }}>
            <div className={`grid flex-1 sm:grid-cols-2 lg:auto-rows-fr lg:grid-cols-4 ${compact ? 'gap-2' : 'gap-3'}`}>
              {cards.map((c) => {
                const tr = trendOf(c);
                const tone = TREND_COLOR[tr];
                const relevant = tr === 'up' || tr === 'down';
                const t0 = c.lastAt;
                // Mesmo dia: "23/11 00:00 – 06:00"; dias diferentes: as duas datas completas
                const range = (x: number, y: number) => { const A = fmtDateTime(x), B = fmtDateTime(y); return A.slice(0, 5) === B.slice(0, 5) ? `${A} – ${B.slice(6)}` : `${A} – ${B}`; };
                const arrival = !relevant || t0 === null ? null
                  : c.max === null ? `a partir de ${fmtDateTime(t0 + c.min * HOUR)}`
                  : c.min === c.max ? fmtDateTime(t0 + c.min * HOUR)
                  : range(t0 + c.min * HOUR, t0 + c.max * HOUR);
                const sub = [c.river, c.distanceKm ? `${fmt(c.distanceKm, 0)} km até ${destLabel}` : null].filter(Boolean).join(' · ');
                const hue = STATION_COLORS[c.slug.replace('dam:', '')] ?? COLOR.level;
                const travelNote = c.published ? 'Tempo de viagem publicado pelo SGB.' : `${c.basis}; o SGB não publica o tempo deste ponto.`;
                return (
                  <article key={c.slug} className={`ca-card flex min-w-0 flex-col border-l-[3px] ${tight ? 'px-2.5 py-1' : compact ? 'px-2.5 py-1.5' : 'p-2.5 px-3'}`}
                    style={{ borderLeftColor: tone }}>
                    {/* Nome e tempo de chegada */}
                    <header className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="flex items-center gap-1.5 truncate text-[14px] font-extrabold leading-tight text-[var(--hm-text)]"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: hue }} /><span className="truncate">{c.label}</span></h3>
                        <div className="mt-0.5 truncate text-[10.5px] text-[var(--hm-muted)]" title={sub}>{sub}</div>
                      </div>
                      <div className="shrink-0 rounded-md px-2 py-1 text-center text-white" title={`Tempo de viagem: ${lagLong(c)}. ${travelNote}`}
                        style={{ background: hue }}>
                        <div className="text-[8.5px] font-bold uppercase tracking-[0.08em] opacity-85">Chega em</div>
                        <div className="text-[15px] font-black leading-tight tabular-nums">{lagShort(c)}</div>
                      </div>
                    </header>

                    {/* Variação em 6 h como informação principal; o nível atual fica de apoio */}
                    <div className={`flex items-end justify-between gap-2 ${compact ? 'mt-1' : 'mt-1.5'}`}>
                      <div className="min-w-0" style={{ color: tone }}>
                        <div className="flex items-baseline gap-1">
                          <span className="self-center">{tr === 'up' ? <ArrowUpRight size={20} strokeWidth={2.6} /> : tr === 'down' ? <ArrowDownRight size={20} strokeWidth={2.6} /> : <Minus size={20} strokeWidth={2.6} />}</span>
                          <span className={`${tight ? 'text-[20px]' : compact ? 'text-[22px]' : 'text-[26px]'} font-black leading-none tracking-[-0.03em] tabular-nums`}>{c.delta === null ? 'N/D' : fmtSigned(c.delta, c.digits).replace('-', '−')}</span>
                          {c.delta !== null && <span className="text-[12px] font-bold">{c.unit}</span>}
                        </div>
                        <div className="mt-0.5 whitespace-nowrap text-[10px] font-bold text-[var(--hm-muted)]">{c.delta === null ? 'sem leitura de 6 h' : tr === 'flat' ? 'estável nas últimas 6 h' : 'variação nas últimas 6 h'}</div>
                      </div>
                      <div className="shrink-0 text-right leading-tight">
                        <div className="text-[8.5px] font-bold uppercase tracking-[0.08em] text-[var(--hm-muted)]">Nível agora</div>
                        <div className="text-[13px] font-extrabold tabular-nums text-[var(--hm-text)]">{c.value === null ? 'N/D' : `${fmt(c.value, c.digits)} ${c.unit}`}</div>
                      </div>
                    </div>

                    <div className={`relative mt-1 min-h-[26px] flex-1 ${compact ? 'hidden' : ''}`}>
                      <div className="absolute inset-0"><Spark data={c.spark} color={hue} height="100%" /></div>
                      <span className="absolute right-0 top-0 text-[9.5px] font-semibold text-[var(--hm-muted)]">48 h</span>
                    </div>

                    {/* Detalhes, uma linha por informação */}
                    <dl className={`${compact ? 'mt-1' : 'mt-1.5'} divide-y divide-[var(--hm-line-soft)] border-t border-[var(--hm-line-soft)] text-[11px]`}>
                      <DetailRow dense={compact} icon={<CalendarClock size={12} />} label="Chegada" title={`Chegada em ${destLabel}: tempo de viagem somado à hora da última leitura`}
                        value={arrival ?? <span className="font-semibold text-[var(--hm-muted)]">sem variação</span>} />
                      <DetailRow dense={compact} icon={<Activity size={12} />} label="Atraso nos dados"
                        value={c.kind === 'dam' ? <span className="font-semibold text-[var(--hm-muted)]">sem nível</span>
                          : c.measured ? `${c.measured.lagHours} h` : <span className="font-semibold text-[var(--hm-muted)]">insuficiente</span>}
                        title={c.measured ? `Atraso que aparece nos nossos registros. Correlação ${fmt(c.measured.correlation, 2)}` : 'Atraso nos nossos registros: ainda sem dados suficientes'} />
                    </dl>
                  </article>
                );
              })}
            </div>
            </div>
          </div>
        )}
        {!tight && <p className={`${compact ? 'mt-1' : 'mt-2'} text-[10.5px] leading-snug text-[var(--hm-muted)]`}>Chegada = tempo de viagem somado à hora da última leitura: é uma referência, não uma previsão. Passe o mouse em "Chega em" para ver a base.</p>}
      </Panel>
      {simOpen && <SimuladorCheia initial={{ usina: est?.qU ?? null, mucum: est?.hM ?? null, lajeado: est?.hL ?? null }} onClose={() => setSimOpen(false)} />}
    </>
  );
}
