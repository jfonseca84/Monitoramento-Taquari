import React from 'react';
import { Info } from 'lucide-react';

// Peças visuais do Centro de Análises. Usam as variáveis de tema do site (--hm-*), então seguem claro/escuro.
// Cores dos gráficos: paleta categórica validada (ordem fixa, passo para fundo escuro e para fundo claro).
// Cada tipo de dado tem SEMPRE a mesma cor, em todas as telas: nível = azul, projeção = laranja, chuva = verde-água,
// vazão = violeta, solo = âmbar.

export const THEME_CSS = `
.ca-root{
  --c-level:#3987e5; --c-proj:#d95926; --c-rain:#199e70; --c-flow:#9085e9; --c-soil:#c98500; --c-pink:#d55181; --c-red:#e66767;
  --c-ok:#3FA46A; --c-att:#E9C145; --c-alert:#E0873A; --c-flood:#D9483B;
}
html.light .ca-root{
  --c-level:#2a78d6; --c-proj:#eb6834; --c-rain:#1baf7a; --c-flow:#6250d6; --c-soil:#c98500; --c-pink:#e87ba4; --c-red:#e34948;
}
.ca-root .recharts-surface{overflow:visible}
.ca-stack>section:nth-of-type(odd){background:var(--hm-b)}
.ca-stack>section:nth-of-type(even){background:var(--hm-a)}
.ca-card{background:color-mix(in srgb,var(--hm-text) 5%,transparent);border:1px solid var(--hm-line);border-radius:10px}
.ca-root .recharts-cartesian-axis-tick-value{font-family:inherit}
.ca-glow{filter:drop-shadow(0 0 5px color-mix(in srgb, currentColor 55%, transparent))}
@keyframes ca-pulse{0%{transform:scale(1);opacity:.55}100%{transform:scale(2.6);opacity:0}}
.ca-pulse{transform-box:fill-box;transform-origin:center;animation:ca-pulse 1.8s ease-out infinite}
@media (prefers-reduced-motion: reduce){.ca-pulse{animation:none}}
`;

export const AXIS = { fontSize: 11, fill: 'var(--hm-muted)' } as const;
export const GRID = 'var(--hm-line-soft)';

export const COLOR = {
  level: 'var(--c-level)',
  proj: 'var(--c-proj)',
  rain: 'var(--c-rain)',
  flow: 'var(--c-flow)',
  soil: 'var(--c-soil)',
  ok: 'var(--c-ok)',
  attention: 'var(--c-att)',
  alert: 'var(--c-alert)',
  flood: 'var(--c-flood)',
  muted: 'var(--hm-muted)',
};

// Três primeiras posições da paleta categórica: validadas para convivência em qualquer tipo de gráfico
export const MODEL_COLORS: Record<string, string> = { ecmwf_ifs025: 'var(--c-level)', icon_global: 'var(--c-proj)', gfs_global: 'var(--c-rain)' };
export const MODEL_LABELS: Record<string, string> = { ecmwf_ifs025: 'ECMWF (europeu)', icon_global: 'ICON (alemão)', gfs_global: 'GFS (americano)' };
export const DAM_COLORS: Record<string, string> = { UHCA: 'var(--c-level)', UHMC: 'var(--c-proj)', UHQJ: 'var(--c-rain)' };

export const SECTION_PAD = 'px-5 sm:pr-9 sm:pl-[clamp(24px,5vw,86px)] lg:pl-[86px]';

/** Faixa de largura total, no mesmo padrão das seções da página inicial (fundo alterna entre A e B). */
export function Panel({ title, kicker, subtitle, right, children, className = '' }: { key?: React.Key; title?: React.ReactNode; kicker?: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; accent?: string; className?: string }) {
  return (
    <section className={`${SECTION_PAD} ${title ? 'py-9' : 'py-6'} text-[var(--hm-text)] ${className}`}>
      {(title || right) && (
        <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 leading-[1.2]">
            {kicker && <div className="text-lg font-light">{kicker}</div>}
            {title && <h2 className="text-[26px] font-extrabold">{title}</h2>}
            {subtitle && <p className="mt-1.5 max-w-[70ch] text-[13px] font-normal leading-snug text-[var(--hm-muted)]">{subtitle}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

/** Faixa fina para avisos, entre as seções (não entra na alternância de fundo). */
export function Strip({ children }: { children: React.ReactNode }) {
  return <div className={`${SECTION_PAD} bg-[var(--hm-a)] py-3`}>{children}</div>;
}

export function Stat({ label, value, unit, hint, color, big }: { key?: React.Key; label: string; value: string; unit?: string; hint?: React.ReactNode; color?: string; big?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border-l-[3px] pl-3" style={{ borderLeftColor: color || 'var(--hm-line)' }}>
      <span className="text-[12px] font-semibold text-[var(--hm-soft)]">{label}</span>
      <span className="flex items-baseline gap-1">
        <span className={`font-extrabold leading-none tracking-[-0.02em] tabular-nums text-[var(--hm-text)] ${big ? 'text-[30px] 2xl:text-[38px]' : 'text-[22px] 2xl:text-[26px]'}`}>{value}</span>
        {unit && value !== 'N/D' && <span className="text-[13px] font-bold text-[var(--hm-muted)]">{unit}</span>}
      </span>
      {hint && <span className="mt-0.5 text-[11.5px] leading-snug text-[var(--hm-muted)]">{hint}</span>}
    </div>
  );
}

export function Notice({ children, tone = 'info' }: { children: React.ReactNode; tone?: 'info' | 'warn' }) {
  const color = tone === 'warn' ? 'var(--hm-warn)' : 'var(--hm-accent)';
  return (
    <div className="flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[12.5px] leading-snug text-[var(--hm-soft)]" style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, background: `color-mix(in srgb, ${color} 9%, transparent)` }}>
      <Info size={15} className="mt-[1px] shrink-0" style={{ color }} />
      <div>{children}</div>
    </div>
  );
}

export function Empty({ children, height = 120 }: { children: React.ReactNode; height?: number }) {
  return (
    <div className="flex items-center justify-center rounded-lg border border-dashed border-[var(--hm-line)] px-4 py-6 text-center text-[13px] leading-snug text-[var(--hm-muted)]" style={{ minHeight: height }}>
      {children}
    </div>
  );
}

export function Pill({ children, color }: { children: React.ReactNode; color?: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[11px] font-extrabold" style={{ background: color ? `color-mix(in srgb, ${color} 20%, transparent)` : 'var(--hm-chip)', color: color ? `color-mix(in srgb, ${color} 70%, var(--hm-text))` : 'var(--hm-soft)' }}>
      {children}
    </span>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean; box?: boolean }[] }) {
  return (
    <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--hm-soft)]">
          {it.box
            ? <span className="h-3 w-3 rounded-[3px]" style={{ background: it.color, opacity: 0.45 }} />
            : <span className="h-[3px] w-5 rounded-full" style={{ background: it.dashed ? `repeating-linear-gradient(90deg, ${it.color} 0 5px, transparent 5px 8px)` : it.color }} />}
          {it.label}
        </span>
      ))}
    </div>
  );
}

export function TipBox({ title, rows }: { title: string; rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="min-w-[150px] rounded-lg border border-[var(--hm-line)] bg-[var(--hm-a)] px-3 py-2 text-[12px] shadow-xl">
      <div className="mb-1 font-extrabold text-[var(--hm-text)]">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-4 py-[1px]">
          <span className="inline-flex items-center gap-1.5 text-[var(--hm-muted)]">
            {r.color && <span className="h-2 w-2 rounded-full" style={{ background: r.color }} />}
            {r.label}
          </span>
          <span className="font-bold tabular-nums text-[var(--hm-text)]">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-[var(--hm-line)] bg-[var(--hm-chip)] p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          className={`rounded-md px-3 py-1.5 text-[12px] font-extrabold transition-colors ${o.value === value ? 'bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)] shadow-sm' : 'text-[var(--hm-soft)] hover:text-[var(--hm-text)]'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Termômetro do nível: faixas normal / atenção / alerta / inundação e o marcador do nível atual. */
export function LevelGauge({ level, normal, attention, alert, flood }: { level: number | null; normal?: number | null; attention?: number | null; alert?: number | null; flood?: number | null }) {
  if (level === null || attention == null || alert == null || flood == null) return null;
  const min = Math.min(normal ?? attention * 0.7, level) - (flood - attention) * 0.15;
  const max = Math.max(flood + (flood - alert), level + 0.3);
  const pct = (v: number) => `${Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100))}%`;
  const zones = [
    { from: min, to: attention, color: COLOR.ok },
    { from: attention, to: alert, color: COLOR.attention },
    { from: alert, to: flood, color: COLOR.alert },
    { from: flood, to: max, color: COLOR.flood },
  ];
  const marks = [
    { v: attention, label: 'Atenção', color: COLOR.attention },
    { v: alert, label: 'Alerta', color: COLOR.alert },
    { v: flood, label: 'Inundação', color: COLOR.flood },
  ];
  return (
    <div className="pt-7">
      <div className="relative h-3 rounded-full" style={{ background: 'var(--hm-chip)' }}>
        {zones.map((z) => (
          <div key={z.from} className="absolute inset-y-0 first:rounded-l-full last:rounded-r-full" style={{ left: pct(z.from), width: `calc(${pct(z.to)} - ${pct(z.from)})`, background: z.color, opacity: 0.85 }} />
        ))}
        <div className="absolute -top-[26px] -translate-x-1/2 text-center" style={{ left: pct(level) }}>
          <div className="rounded-md bg-[var(--hm-sel-bg)] px-1.5 py-[1px] text-[11px] font-extrabold tabular-nums text-[var(--hm-sel-text)]">{level.toFixed(2).replace('.', ',')} m</div>
          <div className="mx-auto h-0 w-0 border-x-4 border-t-[5px] border-x-transparent border-t-[var(--hm-sel-bg)]" />
        </div>
        <div className="absolute top-1/2 h-5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--hm-sel-bg)] shadow" style={{ left: pct(level) }} />
      </div>
      <div className="relative mt-1.5 h-4">
        {marks.map((m) => (
          <div key={m.label} className="absolute -translate-x-1/2 text-[11px] font-bold tabular-nums text-[var(--hm-soft)]" style={{ left: pct(m.v) }}>
            {m.v.toFixed(1).replace('.', ',')}
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {marks.map((m) => (
          <span key={m.label} className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--hm-soft)]">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: m.color }} />
            {m.label} {m.v.toFixed(1).replace('.', ',')} m
          </span>
        ))}
      </div>
    </div>
  );
}
