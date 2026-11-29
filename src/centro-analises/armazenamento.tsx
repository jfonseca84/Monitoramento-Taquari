import React, { useEffect, useState } from 'react';
import { CloudRain, Database, Droplets, Gauge, HardDriveDownload, Waves } from 'lucide-react';
import { STATUS_COLORS } from '../components/homeTheme';
import { ViewCtx } from './ctx';
import { SaudeDadosPanel } from './saude-dados';
import { daysBetween, fmt, fmtDate, fmtDateTime, fmtInt } from './stats';
import { COLOR, Empty, Notice, Panel, Pill, Stat, Strip, useFillHeight } from './ui';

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
      {coverage === undefined && <Empty loading height={200}>Consultando o banco…</Empty>}
      {coverage === null && (
        <Panel accent={COLOR.flow} kicker="Inventário" title="indisponível">
          <Empty height={140}>O inventário vem da rota <code className="mx-1">/api/analise/cobertura</code>, que só existe depois que o servidor novo for publicado.</Empty>
        </Panel>
      )}
      {coverage && <InventarioTela coverage={coverage} maxRows={maxRows} gMin={gMin} gMax={gMax} pos={pos} />}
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

/* ------------------------------------------------------------------ */
/* Tela do inventário: mesmo estilo da tela pública "Centro de Análises em construção" (painel escuro, disco gravando, contadores) */
const nf = new Intl.NumberFormat('pt-BR');
function useCountUp(target: number | null, ms = 1600): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (target === null) return;
    const t0 = Date.now();
    const id = setInterval(() => {
      const q = Math.min(1, (Date.now() - t0) / ms);
      setV(Math.round(target * (1 - Math.pow(1 - q, 3))));
      if (q >= 1) clearInterval(id);
    }, 40);
    return () => clearInterval(id);
  }, [target, ms]);
  return target === null ? 0 : v;
}
function Counter({ value, className }: { value: number | null; className?: string }) {
  const v = useCountUp(value);
  return <span className={className}>{value === null ? '—' : nf.format(v)}</span>;
}

const INV_CSS = `
@keyframes inv-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}
@keyframes inv-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.8)}}
@keyframes inv-blink{0%,49%{opacity:1}50%,100%{opacity:0}}
@keyframes inv-scan{0%{transform:translateX(-100%)}100%{transform:translateX(200%)}}
@keyframes inv-rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes inv-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.inv-root{--iv-bg:linear-gradient(160deg,#FFFFFF 0%,#F3F7FB 55%,#E6F1F6 100%);--iv-text:#0B2545;--iv-soft:#27405F;--iv-muted:#5A6B80;--iv-line:#D3DBE5;--iv-card:#FFFFFF;--iv-band:#EEF2F6;--iv-track:#DCE4EC;--iv-acc:#0E8FA0;--iv-pill-bg:rgba(14,143,160,.1);--iv-pill-bd:rgba(14,143,160,.35);--iv-keep-bg:rgba(63,164,106,.16);--iv-keep:#2C7A4E;--iv-ow-bg:rgba(233,193,69,.25);--iv-ow:#8A6410;--iv-shadow:0 14px 40px -28px rgba(11,37,69,.35)}
html.dark .inv-root{--iv-bg:linear-gradient(160deg,#0F1822 0%,#1B222B 55%,#12303F 100%);--iv-text:#FFFFFF;--iv-soft:#E2E8F0;--iv-muted:#94A3B8;--iv-line:rgba(255,255,255,.1);--iv-card:rgba(255,255,255,.04);--iv-band:rgba(0,0,0,.15);--iv-track:rgba(255,255,255,.1);--iv-acc:#67E8F9;--iv-pill-bg:rgba(103,232,249,.1);--iv-pill-bd:rgba(103,232,249,.3);--iv-keep-bg:rgba(63,164,106,.22);--iv-keep:#7DCB9A;--iv-ow-bg:rgba(233,193,69,.2);--iv-ow:#E9C145;--iv-shadow:0 20px 60px -30px rgba(0,0,0,.7)}
`;

function InventarioTela({ coverage, maxRows, gMin, gMax, pos }: { coverage: NonNullable<ViewCtx['coverage']>; maxRows: number; gMin: number; gMax: number; pos: (iso: string | null) => number }) {
  const ok = coverage.filter((r) => r.available);
  const total = ok.reduce((a, r) => a + (r.rows ?? 0), 0);
  const lastAt = ok.map((r) => (r.lastAt ? new Date(r.lastAt).getTime() : 0)).reduce((a, b) => Math.max(a, b), 0);
  const permanent = ok.filter((r) => r.retention === 'permanente').length;
  // em telas altas o painel ocupa a altura toda (os cartões crescem junto), sem sobrar vazio embaixo
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(420, 12);
  return (
    <div ref={fillRef} style={{ ['--fh' as string]: `${fillH}px`, background: 'var(--iv-bg)', boxShadow: 'var(--iv-shadow)' }} className="inv-root relative flex flex-col overflow-hidden rounded-[20px] border border-[var(--iv-line)] text-[var(--iv-text)] lg:min-h-[var(--fh)]">
      <style>{INV_CSS}</style>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1/3 opacity-[.07]" style={{ background: 'linear-gradient(90deg,transparent,var(--iv-acc),transparent)', animation: 'inv-scan 9s linear infinite' }} />
      <div className="relative flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3 sm:px-7">
        <div className="flex min-w-0 items-center gap-4">
          <span className="relative flex h-[64px] w-[64px] shrink-0 items-center justify-center" aria-hidden>
            <span className="absolute inset-0 rounded-full" style={{ animation: 'inv-spin 1.6s linear infinite', background: 'conic-gradient(from 0deg, transparent 0 25%, rgba(34,211,238,0.45) 60%, #22D3EE 100%)', WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 4.5px))', mask: 'radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 4.5px))' }} />
            <span className="flex h-[46px] w-[46px] items-center justify-center rounded-full bg-[#22D3EE]/20 text-[#22D3EE]"><HardDriveDownload size={24} strokeWidth={2.3} /></span>
          </span>
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em]" style={{ borderColor: 'var(--iv-pill-bd)', background: 'var(--iv-pill-bg)', color: 'var(--iv-acc)' }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--iv-acc)', animation: 'inv-pulse 1.4s ease-in-out infinite' }} />Gravando<span style={{ animation: 'inv-blink 1s steps(1) infinite' }}>_</span>
            </div>
            <h2 className="m-0 mt-1 text-[20px] font-extrabold leading-tight sm:text-[24px]">Inventário <span style={{ color: 'var(--iv-acc)' }}>do banco de dados</span></h2>
            <p className="m-0 mt-0.5 max-w-[760px] text-[11.5px] leading-snug text-[var(--iv-soft)]">O que o banco realmente guarda. A pesquisa só compara o que é <strong className="text-[var(--iv-text)]">histórico permanente</strong>; o que é &ldquo;sobrescrito&rdquo; serve para mostrar no site, mas não deixa rastro para comparar depois.</p>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--iv-muted)]">Linhas já gravadas</div>
          <Counter value={total} className="text-[34px] font-black leading-none tabular-nums text-[var(--iv-text)] sm:text-[40px]" />
          <div className="mt-0.5 text-[11px] text-[var(--iv-muted)]">{ok.length} conjuntos · {permanent} permanentes{lastAt > 0 ? ` · última gravação ${new Date(lastAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}</div>
        </div>
      </div>
      <div className="relative grid flex-1 grid-cols-1 gap-2 border-t border-[var(--iv-line)] bg-[var(--iv-band)] p-3 sm:grid-cols-2 sm:px-5 xl:auto-rows-fr xl:grid-cols-3 xl:gap-3">
        {coverage.map((r, i) => {
          const span = daysBetween(r.firstAt, r.lastAt);
          const keep = r.retention === 'permanente';
          const accent = r.kind === 'medido' ? '#3B9BF0' : '#A78BFA';
          return (
            <div key={r.table} className="flex flex-col justify-center rounded-xl border border-[var(--iv-line)] bg-[var(--iv-card)] px-3 py-2 xl:px-4" style={{ borderLeft: `3px solid ${accent}`, animation: `inv-rise .5s cubic-bezier(.2,.7,.2,1) ${0.05 + i * 0.05}s both` }} title={r.note}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-bold text-[var(--iv-text)] xl:text-[clamp(12px,1.7vh,15px)]">
                  <span className="shrink-0" style={{ color: accent }}>{ICON[r.table] ?? <Database size={16} />}</span>
                  <span className="truncate">{r.label}</span>
                </div>
                <span className="shrink-0 rounded-full px-2 py-[1px] text-[9.5px] font-extrabold uppercase tracking-[0.05em]" style={{ background: keep ? 'var(--iv-keep-bg)' : 'var(--iv-ow-bg)', color: keep ? 'var(--iv-keep)' : 'var(--iv-ow)' }}>{keep ? 'Permanente' : r.retention === 'janela' ? 'Janela 2 dias' : 'Sobrescrito'}</span>
              </div>
              {r.available ? (
                <>
                  <div className="mt-1 flex items-end justify-between gap-2">
                    <Counter value={r.rows ?? 0} className="text-[24px] font-black leading-none tabular-nums text-[var(--iv-text)] xl:text-[clamp(24px,3.8vh,44px)]" />
                    <div className="text-right text-[10.5px] xl:text-[clamp(10.5px,1.5vh,13px)] leading-tight text-[var(--iv-muted)]"><b className="text-[var(--iv-soft)]">{span === null ? 'N/D' : `${fmt(span, 0)} dias`}</b> · {r.kind === 'medido' ? 'medido' : 'previsto'}<br />último {fmtDateTime(r.lastAt)}</div>
                  </div>
                  <div className="relative mt-1.5 h-1.5 rounded-full bg-[var(--iv-track)] xl:mt-[1.2vh] xl:h-[clamp(6px,.9vh,10px)]" title={`de ${fmtDateTime(r.firstAt)} até ${fmtDateTime(r.lastAt)}`}>
                    <div className="absolute inset-y-0 origin-left rounded-full" style={{ left: `${pos(r.firstAt)}%`, width: `${Math.max(1.5, pos(r.lastAt) - pos(r.firstAt))}%`, background: accent, animation: 'inv-grow 1.2s ease-out both' }} />
                  </div>
                  <div className="mt-0.5 flex justify-between text-[9px] xl:text-[clamp(9px,1.3vh,12px)] font-semibold tabular-nums text-[var(--iv-muted)]"><span>{fmtDate(new Date(gMin).toISOString())}</span><span>{fmt(((r.rows ?? 0) / maxRows) * 100, 0)}% da maior tabela</span><span>{fmtDate(new Date(gMax).toISOString())}</span></div>
                </>
              ) : (
                <div className="mt-2 text-[11.5px] text-[var(--iv-muted)]" title={r.error}>Tabela ainda não criada no banco{r.table === 'rain_forecast_runs' ? ' (aplicar a migração 033)' : ''}.</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
