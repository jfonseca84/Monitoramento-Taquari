import React, { useMemo } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { STATUS_COLORS, STATUS_INK } from '../components/homeTheme';
import type { LevelStatus } from '../types';
import { PROPAGATION_STATIONS, lagsToDestination } from '../data/propagacaoSGB';
import { DAM_CODES, FloodEvent, StationData, fetchFloodEvents, fetchStation } from './api';
import { CompareChart, LevelRainChart, STATION_COLORS, Spark } from './charts';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, changeOver, estimateLag, fmt, fmtDate, fmtDateTime, fmtSigned, levelAt, peakOf, toHourly } from './stats';
import { COLOR, Empty, LevelGauge, Legend, Notice, Panel, Pill, Stat, Strip } from './ui';

const STATUS_LABEL: Record<string, string> = { normal: 'Normal', atencao: 'Atenção', alerta: 'Alerta', inundacao: 'Inundação' };

export function FluvioView({ ctx }: { ctx: ViewCtx }) {
  const { city, station, days } = ctx;
  const levels = station?.levels ?? [];
  const weather = station?.weather ?? [];

  const k = useMemo(() => ({ last: levels[levels.length - 1], peak: peakOf(levels), c6: changeOver(levels, 6), c24: changeOver(levels, 24) }), [levels]);
  const rows = useMemo(() => (levels.length ? toHourly(levels, weather, levels[0].t, levels[levels.length - 1].t) : []), [levels, weather]);
  const status = (city?.status_level || 'normal') as LevelStatus;
  const th = { attention: city?.attention_level, alert: city?.alert_level, flood: city?.flood_level };
  const trendIcon = (d: number | undefined) => (d === undefined ? <Minus size={16} /> : d > 0.05 ? <ArrowUpRight size={16} /> : d < -0.05 ? <ArrowDownRight size={16} /> : <Minus size={16} />);

  if (station === undefined) return <Empty height={260}>Carregando dados guardados…</Empty>;
  if (station === null || levels.length < 2) return <Empty height={260}>Sem leituras de nível guardadas desta estação no período.</Empty>;

  return (
    <div className="ca-stack">
      {!station.full && <Strip><Notice tone="warn">Rotas novas ainda não publicadas: chuva e vazão aparecem só das últimas 30 a 48 h. O banco guarda mais.</Notice></Strip>}

      <Panel className="!pt-7">
        <div className="grid gap-8 lg:grid-cols-[minmax(240px,auto)_minmax(0,1fr)] lg:items-center">
          <div>
            <div className="text-lg font-light text-[var(--hm-soft)]">Nível agora {city ? <>em <strong className="font-extrabold text-[var(--hm-text)]">{city.name}</strong></> : null}</div>
            <div className="mt-2 flex items-start leading-[0.8]">
              <span className="text-[clamp(56px,9vw,104px)] font-black tracking-[-0.06em] tabular-nums">{fmt(k.last?.level)}</span>
              <span className="ml-2 mt-1.5 text-[clamp(22px,3vw,36px)] font-extrabold">m</span>
            </div>
            <div className="mt-4 flex w-full max-w-[400px] rounded-[4px]">
              <div className="flex flex-1 items-center gap-2.5 rounded-l-[4px] px-4 py-3 text-[13px] font-extrabold uppercase tracking-[0.03em]" style={{ backgroundColor: STATUS_COLORS[status], color: STATUS_INK[status] }}>
                {trendIcon(k.c6?.delta)} {STATUS_LABEL[status]}
              </div>
              <div className="flex-1 whitespace-nowrap rounded-r-[4px] bg-[var(--hm-chip)] px-4 py-3 text-[13px] font-extrabold uppercase tracking-[0.03em]">
                {k.c6 ? (k.c6.delta > 0.05 ? 'Subindo' : k.c6.delta < -0.05 ? 'Descendo' : 'Estável') : 'Sem dado'}
              </div>
            </div>
            <div className="mt-2 text-[13px] text-[var(--hm-muted)]">leitura de {k.last ? fmtDateTime(k.last.t) : 'N/D'}</div>
          </div>
          <LevelGauge level={k.last?.level ?? null} attention={city?.attention_level} alert={city?.alert_level} flood={city?.flood_level} />
        </div>
        <div className="mt-8 grid grid-cols-2 gap-x-5 gap-y-5 md:grid-cols-4">
          <Stat label="Variação em 6 h" value={fmtSigned(k.c6?.delta)} unit="m" color={k.c6 && k.c6.delta > 0.05 ? COLOR.alert : COLOR.level} />
          <Stat label="Variação em 24 h" value={fmtSigned(k.c24?.delta)} unit="m" color={COLOR.level} hint={k.c24 ? `de ${fmt(k.c24.from)} para ${fmt(k.c24.to)} m` : undefined} />
          <Stat label={`Pico em ${days === 1 ? '24 h' : days + ' dias'}`} value={fmt(k.peak?.level)} unit="m" color={COLOR.alert} hint={k.peak ? fmtDateTime(k.peak.t) : undefined} />
          <Stat label="Leituras guardadas" value={String(levels.length)} color={COLOR.rain} hint={`desde ${fmtDateTime(levels[0].t)}`} />
        </div>
      </Panel>

      <Panel kicker="Nível do rio" title="e chuva por hora" subtitle="A área azul é o nível medido. Abaixo, a chuva de cada hora. As faixas coloridas mostram atenção, alerta e inundação.">
        <Legend items={[{ label: 'Nível medido', color: COLOR.level }, { label: 'Chuva na hora', color: COLOR.rain, box: true }, { label: 'Atenção', color: COLOR.attention, dashed: true }, { label: 'Alerta', color: COLOR.alert, dashed: true }, { label: 'Inundação', color: COLOR.flood, dashed: true }]} />
        <LevelRainChart rows={rows} th={th} height={260} />
      </Panel>

      <WavePanel ctx={ctx} />
      <EventsPanel ctx={ctx} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Onda a caminho                                                      */
/* ------------------------------------------------------------------ */
function WavePanel({ ctx }: { ctx: ViewCtx }) {
  const { city, bySlug, days, dams } = ctx;
  const dest = city && lagsToDestination(city.slug).length ? city.slug : 'lajeado';
  const destLabel = PROPAGATION_STATIONS.find((s) => s.slug === dest)?.label ?? dest;
  const upstream = useMemo(() => lagsToDestination(dest), [dest]);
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
      if (u.slug.startsWith('dam:')) {
        const code = u.slug.slice(4);
        const pts = (dams?.byCode[code] ?? []).filter((p) => p.outflow !== null);
        const last = pts[pts.length - 1];
        const before = last ? pts.filter((p) => p.t <= last.t - 6 * HOUR).pop() : undefined;
        return {
          slug: u.slug, label: `Usina ${DAM_CODES.find((d) => d.code === code)?.name ?? code}`, lag: u.lagHours, kind: 'dam' as const,
          value: last?.outflow ?? null, unit: 'm³/s', digits: 0, delta: last && before ? (last.outflow as number) - (before.outflow as number) : null, lastAt: last?.t ?? null,
          spark: pts.slice(-48).map((p) => ({ t: p.t, v: p.outflow })), measured: null as ReturnType<typeof estimateLag>, threshold: 50,
        };
      }
      const lv = series[u.slug]?.levels ?? [];
      const last = lv[lv.length - 1];
      return {
        slug: u.slug, label: PROPAGATION_STATIONS.find((s) => s.slug === u.slug)?.label ?? u.slug, lag: u.lagHours, kind: 'station' as const,
        value: last?.level ?? null, unit: 'm', digits: 2, delta: changeOver(lv, 6)?.delta ?? null, lastAt: last?.t ?? null,
        spark: lv.filter((p) => p.t >= (last?.t ?? 0) - 48 * HOUR).map((p) => ({ t: p.t, v: p.level })), measured: estimateLag(lv, destLv), threshold: 0.1,
      };
    }).sort((a, b) => b.lag - a.lag);
  }, [series, upstream, dest, dams]);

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

  return (
    <>
      <Panel kicker="Onda a caminho de" title={destLabel} subtitle={<>O que subiu ou desceu rio acima e ainda deve chegar. Atraso de referência do SGB e, quando há dados suficientes, o atraso que aparece nos <strong>nossos</strong> registros.</>}>
        {series === undefined && <Empty>Calculando com os dados guardados…</Empty>}
        {series && cards.length === 0 && <Empty>Esta estação não tem pontos a montante cadastrados.</Empty>}
        {series && cards.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((c) => {
              const relevant = c.delta !== null && Math.abs(c.delta) >= c.threshold;
              const up = (c.delta ?? 0) > 0;
              const tone = relevant ? (up ? COLOR.alert : COLOR.level) : COLOR.muted;
              const when = c.lastAt !== null ? c.lastAt + c.lag * HOUR : null;
              return (
                <div key={c.slug} className="ca-card p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-extrabold text-[var(--hm-text)]">{c.label}</div>
                      <div className="text-[11px] text-[var(--hm-muted)]">chega em {c.lag} h (SGB)</div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[11.5px] font-extrabold tabular-nums" style={{ color: tone, background: `color-mix(in srgb, ${tone} 16%, transparent)` }}>
                      {c.delta === null ? 'N/D' : <>{up ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{fmtSigned(c.delta, c.digits)}</>}
                    </span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-1">
                    <span className="text-[26px] font-black tabular-nums text-[var(--hm-text)]">{c.value === null ? 'N/D' : fmt(c.value, c.digits)}</span>
                    <span className="text-[12px] font-bold text-[var(--hm-muted)]">{c.unit}</span>
                    <span className="ml-auto text-[10.5px] font-semibold text-[var(--hm-muted)]">48 h</span>
                  </div>
                  <Spark data={c.spark} color={STATION_COLORS[c.slug.replace('dam:', '')] ?? COLOR.level} />
                  <div className="mt-2 border-t border-[var(--hm-line-soft)] pt-2 text-[11.5px] leading-snug text-[var(--hm-soft)]">
                    {!relevant || when === null
                      ? <span className="text-[var(--hm-muted)]">sem variação relevante nas últimas 6 h</span>
                      : <>{up ? 'Subida' : 'Queda'} de <strong>{fmt(Math.abs(c.delta as number), c.digits)} {c.unit}</strong> deve aparecer em {destLabel} por volta de <strong>{fmtDateTime(when)}</strong></>}
                    <div className="mt-1 text-[var(--hm-muted)]">
                      {c.kind === 'dam' ? 'sem nível para comparar o atraso'
                        : c.measured ? <>atraso nos nossos dados: <strong className="text-[var(--hm-soft)]">{c.measured.lagHours} h</strong> (correlação {fmt(c.measured.correlation, 2)})</>
                        : 'atraso nos nossos dados: dados insuficientes'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <p className="mt-3 text-[11.5px] leading-snug text-[var(--hm-muted)]">O horário soma o atraso do SGB à hora da última leitura: é uma referência, não uma previsão. Em cheias grandes a onda anda mais rápido que nas pequenas.</p>
      </Panel>

      {compare && (
        <Panel kicker="Ondas" title="lado a lado" subtitle={`Quanto o nível de cada ponto variou desde o início da janela, na mesma escala. A onda aparece primeiro nos pontos de montante e chega depois em ${destLabel}.`}>
          <Legend items={compare.list.map((s) => ({ label: s.label, color: STATION_COLORS[s.slug] }))} />
          <CompareChart rows={compare.grid} series={compare.list} height={250} />
        </Panel>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Cheias registradas                                                  */
/* ------------------------------------------------------------------ */
function EventsPanel({ ctx }: { ctx: ViewCtx }) {
  const { city, coverage } = ctx;
  const events = useLoad<FloodEvent[]>(city ? () => fetchFloodEvents(city.id) : null, [city?.id]);
  const hasSeries = (e: FloodEvent) => (e.count ?? 0) > 1;
  const inventorySince = coverage?.find((c) => c.table === 'river_levels')?.firstAt ?? null;
  const eventsSince = events?.filter(hasSeries).map((e) => e.startAt).sort()[0] ?? null;

  return (
    <Panel kicker="Cheias" title="registradas" subtitle="As mais antigas vêm de levantamentos oficiais (só o pico). As marcadas com série horária vêm do que o site guarda, com início, fim e chuva do evento.">
      {events === undefined && <Empty>Carregando…</Empty>}
      {events === null && <Empty>Sem eventos (ou o servidor não respondeu).</Empty>}
      {events && (
        <>
          <div className="mb-3">
            <Notice>
              {inventorySince ? <>A série horária de níveis guardada começa em <strong>{fmtDate(inventorySince)}</strong>.</>
                : eventsSince ? <>A série horária mais antiga entre estes eventos é de <strong>{fmtDate(eventsSince)}</strong>.</>
                : <>Ainda não há evento com série horária guardada para esta estação.</>}
              {' '}Cheias só com o pico não permitem comparar a forma da onda com a de hoje.
            </Notice>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[12.5px]">
              <thead>
                <tr className="text-[10.5px] uppercase tracking-[0.08em] text-[var(--hm-muted)]">
                  <th className="px-2 py-2">Pico</th><th className="px-2 py-2 text-right">Nível</th><th className="px-2 py-2">Início</th><th className="px-2 py-2">Fim</th>
                  <th className="px-2 py-2 text-right">Duração</th><th className="px-2 py-2 text-right">Chuva</th><th className="px-2 py-2">Dados</th>
                </tr>
              </thead>
              <tbody>
                {events.slice().sort((a, b) => new Date(b.peakAt).getTime() - new Date(a.peakAt).getTime()).map((e) => {
                  const full = hasSeries(e);
                  return (
                    <tr key={e.peakAt + e.peakLevel} className="border-t border-[var(--hm-line-soft)]">
                      <td className="px-2 py-2.5 font-bold">{fmtDateTime(e.peakAt)}{e.ongoing && <span className="ml-1.5"><Pill color={STATUS_COLORS.alerta}>em curso</Pill></span>}</td>
                      <td className="px-2 py-2.5 text-right font-extrabold tabular-nums">{fmt(e.peakLevel)} m</td>
                      <td className="px-2 py-2.5 tabular-nums">{full ? fmtDateTime(e.startAt) : 'N/D'}</td>
                      <td className="px-2 py-2.5 tabular-nums">{full ? fmtDateTime(e.endAt) : 'N/D'}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{full && e.durationFormatted ? e.durationFormatted : 'N/D'}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{e.accumulatedRainMm != null ? `${fmt(e.accumulatedRainMm, 1)} mm` : 'N/D'}</td>
                      <td className="px-2 py-2.5"><Pill color={full ? STATUS_COLORS.normal : STATUS_COLORS.atencao}>{full ? 'Série horária' : 'Só o pico'}</Pill></td>
                    </tr>
                  );
                })}
                {events.length === 0 && <tr><td colSpan={7} className="px-2 py-6 text-center text-[var(--hm-muted)]">Nenhuma cheia registrada para esta estação.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
}
