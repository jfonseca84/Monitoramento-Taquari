import React, { useMemo, useState } from 'react';
import { DamFlow, DAM_STATUS_LABELS, fetchDamFlow } from '../data/damsData';
import { STATUS_COLORS } from '../components/homeTheme';
import { DAM_CODES } from './api';
import { DamMixChart, DamsChart, FlowChart, SOIL_LABELS, SOIL_RAMP, SoilChart } from './charts';
import { ViewCtx, useLoad } from './ctx';
import { fmt, fmtDateTime, fmtInt } from './stats';
import { COLOR, DAM_COLORS, Empty, Legend, Notice, Panel, Pill, Segmented, Stat, Strip } from './ui';

const DAM_STATUS_COLOR: Record<string, string> = {
  normal: STATUS_COLORS.normal, elevada: STATUS_COLORS.atencao, muito_elevada: STATUS_COLORS.alerta, indisponivel: '#8A9199',
};

export function HidroView({ ctx }: { ctx: ViewCtx }) {
  return (
    <div className="ca-stack">
      <DamsPanel ctx={ctx} />
      <FlowPanel ctx={ctx} />
      <SoilPanel ctx={ctx} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
function DamsPanel({ ctx }: { ctx: ViewCtx }) {
  const { dams, days } = ctx;
  const now = useLoad<DamFlow[]>(() => fetchDamFlow().then((r) => (r.length ? r : null)), []);
  const [mixCode, setMixCode] = useState<string>('UHQJ');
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
      <Panel kicker="Vazão das" title="barragens do rio das Antas" subtitle="Quanto cada usina libera agora, em relação à média histórica e ao máximo do período.">
      <div className="grid gap-x-5 gap-y-6 md:grid-cols-3">
        {DAM_CODES.map((d) => {
          const flow = now?.find((f) => f.stationCode === d.code);
          const pts = (dams?.byCode[d.code] ?? []).filter((p) => p.outflow !== null);
          const peak = pts.reduce<number | null>((m, p) => (m === null || (p.outflow as number) > m ? (p.outflow as number) : m), null);
          const last = pts[pts.length - 1];
          const value = flow?.vazaoM3s ?? (last?.outflow ?? null);
          const pctAvg = flow?.avgM3s && value !== null ? (value / flow.avgM3s) * 100 : null;
          return (
            <Stat key={d.code} label={`Usina ${d.name}`} value={value !== null ? fmtInt(Math.round(value)) : 'N/D'} unit="m³/s" big color={DAM_COLORS[d.code]}
              hint={<div className="space-y-1">
                {flow && <Pill color={DAM_STATUS_COLOR[flow.status]}>{DAM_STATUS_LABELS[flow.status]}</Pill>}
                <div>{pctAvg !== null ? `${fmt(pctAvg, 0)}% da média histórica` : 'média histórica indisponível'}</div>
                <div>máximo em {days === 1 ? '24 h' : days + ' dias'}: {peak !== null ? `${fmtInt(Math.round(peak))} m³/s` : 'N/D'}</div>
              </div>} />
          );
        })}
      </div>
      </Panel>
      {dams && !dams.full && <Strip><Notice tone="warn">Rotas novas ainda não publicadas: mostrando as últimas 30 h.</Notice></Strip>}

      <Panel kicker="Água que sai" title="das barragens" subtitle="Vazão defluente de cada usina do rio das Antas. É o que alimenta o Taquari acima de Muçum.">
        {dams === undefined && <Empty>Carregando…</Empty>}
        {dams === null && <Empty>Sem leituras de barragens guardadas (ou o servidor não respondeu).</Empty>}
        {dams && chart.length < 2 && <Empty>Sem leituras no período.</Empty>}
        {dams && chart.length >= 2 && (
          <>
            <Legend items={DAM_CODES.map((d) => ({ label: d.name, color: DAM_COLORS[d.code] }))} />
            <DamsChart rows={chart} codes={DAM_CODES.map((d) => d.code)} names={names} />
          </>
        )}
      </Panel>

      <Panel kicker="Por onde" title="a água sai" subtitle="Turbinada passa pelas máquinas; vertida passa pelo vertedouro e é a que mais pesa em cheias."
        right={<Segmented value={mixCode} options={DAM_CODES.map((d) => ({ value: d.code, label: d.name }))} onChange={setMixCode} />}>
        {mix.length < 2 ? <Empty>Sem leituras de turbinada e vertida no período.</Empty> : (
          <>
            <Legend items={[{ label: 'Turbinada', color: COLOR.level, box: true }, { label: 'Vertida', color: COLOR.proj, box: true }]} />
            <DamMixChart data={mix} />
          </>
        )}
      </Panel>
    </>
  );
}

/* ------------------------------------------------------------------ */
function FlowPanel({ ctx }: { ctx: ViewCtx }) {
  const { station, city } = ctx;
  const data = useMemo(() => (station?.flow ?? []).filter((f) => f.flowM3s !== null).map((f) => ({ t: f.t, flow: f.flowM3s as number })), [station]);
  const last = data[data.length - 1];
  const peak = data.reduce<{ t: number; flow: number } | null>((m, p) => (!m || p.flow > m.flow ? p : m), null);
  return (
    <Panel kicker="Vazão do rio" title={city ? `em ${city.name}` : 'na estação'} subtitle="Volume de água que passa pela estação, medido pela telemetria da ANA. Nem todas as estações medem vazão.">
      {station === undefined && <Empty>Carregando…</Empty>}
      {station && data.length < 2 && <Empty>Esta estação não tem vazão guardada no período.</Empty>}
      {data.length >= 2 && (
        <>
          <div className="mb-5 grid grid-cols-2 gap-x-5 gap-y-5">
            <Stat label="Vazão agora" value={last ? fmtInt(Math.round(last.flow)) : 'N/D'} unit="m³/s" color={COLOR.flow} hint={last ? fmtDateTime(last.t) : undefined} />
            <Stat label="Máxima no período" value={peak ? fmtInt(Math.round(peak.flow)) : 'N/D'} unit="m³/s" color={COLOR.flow} hint={peak ? fmtDateTime(peak.t) : undefined} />
          </div>
          <FlowChart data={data} />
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
  return (
    <Panel kicker="Umidade do solo" title={city ? `em ${city.name}` : 'na estação'} subtitle="Quanto mais úmido o solo, mais da chuva escorre para o rio. Quatro profundidades, da superfície (clara) ao fundo (escura).">
      {station === undefined && <Empty>Carregando…</Empty>}
      {station && rows.length < 2 && <Empty>Sem leituras de solo guardadas no período{!station.full ? ' (a janela reduzida das rotas antigas não traz o solo)' : ''}.</Empty>}
      {rows.length >= 2 && (
        <>
          <div className="mb-5 grid grid-cols-2 gap-x-5 gap-y-5 md:grid-cols-4">
            {SOIL_LABELS.map((label, i) => (
              <Stat key={label} label={label} value={last?.s[i] != null ? fmt(last.s[i] as number, 0) : 'N/D'} unit="%" color={SOIL_RAMP[i]} />
            ))}
          </div>
          <Legend items={SOIL_LABELS.map((l, i) => ({ label: l, color: SOIL_RAMP[i] }))} />
          <SoilChart data={rows} />
        </>
      )}
    </Panel>
  );
}
