import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, CalendarClock, CheckCircle2, Clock3, Database, Gauge, History, Info, MapPin, Minus, Mountain, Route, Timer, TrendingDown, TrendingUp } from 'lucide-react';
import { BASIN_STATIONS, STATUS_COLORS, STATUS_INK } from '../components/homeTheme';
import { DAM_STATUS_LABELS, DamFlow, DamFlowStatus, fetchDamFlow } from '../data/damsData';
import type { LevelStatus } from '../types';
import { discharge, projectToLajeado } from '../data/estimativaSGB';
import { SimuladorCheia } from './simulador';
import { ProjecaoNivel } from './projecao-nivel';
import { RiverMap, type GuaibaMapData } from './mapa-rio';
// O mapa com satélite (MapLibre) carrega sob demanda; enquanto isso (ou sem WebGL) vale o desenho em SVG
const RiverMapGL = React.lazy(() => import('./mapa-rio-gl').then((m) => ({ default: m.RiverMapGL })));
const RiverMapAuto = (p: React.ComponentProps<typeof RiverMap>) => <React.Suspense fallback={<RiverMap {...p} />}><RiverMapGL {...p} /></React.Suspense>;
import { analyzeDestination, loadGuaibaGeo } from './rios-grafo';
import { PROPAGATION_STATIONS, STATION_RIVER, lagsToDestination, upstreamOf } from '../data/propagacaoSGB';
import { DAM_CODES, StationData, fetchStation } from './api';
import { CompareChart, LevelRainChart, STATION_COLORS, Spark } from './charts';
import { conditionFor, fmtTemp } from '../components/CityWeatherForecast';
import { WeatherBundle, fetchWeatherBundle } from '../lib/supabase';
import { ViewCtx, useLoad } from './ctx';
import { SIT, SIT_COLORS, levelColor, riseColor } from './situacao';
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
    const c3 = changeOver(levels, 3);
    // 24 h: a janela guardada pode começar poucos minutos depois de 24 h atrás; vale a primeira leitura se ela cobre ao menos 20 h
    let c24 = changeOver(levels, 24);
    if (!c24 && last && levels.length > 1 && last.t - levels[0].t >= 20 * HOUR) c24 = { delta: last.level - levels[0].level, from: levels[0].level, to: last.level };
    // Velocidade (m/h) pela variação de 3 h (janelas curtas oscilam com o ruído do sensor) e a das 3 h anteriores, para dizer se acelera ou desacelera
    const rate = c3 ? c3.delta / 3 : null;
    const prevFrom = last ? levelAt(levels, last.t - 6 * HOUR, 1) : null;
    const prevTo = last ? levelAt(levels, last.t - 3 * HOUR, 1) : null;
    const ratePrev = prevFrom !== null && prevTo !== null ? (prevTo - prevFrom) / 3 : null;
    // Maior subida em 1 h no período: médias por hora, diferença entre horas seguidas
    const byHour = new Map<number, { s: number; n: number }>();
    for (const q of levels) { const hk = Math.floor(q.t / HOUR); const e = byHour.get(hk) ?? { s: 0, n: 0 }; e.s += q.level; e.n++; byHour.set(hk, e); }
    const hks = [...byHour.keys()].sort((a, b) => a - b);
    let maxRise: { delta: number; t: number } | null = null;
    for (let i = 1; i < hks.length; i++) {
      if (hks[i] - hks[i - 1] !== 1) continue;
      const a = byHour.get(hks[i - 1])!, b = byHour.get(hks[i])!;
      const d = b.s / b.n - a.s / a.n;
      if (d > 0 && (!maxRise || d > maxRise.delta)) maxRise = { delta: d, t: hks[i] * HOUR };
    }
    return { last, peak: peakOf(levels), c1, c3, c6: changeOver(levels, 6), c12: changeOver(levels, 12), c24, rate, ratePrev, maxRise };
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
    return { h3: since(3), h6: since(6), h12: since(12), h24: since(24), all: levels.map((p) => ({ t: p.t, v: p.level })), perHour };
  }, [levels, days]);
  const rows = useMemo(() => (levels.length ? toHourly(levels, weather, levels[0].t, levels[levels.length - 1].t) : []), [levels, weather]);
  const status = (city?.status_level || 'normal') as LevelStatus;
  const th = { attention: city?.attention_level, alert: city?.alert_level, flood: city?.flood_level };
  // Indicadores só do rio: mínimo e amplitude do período, quanto falta para a cota de atenção e há quanto tempo foi o pico
  const minPt = levels.reduce<{ level: number; t: number } | null>((m, q) => (!m || q.level < m.level ? { level: q.level, t: q.t } : m), null);
  const amp = k.peak && minPt ? k.peak.level - minPt.level : null;
  const toAtt = typeof city?.attention_level === 'number' && k.last ? city.attention_level - k.last.level : null;
  // distância até a cota de atenção: acima dela = laranja; a menos de 0,5 m = amarelo; longe = verde
  const toAttColor = toAtt === null ? SIT.none : toAtt < 0 ? SIT.alert : toAtt < 0.5 ? SIT.att : SIT.ok;
  const peakAgoH = k.peak && k.last ? (k.last.t - k.peak.t) / HOUR : null;
  const agoTxt = (h: number | null) => (h === null ? 'N/D' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`);
  // Ritmo do rio: classificação automática pela velocidade (m/h, média de 3 h). Régua calibrada em Lajeado (cheias de set/2026: subida de 0,5 a 0,85 m/h,
  // descida de 0,3 a 0,5 m/h; dias normais até ±0,10). Nas outras cidades a régua é proporcional à distância entre as cotas de atenção e de inundação.
  const rhythm = (() => {
    const v = k.rate;
    if (v === null || v === undefined) return null;
    const gap = typeof city?.flood_level === 'number' && typeof city?.attention_level === 'number' ? city.flood_level - city.attention_level : 4;
    const sc = Math.min(3, Math.max(0.5, gap / 4));
    const a = Math.abs(v) / sc;
    let label: string, tone: 'ok' | 'mid' | 'warn' | 'bad';
    if (a < 0.03) { label = 'Estável'; tone = 'ok'; }
    else if (a < 0.10) { label = 'Oscilação leve'; tone = 'ok'; }
    else if (v > 0) { if (a < 0.30) { label = 'Elevação moderada'; tone = 'mid'; } else if (a < 0.60) { label = 'Elevação acelerada'; tone = 'warn'; } else { label = 'Elevação crítica'; tone = 'bad'; } }
    else { label = a < 0.30 ? 'Descendo' : 'Descendo rapidamente'; tone = 'ok'; }
    const dr = k.ratePrev !== null && k.ratePrev !== undefined ? v - k.ratePrev : null;
    const accel = dr !== null && Math.abs(dr) / sc >= 0.05 ? (v >= 0 ? (dr > 0 ? 'acelerando' : 'desacelerando') : (dr < 0 ? 'acelerando' : 'desacelerando')) : null;
    return { label, tone, v, accel };
  })();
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

  // Cabe numa tela só, sem rolagem: a altura disponível (fillH) escolhe o tamanho dos blocos. Notebook 1366x768 = 'tight'.
  const wide = typeof window !== 'undefined' && window.matchMedia('(min-width:1280px)').matches;
  const tier: 'tight' | 'medium' | 'full' = !wide ? 'full' : fillH < 560 ? 'tight' : fillH < 720 ? 'medium' : 'full';
  // Tela menor (altura curta ou largura de notebook): cards da faixa e letras dos indicadores encolhem para nada vazar
  const narrow = tier !== 'full' || (typeof window !== 'undefined' && window.innerWidth < 1500);
  const chipPad = narrow ? 'px-2.5 py-1' : 'px-4 py-2';
  const chipVal = narrow ? 'text-[14px]' : 'text-[19px]';
  const chipVal2 = narrow ? 'text-[12.5px]' : 'text-[17px]';
  const chipLbl = narrow ? 'text-[8.5px]' : 'text-[9.5px]';
  // Nível agora: faixa de situação no topo (a cor do rio conta a história), gráfico à esquerda e indicadores em linhas à direita
  const att = city?.attention_level, alr = city?.alert_level, fl = city?.flood_level;
  const lvl = k.last?.level ?? null;
  const miss = typeof fl === 'number' && lvl !== null ? fl - lvl : null;
  const above = miss !== null && miss < 0;
  const pctC = typeof fl === 'number' && lvl !== null ? Math.round((lvl / fl) * 100) : null;
  const heroC = above ? STATUS_COLORS.inundacao : STATUS_COLORS[status];
  const heroDark = !above && status === 'atencao'; // o amarelo pede letra escura
  const heroInk = heroDark ? '#1B222B' : '#FFFFFF';
  const trendTxt = k.c6 ? (k.c6.delta > 0.05 ? 'Subindo' : k.c6.delta < -0.05 ? 'Descendo' : 'Estável') : 'Sem dado';
  // Cartinhas da faixa: vidro ESCURO com letra branca (contraste alto); no amarelo da atenção, vidro claro com letra escura
  const chipStyle = { background: heroDark ? 'rgba(255,255,255,.42)' : 'rgba(8,20,32,.34)', border: `1px solid ${heroDark ? 'rgba(27,34,43,.30)' : 'rgba(255,255,255,.30)'}`, boxShadow: heroDark ? 'none' : 'inset 0 1px 0 rgba(255,255,255,.10)' } as const;
  // Régua do topo: começa abaixo da cota de atenção (duas vezes a distância atenção→inundação), para as cotas não ficarem coladas
  // Escala da régua: o trecho verde é curto (começa um pouco abaixo da atenção) e sobra um trecho vermelho depois da cota de inundação
  const rulerEnd = typeof fl === 'number' ? fl + (typeof alr === 'number' ? Math.max(0.3, fl - alr) : 0.5 * ((typeof att === 'number' ? fl - att : 2))) : 0;
  // o trecho verde ocupa 60% da régua (da base até a cota de atenção); o resto é amarelo, laranja e vermelho
  const rulerBase = typeof att === 'number' && typeof fl === 'number' ? Math.max(0, att - 1.5 * (rulerEnd - att)) : 0;
  const pos = (v: number | null | undefined) => (typeof v === 'number' && typeof fl === 'number' && rulerEnd > rulerBase ? Math.min(100, Math.max(0, ((v - rulerBase) / (rulerEnd - rulerBase)) * 100)) : null);

  return (
    <div ref={fillRef} className="ca-stack xl:h-[var(--fh)] xl:[grid-template-rows:auto_minmax(0,1fr)]" style={{ ['--fh' as string]: `${fillH}px` }}>

      {/* Faixa de situação: nível, situação, tendência e quanto falta para a inundação, na cor do alerta (verde = normal) */}
      <section className={`ca-panel ca-soft relative overflow-hidden rounded-[14px] ${tier === 'tight' ? 'px-5 py-2' : tier === 'medium' ? 'px-5 py-2.5' : 'px-5 py-2.5 sm:px-6'}`} style={{ background: heroDark ? `linear-gradient(100deg, color-mix(in srgb, ${heroC} 82%, #000) 0%, ${heroC} 50%, color-mix(in srgb, ${heroC} 40%, #fff) 100%)` : `linear-gradient(100deg, color-mix(in srgb, ${heroC} 64%, #000) 0%, color-mix(in srgb, ${heroC} 84%, #000) 38%, color-mix(in srgb, ${heroC} 34%, #16262F) 100%)`, color: heroInk, textShadow: heroDark ? 'none' : '0 1px 2px rgba(0,0,0,.28)' }} aria-label={`Nível agora em ${city?.name ?? ''}`}>
        <div className={`flex flex-wrap items-center gap-x-6 ${tier === 'tight' ? 'gap-y-1' : 'gap-y-4'}`}>
          <div className="min-w-0">
            <div className="text-[10.5px] font-extrabold uppercase tracking-[0.08em] opacity-85">Nível agora · {city?.name} · {k.last ? fmtDateTime(k.last.t) : 'N/D'}</div>
            <div className="mt-1 flex items-baseline gap-1.5 font-black leading-none tracking-[-0.04em] tabular-nums">
              <span className={tier === 'tight' ? 'text-[52px]' : tier === 'medium' ? 'text-[68px]' : 'text-[clamp(52px,6.2vw,92px)]'}><AnimatedText text={fmt(lvl)} /></span>
              <span className={tier === 'tight' ? 'text-[20px]' : 'text-[clamp(20px,2.2vw,32px)]'}>m</span>
            </div>
          </div>
          <div className="flex flex-wrap items-stretch gap-2.5">
            <div className={`${narrow ? 'min-w-[88px]' : 'min-w-[108px]'} flex flex-col items-center justify-center rounded-[11px] ${chipPad} text-center`} style={chipStyle}>
              <div className={`${chipLbl} font-extrabold uppercase tracking-[0.1em] opacity-85`}>Situação</div>
              <div className={`${chipVal} font-black uppercase leading-tight`}>{above ? 'Inundação' : STATUS_LABEL[status]}</div>
            </div>
            <div className={`${narrow ? 'min-w-[108px]' : 'min-w-[132px]'} flex flex-col items-center justify-center rounded-[11px] ${chipPad} text-center`} style={chipStyle}>
              <div className={`${chipLbl} font-extrabold uppercase tracking-[0.1em] opacity-85`}>Tendência 6 h</div>
              <div className={`flex items-center justify-center gap-1.5 ${chipVal} font-black uppercase leading-tight`}>{trendIcon(k.c6?.delta)} {trendTxt}</div>
            </div>
            {rhythm && (
              <div className={`${narrow ? 'min-w-[120px]' : 'min-w-[150px]'} flex flex-col items-center justify-center rounded-[11px] ${chipPad} text-center`} style={{ ...chipStyle, ...(rhythm.tone === 'bad' ? { background: 'rgba(0,0,0,.35)', border: '1px solid rgba(255,255,255,.6)' } : {}) }}
                title="Velocidade do nível (média de 3 h). Régua calibrada em Lajeado nas cheias de set/2026; nas outras cidades é proporcional à distância entre as cotas de atenção e de inundação.">
                <div className={`${chipLbl} font-extrabold uppercase tracking-[0.1em] opacity-85`}>Ritmo do rio</div>
                <div className={`${chipVal2} font-black uppercase leading-tight`}>{rhythm.label}</div>
                <div className="text-[10.5px] font-bold tabular-nums opacity-90">{rhythm.v > 0 ? '+' : rhythm.v < 0 ? '−' : ''}{fmt(Math.abs(rhythm.v), 2)} m/h{rhythm.accel ? ` · ${rhythm.accel}` : ''}</div>
              </div>
            )}
            {pctC !== null && (
              <div className={`${narrow ? 'min-w-[70px]' : 'min-w-[88px]'} flex flex-col items-center justify-center rounded-[11px] ${chipPad} text-center`} style={chipStyle}>
                <div className={`${chipLbl} font-extrabold uppercase tracking-[0.1em] opacity-85`}>% da cota</div>
                <div className={`${chipVal} font-black leading-tight tabular-nums`}>{pctC}%</div>
              </div>
            )}
            {miss !== null && (
              <div className={`${narrow ? 'min-w-[104px]' : 'min-w-[128px]'} flex flex-col items-center justify-center rounded-[11px] ${chipPad} text-center`} style={chipStyle} title={above ? `${fmt(-miss, 2)} m acima da cota de inundação` : `${fmt(miss, 2)} m para a cota de inundação`}>
                <div className={`${chipLbl} font-extrabold uppercase tracking-[0.1em] opacity-85`}>{above ? 'Acima da inundação' : 'Faltam p/ inundação'}</div>
                <div className={`${chipVal} font-black leading-tight tabular-nums`}>{fmt(Math.abs(miss), 2)} m</div>
              </div>
            )}
          </div>
          {/* Régua até a cota de inundação, com as três cotas de referência */}
          {typeof fl === 'number' && lvl !== null && (
            <div className="ml-auto min-w-[220px] max-w-[440px] flex-1 basis-[250px]">
              {/* Régua colorida pelas faixas (verde normal, amarelo atenção, laranja alerta), traços nas cotas com a cor de cada uma e a guia que se move em branco. A legenda fica embaixo, cada nome sobre a sua marca */}
              <div className="relative h-2 rounded-full" style={{ background: 'rgba(0,0,0,.28)' }}>
                {(() => {
                  const pa = pos(att), pl = pos(alr), pf = pos(fl);
                  const bands: [number, number, string][] = [[0, pa ?? 100, 'linear-gradient(180deg, #A8F5C4 0%, #5BE08F 45%, #34C26F 100%)'], ...(pa !== null && pl !== null && pf !== null ? [[pa, pl, STATUS_COLORS.atencao], [pl, pf, STATUS_COLORS.alerta], [pf, 100, STATUS_COLORS.inundacao]] as [number, number, string][] : [])];
                  return <div className="absolute inset-0 overflow-hidden rounded-full">{bands.map(([x0, x1, c], i) => <span key={i} className="absolute inset-y-0" style={{ left: `${x0}%`, width: `${Math.max(0, x1 - x0)}%`, background: c, boxShadow: i === 0 ? 'inset 0 1px 0 rgba(255,255,255,.55)' : 'inset 0 1px 0 rgba(255,255,255,.35)' }} />)}</div>;
                })()}
                {[[att, STATUS_COLORS.atencao], [alr, STATUS_COLORS.alerta], [fl, STATUS_COLORS.inundacao]].map(([v, c], i) => { const x = pos(v as number); return x === null ? null : <span key={i} className="absolute -inset-y-[2px] w-[2px] -translate-x-1/2" style={{ left: `${x}%`, background: c as string }} />; })}
                {pos(lvl) !== null && <span aria-hidden className="absolute -inset-y-[4px] w-[4px] -translate-x-1/2 rounded-full bg-white" style={{ left: `${pos(lvl)}%`, boxShadow: '0 0 0 1.5px rgba(0,0,0,.45), 0 0 8px 2px rgba(255,255,255,.7)' }} />}
              </div>
            </div>
          )}
        </div>
        {/* Legenda no rodapé do card: as cotas da régua, cada uma na sua cor */}
        {typeof fl === 'number' && (
          <div className={`absolute bottom-1 right-5 flex flex-wrap items-center justify-end gap-x-4 gap-y-0.5 sm:right-6 ${tier === 'tight' ? 'text-[9.5px]' : 'text-[11px]'} font-bold`}>
            {([['Atenção', att, STATUS_COLORS.atencao], ['Alerta', alr, STATUS_COLORS.alerta], ['Inundação', fl, STATUS_COLORS.inundacao]] as const).map(([name, v, c]) => (
              <span key={name} className="inline-flex items-center gap-1.5 whitespace-nowrap"><span className="h-[10px] w-[3px]" style={{ background: c }} />{name} <span className="font-extrabold">{typeof v === 'number' ? `${fmt(v, 1)} m` : 'N/D'}</span></span>
            ))}
          </div>
        )}
      </section>

      {/* Indicadores em linhas: nome e número à esquerda, minigráfico à direita, cada um na sua cor */}
      <Panel accent={COLOR.level} size="4" className="flex min-h-0 flex-col" title="Indicadores do período" right={<Pill>{days === 1 ? 'Últimas 24 h' : `Últimos ${days} dias`}</Pill>}>
        {/* Só o comportamento do rio, com os números centralizados e grandes. Em altura pequena (notebook) some o que é enfeite: ondinhas e textos de apoio */}
        {(() => {
          const full = tier === 'full', tight = tier === 'tight';
          const hint = <T,>(h: T) => (tight ? undefined : h);
          const spark = (el: React.ReactNode) => (full ? el : undefined);
          const varH = tight ? '[&>div]:h-[56px]' : tier === 'medium' ? '[&>div]:h-[88px]' : '[&>div]:h-[124px]';
          const perH = tight ? '[&>div]:h-[56px]' : tier === 'medium' ? '[&>div]:h-[72px]' : '[&>div]:h-[84px]';
          const sz = { large: full, big: !full } as const;
          return (
            <div ref={tilesRef} className={`flex min-h-0 flex-1 flex-col ${tight ? 'gap-2' : 'gap-3'}`}>
              <div>
                <div className={`${tight ? 'mb-1' : 'mb-1.5'} text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--hm-muted)]`}>Variação do nível</div>
                <div className={`grid grid-cols-3 gap-1.5 ${varH}`}>
                  <Stat tile tiny={narrow} {...sz} dense={tight} centerText icon={trendIcon(k.c1?.delta)} label="1 hora" value={fmtSigned(k.c1?.delta)} unit="m" color={riseColor(k.c1?.delta, 1)} valueColor={riseColor(k.c1?.delta, 1)} hint={hint(k.c1 ? <FromTo from={k.c1.from} to={k.c1.to} color={riseColor(k.c1.delta, 1)} /> : undefined)}
                    aside={spark(<TileSpark data={sparks.h3} color={riseColor(k.c1?.delta, 1)} note="3 h" />)} />
                  <Stat tile tiny={narrow} {...sz} dense={tight} centerText icon={trendIcon(k.c3?.delta)} label="3 horas" value={fmtSigned(k.c3?.delta)} unit="m" color={riseColor(k.c3?.delta, 3)} valueColor={riseColor(k.c3?.delta, 3)} hint={hint(k.c3 ? <FromTo from={k.c3.from} to={k.c3.to} color={riseColor(k.c3.delta, 3)} /> : undefined)}
                    aside={spark(<TileSpark data={sparks.h3} color={riseColor(k.c3?.delta, 3)} note="3 h" />)} />
                  <Stat tile tiny={narrow} {...sz} dense={tight} centerText icon={trendIcon(k.c6?.delta)} label="6 horas" value={fmtSigned(k.c6?.delta)} unit="m" color={riseColor(k.c6?.delta, 6)} valueColor={riseColor(k.c6?.delta, 6)} hint={hint(k.c6 ? <FromTo from={k.c6.from} to={k.c6.to} color={riseColor(k.c6.delta, 6)} /> : undefined)}
                    aside={spark(<TileSpark data={sparks.h6} color={riseColor(k.c6?.delta, 6)} note="6 h" />)} />
                  <Stat tile tiny={narrow} {...sz} dense={tight} centerText icon={trendIcon(k.c12?.delta)} label="12 horas" value={fmtSigned(k.c12?.delta)} unit="m" color={riseColor(k.c12?.delta, 12)} valueColor={riseColor(k.c12?.delta, 12)} hint={hint(k.c12 ? <FromTo from={k.c12.from} to={k.c12.to} color={riseColor(k.c12.delta, 12)} /> : undefined)}
                    aside={spark(<TileSpark data={sparks.h12} color={riseColor(k.c12?.delta, 12)} note="12 h" />)} />
                  <Stat tile tiny={narrow} {...sz} dense={tight} centerText icon={trendIcon(k.c24?.delta)} label="24 horas" value={fmtSigned(k.c24?.delta)} unit="m" color={riseColor(k.c24?.delta, 24)} valueColor={riseColor(k.c24?.delta, 24)} hint={hint(k.c24 ? <FromTo from={k.c24.from} to={k.c24.to} color={riseColor(k.c24.delta, 24)} /> : undefined)}
                    aside={spark(<TileSpark data={sparks.h24} color={riseColor(k.c24?.delta, 24)} note="24 h" />)} />
                  <Stat tile tiny={narrow} {...sz} dense={tight} centerText icon={<ArrowUpRight size={12} />} label="Maior subida" value={k.maxRise ? fmtSigned(k.maxRise.delta) : 'N/D'} unit={k.maxRise ? 'm' : undefined} color={riseColor(k.maxRise?.delta, 1)} valueColor={riseColor(k.maxRise?.delta, 1)} hint={hint(k.maxRise ? `em 1 h · ${fmtDateTime(k.maxRise.t)}` : 'sem subida no período')} />
                </div>
              </div>
              <div>
                <div className={`${tight ? 'mb-1' : 'mb-1.5'} text-[10px] font-extrabold uppercase tracking-[0.1em] text-[var(--hm-muted)]`}>No período</div>
                <div className={`grid grid-cols-3 gap-1.5 ${perH}`}>
                  <Stat tile tiny={narrow} big dense={tight} centerText icon={<Mountain size={12} />} label={`Pico ${days === 1 ? '24 h' : days + ' dias'}`} value={fmt(k.peak?.level)} unit="m" color={levelColor(k.peak?.level, th)} valueColor={levelColor(k.peak?.level, th)} hint={hint(k.peak ? fmtDateTime(k.peak.t) : undefined)} />
                  <Stat tile tiny={narrow} big dense={tight} centerText icon={<ArrowDownRight size={12} />} label="Mínimo" value={fmt(minPt?.level)} unit="m" color={levelColor(minPt?.level, th)} valueColor={levelColor(minPt?.level, th)} hint={hint(minPt ? fmtDateTime(minPt.t) : undefined)} />
                  {!full
                    ? <Stat tile tiny={narrow} big dense centerText icon={<Gauge size={12} />} label={toAtt !== null && toAtt < 0 ? 'Acima da atenção' : 'Até a atenção'} value={toAtt === null ? 'N/D' : fmt(Math.abs(toAtt), 2)} unit={toAtt === null ? undefined : 'm'} color={toAttColor} valueColor={toAttColor} />
                    : <Stat tile tiny={narrow} big centerText icon={<Activity size={12} />} label="Amplitude" value={fmt(amp)} unit="m" color={riseColor(amp, 24)} valueColor={riseColor(amp, 24)} hint="pico − mínimo" />}
                </div>
                {full && (
                  <div className={`mt-1.5 grid grid-cols-2 gap-1.5 ${perH}`}>
                    <Stat tile tiny={narrow} big centerText icon={<Gauge size={12} />} label={toAtt !== null && toAtt < 0 ? 'Acima da atenção' : 'Falta p/ a atenção'} value={toAtt === null ? 'N/D' : fmt(Math.abs(toAtt), 2)} unit={toAtt === null ? undefined : 'm'} color={toAttColor} valueColor={toAttColor} hint={typeof city?.attention_level === 'number' ? `cota ${fmt(city.attention_level, 1)} m` : undefined} />
                    <Stat tile tiny={narrow} big centerText icon={<Clock3 size={12} />} label="Pico há" value={agoTxt(peakAgoH)} color={levelColor(k.peak?.level, th)} valueColor={levelColor(k.peak?.level, th)} hint={k.peak ? `às ${fmtDateTime(k.peak.t).slice(-5)}` : undefined} />
                  </div>
                )}
              </div>
              {/* Leituras do período: cartão esticado, com efeito de dados sendo gravados */}
              <RecordingCard count={levels.length} since={fmtDateTime(levels[0].t)} lastT={k.last?.t ?? null} everyMin={collectEvery(levels.map((l) => l.t))} perHour={sparks.perHour} compact={!full} />
            </div>
          );
        })()}
      </Panel>

      <Panel accent={COLOR.level} size="8" className="flex min-h-0 flex-col" kicker="Nível do rio" title="e chuva por hora" subtitle={<span className="[@media(max-height:860px)]:hidden">Régua azul (esquerda): nível do rio. Régua verde (direita): chuva de cada hora. Faixas: atenção, alerta e inundação, quando estão perto.</span>}
        right={<span className="hidden xl:inline-block">{ctx.periodControl}</span>}>
        {notice}
        <div ref={chartRef} className="ca-glow h-[clamp(300px,45vh,520px)] min-h-0 xl:h-auto xl:flex-1">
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

/** De quanto em quanto tempo a coleta acontece: o intervalo mais comum entre as últimas leituras (em minutos, arredondado) */
function collectEvery(ts: number[]): number | null {
  const t = ts.slice(-60);
  const gaps: number[] = [];
  for (let i = 1; i < t.length; i++) { const g = (t[i] - t[i - 1]) / 60000; if (g > 0 && g <= 180) gaps.push(g); }
  if (gaps.length < 3) return null;
  gaps.sort((a, b) => a - b);
  return Math.max(1, Math.round(gaps[Math.floor(gaps.length / 2)]));
}

/** Última coleta: data e hora da última leitura guardada, há quanto tempo foi e de quanto em quanto tempo o site coleta (com o efeito de gravação) */
function RecordingCard({ count, since, lastT, everyMin, perHour, compact }: { count: number; since: string; lastT: number | null; everyMin: number | null; perHour: number[]; compact: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const ago = lastT === null ? null : Math.max(0, Math.round((now - lastT) / 60000));
  const agoTxt = ago === null ? 'N/D' : ago < 1 ? 'agora' : ago < 60 ? `há ${ago} min` : `há ${Math.round(ago / 60)} h`;
  const lastTxt = lastT === null ? 'N/D' : new Date(lastT).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');
  const max = Math.max(1, ...perHour);
  return (
    <div className={`relative mt-auto flex shrink-0 items-center gap-3 overflow-hidden rounded-[10px] border ${compact ? 'px-3 py-1.5' : 'px-3.5 py-2.5'}`}
      style={{ borderColor: 'color-mix(in srgb, var(--c-rain) 45%, var(--hm-line))', background: 'color-mix(in srgb, var(--c-rain) 8%, var(--hm-a))' }}
      title={`${count} leituras guardadas neste período, desde ${since}. As barras mostram quantas leituras chegaram em cada hora; a última é a hora atual.`}>
      <span aria-hidden className="relative flex h-3 w-3 shrink-0">
        <span className="ca-rec-ring absolute inline-flex h-full w-full rounded-full" style={{ background: 'var(--c-rain)' }} />
        <span className="relative inline-flex h-3 w-3 rounded-full" style={{ background: 'var(--c-rain)' }} />
      </span>
      <div className="min-w-0 leading-tight">
        <div className="text-[9px] font-extrabold uppercase tracking-[0.1em]" style={{ color: 'var(--c-rain)' }}>Última coleta</div>
        <b className={`${compact ? 'text-[17px]' : 'text-[22px]'} block font-black tabular-nums leading-tight text-[var(--hm-text)]`}>{lastTxt}</b>
        <div className="text-[10px] text-[var(--hm-muted)]"><strong className="text-[var(--hm-soft)]">{agoTxt}</strong>{everyMin ? ` · coleta a cada ${everyMin} min` : ''}</div>
      </div>
      {perHour.length > 1 && (
        <div aria-hidden className={`relative ml-auto ${compact ? 'h-7' : 'h-10'} w-[44%] min-w-[84px] max-w-[260px]`}>
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {perHour.map((v, i) => (
              <div key={i} className={`flex-1 rounded-t-[2px] ${i === perHour.length - 1 ? 'ca-rec-last' : ''}`} style={{ height: `${Math.max(8, (v / max) * 100)}%`, background: 'var(--c-rain)', opacity: i === perHour.length - 1 ? 1 : 0.55 + 0.4 * (i / perHour.length) }} />
            ))}
          </div>
          <span className="ca-rec-scan absolute bottom-0 top-0 w-[2px] rounded-full" style={{ background: 'var(--c-rain)', boxShadow: '0 0 8px 2px var(--c-rain)' }} />
        </div>
      )}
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
    <div className="ca-tile relative flex min-w-0 flex-col border-l-[3px] py-2.5 pl-3 pr-3 lg:py-1.5" style={{ borderLeftColor: raining ? COLOR.level : COLOR.soil, background: '#FFFFFF', boxShadow: `0 0 0 1px color-mix(in srgb, ${raining ? COLOR.level : COLOR.soil} 55%, transparent)`, borderTopColor: '#D3DBE5', borderRightColor: '#D3DBE5', borderBottomColor: '#D3DBE5', ['--hm-text' as string]: '#0B2545', ['--hm-muted' as string]: '#5A6B80', ['--hm-soft' as string]: '#27405F' }}>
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
  // Onda de cheia também compacta em altura pequena (notebook): tem de caber numa tela só, sem rolagem
  const compact = part === 'onda' ? fillH < 700 : fillH < 780;
  // Altura ainda menor (janela baixa + menu fixo embaixo): mais um passo de compactação
  const tight = part === 'onda' ? fillH < 560 : fillH < 500;
  const slim = fillH < 640; // notebook: Resumo da projeção com o mesmo desenho, só mais enxuto embaixo para o mapa não ficar minúsculo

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
    const falls = stationCards.filter((c) => c.delta !== null && (c.delta as number) < -0.05).sort((a, b) => (a.delta as number) - (b.delta as number));
    return { top: rises[0] ?? null, fall: falls[0] ?? null, falling: falls.length, rising: kpi.rising.length, n: kpi.n, first: kpi.first };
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
                <Stat tinted tile center iconCentered dense={compact} compactAside icon={<MapPin size={12} />} label={`A caminho de ${destLabel}`} value={String(kpi.n)} color={kpi.rising.length ? 'var(--ops-amber)' : 'var(--ops-green)'} hint={<span className="text-[9px] font-normal uppercase tracking-[0.04em]">estações</span>} />
              )}
              <Stat tinted tile center iconCentered dense={compact} compactAside icon={<Clock3 size={12} />} label={kmMode ? 'Mais próximo' : 'Primeira água'} value={lagShort(kpi.first)} color={kpi.rising.length ? 'var(--ops-amber)' : 'var(--ops-green)'} hint={<span className="text-[9px] font-normal uppercase tracking-[0.04em]">{kpi.firstSame.join(', ')}</span>} />
              <Stat tinted tile center iconCentered dense={compact} compactAside icon={<TrendingUp size={12} />} label="Subindo" small value={`${kpi.rising.length} de ${kpi.n}`} color={kpi.rising.length ? 'var(--ops-amber)' : 'var(--ops-green)'}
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
              <article className={`flex min-w-0 flex-col justify-between gap-2 rounded-[12px] border px-3 ${slim ? 'py-2' : 'py-3'} text-white ${kmMode ? 'lg:sticky lg:top-2 lg:self-start' : ''}`} style={{ background: 'var(--ops-summary)', borderColor: 'color-mix(in srgb, var(--ops-cyan) 45%, transparent)' }}>
                <div className="flex items-center gap-2 text-[14px] font-extrabold"><Activity size={16} aria-hidden />Resumo da projeção</div>
                <div className={`relative flex-1 ${kmMode ? 'min-h-[230px]' : slim ? 'min-h-[170px]' : 'min-h-[96px]'}`}><RiverMapAuto guaiba={kmMode ? (gData ?? null) : undefined} dest={{ label: destLabel, lat: bySlug.get(dest)?.latitude ?? null, lon: bySlug.get(dest)?.longitude ?? null }} items={stationCards.map((c) => ({ slug: c.slug, label: c.label, tr: trendOf(c), lag: lagShort(c), lat: bySlug.get(c.slug)?.latitude ?? null, lon: bySlug.get(c.slug)?.longitude ?? null, river: c.river, km: kmMode ? c.min : undefined }))} /></div>
                <div className={`flex flex-col ${slim ? 'gap-1.5 pt-2' : 'gap-2.5 pt-3'} border-t border-white/15`}>
                  <div className="flex items-center gap-3">
                    <span aria-hidden className={`flex ${slim ? 'h-8 w-8' : 'h-11 w-11'} shrink-0 items-center justify-center rounded-full border ${summary.top ? 'border-[#F59E0B]/60 bg-[#F59E0B]/20 text-[#FBBF24]' : 'border-[#4ADE80]/50 bg-[#4ADE80]/15 text-[#4ADE80]'}`}>
                      {summary.top ? <TrendingUp size={22} /> : <CheckCircle2 size={22} />}
                    </span>
                    <div className="min-w-0 text-left">
                      <div className={`${slim ? 'text-[19px]' : 'text-[24px]'} font-black leading-none tabular-nums`}>{summary.top ? `${fmtSigned(summary.top.delta, 2).replace('-', '−')} m` : 'Estável'}</div>
                      <div className={`mt-1 ${slim ? 'text-[10px] truncate' : 'text-[11.5px]'} leading-tight text-white/80`}>{summary.top ? `maior subida em 6 h · ${summary.top.label}` : (slim ? 'rio acima sem subida' : `rio acima sem subida: ${destLabel} não deve receber água nova`)}</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    <div className={`rounded-lg border border-white/15 bg-white/10 px-1 ${slim ? 'py-1' : 'py-1.5'}`}>
                      <div className={`${slim ? "text-[14px]" : "text-[17px]"} font-black leading-none tabular-nums ${summary.rising > 0 ? 'text-[#FBBF24]' : ''}`}>{summary.rising}<span className="text-[11px] font-bold text-white/60">/{summary.n}</span></div>
                      <div className={`${slim ? "mt-0.5 text-[8px]" : "mt-1 text-[9.5px]"} font-bold uppercase tracking-[0.05em] text-white/65`}>subindo</div>
                    </div>
                    <div className={`rounded-lg border border-white/15 bg-white/10 px-1 ${slim ? 'py-1' : 'py-1.5'}`}>
                      <div className={`${slim ? "text-[15px]" : "text-[17px]"} font-black leading-none tabular-nums text-[#4ADE80]`}>{summary.falling}<span className="text-[11px] font-bold text-white/60">/{summary.n}</span></div>
                      <div className={`${slim ? "mt-0.5 text-[8px]" : "mt-1 text-[9.5px]"} font-bold uppercase tracking-[0.05em] text-white/65`}>descendo</div>
                    </div>
                    <div className={`rounded-lg border border-white/15 bg-white/10 px-1 ${slim ? 'py-1' : 'py-1.5'}`}>
                      <div className={`${slim ? "text-[15px]" : "text-[17px]"} font-black leading-none tabular-nums`}>{lagLong(summary.first)}</div>
                      <div className={`${slim ? "mt-0.5 text-[8px]" : "mt-1 text-[9.5px]"} font-bold uppercase tracking-[0.05em] text-white/65`}>{kmMode ? 'mais próximo' : 'primeira água'}</div>
                    </div>
                  </div>
                  {summary.rising > 0
                    ? <div className="flex items-start gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-1.5 text-[10.5px] leading-tight text-white/95"><Info size={12} aria-hidden className="mt-px shrink-0 text-[#FBBF24]" /><span>{summary.rising} de {summary.n} pontos a montante estão subindo: {destLabel} pode subir.</span></div>
                    : !slim && summary.fall && <div className="flex items-start gap-1.5 rounded-md border border-white/15 bg-white/10 px-2 py-1.5 text-[10.5px] leading-tight text-white/90"><TrendingDown size={12} aria-hidden className="mt-px shrink-0 text-[#4ADE80]" /><span>Maior descida em 6 h: <strong>{fmtSigned(summary.fall.delta, 2).replace('-', '−')} m</strong> · {summary.fall.label}</span></div>}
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
