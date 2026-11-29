import { EstadoBaciaPanel } from './estado-bacia';
import { CurvaChavePanel } from './curva-chave';
import React, { useMemo, useState } from 'react';
import { DamFlow, DAM_STATUS_LABELS, fetchDamFlow } from '../data/damsData';
import { STATUS_COLORS } from '../components/homeTheme';
import { DAM_FLOOD_HISTORY, DamFloodRecord } from '../data/damFloodHistory';
import { DAM_CODES, DamsData, FloodEvent, fetchDams, fetchFloodEvents } from './api';
import { DamMixChart, DamsChart, FlowChart, SOIL_LABELS, SOIL_RAMP, SoilChart, TileChart } from './charts';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, fmt, fmtDate, fmtDateTime, fmtInt } from './stats';
import { pctColor } from './situacao';
import { COLOR, DAM_COLORS, Empty, Legend, Notice, Panel, Pill, Segmented, Stat, Strip, useFillHeight } from './ui';

const DAM_STATUS_COLOR: Record<string, string> = {
  normal: STATUS_COLORS.normal, elevada: STATUS_COLORS.atencao, muito_elevada: STATUS_COLORS.alerta, indisponivel: '#8A9199',
};

/**
 * Situação da soma das vazões das três usinas. Combina o tamanho (soma e status de cada usina, que já usa 1.000 m³/s como referência)
 * com a velocidade de subida nas últimas 3 h: qualquer subida relevante tira o card do "normal" e acende o alerta.
 * level: 0 baixa/normal, 1 atenção, 2 alerta, 3 muito alto.
 */
function damTotalState(sum: number | null, pctAvg: number | null, series: { t: number; v: number }[], statuses: string[]): { label: string; detail: string; color: string; level: number } {
  if (sum === null) return { label: 'Sem leitura', detail: 'aguardando as três usinas', color: '#8A9199', level: 0 };
  // variação nas últimas 3 h (compara com a leitura mais próxima de 3 h atrás)
  const last = series[series.length - 1];
  const ref = last ? [...series].reverse().find((p) => last.t - p.t >= 3 * HOUR) : undefined;
  const rise = ref && ref.v > 0 ? ((last.v - ref.v) / ref.v) * 100 : null;
  const riseTxt = rise === null ? 'sem tendência ainda' : Math.abs(rise) < 3 ? 'estável em 3 h' : `${rise > 0 ? 'subindo' : 'caindo'} ${fmt(Math.abs(rise), 0)}% em 3 h`;
  const anyVery = statuses.includes('muito_elevada');
  const anyHigh = statuses.includes('elevada');
  let level = 0; let label = 'Normal'; let color: string = STATUS_COLORS.normal;
  if (pctAvg !== null && pctAvg < 40) { label = 'Vazão baixa'; color = COLOR.level; }
  if (sum >= 3000 || anyVery) { level = 3; label = 'Muito elevada'; color = STATUS_COLORS.inundacao; }
  else if (sum >= 2000) { level = 2; label = 'Elevada'; color = STATUS_COLORS.alerta; }
  else if (anyHigh || sum >= 1500) { level = 1; label = 'Atenção · elevada'; color = STATUS_COLORS.atencao; }
  if (rise !== null && rise >= 40 && sum >= 300) { if (level < 2) { level = 2; color = STATUS_COLORS.alerta; } label = 'Subida acelerada'; }
  else if (rise !== null && rise >= 15 && sum >= 300) { if (level < 1) { level = 1; color = STATUS_COLORS.atencao; } label = level >= 2 ? `${label} · subindo` : 'Subida em curso'; }
  return { label, detail: riseTxt, color, level };
}

/** Vazão máxima já vista nas turbinas de cada usina (m³/s), tomada dos dados guardados desde 26/09/2026: serve de referência do limite das máquinas */
const DAM_TURBINE_MAX: Record<string, number> = { UHCA: 159, UHMC: 355, UHQJ: 379 };

/**
 * Tendência da água que sai de UMA usina nas últimas 3 h, com a mesma regra do total das 3 usinas:
 * subida de 15% ou mais é "em curso" e de 40% ou mais é "acelerada" (só vale a partir de 300 m³/s, para não alarmar com vazão baixa).
 */
function damTrend3h(pts: { t: number; outflow: number | null }[], current?: { t: number; outflow: number } | null): { delta: number; pct: number | null; level: 0 | 1 | 2; text: string } | null {
  const arr = pts.filter((p): p is { t: number; outflow: number } => p.outflow !== null);
  // parte do mesmo valor mostrado no cartão (a leitura de agora), quando ele é mais novo (até 2 h) que o último ponto guardado; fora disso usa só a série
  if (current && Number.isFinite(current.t) && arr.length && current.t > arr[arr.length - 1].t && current.t - arr[arr.length - 1].t <= 2 * HOUR) arr.push(current);
  const last = arr[arr.length - 1];
  if (!last) return null;
  const ref = [...arr].reverse().find((p) => last.t - p.t >= 3 * HOUR);
  if (!ref) return null;
  const delta = last.outflow - ref.outflow;
  const pct = ref.outflow > 0 ? (delta / ref.outflow) * 100 : null;
  const level: 0 | 1 | 2 = pct !== null && last.outflow >= 300 ? (pct >= 40 ? 2 : pct >= 15 ? 1 : 0) : 0;
  const text = pct !== null && Math.abs(pct) < 3 ? 'estável em 3 h' : `${delta > 0 ? '+' : '−'}${fmtInt(Math.round(Math.abs(delta)))} m³/s em 3 h`;
  return { delta, pct, level, text };
}

/** Seções do Hidrológico: uma tela por seção (menu no alto da área, como no Fluviológico) */
export type HidroSection = 'barragens' | 'cheias' | 'saida' | 'vazao' | 'solo' | 'estado' | 'curva';
export const HIDRO_SECTIONS: { id: HidroSection; label: string }[] = [
  { id: 'barragens', label: 'Vazão das barragens' },
  { id: 'cheias', label: 'Barragens nas cheias' },
  { id: 'vazao', label: 'Vazão do rio' },
  { id: 'solo', label: 'Umidade do solo' },
  { id: 'estado', label: 'Estado da bacia' },
];
/** Seções que usam o seletor de período (24 h, 3 dias…) */
export const HIDRO_PERIOD_SECTIONS: HidroSection[] = ['barragens', 'saida', 'vazao', 'solo'];

export function HidroView({ ctx, section = 'barragens' }: { ctx: ViewCtx; section?: HidroSection }) {
  return (
    <div className="ca-stack">
      {(section === 'barragens' || section === 'cheias' || section === 'saida') && <DamsPanel ctx={ctx} part={section} />}
      {section === 'vazao' && <FlowPanel ctx={ctx} />}
      {section === 'solo' && <SoilPanel ctx={ctx} />}
      {section === 'estado' && <EstadoBaciaPanel ctx={ctx} />}
      {section === 'curva' && <CurvaChavePanel ctx={ctx} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
function DamsPanel({ ctx, part }: { ctx: ViewCtx; part: 'barragens' | 'cheias' | 'saida' }) {
  const { dams, days } = ctx;
  const now = useLoad<DamFlow[]>(() => fetchDamFlow().then((r) => (r.length ? r : null)), []);
  const [mixCode, setMixCode] = useState<string>('UHQJ');
  // vazão das barragens + curva cota-vazão cabem juntas na primeira tela (notebook inclusive); "água que sai" fica logo abaixo
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(260, 0);
  const slimDams = part === 'barragens' && fillH < 560;
  const curveH = part === 'barragens' ? Math.min(270, Math.max(120, fillH - (slimDams ? 104 : 118) - 140)) : undefined;
  const names = useMemo(() => Object.fromEntries(DAM_CODES.map((d) => [d.code, d.name])), []);

  const chart = useMemo(() => {
    if (!dams) return [];
    const rows = new Map<number, Record<string, number>>();
    for (const d of DAM_CODES) for (const p of dams.byCode[d.code] ?? []) if (p.outflow !== null) rows.set(p.t, { ...(rows.get(p.t) || { t: p.t }), [d.code]: p.outflow });
    return [...rows.values()].sort((a, b) => a.t - b.t);
  }, [dams]);

  const mix = useMemo(() => (dams?.byCode[mixCode] ?? []).filter((p) => p.turbined !== null || p.spilled !== null).map((p) => ({ t: p.t, turbined: p.turbined, spilled: p.spilled })), [dams, mixCode]);

  return (
    <>
      {part === 'barragens' && <>
      <Panel accent={COLOR.level} kicker="Vazão das" title="barragens do rio das Antas" subtitle={<span className="[@media(max-height:860px)]:hidden">Quanto cada usina libera agora, em relação à média histórica e ao máximo do período.</span>}
        right={<span className="hidden xl:inline-block">{ctx.periodControl}</span>}>
      <div ref={fillRef} className={`grid auto-rows-fr gap-2 md:grid-cols-2 xl:grid-cols-4 ${slimDams ? 'md:[&>div]:h-[104px]' : 'md:[&>div]:h-[118px]'}`}>
        {DAM_CODES.map((d) => {
          const flow = now?.find((f) => f.stationCode === d.code);
          const pts = (dams?.byCode[d.code] ?? []).filter((p) => p.outflow !== null);
          const peak = pts.reduce<number | null>((m, p) => (m === null || (p.outflow as number) > m ? (p.outflow as number) : m), null);
          const last = pts[pts.length - 1];
          const value = flow?.vazaoM3s ?? (last?.outflow ?? null);
          const pctAvg = flow?.avgM3s && value !== null ? (value / flow.avgM3s) * 100 : null;
          // cor = situação da usina (padrão do site: verde normal, amarelo atenção, laranja alerta); sem a leitura oficial, usa a mesma regra de 1.000 m³/s
          const st = flow?.status ?? (value === null ? 'indisponivel' : value >= 1000 ? 'elevada' : 'normal');
          // tendência de 3 h da usina: subida em curso/acelerada tira o cartão do "normal", como no total das 3 usinas
          const nowT = flow?.recordedAt ? new Date(flow.recordedAt).getTime() : NaN;
          const trend = damTrend3h(pts, value !== null && Number.isFinite(nowT) ? { t: nowT, outflow: value } : null);
          const baseColor = DAM_STATUS_COLOR[st];
          const stColor = st === 'normal' && trend && trend.level > 0 ? (trend.level === 2 ? STATUS_COLORS.alerta : STATUS_COLORS.atencao) : baseColor;
          const stLabel = trend && trend.level === 2 ? 'Subida acelerada' : trend && trend.level === 1 ? 'Subida em curso' : DAM_STATUS_LABELS[st];
          // turbinas no limite: a usina não segura mais a água, o que chegar a mais vai para o rio
          const turbNow = flow?.turbinadaM3s ?? last?.turbined ?? null;
          const turbMax = Math.max(DAM_TURBINE_MAX[d.code] ?? 0, ...pts.map((p) => p.turbined ?? 0));
          const atLimit = turbNow !== null && turbMax > 0 && turbNow >= 0.95 * turbMax;
          return (
            <Stat key={d.code} label={`Usina ${d.name}`} value={value !== null ? fmtInt(Math.round(value)) : 'N/D'} unit="m³/s" tile huge center color={stColor} blink={st === 'normal' && trend?.level === 2}
              hint={<span className="flex flex-col items-center justify-center gap-1.5 text-[10.5px] leading-tight" title={`Máxima de ${days === 1 ? '24 h' : days + ' dias'}: ${peak !== null ? fmtInt(Math.round(peak)) + ' m³/s' : 'N/D'}`}>
                <span className="flex flex-wrap items-center justify-center gap-1">
                  <span className="whitespace-nowrap rounded-full px-2.5 py-[2px] text-[12px] font-extrabold" style={{ background: 'rgba(255,255,255,.24)' }}>{stLabel}</span>
                  {atLimit && <span className="whitespace-nowrap rounded-full px-2 py-[2px] text-[10.5px] font-extrabold" style={{ background: 'rgba(0,0,0,.22)' }} title="As turbinas estão perto da vazão máxima já vista: o que chegar a mais passa pelo vertedouro">turbinas no limite</span>}
                </span>
                <span>{trend ? `${trend.text} · ` : ''}{pctAvg !== null ? `${fmt(pctAvg, 0)}% da média` : 'média N/D'}</span>
              </span>} />
          );
        })}
        {(() => {
          // soma das vazões liberadas pelas três usinas: valor de agora e a série (só nos instantes em que as três têm leitura)
          const vals = DAM_CODES.map((d) => { const f = now?.find((x) => x.stationCode === d.code); const pts = (dams?.byCode[d.code] ?? []).filter((p) => p.outflow !== null); return f?.vazaoM3s ?? (pts[pts.length - 1]?.outflow ?? null); });
          const sum = vals.every((v) => v !== null) ? (vals as number[]).reduce((a, b) => a + b, 0) : null;
          const series = chart.filter((r) => DAM_CODES.every((d) => typeof r[d.code] === 'number')).map((r) => ({ t: r.t, v: DAM_CODES.reduce((a, d) => a + r[d.code], 0) }));
          const peak = series.reduce<number | null>((m, p) => (m === null || p.v > m ? p.v : m), null);
          const avgs = DAM_CODES.map((d) => now?.find((x) => x.stationCode === d.code)?.avgM3s ?? null);
          const avgSum = avgs.every((v) => v !== null) ? (avgs as number[]).reduce((a, b) => a + b, 0) : null;
          const pct = avgSum && sum !== null ? (sum / avgSum) * 100 : null;
          const state = damTotalState(sum, pct, series, DAM_CODES.map((d) => now?.find((x) => x.stationCode === d.code)?.status ?? 'indisponivel'));
          return (
            <Stat key="total" label="Total das 3 usinas" value={sum !== null ? fmtInt(Math.round(sum)) : 'N/D'} unit="m³/s" tile huge center color={state.color} blink={state.level >= 2}
              hint={<span className={`flex items-center justify-center gap-1.5 text-[10.5px] leading-tight flex-col`}>
                <span className="whitespace-nowrap rounded-full px-2.5 py-[2px] text-[12px] font-extrabold" style={{ background: 'rgba(255,255,255,.24)' }}>{state.label}</span>
                <span>{state.detail}{pct !== null ? ` · ${fmt(pct, 0)}% da média` : ''}</span>
              </span>} />
          );
        })()}
      </div>
      </Panel>
      {dams && !dams.full && <Strip><Notice tone="warn">Rotas novas ainda não publicadas: mostrando as últimas 30 h.</Notice></Strip>}
      <CurvaChavePanel ctx={ctx} chartHeight={curveH ?? 270} compact={slimDams} />
      </>}

      {part === 'cheias' && <DamFloodsPanel ctx={ctx} nowFlows={now} />}

      {(part === 'saida' || part === 'barragens') && <>
      <Panel accent={COLOR.level} size="half" kicker="Água que sai" title="das barragens" subtitle={<span className="[@media(max-height:860px)]:hidden">Vazão defluente de cada usina (m³/s). É o que alimenta o Taquari acima de Muçum.</span>}
        right={<span className="hidden xl:inline-block">{ctx.periodControl}</span>}>
        {dams === undefined && <Empty loading>Carregando…</Empty>}
        {dams === null && <Empty>Sem leituras de barragens guardadas (ou o servidor não respondeu).</Empty>}
        {dams && chart.length < 2 && <Empty>Sem leituras no período.</Empty>}
        {dams && chart.length >= 2 && (
          <>
            <Legend items={DAM_CODES.map((d) => ({ label: d.name, color: DAM_COLORS[d.code] }))} />
            <DamsChart rows={chart} codes={DAM_CODES.map((d) => d.code)} names={names} />
          </>
        )}
      </Panel>

      <Panel accent={COLOR.level} size="half" kicker="Por onde" title="a água sai" subtitle={<span className="[@media(max-height:860px)]:hidden">Turbinada passa pelas máquinas; vertida passa pelo vertedouro e é a que mais pesa em cheias.</span>}
        right={<Segmented value={mixCode} options={DAM_CODES.map((d) => ({ value: d.code, label: d.name }))} onChange={setMixCode} />}>
        {mix.length < 2 ? <Empty>Sem leituras de turbinada e vertida no período.</Empty> : (
          <>
            <Legend items={[{ label: 'Turbinada', color: COLOR.level, box: true }, { label: 'Vertida', color: COLOR.proj, box: true }]} />
            <DamMixChart data={mix} />
          </>
        )}
      </Panel>
      </>}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Barragens nas últimas cheias: maior vazão liberada por usina em cada  */
/* cheia registrada, comparada com agora. Série guardada (até 60 dias)   */
/* ou histórico manual (src/data/damFloodHistory.ts). Nada é estimado.   */
/* ------------------------------------------------------------------ */
type DamCell = { v: number | null; at: number | null; src: 'serie' | 'manual' | null; partial?: boolean; atLeast?: boolean; note?: string };
interface DamFloodRow { key: string; label: string; sub?: string; peak?: number; peakT?: number; ongoing?: boolean; now?: boolean; reference?: boolean; cells: Record<string, DamCell> }

const DAY = 24 * HOUR;
const MATCH_DAYS = 4; // registro manual liga à cheia quando as datas de pico ficam a até 4 dias

function DamFloodsPanel({ ctx, nowFlows }: { ctx: ViewCtx; nowFlows: DamFlow[] | null | undefined }) {
  const { city, bySlug } = ctx;
  // Cheias da estação escolhida; se ela não tiver nenhuma, usa Lajeado (régua de referência do vale)
  const events = useLoad<{ list: FloodEvent[]; place: string }>(
    city ? async () => {
      const own = await fetchFloodEvents(city.id);
      if (own && own.length) return { list: own, place: city.name };
      const laj = bySlug.get('lajeado');
      const ref = laj && laj.id !== city.id ? await fetchFloodEvents(laj.id) : null;
      return { list: ref ?? own ?? [], place: ref ? laj!.name : city.name };
    } : null,
    [city?.id, bySlug.size]
  );
  const series = useLoad<DamsData>(() => fetchDams(60), []); // o servidor guarda e devolve no máximo 60 dias

  const rows = useMemo((): DamFloodRow[] => {
    if (!events) return [];
    const out: DamFloodRow[] = [];
    const ms = (iso: string) => new Date(iso).getTime();

    // Linha "Agora", para comparar com as cheias
    const nowCells: Record<string, DamCell> = {};
    for (const d of DAM_CODES) {
      const live = nowFlows?.find((f) => f.stationCode === d.code);
      const pts = (series?.byCode[d.code] ?? []).filter((p) => p.outflow !== null);
      const last = pts[pts.length - 1];
      const v = live?.vazaoM3s ?? last?.outflow ?? null;
      nowCells[d.code] = { v, at: v !== null ? (last?.t ?? Date.now()) : null, src: v !== null ? 'serie' : null };
    }
    out.push({ key: 'now', label: 'Agora', sub: 'vazão liberada na última leitura', now: true, cells: nowCells });

    // Cheias registradas, da mais recente para a mais antiga
    const used = new Set<DamFloodRecord>();
    const evs = events.list.slice().sort((a, b) => ms(b.peakAt) - ms(a.peakAt)).slice(0, 8);
    for (const e of evs) {
      const peak = ms(e.peakAt);
      const full = (e.count ?? 0) > 1;
      // Janela da cheia: as usinas ficam 1 a 2 dias rio acima, então começa antes do início do evento
      const from = full ? ms(e.startAt) - 2 * DAY : peak - 3 * DAY;
      const to = full ? (e.ongoing ? Date.now() : ms(e.endAt)) : peak + 12 * HOUR;
      const cells: Record<string, DamCell> = {};
      for (const d of DAM_CODES) {
        const all = (series?.byCode[d.code] ?? []).filter((p) => p.outflow !== null);
        const inWin = all.filter((p) => p.t >= from && p.t <= to);
        const manual = DAM_FLOOD_HISTORY.find((r) => !r.reference && r.code === d.code && Math.abs(ms(`${r.peakDate}T12:00:00-03:00`) - peak) <= MATCH_DAYS * DAY);
        if (manual) used.add(manual);
        if (inWin.length) {
          const max = inWin.reduce((m, p) => ((p.outflow as number) > (m.outflow as number) ? p : m));
          cells[d.code] = { v: max.outflow, at: max.t, src: 'serie', partial: all[0].t > from };
        } else if (manual) {
          cells[d.code] = { v: manual.maxOutflowM3s, at: manual.maxAt ? ms(manual.maxAt) : null, src: 'manual', note: manual.source };
        } else cells[d.code] = { v: null, at: null, src: null };
      }
      out.push({ key: e.peakAt + e.peakLevel, label: fmtDate(e.peakAt), sub: `pico de ${fmt(e.peakLevel)} m em ${events.place}`, peak: e.peakLevel, peakT: peak, ongoing: e.ongoing, cells });
    }

    // Registros manuais de cheias que não estão na lista (ex.: 2024): uma linha por cheia
    const extra = new Map<string, DamFloodRow>();
    // Referências fixas (ex.: enchente histórica de 2024) entram sempre, marcadas, independentemente da estação
    const refs = new Map<string, DamFloodRow>();
    for (const r of DAM_FLOOD_HISTORY) {
      if (used.has(r)) continue;
      const k = `${r.peakDate}|${r.eventLabel}`;
      const bucket = r.reference ? refs : extra;
      const row = bucket.get(k) ?? { key: k, label: r.eventLabel, sub: `pico do rio em ${fmtDate(`${r.peakDate}T12:00:00-03:00`)}`, reference: r.reference, cells: Object.fromEntries(DAM_CODES.map((d) => [d.code, { v: null, at: null, src: null } as DamCell])) };
      row.cells[r.code] = { v: r.maxOutflowM3s, at: r.maxAt ? ms(r.maxAt) : null, src: 'manual', atLeast: r.atLeast, note: r.source };
      bucket.set(k, row);
    }
    out.push(...[...extra.values()].sort((a, b) => b.key.localeCompare(a.key)));
    out.push(...[...refs.values()].sort((a, b) => b.key.localeCompare(a.key)));
    return out;
  }, [events, series, nowFlows]);

  // A vazão de agora já aparece no primeiro card; aqui ela é base para "× agora" e para o indicador do topo
  const nowRow = rows.find((r) => r.now);
  const floodRows = rows.filter((r) => !r.now && !r.reference);
  const refRows = rows.filter((r) => r.reference); // ex.: enchente histórica de 2024, sempre no topo para comparar
  const withData = floodRows.filter((r) => DAM_CODES.some((d) => r.cells[d.code].v !== null));

  // Horas entre o máximo da usina e o pico do rio (positivo = antes do pico)
  const leadH = (c: DamCell, r: DamFloodRow) => (c.src === 'serie' && c.at !== null && r.peakT !== undefined ? Math.round((r.peakT - c.at) / HOUR) : null);
  const leadText = (h: number) => (h === 0 ? 'no pico' : h > 0 ? `${h} h` : `${-h} h após`);

  // Indicadores do topo
  const kpi = useMemo(() => {
    let top: { v: number; dam: string; flood: DamFloodRow; manual: boolean } | null = null;
    const leads: number[] = [];
    for (const r of floodRows) for (const d of DAM_CODES) {
      const c = r.cells[d.code];
      if (c.v !== null && (!top || c.v > top.v)) top = { v: c.v, dam: d.name, flood: r, manual: c.src === 'manual' };
      const h = leadH(c, r);
      if (h !== null) leads.push(h);
    }
    const nowVals = DAM_CODES.map((d) => nowRow?.cells[d.code].v ?? null);
    const nowSum = nowVals.every((v) => v === null) ? null : nowVals.reduce<number>((a, v) => a + (v ?? 0), 0);
    const lead = leads.length ? Math.round(leads.reduce((a, b) => a + b, 0) / leads.length) : null;
    return { top, lead, nowVals, nowSum };
  }, [rows]);

  // Cor da célula: escala logarítmica de 50 a 10.000 m³/s, mistura da cor do tema com o fundo do cartão
  const heat = (v: number, base = 'var(--c-level)') => {
    const t = Math.min(1, Math.max(0, Math.log(v / 50) / Math.log(10000 / 50)));
    const pct = Math.round(16 + t * 84);
    return { background: `color-mix(in srgb, ${base} ${pct}%, var(--hm-a))`, color: pct > 52 ? '#fff' : 'var(--hm-text)' };
  };
  const maxRiver = Math.max(1, ...floodRows.map((r) => r.peak ?? 0));
  const times = (v: number, now: number | null) => (now ? v / now : null);
  const fmtTimes = (x: number) => `${x >= 10 ? fmtInt(Math.round(x)) : fmt(x, 1)}×`;
  const sumOf = (r: DamFloodRow) => { const vs = DAM_CODES.map((d) => r.cells[d.code].v); return vs.every((v) => v === null) ? null : vs.reduce<number>((a, v) => a + (v ?? 0), 0); };

  const Kpi = ({ label, value, unit, hint }: { label: string; value: React.ReactNode; unit?: string; hint?: React.ReactNode }) => (
    <div className="ca-tile flex flex-col items-center justify-center px-4 py-3.5 text-center">
      <div className="text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-[var(--hm-muted)]">{label}</div>
      <div className="mt-1 flex items-baseline justify-center gap-1.5"><span className="text-[30px] font-extrabold leading-none tracking-[-0.02em] tabular-nums text-[var(--hm-text)]">{value}</span>{unit && <span className="text-[14px] font-bold text-[var(--hm-muted)]">{unit}</span>}</div>
      {hint && <div className="mt-1.5 text-[12.5px] leading-snug text-[var(--hm-muted)]">{hint}</div>}
    </div>
  );

  return (
    <Panel accent={COLOR.level} title="Comportamento das barragens nas últimas cheias"
      subtitle={<>Maior vazão de cada usina em cada cheia registrada{events ? <> em <strong>{events.place}</strong></> : ''}. Quanto mais escura a célula, mais água a usina soltou; o número é o valor exato. A janela de cada cheia começa 2 dias antes do início, porque a água das usinas leva de 1 a 2 dias para descer.</>}
      right={<div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--hm-muted)]">menos<span className="h-2.5 w-36 rounded-full" style={{ background: 'linear-gradient(90deg, color-mix(in srgb, var(--c-level) 16%, var(--hm-a)), var(--c-level))' }} />mais água</div>}>
      {(events === undefined || series === undefined) && <Empty loading>Carregando cheias e leituras das barragens…</Empty>}
      {events === null && <Empty>Sem lista de cheias (ou o servidor não respondeu).</Empty>}
      {events && series !== undefined && (
        <>
          <div className="mb-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label="Maior vazão nas últimas cheias" value={kpi.top ? fmtInt(Math.round(kpi.top.v)) : '—'} unit={kpi.top ? 'm³/s' : undefined}
              hint={kpi.top ? <>{kpi.top.dam} · cheia de {kpi.top.flood.label}{kpi.top.manual ? ' · registro manual' : ''}</> : 'nenhuma cheia com leitura das usinas'} />
            <Kpi label="Antecedência média do máximo" value={kpi.lead !== null ? Math.abs(kpi.lead) : '—'} unit={kpi.lead !== null ? (kpi.lead >= 0 ? 'h antes do pico' : 'h depois do pico') : undefined}
              hint="quanto tempo antes do pico do rio as usinas chegaram ao máximo" />
            <Kpi label="Cheias com leitura das usinas" value={withData.length} unit={`de ${floodRows.length}`}
              hint={floodRows.length - withData.length > 0 ? `${floodRows.length - withData.length} aguardando histórico` : 'todas com leitura'} />
            <Kpi label="Soma das usinas agora" value={kpi.nowSum !== null ? fmtInt(Math.round(kpi.nowSum)) : '—'} unit={kpi.nowSum !== null ? 'm³/s' : undefined}
              hint={DAM_CODES.map((d, i) => `${d.name.split(' ')[0]} ${kpi.nowVals[i] !== null ? fmtInt(Math.round(kpi.nowVals[i] as number)) : 'N/D'}`).join(' · ')} />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-separate border-spacing-y-1.5 text-left">
              <thead>
                <tr className="text-[11.5px] uppercase tracking-[0.08em] text-[var(--hm-muted)]">
                  <th className="px-3 pb-1 font-extrabold">Cheia</th>
                  <th className="px-3 pb-1 font-extrabold whitespace-nowrap">Rio no pico{events ? ` (${events.place})` : ''}</th>
                  {DAM_CODES.map((d) => <th key={d.code} className="px-1.5 pb-1 text-center font-extrabold whitespace-nowrap">{d.name}</th>)}
                  <th className="px-3 pb-1 font-extrabold">Soma das usinas</th>
                  <th className="px-3 pb-1 font-extrabold" title="Quantas horas antes do pico do rio cada usina chegou ao máximo">Antecedência</th>
                </tr>
              </thead>
              <tbody>
                {floodRows.length === 0 && <tr><td colSpan={DAM_CODES.length + 4} className="px-3 py-4 text-[13px] text-[var(--hm-muted)]">Nenhuma cheia registrada ainda.</td></tr>}
                {[...floodRows, ...refRows].map((r, idx, arr) => {
                  const empty = DAM_CODES.every((d) => r.cells[d.code].v === null);
                  const sum = sumOf(r);
                  const refAt = r.reference ? DAM_CODES.map((d) => r.cells[d.code].at).find((t) => t !== null) ?? null : null;
                  const firstRef = r.reference && !arr[idx - 1]?.reference;
                  return (
                    <React.Fragment key={r.key}>
                    {firstRef && (
                      <tr><td colSpan={DAM_CODES.length + 4} className="px-3 pb-1 pt-3">
                        <div className="flex items-center gap-3 text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-[var(--c-red)]">
                          Referência histórica<span className="h-px flex-1" style={{ background: 'color-mix(in srgb, var(--c-red) 35%, transparent)' }} />
                        </div>
                      </td></tr>
                    )}
                    <tr style={r.reference ? { background: 'color-mix(in srgb, var(--c-red) 9%, transparent)' } : undefined}>
                      <td className={`h-[66px] px-3 align-middle ${r.reference ? 'rounded-l-[10px] py-2' : ''}`} style={r.ongoing || r.reference ? { boxShadow: 'inset 4px 0 0 var(--c-red)' } : undefined}>
                        {r.reference && <div className="mb-1"><span className="rounded-md px-1.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-white" style={{ background: 'var(--c-red)' }}>Referência</span></div>}
                        <div className={`${r.reference ? 'max-w-[190px] text-[15px] leading-tight' : 'whitespace-nowrap text-[17px]'} font-extrabold text-[var(--hm-text)]`}>{r.label}</div>
                        <div className="mt-0.5 text-[12.5px] font-semibold text-[var(--hm-muted)]">
                          {r.ongoing ? <span className="font-extrabold text-[var(--c-red)]">● em curso</span> : r.reference ? 'boletim da CERAN' : r.peak === undefined ? 'registro manual' : 'encerrada'}
                        </div>
                      </td>
                      <td className="px-3 align-middle">
                        {r.peak !== undefined ? (
                          <div className="flex items-center gap-3">
                            <span className="min-w-[70px] text-[17px] font-extrabold tabular-nums text-[var(--hm-text)]">{fmt(r.peak)} m</span>
                            <span className="h-2 min-w-[48px] flex-1 overflow-hidden rounded-full bg-[var(--hm-chip)]"><span className="block h-full rounded-full bg-[var(--hm-soft)]" style={{ width: `${(r.peak / maxRiver) * 100}%` }} /></span>
                          </div>
                        ) : <span className="text-[13px] text-[var(--hm-muted)]">{r.reference ? '—' : 'registro manual'}</span>}
                      </td>
                      {empty ? (
                        <td colSpan={DAM_CODES.length} className="px-1.5 align-middle">
                          <div className="flex h-[54px] items-center justify-center rounded-[9px] border border-dashed border-[var(--hm-line)] text-[13.5px] font-semibold text-[var(--hm-muted)]"
                            style={{ background: 'repeating-linear-gradient(135deg, transparent 0 8px, var(--hm-b) 8px 16px)' }}>Sem leituras das barragens nesta cheia</div>
                        </td>
                      ) : DAM_CODES.map((d) => {
                        const c = r.cells[d.code];
                        const now = nowRow?.cells[d.code].v ?? null;
                        if (c.v === null) return <td key={d.code} className="px-1.5 align-middle"><div className="flex h-[54px] items-center justify-center rounded-[9px] border border-dashed border-[var(--hm-line)] text-[12.5px] text-[var(--hm-muted)]">sem registro</div></td>;
                        const x = times(c.v, now);
                        return (
                          <td key={d.code} className="px-1.5 align-middle" title={c.note ? `Fonte: ${c.note}` : c.partial ? 'A série guardada começa depois do início da janela: o máximo pode ter sido maior' : c.at !== null ? `Máximo em ${fmtDateTime(c.at)}` : undefined}>
                            <div className="flex h-[54px] min-w-[118px] flex-col items-center justify-center rounded-[9px] tabular-nums" style={heat(c.v, r.reference ? 'var(--c-red)' : undefined)}>
                              <span className="text-[22px] font-extrabold leading-none">{c.atLeast && <span className="mr-0.5 text-[17px]">≥</span>}{fmtInt(Math.round(c.v))}{c.partial && '*'}</span>
                              <span className="mt-1 text-[12px] font-bold opacity-85">m³/s{x !== null ? ` · ${fmtTimes(x)} agora` : ''}</span>
                            </div>
                          </td>
                        );
                      })}
                      <td className="px-3 align-middle">
                        {sum !== null && (
                          <>
                            <div className="whitespace-nowrap text-[19px] font-extrabold tabular-nums text-[var(--hm-text)]">{r.reference && DAM_CODES.some((d) => r.cells[d.code].atLeast) ? '≥ ' : ''}{fmtInt(Math.round(sum))} <span className="text-[13px] font-bold text-[var(--hm-muted)]">m³/s</span></div>
                            {kpi.nowSum ? <div className="text-[12.5px] text-[var(--hm-muted)]">{fmtTimes(sum / kpi.nowSum)} a soma de agora</div> : null}
                          </>
                        )}
                      </td>
                      <td className="px-3 align-middle">
                        {r.reference ? (
                          <div className="text-[12.5px] leading-snug text-[var(--hm-muted)]">{refAt !== null ? <>último boletim:<br /><strong className="text-[var(--hm-soft)]">{fmtDateTime(refAt)}</strong></> : 'registro manual'}</div>
                        ) : !empty && (
                          <div className="flex flex-col gap-0.5">
                            {DAM_CODES.map((d) => {
                              const h = leadH(r.cells[d.code], r);
                              return h === null ? null : (
                                <span key={d.code} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-bold tabular-nums text-[var(--hm-text)]">
                                  <span className="h-2 w-2 rounded-full" style={{ background: DAM_COLORS[d.code] }} />{leadText(h)} <span className="font-semibold text-[var(--hm-muted)]">{d.name.split(' ')[0]}</span>
                                </span>
                              );
                            })}
                            {DAM_CODES.every((d) => leadH(r.cells[d.code], r) === null) && <span className="text-[13px] text-[var(--hm-muted)]">—</span>}
                          </div>
                        )}
                      </td>
                    </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[12.5px] leading-snug text-[var(--hm-muted)]">
            A cor usa escala logarítmica, então 100 m³/s e 9.000 m³/s ficam distinguíveis na mesma tabela. "× agora" compara o máximo da cheia com a vazão da última leitura. As leituras das barragens guardadas pelo servidor cobrem só os últimos 60 dias; cheias anteriores aparecem hachuradas até serem lançadas no histórico manual (<code>src/data/damFloodHistory.ts</code>), sempre com a fonte. <span className="text-[var(--hm-warn)]">*</span> = a série guardada começa no meio da cheia, então o máximo pode ter sido maior.
            {refRows.length > 0 && <> <strong className="text-[var(--hm-soft)]">≥</strong> = maio/2024 mostra o último boletim publicado pela CERAN (01/05/2024, 7h); as vazões continuaram subindo até o rompimento parcial da 14 de Julho em 02/05, e o máximo de cada usina não foi divulgado.</>}
          </p>
        </>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
function FlowPanel({ ctx }: { ctx: ViewCtx }) {
  const { station, city } = ctx;
  const data = useMemo(() => (station?.flow ?? []).filter((f) => f.flowM3s !== null).map((f) => ({ t: f.t, flow: f.flowM3s as number })), [station]);
  const last = data[data.length - 1];
  const peak = data.reduce<{ t: number; flow: number } | null>((m, p) => (!m || p.flow > m.flow ? p : m), null);
  const riverColor = STATUS_COLORS[(city?.status_level || 'normal') as keyof typeof STATUS_COLORS] ?? STATUS_COLORS.normal; // cor da situação do rio na cidade
  // o gráfico usa o que sobra da tela (telas altas não ficam com vazio embaixo)
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(220, 34);
  return (
    <Panel accent={COLOR.level} kicker="Vazão do rio" title={city ? `em ${city.name}` : 'na estação'} subtitle="Volume de água que passa pela estação, medido pela telemetria da ANA. Nem todas as estações medem vazão."
      right={<span className="hidden xl:inline-block">{ctx.periodControl}</span>}>
      {station === undefined && <Empty loading>Carregando…</Empty>}
      {station && data.length < 2 && <Empty>Esta estação não tem vazão guardada no período.</Empty>}
      {data.length >= 2 && (
        <>
          <div className="mb-4 grid auto-rows-fr grid-cols-2 gap-2.5">
            <Stat tile label="Vazão agora" value={last ? fmtInt(Math.round(last.flow)) : 'N/D'} unit="m³/s" color={riverColor} hint={last ? fmtDateTime(last.t) : undefined}
              aside={<TileChart data={data.filter((p) => !last || p.t >= last.t - 6 * HOUR).map((p) => ({ t: p.t, v: p.flow }))} color={riverColor} title="Vazão nas últimas 6 h" />} />
            <Stat tile label="Máxima no período" value={peak ? fmtInt(Math.round(peak.flow)) : 'N/D'} unit="m³/s" color={riverColor} hint={peak ? fmtDateTime(peak.t) : undefined}
              aside={<TileChart data={data.map((p) => ({ t: p.t, v: p.flow }))} color={riverColor} title="Vazão no período" />} />
          </div>
          <div ref={fillRef}><FlowChart data={data} height={Math.min(900, Math.max(220, fillH))} /></div>
        </>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
function SoilPanel({ ctx }: { ctx: ViewCtx }) {
  const { station, city } = ctx;
  const rows = useMemo(() => (station?.weather ?? [])
    .filter((w) => w.soil0_1 !== null || w.soil9_27 !== null)
    .map((w) => ({ t: w.t, s: [w.soil0_1, w.soil1_3, w.soil3_9, w.soil9_27].map((v) => (v !== null ? v * 100 : null)) })), [station]);
  const last = rows[rows.length - 1];
  // cor dos cartões = situação do solo: o mais úmido das quatro profundidades em relação às leituras guardadas (todos na mesma cor)
  const soilPct = (i: number) => { const v = last?.s[i]; const all = rows.map((r) => r.s[i]).filter((x): x is number => x != null); return v != null && all.length > 24 ? (all.filter((x) => x < v).length / all.length) * 100 : null; };
  const soilState = pctColor(Math.max(0, ...[0, 1, 2, 3].map((i) => soilPct(i) ?? 0)));
  // não tem nada embaixo: o gráfico usa o que sobra da tela depois dos indicadores e da legenda (sem rolagem)
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(220, 34);
  return (
    <Panel accent={COLOR.level} kicker="Umidade do solo" title={city ? `em ${city.name}` : 'na estação'} subtitle="Quanto mais úmido o solo, mais da chuva escorre para o rio. Quatro profundidades, da superfície (clara) ao fundo (escura)."
      right={<span className="hidden xl:inline-block">{ctx.periodControl}</span>}>
      {station === undefined && <Empty loading>Carregando…</Empty>}
      {station && rows.length < 2 && <Empty>Sem leituras de solo guardadas no período{!station.full ? ' (a janela reduzida das rotas antigas não traz o solo)' : ''}.</Empty>}
      {rows.length >= 2 && (
        <>
          <div className="mb-4 grid auto-rows-fr grid-cols-2 gap-2.5 md:grid-cols-4">
            {SOIL_LABELS.map((label, i) => (
              <Stat tile key={label} label={label} value={last?.s[i] != null ? fmt(last.s[i] as number, 0) : 'N/D'} unit="%" color={soilState}
                aside={<TileChart data={rows.map((r) => ({ t: r.t, v: r.s[i] }))} color={soilState} title={`Umidade a ${label} no período`} />} />
            ))}
          </div>
          <Legend items={SOIL_LABELS.map((l, i) => ({ label: l, color: SOIL_RAMP[i] }))} />
          <div ref={fillRef}><SoilChart data={rows} height={Math.min(900, Math.max(220, fillH))} /></div>
        </>
      )}
    </Panel>
  );
}
