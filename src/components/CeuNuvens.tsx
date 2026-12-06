import React, { useEffect, useRef } from 'react';
import { estadoRegua, geometriaRegua } from '../lib/regua';

// Relâmpagos de longe quando chove de verdade (as nuvens que passavam no céu foram retiradas, a pedido, para ver como fica).
// Fica POR CIMA do fundo de água (que não é tocado): é um canvas 2D só na faixa do céu.
// - Perto da linha d'água, o céu é coberto pela água: o clarão é cortado ali e nunca aparece sobre a água.
// - Relâmpago: só um clarão suave (sem raio desenhado e sem som), de tempos em tempos, só com chuva caindo.
// - Quem pediu "reduzir movimento" no aparelho não vê nenhum relâmpago.

const FAIXA = 0.27; // altura da faixa do céu, em fração da altura da tela (acima dos prédios e das árvores da foto)
const FADE_DE = 0.07, FADE_ATE = 0.17; // a partir daqui o clarão vai sumindo, antes de chegar nos prédios

let semente = 7;
const aleat = () => { semente = (semente * 16807) % 2147483647; return (semente - 1) / 2147483646; };
const rnd = (a: number, b: number) => a + aleat() * (b - a);

export const CeuNuvens: React.FC<{ chove: boolean; caindo?: boolean }> = ({ chove, caindo = chove }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const caindoRef = useRef(caindo);
  caindoRef.current = caindo;

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    const scroller = box?.closest('[data-main-scroll]') as HTMLElement | null;
    const ctx = canvas?.getContext('2d');
    if (!box || !canvas || !scroller || !ctx) return;
    const parado = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const own = () => getComputedStyle(scroller).overflowY === 'auto';

    let w = 0, h = 0;
    let proximoRaio = performance.now() / 1000 + 4;
    let raio: { t0: number; x: number; y: number; forca: number } | null = null;
    let frame = 0;

    const quadro = (agora: number) => {
      const t = agora / 1000;
      const viewH = own() ? scroller.clientHeight : window.innerHeight;
      const viewW = scroller.clientWidth;
      const ativo = own() && viewW >= 900 && window.innerWidth >= 1280 && viewH > 0;
      if (!ativo) { ctx.clearRect(0, 0, canvas.width, canvas.height); frame = requestAnimationFrame(quadro); return; }
      if (viewW !== w || viewH !== h) {
        w = viewW; h = viewH;
        canvas.width = w; canvas.height = Math.round(h * FAIXA);
        canvas.style.width = `${w}px`; canvas.style.height = `${canvas.height}px`;
      }

      // Mesma regra do fundo para achar a linha d'água (o céu acaba nela)
      const rolled = scroller.scrollTop;
      let linha = 0.74;
      const titulo = scroller.querySelector('section[data-cotas]')?.firstElementChild;
      if (titulo) {
        const y = titulo.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + rolled + 8;
        linha = Math.min(0.76, Math.max(0.60, y / h));
      }
      const nivel = estadoRegua.suave;
      const linhaY = geometriaRegua(Number.isFinite(nivel) ? nivel : undefined, linha * h, h).linhaY;
      canvas.style.transform = `translateY(${-estadoRegua.desce}px)`; // a cena sobe com a rolagem; o clarão vai junto

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, w, Math.max(0, Math.min(canvas.height, linhaY - 3))); ctx.clip();

      // Relâmpago de longe, só com chuva caindo: clarão frio e suave
      if (!parado && caindoRef.current && !raio && t > proximoRaio) {
        raio = { t0: t, x: rnd(0.12, 0.88) * w, y: rnd(0.02, 0.12) * h, forca: rnd(0.55, 1) };
        proximoRaio = t + rnd(8, 22);
      }
      if (raio) {
        const u = t - raio.t0;
        // duas piscadas rápidas e um brilho que se apaga
        const env = u < 0.07 ? u / 0.07 : u < 0.14 ? 1 - ((u - 0.07) / 0.07) * 0.75 : u < 0.2 ? 0.25 + ((u - 0.14) / 0.06) * 0.75 : Math.max(0, 1 - (u - 0.2) / 0.55);
        if (u > 0.75) raio = null;
        else {
          const f = env * raio.forca;
          const r = w * 0.34;
          const gl = ctx.createRadialGradient(raio.x, raio.y, 0, raio.x, raio.y, r);
          gl.addColorStop(0, `rgba(222,234,255,${0.5 * f})`);
          gl.addColorStop(0.45, `rgba(190,208,245,${0.22 * f})`);
          gl.addColorStop(1, 'rgba(170,190,235,0)');
          ctx.fillStyle = gl;
          ctx.save(); ctx.translate(raio.x, raio.y); ctx.scale(1.6, 0.8); ctx.translate(-raio.x, -raio.y);
          ctx.fillRect(raio.x - r * 2, raio.y - r * 2, r * 4, r * 4);
          ctx.restore();
        }
      }
      ctx.restore();

      // Esmaece para baixo, antes de chegar nos prédios e nas árvores da foto
      ctx.globalCompositeOperation = 'destination-in';
      const fade = ctx.createLinearGradient(0, 0, 0, canvas.height);
      fade.addColorStop(0, 'rgba(0,0,0,1)');
      fade.addColorStop(Math.min(0.99, FADE_DE / FAIXA), 'rgba(0,0,0,1)');
      fade.addColorStop(Math.min(1, FADE_ATE / FAIXA), 'rgba(0,0,0,0)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fade; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';

      frame = requestAnimationFrame(quadro);
    };
    frame = requestAnimationFrame(quadro);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div ref={boxRef} className="agua-fundo sticky top-0 h-0 z-0 pointer-events-none hidden lg:block" aria-hidden data-ceu-nuvens>
      <canvas ref={canvasRef} className="absolute left-0 top-0" />
    </div>
  );
};
