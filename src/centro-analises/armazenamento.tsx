import React from 'react';
import { CloudRain, Database, Droplets, Gauge, Waves } from 'lucide-react';
import { STATUS_COLORS } from '../components/homeTheme';
import { ViewCtx } from './ctx';
import { daysBetween, fmt, fmtDateTime, fmtInt } from './stats';
import { COLOR, Empty, Notice, Panel, Pill, Strip } from './ui';

const ICON: Record<string, React.ReactNode> = {
  river_levels: <Waves size={18} />, river_flow_readings: <Gauge size={18} />, dam_levels: <Droplets size={18} />,
  weather_readings: <CloudRain size={18} />, weather_model_snapshots: <CloudRain size={18} />, rain_forecast_runs: <CloudRain size={18} />,
  weather_model_forecasts: <CloudRain size={18} />, weather_forecasts: <CloudRain size={18} />,
};

export function ArmazenamentoView({ ctx }: { ctx: ViewCtx }) {
  const { coverage } = ctx;
  return (
    <div className="ca-stack">
      <Strip><Notice>
        Esta é a lista do que o banco realmente guarda. A pesquisa só pode comparar o que aparece aqui como <strong>histórico permanente</strong>. Os dados "sobrescritos" servem para mostrar no site, mas não deixam rastro para comparar depois.
      </Notice></Strip>
      {coverage === undefined && <Empty height={200}>Consultando o banco…</Empty>}
      {coverage === null && (
        <Panel kicker="Inventário" title="indisponível">
          <Empty height={140}>O inventário vem da rota <code className="mx-1">/api/analise/cobertura</code>, que só existe depois que o servidor novo for publicado.</Empty>
        </Panel>
      )}
      {coverage && (
        <Panel kicker="Inventário" title="do banco de dados" subtitle="Cada cartão é um conjunto de dados: quantas linhas existem, desde quando e se fica guardado para sempre.">
        <div className="grid gap-3 md:grid-cols-2">
          {coverage.map((r) => {
            const span = daysBetween(r.firstAt, r.lastAt);
            const keep = r.retention === 'permanente';
            const color = keep ? STATUS_COLORS.normal : STATUS_COLORS.alerta;
            return (
              <div key={r.table} className="ca-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${r.kind === 'medido' ? COLOR.level : COLOR.proj} 18%, transparent)`, color: r.kind === 'medido' ? COLOR.level : COLOR.proj }}>
                      {ICON[r.table] ?? <Database size={18} />}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[14px] font-extrabold leading-tight text-[var(--hm-text)]">{r.label}</div>
                      <div className="mt-0.5 text-[12px] leading-snug text-[var(--hm-muted)]">{r.note}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Pill color={r.kind === 'medido' ? COLOR.level : COLOR.proj}>{r.kind === 'medido' ? 'Medido' : 'Previsto'}</Pill>
                    <Pill color={color}>{keep ? 'Permanente' : r.retention === 'janela' ? 'Janela de 2 dias' : 'Sobrescrito'}</Pill>
                  </div>
                </div>
                {r.available ? (
                  <div className="mt-4 grid grid-cols-3 gap-3 border-t border-[var(--hm-line-soft)] pt-3">
                    <div><div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--hm-muted)]">Linhas</div><div className="text-[20px] font-black tabular-nums text-[var(--hm-text)]">{fmtInt(r.rows)}</div></div>
                    <div><div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--hm-muted)]">Dias</div><div className="text-[20px] font-black tabular-nums text-[var(--hm-text)]">{span === null ? 'N/D' : fmt(span, 1)}</div></div>
                    <div><div className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--hm-muted)]">Último</div><div className="text-[14px] font-extrabold tabular-nums text-[var(--hm-text)]">{fmtDateTime(r.lastAt)}</div></div>
                    <div className="col-span-3 -mt-1 text-[11.5px] text-[var(--hm-muted)]">desde {fmtDateTime(r.firstAt)}</div>
                  </div>
                ) : (
                  <div className="mt-4 border-t border-[var(--hm-line-soft)] pt-3 text-[12.5px] text-[var(--hm-muted)]" title={r.error}>Tabela ainda não criada no banco{r.table === 'rain_forecast_runs' ? ' (aplicar a migração 033)' : ''}.</div>
                )}
              </div>
            );
          })}
        </div>
        </Panel>
      )}
    </div>
  );
}
