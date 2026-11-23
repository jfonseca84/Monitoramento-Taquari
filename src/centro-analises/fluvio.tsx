import React, { useMemo, useState } from 'react';
import { Activity, ArrowDownRight, ArrowUpRight, CalendarClock, Clock3, Database, History, MapPin, Minus, Mountain, Route, Timer, TrendingUp } from 'lucide-react';
import { STATUS_COLORS, STATUS_INK } from '../components/homeTheme';
import type { LevelStatus } from '../types';
import { discharge, projectToLajeado } from '../data/estimativaSGB';
import { SimuladorCheia } from './simulador';
import { ProjecaoNivel } from './projecao-nivel';
import { PROPAGATION_STATIONS, STATION_RIVER, lagsToDestination, upstreamOf } from '../data/propagacaoSGB';
import { WeatherBundle, fetchWeatherBundle } from '../lib/supabase';
import { conditionFor, fmtTemp } from '../components/CityWeatherForecast';
import { DAM_CODES, StationData, fetchStation } from './api';
import { CompareChart, LevelRainChart, STATION_COLORS, Spark } from './charts';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, changeOver, estimateLag, fmt, fmtDateTime, fmtSigned, levelAt, peakOf, toHourly } from './stats';
import { COLOR, Empty, Legend, MiniBars, Notice, Panel, Pill, RingGauge, Stat, Strip, useBoxHeight, useFillHeight } from './ui';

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
    return <div ref={fillRef} className="ca-stack lg:min-h-[var(--fh)]" style={{ ['--fh' as string]: `${fillH}px` }}><WavePanel ctx={ctx} part={section} fillH={fillH} /></div>;
  }

  if (station === undefined) return <Empty height={260}>Carregando dados guardados…</Empty>;
  if (station === null || levels.length < 2) return <Empty height={260}>Sem leituras de nível guardadas desta estação no período.</Empty>;

  const notice = !station.full && <Strip><Notice tone="warn">Rotas novas ainda não publicadas: chuva e vazão aparecem só das últimas 30 a 48 h. O banco guarda mais.</Notice></Strip>;

  return (
    <div ref={fillRef} className="ca-stack lg:h-[var(--fh)] lg:[grid-template-rows:auto_minmax(0,1fr)]" style={{ minHeight: 0, ['--fh' as string]: `${fillH}px` }}>
      {notice}

      {/* Nível agora (esquerda) e indicadores do período (direita) */}
      <Panel size="4" accent={STATUS_COLORS[status]} className="flex flex-col" kicker="Nível agora" title={city?.name}>
        {(() => {
          const att = city?.attention_level, alr = city?.alert_level, fl = city?.flood_level;
          const lvl = k.last?.level ?? null;
          const miss = typeof fl === 'number' && lvl !== null ? fl - lvl : null;
          return (
            <div className="flex flex-1 flex-col justify-between gap-2">
              <div className="flex items-center justify-center gap-3 sm:gap-4">
                <RingGauge level={lvl} attention={att} alert={alr} flood={fl}>
                  <span className="flex items-start leading-[0.85] text-[var(--hm-text)]">
                    <span className="text-[36px] font-black tracking-[-0.05em] tabular-nums 2xl:text-[44px]">{fmt(lvl)}</span>
                    <span className="ml-0.5 mt-0.5 text-[14px] font-extrabold">m</span>
                  </span>
                  <span className="mt-1.5 text-[11px] font-semibold tabular-nums text-[var(--hm-muted)]">{k.last ? fmtDateTime(k.last.t) : 'N/D'}</span>
                </RingGauge>
                {/* Situação em cima e tendência embaixo, em tamanho maior */}
                <div className="flex w-[136px] shrink-0 flex-col gap-2 self-center 2xl:w-[156px]">
                  <div className="rounded-md px-3 py-2.5 text-center uppercase" style={{ backgroundColor: STATUS_COLORS[status], color: STATUS_INK[status] }}>
                    <div className="text-[9px] font-bold tracking-[0.1em] opacity-80">Situação</div>
                    <div className="text-[17px] font-black leading-tight tracking-[0.02em]">{STATUS_LABEL[status]}</div>
                  </div>
                  <div className="rounded-md bg-[var(--hm-chip)] px-3 py-2.5 text-center uppercase">
                    <div className="text-[9px] font-bold tracking-[0.1em] text-[var(--hm-muted)]">Tendência 6 h</div>
                    <div className="flex items-center justify-center gap-1.5 text-[15px] font-black leading-tight tracking-[0.02em]" style={{ color: trendColor }}>{trendIcon(k.c6?.delta)} {k.c6 ? (k.c6.delta > 0.05 ? 'Subindo' : k.c6.delta < -0.05 ? 'Descendo' : 'Estável') : 'Sem dado'}</div>
                  </div>
                {miss !== null && (
                  <div className="text-[12px] leading-snug text-[var(--hm-text)]">
                    {miss < 0 ? <><span className="font-extrabold">{fmt(-miss, 2)} m acima</span> da cota de inundação</> : <><span className="font-extrabold">{fmt(miss, 2)} m</span> para a cota de inundação</>}
                    <span className="ml-1 text-[11px] text-[var(--hm-muted)]">· {Math.round(((lvl as number) / (fl as number)) * 100)}% da cota</span>
                  </div>
                )}
                </div>
              </div>
              <div>
                {/* Legendas embaixo, como estava */}
                <div className="mt-1.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-semibold text-[var(--hm-soft)] 2xl:gap-x-5 2xl:text-[12px]">
                  {([['Atenção', att, COLOR.attention], ['Alerta', alr, COLOR.alert], ['Inundação', fl, COLOR.flood]] as const).map(([name, v, c]) => (
                    <span key={name} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c }} />{name} {typeof v === 'number' ? `${fmt(v, 1)} m` : 'N/D'}</span>
                  ))}
                </div>
              </div>
            </div>
          );
        })()}
      </Panel>

      <Panel size="8" className="flex flex-col" title="Indicadores do período" right={<Pill>{days === 1 ? 'Últimas 24 h' : `Últimos ${days} dias`}</Pill>}>
        <div className="grid flex-1 auto-rows-fr grid-cols-2 gap-2 md:grid-cols-3">
          <Stat tile compactAside icon={<Clock3 size={12} />} label="Variação do rio em 1 hora" value={fmtSigned(k.c1?.delta)} unit="m" color={k.c1 && k.c1.delta > 0.02 ? COLOR.alert : COLOR.level} hint={k.c1 ? `de ${fmt(k.c1.from)} para ${fmt(k.c1.to)} m` : 'sem leitura de 1 h atrás'}
            aside={<TileSpark data={sparks.h3} color={k.c1 && k.c1.delta > 0.02 ? COLOR.alert : COLOR.level} note="3 h" />} />
          <Stat tile compactAside icon={<Timer size={12} />} label="Variação do rio em 6 horas" value={fmtSigned(k.c6?.delta)} unit="m" color={k.c6 && k.c6.delta > 0.05 ? COLOR.alert : COLOR.level} hint={k.c6 ? `de ${fmt(k.c6.from)} para ${fmt(k.c6.to)} m` : undefined}
            aside={<TileSpark data={sparks.h6} color={k.c6 && k.c6.delta > 0.05 ? COLOR.alert : COLOR.level} note="6 h" />} />
          <Stat tile compactAside icon={<History size={12} />} label="Variação do rio em 12 horas" value={fmtSigned(k.c12?.delta)} unit="m" color={COLOR.level} hint={k.c12 ? `de ${fmt(k.c12.from)} para ${fmt(k.c12.to)} m` : undefined}
            aside={<TileSpark data={sparks.h12} color={COLOR.level} note="12 h" />} />
          <Stat tile compactAside icon={<Mountain size={12} />} label={`Pico em ${days === 1 ? '24 h' : days + ' dias'}`} value={fmt(k.peak?.level)} unit="m" color={COLOR.alert} hint={k.peak ? fmtDateTime(k.peak.t) : undefined}
            aside={<TileSpark data={sparks.all} color={COLOR.alert} note={days === 1 ? '24 h' : `${days} d`} />} />
          <Stat tile compactAside icon={<Database size={12} />} label={`Leituras em ${days === 1 ? '24 horas' : days + ' dias'}`} value={String(levels.length)} color={COLOR.rain} hint={`desde ${fmtDateTime(levels[0].t)}`}
            aside={<div className="absolute inset-0" title={`Leituras por hora · últimas ${sparks.perHour.length} h`}><MiniBars values={sparks.perHour} color={COLOR.rain} /></div>} />
          <WeatherNowTile cityId={city?.id ?? null} cityName={city?.name ?? ''} />
        </div>
      </Panel>

      {/* Mesmo quadro: o gráfico ocupa o que sobra da tela abaixo dos dois painéis */}
      <Panel accent={COLOR.level} className="flex min-h-0 flex-col" kicker="Nível do rio" title="e chuva por hora" subtitle={<span className="[@media(max-height:860px)]:hidden">Régua azul (esquerda): nível do rio. Régua verde (direita): chuva de cada hora. Faixas: atenção, alerta e inundação, quando estão perto.</span>}
        right={<Legend items={[{ label: 'Nível', color: COLOR.level }, { label: 'Chuva', color: COLOR.rain, box: true }, { label: 'Atenção', color: COLOR.attention, dashed: true }, { label: 'Alerta', color: COLOR.alert, dashed: true }, { label: 'Inundação', color: COLOR.flood, dashed: true }]} />}>
        <div ref={chartRef} className="ca-glow min-h-[230px] flex-1 lg:min-h-0">
          <LevelRainChart rows={rows} th={th} height={Math.max(120, chartH)} />
        </div>
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tempo agora: mesma fonte e mesma regra de ícone do card de clima da   */
/* página inicial (leitura mais recente + previsão da hora mais próxima) */
/* ------------------------------------------------------------------ */
/** Minigráfico de nível dentro de um bloco, com a janela escrita embaixo */
function TileSpark({ data, color, note }: { data: { t: number; v: number | null }[]; color: string; note: string }) {
  return (
    <div className="absolute inset-0" title={`Nível medido · ${note}`}>
      <Spark data={data} color={color} height="100%" />
    </div>
  );
}

const WEATHER_STALE_MIN = 45; // igual à página inicial: 3 coletas seguidas sem atualizar

function WeatherNowTile({ cityId, cityName }: { cityId: string | null; cityName: string }) {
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
            <Icon className="h-9 w-9 shrink-0 lg:h-8 lg:w-8" strokeWidth={1.4} style={{ color: raining ? COLOR.rain : 'var(--hm-muted)' }} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]">Tempo agora</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-[30px] font-extrabold leading-none tracking-[-0.03em] tabular-nums text-[var(--hm-text)] lg:text-[24px] 2xl:text-[28px]">{fmtTemp(temp)}</span>
                {typeof reading?.apparent_temperature === 'number' && <span className="truncate text-[11px] text-[var(--hm-muted)] lg:hidden">sens. {fmtTemp(reading.apparent_temperature)}</span>}
              </div>
            </div>
          </div>
          <div className="mt-1 truncate text-[11px] font-semibold" style={{ color: stale ? 'var(--hm-warn)' : raining ? COLOR.rain : 'var(--hm-soft)' }}>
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

/** Linha de detalhe dos cartões: ícone + rótulo à esquerda, valor à direita, observação pequena embaixo */
function DetailRow({ icon, label, value, note, title }: { key?: React.Key; icon: React.ReactNode; label: string; value: React.ReactNode; note?: string; title?: string }) {
  return (
    <div className="py-1" title={title}>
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
        return {
          ...base, label: `Usina ${DAM_CODES.find((d) => d.code === code)?.name ?? code}`, kind: 'dam' as const,
          value: last?.outflow ?? null, unit: 'm³/s', digits: 0, delta: last && before ? (last.outflow as number) - (before.outflow as number) : null, lastAt: last?.t ?? null,
          spark: pts.slice(-48).map((p) => ({ t: p.t, v: p.outflow })), measured: null as ReturnType<typeof estimateLag>, threshold: 50,
        };
      }
      const lv = series[u.slug]?.levels ?? [];
      const last = lv[lv.length - 1];
      return {
        ...base, label: PROPAGATION_STATIONS.find((s) => s.slug === u.slug)?.label ?? bySlug.get(u.slug)?.name ?? u.slug, kind: 'station' as const,
        value: last?.level ?? null, unit: 'm', digits: 2, delta: changeOver(lv, 6)?.delta ?? null, lastAt: last?.t ?? null,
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
    return (
      <Panel kicker="Ondas" title="lado a lado" subtitle={`Quanto o nível de cada ponto variou desde o início da janela, na mesma escala. A onda aparece primeiro nos pontos de montante e chega depois em ${destLabel}.`}
        right={compare ? <Legend items={compare.list.map((s) => ({ label: s.label, color: STATION_COLORS[s.slug] }))} /> : undefined}>
        {series === undefined ? <Empty>Calculando com os dados guardados…</Empty>
          : !compare ? <Empty>Poucas leituras guardadas nos pontos rio acima para comparar as ondas.</Empty>
          : <CompareChart rows={compare.grid} series={compare.list} height={Math.max(300, fillH - 130)} />}
      </Panel>
    );
  }

  return (
    <>
      <Panel accent={COLOR.level} className="flex min-h-0 flex-col" kicker="Projeção da onda para" title={destLabel}
        subtitle={<span className="[@media(max-height:860px)]:hidden">Toda a água medida rio acima que ainda vai passar por {destLabel}, em ordem de chegada. Tempos de viagem do SGB/CPRM; quando há dados suficientes, também o atraso que aparece nos <strong>nossos</strong> registros.</span>}
        right={<div className="flex items-center gap-2">{SHOW_ESTIMATE && dest === 'lajeado' && <button type="button" onClick={() => setSimOpen(true)} className="rounded-md px-3 py-1 text-[11.5px] font-extrabold text-white shadow" style={{ background: 'linear-gradient(160deg, var(--c-level), color-mix(in srgb, var(--c-level) 70%, #000))' }}>Simular cheia</button>}<Pill>Tempos: SGB/CPRM, Tabela 5.9</Pill></div>}>
        {series === undefined && <Empty>Calculando com os dados guardados…</Empty>}
        {series && cards.length === 0 && <Empty>Esta estação não tem pontos a montante cadastrados.</Empty>}
        {series && kpi && (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Resumo: números grandes, lidos em segundos */}
            <div className="mb-2.5 grid grid-cols-2 gap-2 lg:grid-cols-4">
              {est ? (
                <Stat tile compactAside icon={<Route size={12} />} label={est.ok ? `Lajeado em cerca de ${est.hours} h` : 'Lajeado nas próximas horas'}
                  value={est.ok && est.estrelaLevel !== null ? `${fmt(est.estrelaLevel)} m` : 'sem estimativa'} color={COLOR.level}
                  hint={est.ok ? 'equações do SGB · erro típico ± 1,6 m' : 'vale só com Lajeado > 13,60 m'} />
              ) : (
                <Stat tile compactAside icon={<MapPin size={12} />} label="Pontos rio acima" value={String(kpi.n)} color={COLOR.level} hint={`estações e usina a caminho de ${destLabel}`} />
              )}
              <Stat tile compactAside icon={<Clock3 size={12} />} label="Primeira água" value={lagShort(kpi.first)} color={COLOR.level} hint={kpi.firstSame.join(', ')} />
              <Stat tile compactAside icon={<TrendingUp size={12} />} label="Subindo (6 h)" value={`${kpi.rising.length} de ${kpi.n}`} color={kpi.rising.length ? STATUS_COLORS.alerta : STATUS_COLORS.normal}
                hint={kpi.rising.length ? kpi.rising.map((c) => c.label).join(', ') : 'nenhum ponto subindo'} />
              {est ? (
                <Stat tile compactAside icon={<TrendingUp size={12} />} label="Variação esperada em Lajeado"
                  value={est.ok && est.estrelaLevel !== null && est.hL !== null ? `${est.estrelaLevel - est.hL >= 0 ? '+' : '−'}${fmt(Math.abs(est.estrelaLevel - est.hL))} m` : 'N/D'}
                  color={est.ok && est.estrelaLevel !== null && est.hL !== null && est.estrelaLevel - est.hL >= 0 ? STATUS_COLORS.alerta : STATUS_COLORS.normal}
                  hint={est.ok ? `de ${fmt(est.hL)} m agora` : 'teste em "Simular cheia"'} />
              ) : (
                <Stat tile compactAside icon={<Route size={12} />} label="Mais distante" value={lagShort(kpi.far)} color={COLOR.muted} hint={kpi.far.label} />
              )}
            </div>

            <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:auto-rows-fr lg:grid-cols-4">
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
                  <article key={c.slug} className="ca-card flex min-w-0 flex-col border-l-[3px] p-2.5 px-3"
                    style={{ borderLeftColor: tone, borderColor: `color-mix(in srgb, ${hue} 22%, var(--hm-line))`, background: `linear-gradient(155deg, color-mix(in srgb, ${hue} 6%, var(--hm-b)) 0%, var(--hm-b) 70%)` }}>
                    {/* Nome e tempo de chegada */}
                    <header className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="flex items-center gap-1.5 truncate text-[14px] font-extrabold leading-tight text-[var(--hm-text)]"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: hue, boxShadow: `0 0 8px ${hue}` }} /><span className="truncate">{c.label}</span></h3>
                        <div className="mt-0.5 truncate text-[10.5px] text-[var(--hm-muted)]" title={sub}>{sub}</div>
                      </div>
                      <div className="shrink-0 rounded-md px-2 py-1 text-center text-white" title={`Tempo de viagem: ${lagLong(c)}. ${travelNote}`}
                        style={{ background: `linear-gradient(160deg, ${hue}, color-mix(in srgb, ${hue} 70%, #000))`, boxShadow: `0 4px 12px -6px ${hue}` }}>
                        <div className="text-[8.5px] font-bold uppercase tracking-[0.08em] opacity-85">Chega em</div>
                        <div className="text-[15px] font-black leading-tight tabular-nums">{lagShort(c)}</div>
                      </div>
                    </header>

                    {/* Variação em 6 h como informação principal; o nível atual fica de apoio */}
                    <div className="mt-1.5 flex items-end justify-between gap-2">
                      <div className="min-w-0" style={{ color: tone }}>
                        <div className="flex items-baseline gap-1">
                          <span className="self-center">{tr === 'up' ? <ArrowUpRight size={20} strokeWidth={2.6} /> : tr === 'down' ? <ArrowDownRight size={20} strokeWidth={2.6} /> : <Minus size={20} strokeWidth={2.6} />}</span>
                          <span className="text-[26px] font-black leading-none tracking-[-0.03em] tabular-nums">{c.delta === null ? 'N/D' : fmtSigned(c.delta, c.digits).replace('-', '−')}</span>
                          {c.delta !== null && <span className="text-[12px] font-bold">{c.unit}</span>}
                        </div>
                        <div className="mt-0.5 whitespace-nowrap text-[10px] font-bold text-[var(--hm-muted)]">{c.delta === null ? 'sem leitura de 6 h' : tr === 'flat' ? 'estável nas últimas 6 h' : 'variação nas últimas 6 h'}</div>
                      </div>
                      <div className="shrink-0 text-right leading-tight">
                        <div className="text-[8.5px] font-bold uppercase tracking-[0.08em] text-[var(--hm-muted)]">Nível agora</div>
                        <div className="text-[13px] font-extrabold tabular-nums text-[var(--hm-text)]">{c.value === null ? 'N/D' : `${fmt(c.value, c.digits)} ${c.unit}`}</div>
                      </div>
                    </div>

                    <div className="relative mt-1 min-h-[26px] flex-1">
                      <div className="absolute inset-0"><Spark data={c.spark} color={hue} height="100%" /></div>
                      <span className="absolute right-0 top-0 text-[9.5px] font-semibold text-[var(--hm-muted)]">48 h</span>
                    </div>

                    {/* Detalhes, uma linha por informação */}
                    <dl className="mt-1.5 divide-y divide-[var(--hm-line-soft)] border-t border-[var(--hm-line-soft)] text-[11px]">
                      <DetailRow icon={<CalendarClock size={12} />} label="Chegada" title={`Chegada em ${destLabel}: tempo de viagem somado à hora da última leitura`}
                        value={arrival ?? <span className="font-semibold text-[var(--hm-muted)]">sem variação</span>} />
                      <DetailRow icon={<Activity size={12} />} label="Atraso nos dados"
                        value={c.kind === 'dam' ? <span className="font-semibold text-[var(--hm-muted)]">sem nível</span>
                          : c.measured ? `${c.measured.lagHours} h` : <span className="font-semibold text-[var(--hm-muted)]">insuficiente</span>}
                        title={c.measured ? `Atraso que aparece nos nossos registros. Correlação ${fmt(c.measured.correlation, 2)}` : 'Atraso nos nossos registros: ainda sem dados suficientes'} />
                    </dl>
                  </article>
                );
              })}
            </div>
          </div>
        )}
        <p className="mt-2 text-[10.5px] leading-snug text-[var(--hm-muted)]">Chegada = tempo de viagem somado à hora da última leitura: é uma referência, não uma previsão. Passe o mouse em "Chega em" para ver a base.</p>
      </Panel>
      {simOpen && <SimuladorCheia initial={{ usina: est?.qU ?? null, mucum: est?.hM ?? null, lajeado: est?.hL ?? null }} onClose={() => setSimOpen(false)} />}
    </>
  );
}
