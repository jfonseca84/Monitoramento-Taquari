import React, { useMemo } from 'react';
import { STATUS_COLORS } from '../components/homeTheme';
import { ViewCtx } from './ctx';
import { HOUR, fmtDateTime } from './stats';
import { COLOR, Empty, Panel, Pill } from './ui';

/** Saúde dos dados: há quanto tempo cada estação mandou a última leitura. Só lê o que o site já tem; nada é preenchido. */
const OK_H = 2;      // até 2 h: em dia
const LATE_H = 6;    // de 2 a 6 h: atrasada; acima: parada

type Level = 'ok' | 'late' | 'stale' | 'none';
const LEVEL_COLOR: Record<Level, string> = { ok: STATUS_COLORS.normal, late: STATUS_COLORS.alerta, stale: STATUS_COLORS.inundacao, none: 'var(--hm-muted)' };
const LEVEL_LABEL: Record<Level, string> = { ok: 'Em dia', late: 'Atrasada', stale: 'Parada', none: 'Sem leitura' };

function ageText(h: number) {
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0).replace('.', ',')} h`;
  return `${Math.round(h / 24)} dias`;
}

export function SaudeDadosPanel({ ctx }: { ctx: ViewCtx }) {
  const rows = useMemo(() => {
    const now = Date.now();
    return [...ctx.bySlug.values()].filter((c) => c.measured_at || c.current_level != null).map((c) => {
      const t = c.measured_at ? new Date(c.measured_at).getTime() : NaN;
      const h = Number.isFinite(t) ? (now - t) / HOUR : null;
      const level: Level = h === null ? 'none' : h <= OK_H ? 'ok' : h <= LATE_H ? 'late' : 'stale';
      return { slug: c.slug, name: c.name, river: c.river ?? '', t, h, level };
    }).sort((a, b) => (b.h ?? 9e9) - (a.h ?? 9e9));
  }, [ctx.bySlug]);
  const count = (l: Level) => rows.filter((r) => r.level === l).length;

  return (
    <Panel accent={COLOR.flow} kicker="Saúde" title="dos dados das estações"
      subtitle={`Há quanto tempo cada estação mandou a última leitura. Em dia: até ${OK_H} h. Atrasada: até ${LATE_H} h. Parada: mais que isso. Previsão feita em cima de estação parada perde confiança. Postos só de chuva das cabeceiras não entram (não medem nível).`}
      right={<div className="flex flex-wrap gap-1.5">{(['ok', 'late', 'stale'] as Level[]).map((l) => <span key={l}><Pill color={LEVEL_COLOR[l]}>{LEVEL_LABEL[l]} · {count(l)}</Pill></span>)}</div>}>
      {rows.length === 0 ? <Empty>Sem lista de estações agora.</Empty> : (
        <div className="grid gap-x-5 md:grid-cols-2 2xl:grid-cols-3">
          {rows.map((r) => (
            <div key={r.slug} className="flex items-center gap-2.5 border-b border-[var(--hm-line-soft)] py-1.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: LEVEL_COLOR[r.level] }} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-bold">{r.name}</div>
                <div className="truncate text-[11px] text-[var(--hm-muted)]">{r.river}</div>
              </div>
              <div className="text-right" title={Number.isFinite(r.t) ? `Última leitura: ${fmtDateTime(r.t)}` : undefined}>
                <div className="text-[13px] font-extrabold tabular-nums" style={{ color: LEVEL_COLOR[r.level] }}>{r.h === null ? 'N/D' : `há ${ageText(r.h)}`}</div>
                <div className="text-[10.5px] font-semibold text-[var(--hm-muted)]">{LEVEL_LABEL[r.level]}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
