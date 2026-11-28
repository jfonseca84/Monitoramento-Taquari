import React from 'react';
import { CloudRain, Database, Droplets, Gauge, Waves } from 'lucide-react';
import { STATUS_COLORS } from '../components/homeTheme';
import { ViewCtx } from './ctx';
import { SaudeDadosPanel } from './saude-dados';
import { daysBetween, fmt, fmtDate, fmtDateTime, fmtInt } from './stats';
import { COLOR, Empty, Notice, Panel, Pill, Stat, Strip } from './ui';

const ICON: Record<string, React.ReactNode> = {
  river_levels: <Waves size={18} />, river_flow_readings: <Gauge size={18} />, dam_levels: <Droplets size={18} />,
  weather_readings: <CloudRain size={18} />, weather_model_snapshots: <CloudRain size={18} />, rain_forecast_runs: <CloudRain size={18} />,
  weather_model_forecasts: <CloudRain size={18} />, weather_forecasts: <CloudRain size={18} />,
};

/** Seções da área Banco de dados: uma tela por seção (menu no alto da área, como nas outras áreas) */
export type ArmazSection = 'saude' | 'inventario';
export const ARMAZ_SECTIONS: { id: ArmazSection; label: string }[] = [
  { id: 'saude', label: 'Saúde dos dados das estações' },
  { id: 'inventario', label: 'Inventário do banco de dados' },
];

export function ArmazenamentoView({ ctx, section = 'saude' }: { ctx: ViewCtx; section?: ArmazSection }) {
  const { coverage } = ctx;
  // Escalas comuns a todos os cartões: maior tabela, maior histórico e a janela de tempo que cobre todas
  const ok = (coverage ?? []).filter((r) => r.available);
  const maxRows = Math.max(1, ...ok.map((r) => r.rows ?? 0));
  const maxSpan = Math.max(1, ...ok.map((r) => daysBetween(r.firstAt, r.lastAt) ?? 0));
  const ts = ok.flatMap((r) => [r.firstAt, r.lastAt]).filter((v): v is string => !!v).map((v) => new Date(v).getTime());
  const gMin = ts.length ? Math.min(...ts) : 0;
  const gMax = ts.length ? Math.max(...ts) : 1;
  const pos = (iso: string | null) => (iso ? ((new Date(iso).getTime() - gMin) / Math.max(1, gMax - gMin)) * 100 : 0);
  return (
    <div className="ca-stack">
      {section === 'saude' && <SaudeDadosPanel ctx={ctx} />}
      {section === 'inventario' && <>
      <Strip><Notice>
        Esta é a lista do que o banco realmente guarda. A pesquisa só pode comparar o que aparece aqui como <strong>histórico permanente</strong>. Os dados "sobrescritos" servem para mostrar no site, mas não deixam rastro para comparar depois.
      </Notice></Strip>
      {coverage === undefined && <Empty loading height={200}>Consultando o banco…</Empty>}
      {coverage === null && (
        <Panel accent={COLOR.flow} kicker="Inventário" title="indisponível">
          <Empty height={140}>O inventário vem da rota <code className="mx-1">/api/analise/cobertura</code>, que só existe depois que o servidor novo for publicado.</Empty>
        </Panel>
      )}
      {coverage && (
        <Panel accent={COLOR.flow} kicker="Inventário" title="do banco de dados" subtitle="Cada cartão é um conjunto de dados: quantas linhas existem, desde quando e se fica guardado para sempre.">
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {coverage.map((r) => {
            const span = daysBetween(r.firstAt, r.lastAt);
            const keep = r.retention === 'permanente';
            const color = keep ? STATUS_COLORS.normal : STATUS_COLORS.alerta;
            const accent = r.kind === 'medido' ? COLOR.level : COLOR.proj;
            return (
              <div key={r.table} className="ca-card flex flex-col p-4">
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
                  <div className="mt-3.5 flex flex-1 flex-col gap-2.5">
                    <div className="grid flex-1 auto-rows-fr grid-cols-3 gap-2">
                      <Stat tile narrow label="Linhas" value={fmtInt(r.rows)} color={COLOR.level}
                        aside={<ShareBar pct={((r.rows ?? 0) / maxRows) * 100} color={accent} title={`${fmt(((r.rows ?? 0) / maxRows) * 100, 0)}% da maior tabela`} />} />
                      <Stat tile narrow label="Dias" value={span === null ? 'N/D' : fmt(span, 1)} color={COLOR.flow}
                        aside={<ShareBar pct={((span ?? 0) / maxSpan) * 100} color={accent} title={`${fmt(((span ?? 0) / maxSpan) * 100, 0)}% do maior histórico`} />} />
                      <Stat tile narrow label="Último" value={fmtDateTime(r.lastAt)} color={COLOR.rain} hint={`desde ${fmtDateTime(r.firstAt)}`} />
                    </div>
                    {/* Linha do tempo: de quando a quando esta tabela tem dados, na mesma escala de todos os cartões */}
                    <div title={`de ${fmtDateTime(r.firstAt)} até ${fmtDateTime(r.lastAt)}`}>
                      <div className="relative h-2 rounded-full bg-[var(--hm-chip)]">
                        <div className="absolute inset-y-0 rounded-full" style={{ left: `${pos(r.firstAt)}%`, width: `${Math.max(1.5, pos(r.lastAt) - pos(r.firstAt))}%`, background: accent }} />
                      </div>
                      <div className="mt-1 flex justify-between text-[10px] font-semibold tabular-nums text-[var(--hm-muted)]"><span>{fmtDate(new Date(gMin).toISOString())}</span><span>período coberto</span><span>{fmtDate(new Date(gMax).toISOString())}</span></div>
                    </div>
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
      </>}
    </div>
  );
}

/** Barra de proporção que preenche o espaço livre do bloco (0 a 100%) */
function ShareBar({ pct, color, title }: { pct: number; color: string; title: string }) {
  return (
    <div className="absolute inset-x-0 bottom-0" title={title}>
      <div className="h-2 overflow-hidden rounded-full bg-[var(--hm-chip)]">
        <div className="ca-grow h-full rounded-full" style={{ width: `${Math.max(2, Math.min(100, pct))}%`, background: color }} />
      </div>
      <div className="mt-1 text-right text-[10px] font-semibold tabular-nums text-[var(--hm-muted)]">{Math.round(pct)}%</div>
    </div>
  );
}
