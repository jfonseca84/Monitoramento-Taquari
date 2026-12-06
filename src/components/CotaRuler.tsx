import React from 'react';
import { STATUS_COLORS, MUTED, formatLevel } from './homeTheme';

interface CotaRulerProps {
  /** Título do bloco (ex.: "Cotas de referência em Lajeado"); a régua fica na mesma linha do resumo e a barra logo abaixo */
  title: React.ReactNode;
  /** Versão pequena, em uma coluna só, para dentro do painel de vidro (teste ?agua=1) */
  compacto?: boolean;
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

// "Régua das cotas", compacta: o título do bloco e o resumo ("X m para a cota de inundação · P% da cota") dividem a mesma linha e a barra fina fica logo
// abaixo, com o marcador no nível atual. A partir de 640 px a barra começa ao lado do título e ocupa 88% da largura restante, com o resumo em cima dela, alinhado à ponta direita da barra; no celular fica empilhado (título, resumo, barra). Sem números sob a barra: os cartões das cotas, logo abaixo, já trazem os valores na mesma cor de cada faixa.
export const CotaRuler: React.FC<CotaRulerProps> = ({ title, level, attention, alert, flood, compacto }) => {
  const g = rulerGeometry(level, attention, alert, flood);
  if (!g) return <div className="text-sm font-light">{title}</div>;
  const over = g.missing < 0;
  const gap = formatLevel(Math.abs(g.missing));
  const resumo = over
    ? `Nível ${formatLevel(level)} m, ${gap} m acima da cota de inundação (${formatLevel(flood)} m)`
    : `Nível ${formatLevel(level)} m, faltam ${gap} m para a cota de inundação (${formatLevel(flood)} m), ${g.pct}% da cota`;
  if (compacto) {
    return (
      <div data-testid="cota-ruler-painel" className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3 text-[12px] leading-none whitespace-nowrap">
          <span className="font-light">{title}</span>
          <span>
            <span className="font-extrabold">{gap} m{over ? ' acima' : ''}</span> {over ? 'da' : 'para a'} cota de inundação
            <span className="ml-1 opacity-80">· {g.pct}%</span>
          </span>
        </div>
        <div role="img" aria-label={resumo} className="relative h-[7px]">
          <div className="flex h-[7px] rounded-[3px] overflow-hidden">
            {g.zones.map((z) => (
              <div key={z.key} style={{ width: `${z.width}%`, backgroundColor: STATUS_COLORS[z.key] }} />
            ))}
          </div>
          <div
            className="absolute -top-[3px] w-[3px] h-[13px] rounded-[2px] bg-[var(--hm-text)] shadow-[0_0_0_1.5px_var(--hm-bg-edge,rgba(255,255,255,0.7))]"
            style={{ left: `calc(${g.marker}% - 1.5px)` }}
          />
        </div>
      </div>
    );
  }
  return (
    <div data-testid="cota-ruler" className="grid grid-cols-1 items-baseline gap-y-1.5 sm:grid-cols-[auto_1fr] sm:gap-x-4 sm:gap-y-1">
      <div className="col-start-1 row-start-1 text-sm font-light sm:row-start-2 sm:self-center sm:leading-none">{title}</div>
      <div className="col-start-1 row-start-2 text-[13px] leading-snug sm:col-start-2 sm:row-start-1 sm:w-[88%] sm:text-right sm:leading-none">
        {over ? (
          <>
            <span className="font-extrabold">{gap} m acima</span> da cota de inundação
          </>
        ) : (
          <>
            <span className="font-extrabold">{gap} m</span> para a cota de inundação
          </>
        )}
        <span className={`ml-1.5 text-[12px] ${MUTED}`}>· {g.pct}% da cota</span>
      </div>
      <div
        role="img"
        aria-label={resumo}
        className="relative col-span-1 row-start-3 h-[10px] mb-1 sm:col-start-2 sm:row-start-2 sm:mb-0 sm:self-center sm:w-[88%]"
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
