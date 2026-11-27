import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, CalendarClock, Clock3, Database, Gauge, History, Info, MapPin, Minus, Mountain, Route, Timer, TrendingUp } from 'lucide-react';
import { BASIN_STATIONS, STATUS_COLORS, STATUS_INK } from '../components/homeTheme';
import { DAM_STATUS_LABELS, DamFlow, DamFlowStatus, fetchDamFlow } from '../data/damsData';
import type { LevelStatus } from '../types';
import { discharge, projectToLajeado } from '../data/estimativaSGB';
import { SimuladorCheia } from './simulador';
import { ProjecaoNivel } from './projecao-nivel';
import { RiverMap, type GuaibaMapData } from './mapa-rio';
import { analyzeDestination, loadGuaibaGeo } from './rios-grafo';
import { PROPAGATION_STATIONS, STATION_RIVER, lagsToDestination, upstreamOf } from '../data/propagacaoSGB';
import { DAM_CODES, StationData, fetchStation } from './api';
import { CompareChart, LevelRainChart, STATION_COLORS, Spark } from './charts';
import { conditionFor, fmtTemp } from '../components/CityWeatherForecast';
import { WeatherBundle, fetchWeatherBundle } from '../lib/supabase';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, changeOver, estimateLag, fmt, fmtDateTime, fmtInt, fmtSigned, levelAt, peakOf, toHourly } from './stats';
import { AnimatedText, COLOR, Empty, ScreenState, Legend, MiniBars, Notice, Panel, Pill, RingGauge, Stat, Strip, VIVID, useBoxHeight, useFillHeight } from './ui';

const STATUS_LABEL: Record<string, string> = { normal: 'Normal', atencao: 'Atenção', alerta: 'Alerta', inundacao: 'Inundação' };

/** Submenu da aba Fluviológico: cada item mostra uma seção ocupando a tela toda (no lugar de rolar a página) */
/** Estimativa de quanto chega em Lajeado: desligada até o erro ficar pequeno o bastante para publicar (teste com a cheia de set/2026: erro típico de 1,6 m, alto demais) */
const SHOW_ESTIMATE = false;

export type FluvioSection = 'agora' | 'onda' | 'lado' | 'nivel';
export const FLUVIO_SECTIONS: { id: FluvioSection; label: string }[] = [
  { id: 'agora', label: 'Nível agora e chuva por hora' },
  { id: 'onda', label: 'Onda de cheia' },
  { id: 'nivel', label: 'Projeção do nível' },
  { id: 'lado', label: 'Ondas lado a lado' },
];

export function FluvioView({ ctx, section = 'agora' }: { ctx: ViewCtx; section?: FluvioSection }) {
  const { city, station, days } = ctx;
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(420, 0);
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

  // Onda de cheia e ondas lado a lado carregam os próprios dados: não dependem da estação escolhida ter série
  if (section === 'nivel') {
    return <div ref={fillRef} className="ca-stack lg:h-[var(--fh)]" style={{ ['--fh' as string]: `${fillH}px` }}><ProjecaoNivel ctx={ctx} fillH={fillH} /></div>;
  }
  if (section === 'onda' || section === 'lado') {
    return <div ref={fillRef} className="ca-stack lg:min-h-[var(--fh)] xl:!px-2.5 xl:!pb-2 xl:!pt-2.5" style={{ ['--fh' as string]: `${fillH}px` }}><WavePanel ctx={ctx} part={section} fillH={fillH} /></div>;
  }

  if (station === undefined) return <ScreenState loading>Carregando dados…</ScreenState>;
  if (station === null || levels.length < 2) return <ScreenState>Sem leituras de nível guardadas desta estação no período.</ScreenState>;

  const notice = !station.full && <Strip><Notice tone="warn">Rotas novas ainda não publicadas: chuva e vazão aparecem só das últimas 30 a 48 h. O banco guarda mais.</Notice></Strip>;

  return (
    <div ref={fillRef} className="ca-stack xl:h-[var(--fh)] xl:[grid-template-rows:minmax(0,1fr)_auto]" style={{ minHeight: 0, ['--fh' as string]: `${fillH}px` }}>
      {notice}

      {/* Nível agora (esquerda) e indicadores do período (direita) */}
      {/* Área e cidade selecionada, no alto da coluna da esquerda (telas largas); o gráfico da direita começa mais acima */}

      <Panel accent={COLOR.level} className="flex min-h-0 flex-col ca-left xl:!py-2 xl:!px-3 xl:[&>header]:!mb-1.5" title="Indicadores do período" right={<Pill>{days === 1 ? 'Últimas 24 h' : `Últimos ${days} dias`}</Pill>}>
        <div ref={tilesRef} className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-3 xl:[grid-template-rows:repeat(2,minmax(0,1fr))]">
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={trendIcon(k.c1?.delta)} label="Variação 1 h" value={fmtSigned(k.c1?.delta)} unit="m" color={COLOR.level} valueColor={COLOR.level} hint={k.c1 ? <FromTo from={k.c1.from} to={k.c1.to} color={k.c1.delta > 0.02 ? COLOR.alert : COLOR.level} /> : 'sem leitura de 1 h atrás'}
            aside={<TileSpark data={sparks.h3} color={COLOR.level} note="3 h" />} />
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={trendIcon(k.c6?.delta)} label="Variação 6 h" value={fmtSigned(k.c6?.delta)} unit="m" color={COLOR.level} valueColor={COLOR.level} hint={k.c6 ? <FromTo from={k.c6.from} to={k.c6.to} color={k.c6.delta > 0.05 ? COLOR.alert : COLOR.level} /> : undefined}
            aside={<TileSpark data={sparks.h6} color={COLOR.level} note="6 h" />} />
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={trendIcon(k.c12?.delta)} label="Variação 12 h" value={fmtSigned(k.c12?.delta)} unit="m" color={COLOR.level} valueColor={COLOR.level} hint={k.c12 ? <FromTo from={k.c12.from} to={k.c12.to} color={COLOR.level} /> : undefined}
            aside={<TileSpark data={sparks.h12} color={COLOR.level} note="12 h" />} />
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={<Mountain size={12} />} label={`Pico ${days === 1 ? '24 h' : days + ' dias'}`} value={fmt(k.peak?.level)} unit="m" color={COLOR.proj} valueColor={COLOR.proj} hint={k.peak ? fmtDateTime(k.peak.t) : undefined}
            aside={<TileSpark data={sparks.all} color={COLOR.proj} note={days === 1 ? '24 h' : `${days} d`} />} />
          <Stat tile centerText={tall} large={tall} dense={!tall} compactAside={!tall} icon={<Database size={12} />} label={`Leituras ${days === 1 ? '24 h' : days + ' dias'}`} value={String(levels.length)} color={COLOR.flow} valueColor={COLOR.flow} hint={`desde ${fmtDateTime(levels[0].t)}`}
            aside={<div className="absolute inset-0" title={`Leituras por hora · últimas ${sparks.perHour.length} h`}><MiniBars values={sparks.perHour} color={COLOR.flow} /></div>} />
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
                <div className={`ca-vivid ${status === 'atencao' ? 'ca-vivid-dark ' : ''}rounded-md border px-3 py-1.5 text-center uppercase`} style={VIVID(STATUS_COLORS[status])}>
                  <div className="text-[9px] font-bold tracking-[0.1em] opacity-80">Situação</div>
                  <div className="text-[clamp(14px,2.2vh,20px)] font-black leading-tight tracking-[0.02em]">{STATUS_LABEL[status]}</div>
                </div>
                <div className="ca-vivid rounded-md border px-3 py-1.5 text-center uppercase" style={VIVID(k.c6 && k.c6.delta > 0.05 ? STATUS_COLORS.inundacao : k.c6 && k.c6.delta < -0.05 ? STATUS_COLORS.normal : COLOR.level)}>
                  <div className="text-[9px] font-bold tracking-[0.1em] text-[var(--hm-muted)]">Tendência 6 h</div>
                  <div className="flex items-center justify-center gap-1.5 text-[clamp(13px,2vh,18px)] font-black leading-tight tracking-[0.02em] text-[var(--hm-text)]">{trendIcon(k.c6?.delta)} {k.c6 ? (k.c6.delta > 0.05 ? 'Subindo' : k.c6.delta < -0.05 ? 'Descendo' : 'Estável') : 'Sem dado'}</div>
                </div>
                {miss !== null && (() => {
                  const above = miss < 0;
                  const pctC = Math.round(((lvl as number) / (fl as number)) * 100);
                  // Mesmas cores vivas dos indicadores da página (verde, laranja, vermelho): o amarelo da Situação some no fundo branco
                  const toneC = above || status === 'inundacao' ? STATUS_COLORS.inundacao : STATUS_COLORS[status];
                  return (
                    <div className={`ca-vivid ${toneC === STATUS_COLORS.atencao ? 'ca-vivid-dark ' : ''}grid grid-cols-2 rounded-md border px-1 py-[5px] text-center uppercase`} style={VIVID(toneC)}
                      title={above ? `${fmt(-miss, 2)} m acima da cota de inundação` : `${fmt(miss, 2)} m para a cota de inundação`}>
                      <div className="min-w-0 border-r border-current/30 px-1">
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
        <div ref={chartRef} className="ca-glow ${kmMode ? 'min-h-[230px]' : 'min-h-[96px]'} flex-1 lg:min-h-0">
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
    <div className="ca-tile relative flex min-w-0 flex-col border-l-[3px] py-2.5 pl-3 pr-3 lg:py-1.5" style={{ borderLeftColor: raining ? COLOR.level : COLOR.soil, background: '#FFFFFF', boxShadow: `0 0 0 1px color-mix(in srgb, ${raining ? COLOR.level : COLOR.soil} 55%, transparent), 0 0 14px 1px color-mix(in srgb, ${raining ? COLOR.level : COLOR.soil} 45%, transparent), 0 0 30px 2px color-mix(in srgb, ${raining ? COLOR.level : COLOR.soil} 22%, transparent)`, borderTopColor: '#D3DBE5', borderRightColor: '#D3DBE5', borderBottomColor: '#D3DBE5', ['--hm-text' as string]: '#0B2545', ['--hm-muted' as string]: '#5A6B80', ['--hm-soft' as string]: '#27405F' }}>
      {bundle === undefined ? <span className="my-auto text-[11px] text-[var(--hm-muted)]">Carregando o tempo…</span> : !bundle ? (
        <span className="my-auto text-[11px] leading-snug text-[var(--hm-muted)]">Tempo agora indisponível</span>
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2.5" title={`${cityName ? cityName + ': ' : ''}${cond.label}`}>
            <Icon className={`shrink-0 ${large ? 'h-9 w-9 2xl:h-14 2xl:w-14' : 'h-9 w-9 lg:h-7 lg:w-7'}`} strokeWidth={1.4} style={{ color: raining ? COLOR.level : 'var(--hm-muted)' }} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)] lg:text-[9.5px] lg:tracking-[0.03em]" style={large ? { fontSize: 'clamp(11px, 0.8vw, 14px)' } : undefined}>Tempo agora</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className={`font-extrabold leading-none tracking-[-0.03em] tabular-nums text-[var(--hm-text)] ${large ? 'text-[34px] 2xl:text-[52px]' : 'text-[30px] lg:text-[24px] 2xl:text-[28px]'}`}>{fmtTemp(temp)}</span>
                {typeof reading?.apparent_temperature === 'number' && <span className="truncate text-[11px] text-[var(--hm-muted)] lg:hidden">sens. {fmtTemp(reading.apparent_temperature)}</span>}
              </div>
            </div>
          </div>
          <div className={`mt-1 truncate font-semibold ${large ? 'text-[12px] 2xl:text-[15px]' : 'text-[11px]'}`} style={{ color: stale ? 'var(--hm-warn)' : raining ? COLOR.level : 'var(--hm-soft)' }}>
            {stale ? 'Leitura desatualizada' : raining ? `Chovendo · ${fmt(rain1h, 1)} mm/h` : `${cond.label} · sem chuva`}
          </div>
          {next12.filter((p) => p.v !== null).length >= 3 && (
            <div className="relative mt-2 h-8 min-h-[32px] w-full flex-none" title="Temperatura prevista para as próximas 12 h">
              <div className="absolute inset-0"><Spark data={next12} color={raining ? COLOR.level : COLOR.soil} height="100%" /></div>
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
        <span className="text-[13px] font-extrabold uppercase tabular-nums leading-tight" style={{ color: c.delta1 !== null && c.delta1 < -0.005 ? 'var(--ops-green, #3FA46A)' : 'var(--ops-red, #E5484D)' }}>{c.delta1 === null ? 'sem leitura de 1 h' : `${fmtSigned(c.delta1, c.digits).replace('-', '−')} ${c.unit}/h`}</span>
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
/* Onda de cheia                                                       */
/* ------------------------------------------------------------------ */
function WavePanel({ ctx, part, fillH }: { ctx: ViewCtx; part: 'onda' | 'lado'; fillH: number }) {
  const { city, bySlug, days, dams } = ctx;
  // Destino na bacia do Guaíba (ex.: Porto Alegre): o SGB não publica tempos; a lista usa a distância pelo rio, calculada na hidrografia do site
  const kmMode = !!city && !lagsToDestination(city.slug).length && BASIN_STATIONS.guaiba.includes(city.slug);
  const dest = kmMode ? city!.slug : city && lagsToDestination(city.slug).length ? city.slug : 'lajeado';
  const destLabel = PROPAGATION_STATIONS.find((s) => s.slug === dest)?.label ?? bySlug.get(dest)?.name ?? dest;
  const gStations = useMemo(() => (kmMode
    ? [...BASIN_STATIONS.guaiba, ...BASIN_STATIONS.taquari].filter((sl) => sl !== dest).map((sl) => bySlug.get(sl)).filter((c) => c && c.latitude != null && c.longitude != null).map((c) => ({ slug: c!.slug, lat: c!.latitude as number, lon: c!.longitude as number }))
    : []), [kmMode, dest, bySlug]);
  const gData = useLoad<GuaibaMapData>(kmMode && bySlug.size ? async () => {
    const d = bySlug.get(dest);
    if (!d || d.latitude == null || d.longitude == null) return null;
    const geo = await loadGuaibaGeo();
    return { geo, analysis: analyzeDestination(geo, dest, [d.longitude, d.latitude], gStations) };
  } : null, [kmMode, dest, bySlug.size]);
  // Pontos rio acima: os do SGB e os que ficam entre eles (só os que têm estação no site, ou a usina); no Guaíba, as estações dos rios que chegam ao destino
  const upstream = useMemo(() => (kmMode
    ? (gData?.analysis.stations ?? []).filter((s) => bySlug.has(s.slug)).map((s) => ({ slug: s.slug, min: s.km, max: s.km, published: false, distanceKm: s.km, basis: `distância pelo rio até ${destLabel}` }))
    : upstreamOf(dest).filter((u) => u.slug.startsWith('dam:') || bySlug.has(u.slug))), [kmMode, gData, dest, bySlug, destLabel]);
  const slugs = useMemo(() => [dest, ...upstream.filter((u) => !u.slug.startsWith('dam:')).map((u) => u.slug)], [dest, upstream]);
  const window = Math.max(days, 3);
  // Ondas lado a lado: linha do gráfico sob o mouse (mostrada no cartão da direita)
  const [hoverRow, setHoverRow] = useState<Record<string, number | null> | null>(null);
  // Pouca altura livre (tela de 1366x768 ou janela baixa): tudo se compacta para a projeção caber inteira, sem rolar
  // Na Onda de cheia a lista pode crescer (ex.: Porto Alegre) e a aba rola: sem compactar
  const compact = part === 'onda' ? false : fillH < 780;
  // Altura ainda menor (janela baixa + menu fixo embaixo): mais um passo de compactação
  const tight = part === 'onda' ? false : fillH < 500;

  const series = useLoad<Record<string, StationData | null>>(
    bySlug.size ? async () => Object.fromEntries(await Promise.all(slugs.map(async (s) => [s, bySlug.get(s) ? await fetchStation(bySlug.get(s)!.id, window) : null] as const))) : null,
    [slugs.join(','), window, bySlug.size]
  );

  // Enquanto a lista de estações ainda não chegou (bySlug vazio) o load nem começou: conta como carregando, não como falha
  const waiting = series === undefined || (series === null && bySlug.size === 0);
  const failed = series === null && bySlug.size > 0;

  const cards = useMemo(() => {
    if (!series) return [];
    const destLv = series[dest]?.levels ?? [];
    return upstream.map((u) => {
      const base = { slug: u.slug, min: u.min, max: u.max, published: u.published, distanceKm: u.distanceKm, basis: u.basis, river: STATION_RIVER[u.slug] ?? bySlug.get(u.slug)?.river ?? '' };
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

  const damCards = useMemo(() => cards.filter((c) => c.kind === 'dam'), [cards]);
  // Soma da vazão das usinas do rio das Antas (aparece no cabeçalho do painel; nenhuma usina fica escondida)
  const damHave = damCards.map((d) => d.value).filter((v): v is number => v !== null);
  const damSum = damHave.length ? damHave.reduce((a, b) => a + b, 0) : null;
  // Alerta: UMA usina sozinha acima de 4.000 m³/s (não a soma). Status "elevada" usa o mesmo critério do site (CERAN, 1.000 m³/s)
  const DAM_ALERT_M3S = 4000;
  const damFlows = useLoad<DamFlow[]>(() => fetchDamFlow().then((r) => (r.length ? r : null)), []);
  const damTop = damCards.reduce<{ label: string; value: number } | null>((m, d) => (d.value !== null && (!m || d.value > m.value) ? { label: d.label.replace(/^Usina /, ''), value: d.value } : m), null);
  const damAlert = !!damTop && damTop.value > DAM_ALERT_M3S;
  const STATUS_RANK: Record<DamFlowStatus, number> = { indisponivel: -1, normal: 0, elevada: 1, muito_elevada: 2 };
  const damStatus: DamFlowStatus | null = (() => {
    if (damFlows && damFlows.length) return damFlows.reduce<DamFlowStatus>((w, f) => (STATUS_RANK[f.status] > STATUS_RANK[w] ? f.status : w), 'indisponivel');
    if (!damTop) return null;
    return damTop.value >= 1000 ? 'elevada' : 'normal'; // sem o boletim da CERAN: só o critério de 1.000 m³/s
  })();
  const damStatusColor = damAlert ? 'var(--ops-red)' : damStatus === 'muito_elevada' ? 'var(--ops-orange)' : damStatus === 'elevada' ? 'var(--ops-amber)' : 'var(--ops-green)';
  const damStatusText = damAlert && damTop
    ? `Alerta · ${damTop.label} ${fmtInt(Math.round(damTop.value))} m³/s`
    : damStatus ? (damStatus === 'normal' ? 'Vazões normais' : damStatus === 'elevada' ? 'Vazões elevadas' : damStatus === 'muito_elevada' ? 'Vazões muito elevadas' : 'Sem leitura') : '';

  const compare = useMemo(() => {
    if (!series) return null;
    const near = kmMode ? [...upstream].sort((a, b) => a.min - b.min).slice(0, 8) : upstream;
    const names = [dest, ...near.filter((u) => !u.slug.startsWith('dam:')).map((u) => u.slug)];
    const list = names.map((s) => ({ slug: s, label: PROPAGATION_STATIONS.find((x) => x.slug === s)?.label ?? bySlug.get(s)?.name ?? s, lv: series[s]?.levels ?? [] })).filter((s) => s.lv.length > 10);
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
  }, [series, dest, upstream, window, kmMode]);

  // Texto do tempo até o destino: exato quando o SGB publica; intervalo quando é deduzido da posição
  const lagShort = (c: { min: number; max: number | null }) => kmMode ? `${c.min} km` :
    c.max === null ? `≥ ${c.min} h` : c.min === c.max ? (c.min === 0 ? '< 1 h' : `${c.min} h`) : c.min === 0 ? `até ${c.max} h` : `${c.min}–${c.max} h`;
  const lagLong = (c: { min: number; max: number | null }) => kmMode ? `${c.min} km pelo rio` :
    c.max === null ? `pelo menos ${c.min} h` : c.min === c.max ? (c.min === 0 ? 'menos de 1 h' : `${c.min} h`) : c.min === 0 ? `até ${c.max} h` : `de ${c.min} a ${c.max} h`;
  const trendOf = (c: { delta: number | null; threshold: number }) =>
    c.delta === null ? 'none' : Math.abs(c.delta) < c.threshold ? 'flat' : c.delta > 0 ? 'up' : 'down';
  // Cores da aba (paleta de centro de operações): subindo âmbar, descendo verde, estável cinza-azulado
  const OPS_TREND = { up: 'var(--ops-red)', down: 'var(--ops-green)', flat: 'var(--hm-muted)', none: 'var(--hm-muted)' } as const;
  const TREND_COLOR = { up: STATUS_COLORS.alerta, down: STATUS_COLORS.normal, flat: 'var(--hm-muted)', none: 'var(--hm-muted)' } as const;

  // As usinas não aparecem nesta aba: os rios já mostram a vazão que elas trazem. Os dados delas só alimentam a soma, o status e a estimativa de Lajeado
  const TBL_COLS = 'grid-cols-[1.15fr_1.75fr_0.9fr_0.8fr_0.75fr_2fr]';
  // Ordem da tabela: de quem leva mais tempo (24 h) a quem leva menos (< 1 h). Intervalo (6–10 h) vale o ponto médio; "≥ 9 h" vale 9.
  // Empate: o que está mais longe (km) vem primeiro
  const stationCards = useMemo(() => {
    const lag = (c: { min: number; max: number | null }) => (c.max === null ? c.min : (c.min + c.max) / 2);
    return cards.filter((c) => c.kind !== 'dam').sort((a, b) => lag(b) - lag(a) || (b.distanceKm ?? -1) - (a.distanceKm ?? -1));
  }, [cards]);
  const kpi = useMemo(() => {
    if (!stationCards.length) return null;
    const rising = stationCards.filter((c) => trendOf(c) === 'up');
    const first = [...stationCards].sort((a, b) => a.min - b.min || (a.max ?? 999) - (b.max ?? 999))[0]; // a que chega primeiro
    const firstSame = stationCards.filter((c) => c.min === first.min && c.max === first.max).map((c) => c.label);
    const far = [...stationCards].sort((a, b) => (b.max ?? b.min) - (a.max ?? a.min))[0];
    return { n: stationCards.length, rising, first, firstSame, far };
  }, [stationCards]);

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

  // Resumo da projeção (card escuro do fim da grade): usa só o que já temos a montante, sem inventar projeção
  const summary = useMemo(() => {
    if (!kpi) return null;
    const rises = stationCards.filter((c) => c.delta !== null && (c.delta as number) > 0.05).sort((a, b) => (b.delta as number) - (a.delta as number));
    return { top: rises[0] ?? null, rising: kpi.rising.length, n: kpi.n, first: kpi.first };
  }, [kpi, stationCards]);
  const lastReadingT = series?.[dest]?.levels?.slice(-1)[0]?.t ?? Date.now();

  if (part === 'lado') {
    // Sem o mouse no gráfico, o cartão mostra a leitura mais recente
    const shown = hoverRow ?? (compare ? compare.grid[compare.grid.length - 1] : null);
    return (
      <>
        <Panel accent={COLOR.flow} className="ca-c9 flex min-h-0 flex-col [&>header_h2]:!text-[clamp(18px,2.8vh,28px)]" kicker="Ondas" title="lado a lado" subtitle={`Quanto o nível de cada ponto variou desde o início da janela, na mesma escala. A onda aparece primeiro nos pontos de montante e chega depois em ${destLabel}.`}
          right={<div className="flex flex-wrap items-center justify-end gap-3">{compare && <span className="xl:hidden"><Legend items={compare.list.map((s) => ({ label: s.label, color: STATION_COLORS[s.slug] }))} /></span>}<span className="hidden xl:inline-block">{ctx.periodControl}</span></div>}>
          {waiting ? <Empty loading height={320}>Calculando com os dados guardados…</Empty>
            : failed ? <Empty>Não foi possível ler os dados guardados agora. Tente de novo em instantes.</Empty>
            : !compare ?<Empty>Poucas leituras guardadas nos pontos rio acima para comparar as ondas.</Empty>
            : <CompareChart rows={compare.grid} series={compare.list} height={Math.max(230, fillH - 170)} onHover={setHoverRow} />}
          {compare && <p className="mb-0 mt-auto shrink-0 pt-2 text-[10.5px] leading-snug text-[var(--hm-muted)]">Passe o mouse sobre as ondas para ver os valores de cada hora.</p>}
        </Panel>
        {compare && shown && (
          <Panel accent={COLOR.flow} className="ca-c3 flex min-h-0 flex-col" title="Todas as cidades"
            subtitle={<span className="tabular-nums">{hoverRow ? fmtDateTime(shown.t as number) : `Última leitura · ${fmtDateTime(shown.t as number)}`}</span>}>
            <ul className="m-0 flex min-h-0 flex-1 list-none flex-col gap-1.5 p-0" aria-live="polite">
              {compare.list.map((s) => {
                const v = shown[s.slug];
                const c = STATION_COLORS[s.slug];
                return (
                  <li key={s.slug} className="ca-vivid flex min-h-0 flex-1 items-center justify-between gap-2 rounded-[8px] border px-3" style={VIVID(c)}>
                    <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-white shadow-[0_0_0_2px_rgba(255,255,255,0.35)]" />
                      <span className="truncate">{s.label}</span>
                    </span>
                    <span className="shrink-0 text-[15px] font-extrabold tabular-nums">{typeof v === 'number' ? `${fmtSigned(v, 2)} m` : 'N/D'}</span>
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
      </>
    );
  }

  return (
    <>
      <Panel date accent="var(--ops-summary)" className={`ca-ops flex min-h-0 flex-col [&>header_h2]:!text-[clamp(18px,2.8vh,28px)] ${compact ? '!px-3 !py-2 [&>header]:!mb-1.5' : '!px-4'}`} kicker="Onda de cheia para" title={destLabel}
        right={<div className="flex items-center gap-2">{SHOW_ESTIMATE && dest === 'lajeado' && <button type="button" onClick={() => setSimOpen(true)} className="rounded-md px-3 py-1 text-[11.5px] font-extrabold text-white shadow" style={{ background: 'linear-gradient(160deg, var(--c-level), color-mix(in srgb, var(--c-level) 70%, #000))' }}>Simular cheia</button>}<span title="Chegada = tempo de viagem somado à hora da última leitura: é uma referência, não uma previsão. Passe o mouse em Chega em para ver a base."><Pill>{kmMode ? 'Distância pelo rio · sem tempo publicado' : 'Tempos: SGB/CPRM, Tabela 5.9'}</Pill></span></div>}>
        {waiting && <Empty loading height={320}>Calculando com os dados guardados…</Empty>}
        {failed && <Empty>Não foi possível ler os dados guardados agora. Tente de novo em instantes.</Empty>}
        {series && stationCards.length === 0 && <Empty>Esta estação não tem pontos a montante cadastrados.</Empty>}
        {series && kpi && (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Resumo: números grandes, lidos em segundos */}
            <div className={`grid grid-cols-2 gap-1.5 lg:grid-cols-5 ${compact ? 'mb-2' : 'mb-2.5'}`}>
              {est ? (
                <Stat tinted tile center iconCentered dense={compact} compactAside icon={<Route size={12} />} label={est.ok ? `Lajeado em cerca de ${est.hours} h` : 'Lajeado nas próximas horas'}
                  value={est.ok && est.estrelaLevel !== null ? `${fmt(est.estrelaLevel)} m` : 'sem estimativa'} color={COLOR.level}
                  hint={est.ok ? 'equações do SGB · erro típico ± 1,6 m' : 'vale só com Lajeado > 13,60 m'} />
              ) : (
                <Stat tinted tile center iconCentered dense={compact} compactAside icon={<MapPin size={12} />} label={`A caminho de ${destLabel}`} value={String(kpi.n)} color={COLOR.level} hint={<span className="text-[9px] font-normal uppercase tracking-[0.04em]">estações</span>} />
              )}
              <Stat tinted tile center iconCentered dense={compact} compactAside icon={<Clock3 size={12} />} label={kmMode ? 'Mais próximo' : 'Primeira água'} value={lagShort(kpi.first)} color={COLOR.flow} hint={<span className="text-[9px] font-normal uppercase tracking-[0.04em]">{kpi.firstSame.join(', ')}</span>} />
              <Stat tinted tile center iconCentered dense={compact} compactAside icon={<TrendingUp size={12} />} label="Subindo" small value={`${kpi.rising.length} de ${kpi.n}`} color={kpi.rising.length ? 'var(--ops-red)' : 'var(--ops-green)'}
                hint={kpi.rising.length ? <RisingTicker items={kpi.rising.map((c) => ({ key: c.slug, label: c.label, delta1: c.delta1, value: c.value, unit: c.unit, digits: c.digits }))} /> : 'nenhum ponto subindo'} />
              {est ? (
                <Stat tinted tile center iconCentered dense={compact} compactAside icon={<TrendingUp size={12} />} label="Variação esperada em Lajeado"
                  value={est.ok && est.estrelaLevel !== null && est.hL !== null ? `${est.estrelaLevel - est.hL >= 0 ? '+' : '−'}${fmt(Math.abs(est.estrelaLevel - est.hL))} m` : 'N/D'}
                  color={est.ok && est.estrelaLevel !== null && est.hL !== null && est.estrelaLevel - est.hL >= 0 ? 'var(--ops-red)' : 'var(--ops-green)'}
                  hint={est.ok ? `de ${fmt(est.hL)} m agora` : 'teste em "Simular cheia"'} />
              ) : (
                <Stat tinted tile center iconCentered dense={compact} compactAside icon={<Route size={12} />} label="Mais distante" value={lagShort(kpi.far)} color="var(--ops-cyan)" hint={<span className="text-[9px] font-normal uppercase tracking-[0.04em]">{kpi.far.label}</span>} />
              )}
              {damCards.length > 0 && (
                <Stat tinted blink={damAlert} tile center iconCentered dense={compact} compactAside icon={<Activity size={12} />} label="Soma das usinas" value={damSum === null ? 'N/D' : fmtInt(Math.round(damSum))} unit="m³/s" color={damStatusColor}
                  hint={<span className="text-[9px] font-extrabold uppercase tracking-[0.04em]" style={{ color: damStatusColor }}>{damStatusText}{!damAlert && damHave.length < damCards.length ? ` · ${damHave.length} de ${damCards.length}` : ''}</span>} />
              )}
            </div>

            {/* Tabela das estações (esquerda) e resumo da projeção (direita) */}
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-1.5 lg:grid-cols-5">
            <div className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-x-auto rounded-[12px] border lg:col-span-4`} style={{ borderColor: 'var(--ops-line)', background: 'var(--hm-a)' }}>
              <div className="flex min-h-0 min-w-[760px] flex-1 flex-col">
              <div className={`grid shrink-0 items-end ${TBL_COLS} gap-x-3 border-b px-4 text-[11px] font-bold uppercase tracking-[0.05em] text-[var(--hm-muted)] ${tight ? 'py-1' : compact ? 'py-1.5' : 'py-2.5'}`} style={{ borderColor: 'var(--ops-line)' }}>
                <span>Estação</span><span>Rio / distância</span><span className="whitespace-nowrap leading-tight">Variação 6h</span><span>Nível agora</span><span className="text-center">{kmMode ? 'Distância' : 'Chega em'}</span><span>Situação</span>
              </div>
              <div className="grid min-h-0 flex-1 auto-rows-fr">
              {stationCards.map((c) => {
                const tr = trendOf(c);
                const tone = OPS_TREND[tr];
                const relevant = tr === 'up' || tr === 'down';
                const t0 = c.lastAt;
                // Mesmo dia: "23/11 00:00 – 06:00"; dias diferentes: as duas datas completas
                const range = (x: number, y: number) => { const A = fmtDateTime(x), B = fmtDateTime(y); return A.slice(0, 5) === B.slice(0, 5) ? `${A} – ${B.slice(6)}` : `${A} – ${B}`; };
                const arrival = kmMode || !relevant || t0 === null ? null
                  : c.max === null ? `a partir de ${fmtDateTime(t0 + c.min * HOUR)}`
                  : c.min === c.max ? fmtDateTime(t0 + c.min * HOUR)
                  : range(t0 + c.min * HOUR, t0 + c.max * HOUR);
                const sub = [c.river, c.distanceKm ? `${fmt(c.distanceKm, 0)} km até ${destLabel}` : null].filter(Boolean).join(' · ');
                const hue = STATION_COLORS[c.slug.replace('dam:', '')] ?? COLOR.level;
                const travelNote = c.published ? 'Tempo de viagem publicado pelo SGB.' : `${c.basis}; o SGB não publica o tempo deste ponto.`;
                return (
                  <div key={c.slug} className={`grid items-center ${TBL_COLS} gap-x-3 border-b px-4 last:border-b-0 ${tight ? 'py-0.5' : compact ? 'py-1' : 'py-1.5'}`} style={{ borderColor: 'var(--ops-line)' }}>
                    <h3 className="flex min-w-0 items-center gap-2 text-[15px] font-extrabold leading-tight text-[var(--hm-text)]"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: hue }} /><span className="truncate">{c.label}</span></h3>
                    <div className="min-w-0 text-[12px] leading-tight text-[var(--hm-muted)]" title={sub}>{c.river}{c.distanceKm ? <><span className="mx-1">·</span><span className="whitespace-nowrap">{fmt(c.distanceKm, 0)} km até {destLabel}</span></> : null}</div>
                    <div className="flex items-center gap-1.5 whitespace-nowrap font-black tabular-nums" style={{ color: tone }}>
                      <span>{tr === 'up' ? <ArrowUpRight size={18} strokeWidth={2.6} /> : tr === 'down' ? <ArrowDownRight size={18} strokeWidth={2.6} /> : <Minus size={18} strokeWidth={2.6} />}</span>
                      <span className="text-[19px] leading-none tracking-[-0.02em]">{c.delta === null ? 'N/D' : fmtSigned(c.delta, c.digits).replace('-', '−')}</span>
                      {c.delta !== null && <span className="text-[12px] font-bold">{c.unit}</span>}
                    </div>
                    <div className="whitespace-nowrap text-[16px] font-extrabold tabular-nums text-[var(--hm-text)]">{c.value === null ? 'N/D' : `${fmt(c.value, c.digits)} ${c.unit}`}</div>
                    <div className="flex justify-center">
                      <span className="ca-vivid rounded-md border px-3 py-1 text-[14px] font-black leading-tight tabular-nums" style={VIVID(kmMode ? COLOR.level : c.max !== null && c.max <= 6 ? STATUS_COLORS.inundacao : (c.max ?? c.min) <= 12 ? STATUS_COLORS.alerta : COLOR.level)} title={`Tempo de viagem: ${lagLong(c)}. ${travelNote}`}>{lagShort(c)}</span>
                    </div>
                    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 text-[12px] leading-tight">
                      <div className="flex flex-col gap-0.5 text-[var(--hm-muted)]" title={`Chegada em ${destLabel}: tempo de viagem somado à hora da última leitura`}>
                        <span className="flex items-center gap-1.5"><CalendarClock size={12} aria-hidden />Chegada</span>
                        <span className="flex items-center gap-1.5" title={c.measured ? `Atraso que aparece nos nossos registros. Correlação ${fmt(c.measured.correlation, 2)}` : 'Atraso nos nossos registros: ainda sem dados suficientes'}><Activity size={12} aria-hidden />Atraso nos dados</span>
                      </div>
                      <div className="flex min-w-0 flex-col gap-0.5 font-bold text-[var(--hm-text)]">
                        <span className="truncate">{arrival ?? <span className="font-semibold text-[var(--hm-muted)]">{kmMode ? 'sem tempo publicado' : 'sem variação'}</span>}</span>
                        <span className="truncate">{c.kind === 'dam' ? <span className="font-semibold text-[var(--hm-muted)]">sem nível</span> : c.measured ? `${c.measured.lagHours} h` : <span className="font-semibold text-[var(--hm-muted)]">insuficiente</span>}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
              </div>
            </div>
            {summary && (
              <article className={`flex min-w-0 flex-col justify-between gap-2 rounded-[12px] border px-3 py-3 text-white ${kmMode ? 'lg:sticky lg:top-2 lg:self-start' : ''}`} style={{ background: 'var(--ops-summary)', borderColor: 'color-mix(in srgb, var(--ops-cyan) 45%, transparent)' }}>
                <div className="flex items-center gap-2 text-[14px] font-extrabold"><Activity size={16} aria-hidden />Resumo da projeção</div>
                <div className={`relative flex-1 ${kmMode ? 'min-h-[230px]' : 'min-h-[96px]'}`}><RiverMap guaiba={kmMode ? (gData ?? null) : undefined} dest={{ label: destLabel, lat: bySlug.get(dest)?.latitude ?? null, lon: bySlug.get(dest)?.longitude ?? null }} items={stationCards.map((c) => ({ slug: c.slug, label: c.label, tr: trendOf(c), lag: lagShort(c), lat: bySlug.get(c.slug)?.latitude ?? null, lon: bySlug.get(c.slug)?.longitude ?? null, river: c.river, km: kmMode ? c.min : undefined }))} /></div>
                <div className="flex flex-col gap-1.5 border-t border-white/15 pt-2 text-center">
                  <div className="flex items-center justify-center gap-2">
                    {summary.top ? <TrendingUp size={22} aria-hidden className="shrink-0 text-[#7DD3E8]" /> : <Minus size={22} aria-hidden className="shrink-0 text-white/70" />}
                    <div className="min-w-0">
                      <div className="text-[24px] font-black leading-none tabular-nums">{summary.top ? `${fmtSigned(summary.top.delta, 2).replace('-', '−')} m` : 'Estável'}</div>
                      <div className="mt-0.5 text-[11px] leading-tight text-white/80">{summary.top ? `maior subida em 6 h · ${summary.top.label}` : 'nenhum ponto subindo a montante'}</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-2.5 text-[11.5px]">
                    <span className="flex items-center gap-1.5 text-white/80"><Clock3 size={13} aria-hidden />{kmMode ? 'Ponto mais próximo' : 'Chegada estimada'}</span>
                    <strong className="text-[13.5px] font-extrabold tabular-nums">{lagLong(summary.first)}</strong>
                  </div>
                </div>
                <div className="flex items-start gap-1.5 rounded-md border border-white/15 bg-white/10 px-2 py-1.5 text-[10.5px] leading-tight text-white/90">
                  <Info size={12} aria-hidden className="mt-px shrink-0 text-[#7DD3E8]" />
                  <span>{summary.rising > 0 ? `${summary.rising} de ${summary.n} pontos a montante estão subindo: ${destLabel} pode subir.` : 'Nenhum ponto a montante está subindo agora.'}</span>
                </div>
              </article>
            )}
            </div>
          </div>
        )}
        {!compact && <p className={`${compact ? 'mt-1' : 'mt-2'} text-[10.5px] leading-snug text-[var(--hm-muted)]`}>{kmMode ? `Não há tempo de viagem publicado para esta bacia: a lista mostra a distância pelo rio até ${destLabel}, medida na hidrografia do site, e os rios que levam água até lá.` : 'Chegada = tempo de viagem somado à hora da última leitura: é uma referência, não uma previsão. Passe o mouse em "Chega em" para ver a base.'}</p>}
      </Panel>
      {simOpen && <SimuladorCheia initial={{ usina: est?.qU ?? null, mucum: est?.hM ?? null, lajeado: est?.hL ?? null }} onClose={() => setSimOpen(false)} />}
    </>
  );
}
