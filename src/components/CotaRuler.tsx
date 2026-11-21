import React from 'react';
import { STATUS_COLORS, MUTED, formatLevel } from './homeTheme';

interface CotaRulerProps {
  /** Título do bloco (ex.: "Cotas de referência em Lajeado"); a régua fica na mesma linha do resumo e a barra logo abaixo */
  title: React.ReactNode;
  level: number;
  /** Cotas da estação (m): atenção, alerta e inundação. Atenção pode ser igual ao alerta (então a faixa amarela some). */
  attention: number;
  alert: number;
  flood: number;
}

const STATUS_KEYS = ['normal', 'atencao', 'alerta', 'inundacao'] as const;

export interface RulerGeometry {
  max: number;
  marker: number; // % da largura
  zones: { key: (typeof STATUS_KEYS)[number]; from: number; width: number }[]; // % da largura
  ticks: { value: number; at: number }[]; // % da largura
  pct: number; // % da cota de inundação (nível ÷ cota)
  missing: number; // m que faltam para a cota de inundação (negativo = acima dela)
}

// Régua de 0 até um pouco além da cota de inundação (ou do nível, se o rio já passou dela), dividida nas faixas de cota da estação.
export function rulerGeometry(level: number, attention: number, alert: number, flood: number): RulerGeometry | null {
  if (![level, attention, alert, flood].every((n) => Number.isFinite(n)) || flood <= 0 || level < 0) return null;
  const max = Math.max(flood * 1.1, level * 1.03);
  const at = (v: number) => Math.max(0, Math.min(100, (v / max) * 100));
  const a = Math.min(attention, alert, flood);
  const b = Math.min(Math.max(alert, a), flood);
  const bounds: [(typeof STATUS_KEYS)[number], number, number][] = [
    ['normal', 0, a],
    ['atencao', a, b],
    ['alerta', b, flood],
    ['inundacao', flood, max]
  ];
  const zones = bounds
    .map(([key, from, to]) => ({ key, from: at(from), width: at(to) - at(from) }))
    .filter((z) => z.width > 0.05);
  const tickValues = Array.from(new Set([a, b, flood].filter((v) => v > 0)));
  return {
    max,
    marker: at(level),
    zones,
    ticks: tickValues.map((v) => ({ value: v, at: at(v) })),
    pct: Math.round((level / flood) * 100),
    missing: flood - level
  };
}

// "Régua das cotas", compacta: o título do bloco e o resumo ("Faltam X m para a cota de inundação · P% da cota") dividem a mesma linha e a barra fina fica logo
// abaixo, com o marcador no nível atual. Em tela baixa e larga (altura até 820 px e largura de 900 px ou mais) tudo vai numa linha só: título | barra | resumo. Sem números sob a barra: os cartões das cotas, logo abaixo, já trazem os valores na mesma cor de cada faixa.
export const CotaRuler: React.FC<CotaRulerProps> = ({ title, level, attention, alert, flood }) => {
  const g = rulerGeometry(level, attention, alert, flood);
  if (!g) return <div className="text-sm font-light">{title}</div>;
  const over = g.missing < 0;
  const gap = formatLevel(Math.abs(g.missing));
  const resumo = over
    ? `Nível ${formatLevel(level)} m, ${gap} m acima da cota de inundação (${formatLevel(flood)} m)`
    : `Nível ${formatLevel(level)} m, faltam ${gap} m para a cota de inundação (${formatLevel(flood)} m), ${g.pct}% da cota`;
  return (
    <div data-testid="cota-ruler" className="flex flex-wrap items-center gap-x-4 gap-y-2 [@media(max-height:820px)_and_(min-width:900px)]:gap-y-0">
      <div className="order-1 text-sm font-light">{title}</div>
      <div className="order-2 ml-auto text-[13px] leading-snug [@media(max-height:820px)_and_(min-width:900px)]:order-3 [@media(max-height:820px)_and_(min-width:900px)]:ml-0">
        {over ? (
          <>
            <span className="font-extrabold">{gap} m acima</span> da cota de inundação
          </>
        ) : (
          <>
            Faltam <span className="font-extrabold">{gap} m</span> para a cota de inundação
          </>
        )}
        <span className={`ml-1.5 text-[12px] ${MUTED}`}>· {g.pct}% da cota</span>
      </div>
      <div
        role="img"
        aria-label={resumo}
        className="order-3 relative h-[10px] basis-full mb-1 [@media(max-height:820px)_and_(min-width:900px)]:order-2 [@media(max-height:820px)_and_(min-width:900px)]:basis-0 [@media(max-height:820px)_and_(min-width:900px)]:grow [@media(max-height:820px)_and_(min-width:900px)]:min-w-[140px] [@media(max-height:820px)_and_(min-width:900px)]:mb-0"
      >
        <div className="flex h-[10px] rounded-[3px] overflow-hidden">
          {g.zones.map((z) => (
            <div key={z.key} style={{ width: `${z.width}%`, backgroundColor: STATUS_COLORS[z.key] }} />
          ))}
        </div>
        {g.ticks.map((t) => (
          <span key={t.value} aria-hidden="true" className="absolute top-0 h-[10px] w-px bg-white/60" style={{ left: `${t.at}%` }} />
        ))}
        <div
          className="absolute -top-[4px] w-[3px] h-[18px] rounded-[2px] bg-[var(--hm-text)] shadow-[0_0_0_1.5px_var(--hm-bg-edge,rgba(255,255,255,0.7))]"
          style={{ left: `calc(${g.marker}% - 1.5px)` }}
        />
      </div>
    </div>
  );
};
