import React, { useCallback, useEffect, useRef, useState } from 'react';

interface ThinScrollbarProps {
  /** Seletor CSS do elemento que rola (ex.: '#city-menu-panel'). Procurado de novo a cada leitura, porque o conteúdo troca de tela. */
  targetSelector: string;
  /** Lado do bloco onde a barra fica (o bloco que a contém precisa ser `position: relative`) */
  side: 'left' | 'right';
  label: string;
  /** Cor da barra (CSS): precisa aparecer no fundo onde ela está */
  color?: string;
  /** true = a barra fica FORA do bloco, encostada na borda do lado escolhido (em vez de por cima da borda interna) */
  outside?: boolean;
}

interface Metrics {
  show: boolean;
  trackTop: number;
  trackH: number;
  thumbTop: number;
  thumbH: number;
}

const HIDDEN: Metrics = { show: false, trackTop: 0, trackH: 0, thumbTop: 0, thumbH: 0 };
const MIN_THUMB = 28;

// Barrinha de rolagem fina e arrastável, colocada ao lado de um bloco que rola com a barra nativa escondida (menu de cidades, conteúdo central).
// Segurar e arrastar a barra move o bloco; clicar na trilha pula uma "página"; ↑/↓, PageUp/PageDown, Home e End funcionam com a barra em foco.
// Só aparece no computador (lg) e só quando há conteúdo fora da tela.
export const ThinScrollbar: React.FC<ThinScrollbarProps> = ({ targetSelector, side, label, color = 'rgba(138,145,153,0.6)', outside = false }) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [m, setM] = useState<Metrics>(HIDDEN);
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState(false);

  const target = useCallback(() => document.querySelector<HTMLElement>(targetSelector), [targetSelector]);

  const measure = useCallback(() => {
    const el = target();
    const track = trackRef.current;
    const parent = track?.offsetParent as HTMLElement | null;
    if (!el || !track || !parent) {
      setM((p) => (p.show ? HIDDEN : p));
      return;
    }
    const overflow = el.scrollHeight - el.clientHeight;
    if (overflow <= 2 || el.clientHeight <= 0) {
      setM((p) => (p.show ? HIDDEN : p));
      return;
    }
    const er = el.getBoundingClientRect();
    const pr = parent.getBoundingClientRect();
    const trackTop = Math.round(er.top - pr.top);
    const trackH = Math.round(er.height);
    const thumbH = Math.max(MIN_THUMB, Math.round((el.clientHeight / el.scrollHeight) * trackH));
    const thumbTop = Math.round((el.scrollTop / overflow) * (trackH - thumbH));
    const next: Metrics = { show: true, trackTop, trackH, thumbTop, thumbH };
    setM((p) => (p.show === next.show && p.trackTop === next.trackTop && p.trackH === next.trackH && p.thumbTop === next.thumbTop && p.thumbH === next.thumbH ? p : next));
  }, [target]);

  useEffect(() => {
    measure();
    let bound: HTMLElement | null = null;
    const bind = () => {
      const el = target();
      if (el === bound) return;
      bound?.removeEventListener('scroll', measure);
      bound = el;
      bound?.addEventListener('scroll', measure, { passive: true });
    };
    bind();
    // O conteúdo muda de tamanho e de tela sem aviso (troca de cidade, aba, dados que chegam): relê de tempos em tempos
    const id = window.setInterval(() => {
      bind();
      measure();
    }, 400);
    window.addEventListener('resize', measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', measure);
      bound?.removeEventListener('scroll', measure);
    };
  }, [measure, target]);

  const onThumbDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = target();
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startScroll = el.scrollTop;
    setDragging(true);
    const move = (ev: PointerEvent) => {
      const overflow = el.scrollHeight - el.clientHeight;
      const room = m.trackH - m.thumbH;
      if (room <= 0) return;
      el.scrollTop = startScroll + ((ev.clientY - startY) * overflow) / room;
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const onTrackDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = target();
    const track = trackRef.current;
    if (!el || !track || e.target !== track) return; // clique no polegar não conta
    const y = e.clientY - track.getBoundingClientRect().top;
    el.scrollBy({ top: (y < m.thumbTop ? -1 : 1) * Math.round(el.clientHeight * 0.9), behavior: 'smooth' });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = target();
    if (!el) return;
    const page = Math.round(el.clientHeight * 0.9);
    const by = (top: number) => {
      e.preventDefault();
      el.scrollBy({ top, behavior: 'smooth' });
    };
    if (e.key === 'ArrowDown') by(60);
    else if (e.key === 'ArrowUp') by(-60);
    else if (e.key === 'PageDown') by(page);
    else if (e.key === 'PageUp') by(-page);
    else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      el.scrollTo({ top: e.key === 'Home' ? 0 : el.scrollHeight, behavior: 'smooth' });
    }
  };

  const el = target();
  const overflow = el ? Math.max(1, el.scrollHeight - el.clientHeight) : 1;
  const wide = hover || dragging;

  return (
    <div
      ref={trackRef}
      role="scrollbar"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={el ? Math.round((el.scrollTop / overflow) * 100) : 0}
      tabIndex={m.show ? 0 : -1}
      data-testid={`thin-scrollbar-${side}`}
      onPointerDown={onTrackDown}
      onKeyDown={onKeyDown}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className={`hidden lg:block absolute z-[8] w-2.5 touch-none outline-none ${side === 'left' ? (outside ? 'right-full' : 'left-0') : outside ? 'left-full' : 'right-0'} ${m.show ? '' : 'pointer-events-none opacity-0'}`}
      style={{ top: m.trackTop, height: m.trackH }}
    >
      <div
        onPointerDown={onThumbDown}
        className={`absolute top-0 rounded-full cursor-grab ${dragging ? 'cursor-grabbing' : ''} transition-[width,opacity] duration-150 ${side === 'left' && !outside ? 'left-[3px]' : 'right-[3px]'}`}
        style={{ top: m.thumbTop, height: m.thumbH, width: wide ? 5 : 3, backgroundColor: color, opacity: wide ? 1 : 0.9 }}
      />
    </div>
  );
};
