import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CalendarClock, Info } from 'lucide-react';

/**
 * Altura livre da tela abaixo de um elemento, dentro da área rolável do Centro (computador).
 * Serve para cada seção do submenu ocupar a tela toda sem precisar rolar. No celular devolve `min`.
 */
/** Número que sobe (ou desce) animado até o valor novo. Texto que não for número aparece como veio. Respeita "reduzir movimento". */
export function AnimatedText({ text }: { text: React.ReactNode }) {
  const str = typeof text === 'string' || typeof text === 'number' ? String(text) : null;
  const m = str ? /^([+−-]?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(str) : null;
  const target = m ? Number(`${m[2].replace(/\./g, '')}.${m[3] ?? '0'}`) : null;
  const dec = m ? (m[3]?.length ?? 0) : 0;
  const [shown, setShown] = useState<number | null>(target === null ? null : 0);
  const from = useRef<number>(0);
  useEffect(() => {
    if (target === null) { setShown(null); return; }
    const calm = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const start = from.current;
    if (calm || start === target) { from.current = target; setShown(target); return; }
    let raf = 0; const t0 = performance.now(); const dur = 900;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      const cur = start + (target - start) * e; from.current = cur; setShown(cur);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  if (!m || target === null || shown === null) return <>{text}</>;
  return <>{m[1]}{shown.toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec })}</>;
}

/**
 * Troca sutil de número: só os dígitos que mudaram se dissolvem no lugar (o antigo sobe/desce e some, o novo entra), sem contar de zero.
 * Transição "Number subtle change" do transitions.dev (https://transitions.dev) — mantido o crédito conforme a licença.
 * Texto que não for número aparece como veio. Respeita "reduzir movimento" (a regra .t-subtle-* no THEME_CSS).
 */
export function SubtleNumber({ text }: { text: string }) {
  const prev = useRef<string>(text);
  const before = prev.current;
  useEffect(() => { prev.current = text; }, [text]);
  const num = (v: string) => Number(v.replace(/\./g, '').replace(',', '.').replace('−', '-'));
  const changed = before !== text && before.length === text.length;
  const dir = num(text) >= num(before) ? 1 : -1;
  return (
    <span className={`t-subtle-number${changed ? ' is-animating' : ''}`} style={{ ['--subtle-dir' as string]: dir }}>
      {text.split('').map((ch, i) => {
        if (!changed || ch === before[i]) return <React.Fragment key={`${i}-${ch}`}>{ch}</React.Fragment>;
        return (
          <span key={`${i}-${ch}-${before[i]}`} className="t-subtle-slot">
            <span className="t-subtle-new">{ch}</span>
            <span className="t-subtle-old" aria-hidden>{before[i]}</span>
          </span>
        );
      })}
    </span>
  );
}

/** Altura atual (px) de um bloco que se estica no espaço livre; usada para o gráfico preencher o bloco */
export function useBoxHeight<T extends HTMLElement>(min = 200): [(el: T | null) => void, number] {
  const [el, setEl] = useState<T | null>(null);
  const [h, setH] = useState(min);
  useLayoutEffect(() => {
    if (!el) return;
    const calc = () => setH(Math.max(min, Math.floor(el.getBoundingClientRect().height)));
    calc(); const ro = new ResizeObserver(calc); ro.observe(el);
    return () => ro.disconnect();
  }, [el, min]);
  return [setEl, h];
}

export function useFillHeight<T extends HTMLElement>(min = 360, bottom = 12): [(el: T | null) => void, number] {
  // Ref por função: o elemento pode aparecer só depois de carregar os dados
  const [el, setEl] = useState<T | null>(null);
  const [h, setH] = useState(min);
  useLayoutEffect(() => {
    if (!el) return;
    const box = el.closest('[data-main-scroll]') as HTMLElement | null;
    const calc = () => {
      if (!box || !window.matchMedia('(min-width:1024px)').matches) { setH(min); return; }
      const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      const pb = parseFloat(getComputedStyle(box).paddingBottom) || 0;
      setH(Math.max(min, Math.floor(box.clientHeight - pb - top - bottom)));
    };
    calc();
    const ro = new ResizeObserver(calc);
    if (box) { ro.observe(box); Array.from(box.children).forEach((c) => { if (c !== el) ro.observe(c); }); }
    window.addEventListener('resize', calc);
    return () => { ro.disconnect(); window.removeEventListener('resize', calc); };
  }, [el, min, bottom]);
  return [setEl, h];
}

// Peças visuais do Centro de Análises. Usam as variáveis de tema do site (--hm-*), então seguem claro/escuro.
// Cores dos gráficos: paleta categórica validada (ordem fixa, passo para fundo escuro e para fundo claro).
// Cada tipo de dado tem SEMPRE a mesma cor, em todas as telas: nível = azul, projeção = laranja, chuva = verde-água,
// vazão = violeta, solo = âmbar.

export const THEME_CSS = `
.ca-root{
  --c-level:#3987e5; --c-proj:#d95926; --c-rain:#199e70; --c-flow:#9085e9; --c-soil:#c98500; --c-pink:#d55181; --c-red:#e66767;
  --c-ok:#3FA46A; --c-att:#E9C145; --c-alert:#E0873A; --c-flood:#D9483B;
}
html.light .ca-root:not(.hm-dark){
  --c-level:#2a78d6; --c-proj:#eb6834; --c-rain:#1baf7a; --c-flow:#6250d6; --c-soil:#c98500; --c-pink:#e87ba4; --c-red:#e34948;
  /* Tema branco: o painel é branco e os cards dentro dele usam um cinza azulado bem claro; seletores e etiquetas, um azul clarinho */
  --hm-b:#EEF2F6; --hm-chip:#E3EDF8; --hm-hover:#E3EDF8;
}
.ca-root .recharts-surface{overflow:visible}
/* Painel tipo dashboard: fundo B (tela) com cartões A; 12 colunas, cartões lado a lado a partir de 1280 px */
.ca-stack{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:12px;padding:12px 12px 4px;background:var(--hm-b)}
@media (min-width:640px){.ca-stack{gap:14px;padding:16px 20px 6px}}
@media (min-width:1024px){.ca-stack{padding:18px 24px 8px}}
.ca-stack>*{grid-column:1/-1;min-width:0}
@media (min-width:1280px){.ca-stack>.ca-half{grid-column:span 6}.ca-stack>.ca-s5{grid-column:span 5}.ca-stack>.ca-s7{grid-column:span 7}.ca-stack>.ca-s4{grid-column:span 4}.ca-stack>.ca-s8{grid-column:span 8}.ca-stack>.ca-c9{grid-column:span 9}.ca-stack>.ca-c3{grid-column:span 3}.ca-stack>.ca-left{grid-column:1/span 5}.ca-stack>.ca-right{grid-column:6/span 7;grid-row:1/span 2}.ca-stack>.ca-right3{grid-column:6/span 7;grid-row:1/span 2}}
.ca-panel,.ca-tile{animation:ca-rise .55s cubic-bezier(.2,.7,.2,1) both}
@keyframes ca-rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.ca-stack>*:nth-child(2){animation-delay:.07s}.ca-stack>*:nth-child(3){animation-delay:.14s}.ca-stack>*:nth-child(4){animation-delay:.21s}.ca-stack>*:nth-child(n+5){animation-delay:.28s}
.ca-tile:nth-child(2){animation-delay:.12s}.ca-tile:nth-child(3){animation-delay:.18s}.ca-tile:nth-child(4){animation-delay:.24s}.ca-tile:nth-child(5){animation-delay:.3s}.ca-tile:nth-child(n+6){animation-delay:.36s}
.ca-grow{transform-origin:left center;animation:ca-grow .95s .35s cubic-bezier(.2,.7,.2,1) both}
@keyframes ca-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@media (prefers-reduced-motion:reduce){.ca-panel,.ca-tile,.ca-grow{animation:none!important}}
.ca-panel{background:var(--hm-a);border:1px solid var(--hm-line);border-radius:14px;box-shadow:0 1px 2px rgba(15,23,32,.06),0 6px 18px -10px rgba(15,23,32,.22)}
.ca-card{background:var(--hm-b);border:1px solid var(--hm-line);border-radius:10px}
.ca-glow .recharts-area-curve{filter:none}
.ca-tile{background:var(--hm-b);border-radius:10px;border-top:1px solid var(--hm-line-soft);border-right:1px solid var(--hm-line-soft);border-bottom:1px solid var(--hm-line-soft)}
.ca-card .ca-tile{background:var(--hm-a)}
.ca-root .recharts-cartesian-axis-tick-value{font-family:inherit;font-variant-numeric:tabular-nums}
/* Menu à esquerda (azul): o fundo da página é branco e os cards ficam como estão */
.ca-onblue .ca-stack{background:transparent}
html.light .ca-onblue .ca-footer-white{background:#FFFFFF}
/* Alerta de vazão: o cartão pisca devagar (cerca de 1 vez a cada 1,6 s, bem abaixo do limite de 3 por segundo); com "reduzir movimento" fica fixo em vermelho */
@keyframes ca-alert-blink{0%,100%{box-shadow:0 0 0 0 rgba(217,72,59,0);background-color:rgba(217,72,59,.12)}50%{box-shadow:0 0 0 3px rgba(217,72,59,.55);background-color:rgba(217,72,59,.34)}}
.ca-alert-blink{animation:ca-alert-blink 1.6s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.ca-alert-blink{animation:none;box-shadow:0 0 0 2px rgba(217,72,59,.7);background-color:rgba(217,72,59,.24)!important}}
/* Aba Onda de cheia: design de centro de operações, em duas paletas (escura e branca), aplicadas só nesse painel.
   As cores de destaque vêm das variáveis --ops-*; o tema do site escolhe a paleta. */
.ca-ops{--hm-a:#FFFFFF;--hm-b:#EEF2F6;--hm-text:#0B2545;--hm-muted:#5A6B80;--hm-soft:#27405F;--hm-line:#D3DBE5;--hm-line-soft:#E4EAF1;--hm-chip:#EAF2FA;--hm-accent:#0E8FA0;--hm-warn:#B45F06;color:#0B2545;
  --ops-card:#EEF2F6;--ops-summary:#0B2545;--ops-line:#D3DBE5;--ops-cyan:#0AA5C9;--ops-amber:#E08A00;--ops-green:#16A34A;--ops-red:#E5322D;--ops-orange:#F26A1B}
.ca-ops.ca-panel{background:#F1F4F7;border-color:#D3DBE5}
/* Fundo dos painéis: cinza bem clarinho, para destacar da página branca */
.hm-light .ca-panel{--hm-a:#F1F4F7}
/* Onda de cheia no tema escuro: mesma paleta do site escuro (a aba tem paleta própria, que antes só existia em branco) */
html.dark .ca-ops{--hm-a:#2B333D;--hm-b:#222931;--hm-text:#FFFFFF;--hm-muted:#B4B9BF;--hm-soft:#D5D9DD;--hm-line:#3A434E;--hm-line-soft:#2E3742;--hm-chip:#343D48;--hm-accent:#4F9BD0;--hm-warn:#F0A43C;color:#fff;
  --ops-card:#222931;--ops-summary:#0E1A2A;--ops-line:#3A434E;--ops-cyan:#38BDF8;--ops-amber:#F59E0B;--ops-green:#34D399;--ops-red:#F87171;--ops-orange:#FB923C}
html.dark .ca-ops.ca-panel{background:#2B333D;border-color:#3A434E}
/* Cartão de leituras "gravando": ponto que pulsa, linha que varre as barras e a última barra piscando (bem abaixo de 3 vezes por segundo) */
@keyframes ca-rec-ring{0%{transform:scale(1);opacity:.6}100%{transform:scale(2.8);opacity:0}}
.ca-rec-ring{animation:ca-rec-ring 1.8s ease-out infinite}
@keyframes ca-rec-scan{0%{left:0;opacity:0}8%{opacity:.95}92%{opacity:.95}100%{left:calc(100% - 2px);opacity:0}}
.ca-rec-scan{animation:ca-rec-scan 3.6s linear infinite}
@keyframes ca-rec-bar{0%,100%{opacity:1}50%{opacity:.3}}
.ca-rec-last{animation:ca-rec-bar 1.3s ease-in-out infinite}
/* Troca sutil de número (transitions.dev · Number subtle change) */
:root{--subtle-dur:455ms;--subtle-distance:.14em;--subtle-blur:.042em;--subtle-ease:cubic-bezier(.22,1,.36,1)}
.t-subtle-number{display:inline-flex;align-items:baseline;font-variant-numeric:tabular-nums}
.t-subtle-slot{position:relative;display:inline-block}
.t-subtle-new{display:inline-block}
.t-subtle-old{position:absolute;inset:0;display:flex;align-items:baseline;justify-content:center;pointer-events:none}
@keyframes t-subtle-in{from{transform:translateY(calc(var(--subtle-distance)*var(--subtle-dir,1)));opacity:0;filter:blur(var(--subtle-blur))}to{transform:none;opacity:1;filter:blur(0)}}
@keyframes t-subtle-out{from{transform:none;opacity:1;filter:blur(0)}to{transform:translateY(calc(var(--subtle-distance)*var(--subtle-dir,1)*-1));opacity:0;filter:blur(var(--subtle-blur))}}
.t-subtle-number.is-animating .t-subtle-new{animation:t-subtle-in var(--subtle-dur) var(--subtle-ease) both}
.t-subtle-number.is-animating .t-subtle-old{animation:t-subtle-out var(--subtle-dur) var(--subtle-ease) both}
@media (prefers-reduced-motion:reduce){.t-subtle-new{animation:none!important}.t-subtle-old{display:none}}
/* Abas deslizantes (transitions.dev · Tabs sliding): o indicador anda até a opção marcada */
.t-tabs-pill{transition:transform var(--tabs-dur,250ms) var(--tabs-ease,cubic-bezier(.22,1,.36,1)),width var(--tabs-dur,250ms) var(--tabs-ease,cubic-bezier(.22,1,.36,1)),height var(--tabs-dur,250ms) var(--tabs-ease,cubic-bezier(.22,1,.36,1)),top var(--tabs-dur,250ms) var(--tabs-ease,cubic-bezier(.22,1,.36,1));will-change:transform,width;pointer-events:none}
@media (prefers-reduced-motion:reduce){.t-tabs-pill{transition:none!important}}
@keyframes ca-rec-arrow{0%{transform:translateY(7px);opacity:0}25%{opacity:1}70%{opacity:1}100%{transform:translateY(-6px);opacity:0}}
.ca-rec-arrow{animation:ca-rec-arrow 1.6s ease-in-out infinite}
@keyframes ca-rec-prog{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}
.ca-rec-prog{animation:ca-rec-prog 1.6s ease-in-out infinite}
@media (prefers-reduced-motion:reduce){.ca-rec-ring,.ca-rec-scan,.ca-rec-last,.ca-rec-arrow,.ca-rec-prog{animation:none}}
/* tom mais suave (menos saturado) para blocos grandes de cor, como a faixa e os indicadores do Nível agora */
.ca-soft,.ca-vivid{filter:none} /* cores de situação exatas (verde, amarelo, laranja, vermelho): sem dessaturar */
.ca-vivid,.ca-vivid *{color:#fff !important}
.ca-vivid .recharts-area-curve{stroke:#fff !important}
.ca-vivid .recharts-area-area{fill:rgba(255,255,255,.28) !important}
.ca-vivid [data-minibars]>div{background:#fff !important}
.ca-vivid-dark,.ca-vivid-dark *{color:#1B2A3A !important}
.ca-vivid-dark .recharts-area-curve{stroke:#1B2A3A !important}
.ca-vivid-dark .ca-vivid-ic{background:rgba(0,0,0,.12)}
.ca-vivid-ic{background:rgba(255,255,255,.22);box-shadow:0 0 0 4px rgba(255,255,255,.10)}
@keyframes ca-map-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
.ca-map-draw{stroke-dasharray:1;stroke-dashoffset:1;animation:ca-map-draw 2.6s ease-out forwards}
@keyframes ca-map-flow{to{stroke-dashoffset:-10.5}}
.ca-map-flow{animation:ca-map-flow 1.4s linear infinite}
@keyframes ca-map-node{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:scale(1)}}
.ca-map-node{opacity:0;transform-box:fill-box;transform-origin:center;animation:ca-map-node .45s ease-out forwards}
@keyframes ca-map-pulse{0%{transform:scale(1);opacity:.5}100%{transform:scale(2.2);opacity:0}}
.ca-map-pulse{transform-box:fill-box;transform-origin:center;animation:ca-map-pulse 1.8s ease-out infinite}
@media (prefers-reduced-motion:reduce){.ca-map-draw{animation:none;stroke-dashoffset:0}.ca-map-flow,.ca-map-pulse{animation:none}.ca-map-node{animation:none;opacity:1}}
@keyframes ca-ring-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@keyframes ca-pulse{0%{transform:scale(1);opacity:.55}100%{transform:scale(2.6);opacity:0}}
.ca-pulse{transform-box:fill-box;transform-origin:center;animation:ca-pulse 1.8s ease-out infinite}
@media (prefers-reduced-motion: reduce){.ca-pulse{animation:none}}
`;

export const AXIS = { fontSize: 10.5, fill: 'var(--hm-muted)' } as const;
/** Grade horizontal tracejada e discreta (a linha "soft" some sobre o cartão escuro) */
export const GRID = 'var(--hm-line)';
export const GRID_DASH = '3 4';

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

type PanelSize = 'full' | 'half' | '4' | '5' | '7' | '8';
const SPAN: Record<PanelSize, string> = { full: '', half: 'ca-half', '4': 'ca-s4', '5': 'ca-s5', '7': 'ca-s7', '8': 'ca-s8' };

/** Data por extenso mostrada dentro do cabeçalho de cada cartão (igual em todas as abas). */
export const DataLongaCtx = React.createContext<string>('');

/** Cartão do painel. `size` define a largura no computador (12 colunas); no celular ocupa a linha toda. */
export function Panel({ title, kicker, subtitle, right, children, className = '', size = 'full', accent, date }: { key?: React.Key; date?: boolean; title?: React.ReactNode; kicker?: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; accent?: string; className?: string; size?: PanelSize }) {
  const dataLonga = React.useContext(DataLongaCtx);
  const dateNode = date && dataLonga ?<span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-[var(--hm-muted)]"><CalendarClock size={13} aria-hidden />{dataLonga}</span> : null;
  right = right ? <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">{dateNode}{right}</div> : dateNode;
  return (
    <section className={`ca-panel relative ${SPAN[size]} px-4 py-4 text-[var(--hm-text)] sm:px-5 sm:py-[18px] ${className}`}>
      {accent && <span aria-hidden className="pointer-events-none absolute inset-x-[-1px] top-[-1px] h-12 rounded-t-[14px] border-x-[3px] border-t-[3px]" style={{ borderColor: accent }} />}
      {(title || kicker || right) && (
        <header className="mb-3.5 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h2 className="text-[15px] font-extrabold leading-tight tracking-[-0.01em]">
              {kicker && <span className="font-semibold text-[var(--hm-soft)]">{kicker} </span>}{title}
            </h2>
            {subtitle && <p className="mt-1 max-w-[85ch] text-[12px] leading-snug text-[var(--hm-muted)]">{subtitle}</p>}
          </div>
          {right && <div className="min-w-0 max-w-full">{right}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** Aviso de largura total entre os cartões. */
export function Strip({ children }: { children: React.ReactNode }) {
  return <div>{children}</div>;
}

/** Cartão de indicador "vivo": cor cheia em degradê, texto branco (paleta do exemplo de painel escuro do João) */
export const VIVID = (color: string): React.CSSProperties => ({
  // cor verdadeira à esquerda, escurecendo para a direita (acabamento do card)
  background: `linear-gradient(100deg, color-mix(in srgb, ${color} 96%, #fff) 0%, ${color} 38%, color-mix(in srgb, ${color} 70%, #000) 100%)`,
  borderTopColor: `color-mix(in srgb, ${color} 70%, #fff)`, borderRightColor: `color-mix(in srgb, ${color} 70%, #fff)`, borderBottomColor: `color-mix(in srgb, ${color} 70%, #fff)`,
});

/** Indicador. `tile` = bloco com fundo (para grades de KPIs); sem `tile` = barra colorida à esquerda. */
/** `narrow`: bloco em grade apertada (3 por linha num card pequeno); abaixo de 1280 px volta ao número menor para caber */
export function Stat({ huge, tiny, iconCentered, blink, tinted, label, value, unit, hint, color, big, tile, narrow, aside, compactAside, icon, dense, center, small, asideClass, large, centerText, valueColor }: { key?: React.Key; huge?: boolean; tiny?: boolean; iconCentered?: boolean; blink?: boolean; tinted?: boolean; valueColor?: string; centerText?: boolean; large?: boolean; asideClass?: string; dense?: boolean; center?: boolean; small?: boolean; icon?: React.ReactNode; label: React.ReactNode; value: string; unit?: string; hint?: React.ReactNode; color?: string; big?: boolean; tile?: boolean; narrow?: boolean; aside?: React.ReactNode; compactAside?: boolean }) {
  // texto centralizado em todos os cartões (o ícone fica à esquerda); só não centraliza quando há minigráfico ao lado do número
  const ct = centerText ?? (!!tile && !compactAside);
  return (
    <div className={`${blink ? 'ca-alert-blink ' : ''}${(tinted || tile) && color ? `ca-vivid ${color === '#E9C145' || color === 'var(--c-att)' ? 'ca-vivid-dark ' : ''}` : ''}${compactAside || center ? 'relative' : ''} ${center || ct ? 'items-center text-center' : ''} ${large ? 'min-h-0 overflow-hidden' : ''} min-w-0 border-l-[3px] flex flex-col ${aside && !large ? '' : 'justify-center'} ${tile ? `ca-tile rounded-l-[4px] ${center ? (icon && !iconCentered ? 'pl-5 pr-1.5' : iconCentered ? 'pl-0 pr-0' : 'pl-2 pr-1.5') : (tiny ? 'pl-2 pr-1.5' : 'pl-3 pr-3')} ${dense ? 'py-1' : compactAside ? 'py-2.5 lg:py-1.5' : 'py-2.5'}` : 'pl-2.5'}`} style={{ borderLeftColor: color || 'var(--hm-line)', ...((tinted || tile) && color ? VIVID(color) : {}) }}>
      {icon && center && !iconCentered && <span aria-hidden className="absolute left-1.5 top-1/2 -translate-y-1/2 shrink-0 opacity-90 [&>svg]:h-6 [&>svg]:w-6" style={{ color: color || 'var(--hm-muted)' }}>{icon}</span>}
      {icon && iconCentered && <span aria-hidden className="absolute left-1.5 top-1/2 flex shrink-0 -translate-y-1/2 items-center justify-center"><span className="ca-vivid-ic flex h-9 w-9 items-center justify-center rounded-full [&>svg]:h-5 [&>svg]:w-5" style={{ color: color || 'var(--hm-muted)' }}>{icon}</span></span>}
      <div className={`flex min-w-0 flex-col ${ct && !center && icon && !iconCentered ? 'w-full' : ''} ${iconCentered ? 'w-full px-10' : ''} ${center || ct ? 'items-center' : ''} ${dense ? 'gap-0.5' : 'gap-1'}`}>
        <span className={`flex items-center ${center || ct ? 'justify-center' : ''} ${ct && !center && icon && !iconCentered ? 'relative w-full px-4' : ''} gap-1.5 truncate font-bold uppercase text-[var(--hm-muted)] ${tiny ? 'text-[9px] tracking-[0.02em]' : compactAside ? 'text-[10.5px] tracking-[0.06em] lg:text-[9.5px] lg:tracking-[0.02em] 2xl:text-[10.5px] 2xl:tracking-[0.05em]' : large ? 'text-[clamp(10.5px,1.5vh,14px)] tracking-[0.06em]' : 'text-[10.5px] tracking-[0.06em]'}`}>{icon && !center && <span className={ct && !iconCentered ? 'absolute left-0 top-1/2 -translate-y-1/2' : 'shrink-0'} style={{ color: color || 'var(--hm-muted)' }}>{icon}</span>}<span className="truncate">{label}</span></span>
        <span className={`flex items-baseline gap-1 ${center || ct ? 'justify-center' : ''} ${aside && compactAside ? 'lg:max-w-[60%]' : ''}`}>
          <span className={`font-extrabold leading-none tracking-[-0.03em] tabular-nums text-[var(--hm-text)] ${huge ? 'text-[32px] 2xl:text-[38px]' : tiny ? 'text-[21px]' : large ? 'text-[clamp(22px,3.9vh,52px)]' : small ? 'text-[15px]' : big ? 'text-[26px] 2xl:text-[30px]' : tile ? (narrow ? 'text-[18px] xl:text-[24px] 2xl:text-[30px]' : dense ? 'text-[20px]' : compactAside ? 'text-[30px] lg:text-[24px] 2xl:text-[28px]' : 'text-[30px] 2xl:text-[34px]') : 'text-[20px] 2xl:text-[22px]'}`} style={valueColor ? { color: valueColor } : undefined}><AnimatedText text={value} /></span>
          {unit && value !== 'N/D' && <span className={`font-bold text-[var(--hm-muted)] ${huge ? 'text-[15px]' : tiny ? 'text-[11px]' : large ? 'text-[clamp(13px,2vh,24px)]' : tile ? 'text-[14px]' : 'text-[12px]'}`}>{unit}</span>}
        </span>
        {hint && <span className={`text-[11px] text-[var(--hm-muted)] ${aside && compactAside ? 'lg:max-w-[60%]' : ''} ${tiny ? 'text-[9.5px] leading-tight' : large ? 'text-[clamp(11px,1.6vh,15px)] leading-snug' : dense ? 'line-clamp-3 text-[10px] leading-tight' : 'leading-snug'}`}>{hint}</span>}
      </div>
      {/* Minigráfico embaixo do número, ocupando o resto do bloco */}
      {aside && <div className={`${large ? "mt-1.5 h-[clamp(26px,4.6vh,46px)] flex-none" : "mt-2 min-h-[34px] flex-1"} flex w-full flex-col justify-end ${compactAside ? 'lg:absolute lg:bottom-2 lg:right-2 lg:top-7 lg:mt-0 lg:w-[38%] lg:min-h-0' : ''} ${asideClass ?? ''}`}><div className="relative min-h-[34px] w-full flex-1 lg:max-h-[130px] lg:min-h-0">{aside}</div></div>}
    </div>
  );
}

/** Barras mínimas (ex.: leituras por hora), sem eixos */
export function MiniBars({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(1, ...values);
  return (
    <div data-minibars className="absolute inset-0 flex items-end gap-[2px]">
      {values.map((v, i) => <div key={i} className="flex-1 rounded-t-[2px]" style={{ height: `${Math.max(4, (v / max) * 100)}%`, background: color, opacity: v ? 0.85 : 0.25 }} />)}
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

/** Círculo girando, no mesmo estilo do anel do cartão de monitoramento. Gira sempre, mesmo com "reduzir movimento" ligado no sistema. */
export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <span aria-hidden className="inline-block shrink-0 rounded-full" style={{
      width: size, height: size,
      animation: 'ca-ring-spin 1.6s linear infinite',
      background: 'conic-gradient(from 0deg, transparent 0 25%, color-mix(in srgb, #3b9bf0 45%, transparent) 60%, #3b9bf0 100%)',
      WebkitMask: `radial-gradient(farthest-side, transparent calc(100% - ${size > 24 ? 4 : 3}px), #000 calc(100% - ${size > 24 ? 3.5 : 2.5}px))`,
      mask: `radial-gradient(farthest-side, transparent calc(100% - ${size > 24 ? 4 : 3}px), #000 calc(100% - ${size > 24 ? 3.5 : 2.5}px))`,
    }} />
  );
}

/**
 * Andamento ESTIMADO da espera (0 a 95%): o servidor responde cada tela numa busca só, sem informar etapas, então o número vem do
 * tempo decorrido (sobe rápido no começo e devagar depois, como numa espera típica de 3 a 10 s). Quando os dados chegam, o bloco some.
 * Passou de ~12 s: avisa que está demorando mais que o normal.
 */
function useEstimatedProgress(): { pct: number; slow: boolean } {
  const [s, setS] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setS((Date.now() - t0) / 1000), 120);
    return () => clearInterval(id);
  }, []);
  return { pct: Math.min(95, 100 * (1 - Math.exp(-s / 3.2))), slow: s > 12 };
}

/**
 * `loading`: espera por dados. Aparece no MEIO do quadro: o círculo girando em cima, o aviso "Aguarde, realizando consultas no
 * servidor…" (com o que está sendo feito, em letra menor) e uma barra de 0 a 100% com o andamento estimado.
 */
function LoadingBlock({ children, minHeight, size, status }: { children: React.ReactNode; minHeight?: number | string; size: number; status?: boolean }) {
  const { pct, slow } = useEstimatedProgress();
  const compact = typeof minHeight === 'number' && minHeight < 120;
  return (
    <div role={status ? 'status' : undefined} aria-live="polite" className={`flex flex-col items-center justify-center text-center ${compact ? 'gap-2' : 'gap-3'}`} style={{ minHeight }}>
      <Spinner size={compact ? Math.min(size, 28) : size} />
      <div className="font-extrabold text-[var(--hm-text)]">Aguarde, realizando consultas no servidor…</div>
      <div className="text-[12.5px] font-semibold text-[var(--hm-muted)]">{children}</div>
      <div className="flex w-full max-w-[360px] items-center gap-2.5">
        <div role="progressbar" aria-label="Andamento estimado da consulta" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--hm-chip)]">
          <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'linear-gradient(90deg, #3b9bf0, #6fb8f7)', transition: 'width .15s linear' }} />
        </div>
        <span className="w-9 text-right text-[12px] font-extrabold tabular-nums text-[var(--hm-soft)]">{Math.round(pct)}%</span>
      </div>
      {slow ? <div className="text-[12px] font-semibold text-[var(--hm-warn,#b7791f)]">Está demorando mais que o normal. Continue aguardando.</div> : <div className="text-[11px] text-[var(--hm-muted)]">Percentual estimado pelo tempo de espera</div>}
    </div>
  );
}

export function Empty({ children, height = 120, loading = false }: { children: React.ReactNode; height?: number; loading?: boolean }) {
  if (loading) {
    return (
      <div className="rounded-lg border border-dashed border-[var(--hm-line)] px-4 py-6 text-[13.5px] font-semibold leading-snug text-[var(--hm-soft)]">
        <LoadingBlock size={38} minHeight={Math.max(height, 140)} status>{children}</LoadingBlock>
      </div>
    );
  }
  return (
    <div className="flex items-start justify-start rounded-lg border border-dashed border-[var(--hm-line)] px-4 py-4 text-[13px] leading-snug text-[var(--hm-muted)]" style={{ minHeight: Math.min(height, 72) }}>
      <span>{children}</span>
    </div>
  );
}

/**
 * Tela inteira de uma seção sem dados ainda (carregando ou vazia). Reserva a mesma altura das telas com dados, então o menu
 * e o rodapé não sobem. Carregando: círculo grande girando no meio do quadro e o texto embaixo. Vazia: mensagem no alto.
 */
export function ScreenState({ loading = false, children }: { loading?: boolean; children: React.ReactNode }) {
  const [ref, fillH] = useFillHeight<HTMLDivElement>(260);
  return (
    <div ref={ref} className="ca-stack content-start lg:min-h-[var(--fh)]" style={{ ['--fh' as string]: `${fillH}px` }}>
      <Panel>
        {loading ? (
          <div className="text-[14px] font-semibold leading-snug text-[var(--hm-soft)]">
            <LoadingBlock size={44} minHeight={Math.max(fillH - 110, 220)} status>{children}</LoadingBlock>
          </div>
        ) : (
          <div className="text-[13.5px] font-semibold leading-snug text-[var(--hm-muted)]"><span>{children}</span></div>
        )}
      </Panel>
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
    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--hm-soft)]">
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

/**
 * Indicador que desliza entre as opções de um controle segmentado (só no computador; no celular cada botão se pinta sozinho).
 * Transição "Tabs sliding" do transitions.dev (https://transitions.dev) — mantido o crédito conforme a licença.
 * Mede o botão marcado com data-pill-on="true" (offsetLeft/offsetWidth) e anima transform e width; na primeira pintura e ao redimensionar, encaixa sem animar.
 */
export function useSlidePill<B extends HTMLElement>(activeKey: string | number) {
  const barRef = useRef<B>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const bar = barRef.current, pill = pillRef.current;
    if (!bar || !pill) return;
    const move = (animate: boolean) => {
      const on = bar.querySelector<HTMLElement>('[data-pill-on="true"]');
      if (!on || !window.matchMedia('(min-width:1024px)').matches) { pill.style.opacity = '0'; return; }
      const prev = pill.style.transition;
      if (!animate) pill.style.transition = 'none';
      pill.style.opacity = '1';
      pill.style.transform = `translateX(${on.offsetLeft}px)`;
      pill.style.top = `${on.offsetTop}px`;
      pill.style.width = `${on.offsetWidth}px`;
      pill.style.height = `${on.offsetHeight}px`;
      if (!animate) { void pill.offsetWidth; pill.style.transition = prev; }
    };
    move(!first.current && pill.style.opacity === '1');
    first.current = false;
    const snap = () => move(false);
    window.addEventListener('resize', snap);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(snap) : null;
    ro?.observe(bar);
    return () => { window.removeEventListener('resize', snap); ro?.disconnect(); };
  }, [activeKey]);
  return { barRef, pillRef };
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const { barRef, pillRef } = useSlidePill<HTMLDivElement>(String(value));
  return (
    <div ref={barRef} className="ca-light relative inline-flex rounded-lg border border-[var(--hm-line)] bg-[var(--hm-chip)] p-0.5 lg:p-px">
      <span ref={pillRef} aria-hidden className="t-tabs-pill absolute left-0 top-0 rounded-md bg-[var(--hm-sel-bg)] opacity-0 shadow-sm max-lg:hidden" />
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          data-pill-on={o.value === value ? 'true' : undefined}
          className={`relative z-10 rounded-md px-3 py-1.5 text-[12px] font-extrabold transition-colors lg:px-2.5 lg:py-1 lg:text-[11px] ${o.value === value ? 'text-[var(--hm-sel-text)] max-lg:bg-[var(--hm-sel-bg)] max-lg:shadow-sm' : 'text-[var(--hm-soft)] hover:text-[var(--hm-text)]'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Termômetro do nível: faixas normal / atenção / alerta / inundação e o marcador do nível atual. */
/** Medidor em anel: o nível fica no centro e o anel mostra as faixas (normal, atenção, alerta, inundação) com um marcador na posição atual */
export function RingGauge({ level, attention, alert, flood, valueColor, children, width }: { width?: string; level: number | null; attention?: number | null; alert?: number | null; flood?: number | null; valueColor?: string; children: React.ReactNode }) {
  const S = 200, C = S / 2, R = 82, W = 22, START = 135, SWEEP = 270;
  const ok = level !== null && attention != null && alert != null && flood != null;
  const min = ok ? Math.min(attention * 0.7, level) - (flood - attention) * 0.15 : 0;
  const max = ok ? Math.max(flood + (flood - alert), level + 0.3) : 1;
  const frac = (v: number) => Math.min(1, Math.max(0, (v - min) / (max - min)));
  const pt = (f: number, r = R) => { const a = ((START + SWEEP * f) * Math.PI) / 180; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
  const arc = (f0: number, f1: number) => { const [x0, y0] = pt(f0), [x1, y1] = pt(f1); return `M ${x0} ${y0} A ${R} ${R} 0 ${(f1 - f0) * SWEEP > 180 ? 1 : 0} 1 ${x1} ${y1}`; };
  const zones = ok ? [
    { f0: 0, f1: frac(attention), color: COLOR.ok }, { f0: frac(attention), f1: frac(alert), color: COLOR.attention },
    { f0: frac(alert), f1: frac(flood), color: COLOR.alert }, { f0: frac(flood), f1: 1, color: COLOR.flood },
  ] : [];
  const [mx, my] = ok ? pt(frac(level)) : [0, 0];
  const [ix, iy] = ok ? pt(frac(level), R - W) : [0, 0];
  return (
    <div className={`relative aspect-square shrink-0 ${width ? '' : 'w-[150px] 2xl:w-[180px]'}`} style={width ? { width } : undefined}>
      <svg viewBox={`0 0 ${S} ${S}`} className="absolute inset-0 h-full w-full" aria-hidden>
        <path d={arc(0, 1)} fill="none" stroke="var(--hm-chip)" strokeWidth={W} strokeLinecap="round" />
        {zones.map((z, n) => <path key={n} d={arc(z.f0, z.f1)} fill="none" stroke={z.color} strokeWidth={W} strokeLinecap="butt" opacity={0.9} />)}
        {ok && <><line x1={ix} y1={iy} x2={mx + (mx - ix) * 0.55} y2={my + (my - iy) * 0.55} stroke="var(--hm-text)" strokeWidth={4} strokeLinecap="round" />
          <circle cx={mx} cy={my} r={6} fill="var(--hm-a)" stroke="var(--hm-text)" strokeWidth={2.5} /></>}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pb-1 text-center" style={{ color: valueColor }}>{children}</div>
      {/* Na abertura de baixo do anel, entre as pontas */}
      <div className="absolute inset-x-0 bottom-[8%] flex items-center justify-center gap-1 text-[8px] font-bold uppercase tracking-[0.06em] text-[var(--hm-soft)]">
        <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#2f9e5b] opacity-60 motion-reduce:animate-none" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#2f9e5b]" /></span>
        Em tempo real
      </div>
    </div>
  );
}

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
  // Mesmo resumo da régua da página inicial (CotaRuler): metros até a cota de inundação e % da cota
  const missing = flood - level;
  const pctFlood = Math.round((level / flood) * 100);
  const m2 = (v: number) => v.toFixed(2).replace('.', ',');
  return (
    <div>
      <div className="mb-2 text-right text-[13px] leading-snug text-[var(--hm-text)]">
        {missing < 0
          ? <><span className="font-extrabold">{m2(-missing)} m acima</span> da cota de inundação</>
          : <><span className="font-extrabold">{m2(missing)} m</span> para a cota de inundação</>}
        <span className="ml-1.5 text-[12px] text-[var(--hm-muted)]">· {pctFlood}% da cota</span>
      </div>
      <div>
      <div className="relative h-3 rounded-full" style={{ background: 'var(--hm-chip)' }}>
        {zones.map((z) => (
          <div key={z.from} className="absolute inset-y-0 first:rounded-l-full last:rounded-r-full" style={{ left: pct(z.from), width: `calc(${pct(z.to)} - ${pct(z.from)})`, background: z.color, opacity: 0.85 }} />
        ))}
        <div className="absolute top-1/2 h-5 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--hm-sel-bg)] shadow" style={{ left: pct(level) }} />
      </div>
      <div className="relative mt-1.5 h-4">
        {marks.map((m) => (
          <div key={m.label} className="absolute -translate-x-1/2 text-[11px] font-bold tabular-nums text-[var(--hm-soft)]" style={{ left: pct(m.v) }}>
            {m.v.toFixed(1).replace('.', ',')}
          </div>
        ))}
      </div>
      <div className="mt-9 flex flex-wrap justify-center gap-x-4 gap-y-1">
        {marks.map((m) => (
          <span key={m.label} className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--hm-soft)]">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: m.color }} />
            {m.label} {m.v.toFixed(1).replace('.', ',')} m
          </span>
        ))}
      </div>
      </div>
    </div>
  );
}
