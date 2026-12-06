import React, { useEffect, useRef } from 'react';

// Fundo do rio, no pé da página (logo acima das empresas parceiras): pedras com musgo, capim d'água, algas e
// flores balançando devagar numa correnteza suave. Só desenho: sem clique, sem interação. Fica no fim do rodapé,
// por último, abaixo dos links de Termos de Uso e Privacidade.

const ALTURA = 140; // altura do desenho, em px
// Quão visível é o desenho todo (pedras, folhagem e flores juntos): bem esmaecido, quase sumindo na água
const OPACIDADE = 0.17;
const BASE = 132; // linha do chão, a partir do alto do desenho

const semente = (n: number) => () => {
  n |= 0; n = (n + 0x6d2b79f5) | 0;
  let t = Math.imul(n ^ (n >>> 15), 1 | n);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

interface Lamina { x: number; H: number; w: number; lean: number; fase: number; c0: string; c1: string; onda: number; frente: boolean }
interface Flor { x: number; H: number; lean: number; fase: number; cor: string; miolo: string; esc: number; alfa: number; petalas: number; comp: number; larg: number }
interface Folha { x: number; H: number; r: number; fase: number; frente: boolean }
interface Pedra { x: number; y: number; r: number; cor: string; musgo: boolean; pts: number[]; achata: number }

interface Cena { w: number; laminas: Lamina[]; flores: Flor[]; folhas: Folha[]; pedras: Pedra[]; seixos: { x: number; r: number; cor: string }[] }

const VERDES: [string, string][] = [['#1f5c47', '#6fcf97'], ['#245e3f', '#8ad58a'], ['#2b6a55', '#7fd6b8'], ['#3a6a2e', '#a6d96a']];
const PEDRAS = ['#5d6b76', '#4a5862', '#6f7c82', '#7a6f62', '#43515b', '#5f6a73'];
const FLORES: [string, string][] = [['#fbe9f1', '#f0b4cb'], ['#f7c6dc', '#e68fb4'], ['#fff2b8', '#f3cf6a'], ['#ffffff', '#cfe3f3'], ['#e6d9ff', '#b79be6'], ['#ffd9c2', '#f2a47a']];

function montar(w: number): Cena {
  const r = semente(Math.round(w) + 7);
  const laminas: Lamina[] = [], flores: Flor[] = [], folhas: Folha[] = [], pedras: Pedra[] = [], seixos: Cena['seixos'] = [];
  // pedras
  for (let x = -20; x < w + 20; x += 18 + r() * 40) {
    const raio = 6 + Math.pow(r(), 1.8) * 30;
    const pts = Array.from({ length: 10 }, () => 0.82 + r() * 0.3);
    pedras.push({ x, y: BASE - raio * (0.18 + r() * 0.3) + 2, r: raio, cor: PEDRAS[Math.floor(r() * PEDRAS.length)], musgo: r() > 0.45, pts, achata: 0.5 + r() * 0.2 });
  }
  for (let x = 0; x < w; x += 7 + r() * 14) seixos.push({ x, r: 1.5 + r() * 3, cor: PEDRAS[Math.floor(r() * PEDRAS.length)] });
  // moitas de capim d'água e algas (atrás e na frente das pedras)
  for (let x = 20; x < w; x += 55 + r() * 70) {
    const n = 4 + Math.floor(r() * 6);
    const par = VERDES[Math.floor(r() * VERDES.length)];
    const alga = r() > 0.7;
    for (let k = 0; k < n; k++) {
      laminas.push({
        x: x + (k - n / 2) * (2.5 + r() * 3), H: (alga ? 55 : 38) + r() * (alga ? 55 : 60), w: alga ? 4 + r() * 3 : 2.4 + r() * 2.4,
        lean: (r() - 0.5) * 0.5, fase: r() * 6.28, c0: par[0], c1: par[1], onda: alga ? 1 : 0, frente: r() > 0.7,
      });
    }
  }
  // capim baixo na frente
  for (let x = 6; x < w; x += 22 + r() * 40) {
    const par = VERDES[Math.floor(r() * VERDES.length)];
    for (let k = 0; k < 3; k++) laminas.push({ x: x + k * 3, H: 14 + r() * 20, w: 2 + r() * 1.5, lean: (r() - 0.5) * 0.7, fase: r() * 6.28, c0: par[0], c1: par[1], onda: 0, frente: true });
  }
  // flores (poucas e discretas)
  for (let x = 60; x < w; x += 110 + r() * 170) {
    const esc = 0.55 + Math.pow(r(), 1.3) * 1.15; // umas pequenas, outras bem maiores
    const par = FLORES[Math.floor(r() * FLORES.length)];
    flores.push({
      x, H: 40 + r() * 64, lean: (r() - 0.5) * 0.45, fase: r() * 6.28, cor: par[0], miolo: par[1], esc,
      alfa: 0.4 + r() * 0.55, // varia de uma flor para outra; o desenho todo ainda é esmaecido por cima
      petalas: 5 + Math.floor(r() * 4), comp: 0.8 + r() * 0.5, larg: 0.75 + r() * 0.5,
    });
  }
  // folhas redondas (aguapé) na frente
  for (let x = 40; x < w; x += 130 + r() * 150) folhas.push({ x, H: 14 + r() * 12, r: 9 + r() * 8, fase: r() * 6.28, frente: true });
  return { w, laminas, flores, folhas, pedras, seixos };
}

const corrente = (t: number, x: number) => Math.sin(t * 0.8 - x * 0.004) * 0.6 + Math.sin(t * 1.7 - x * 0.009 + 1.3) * 0.25;

function lamina(ctx: CanvasRenderingContext2D, l: Lamina, t: number) {
  const S = 10;
  const bal = (corrente(t, l.x) + 0.3 * Math.sin(t * 1.25 + l.fase)) * 0.2;
  const by = BASE + 2;
  const L: [number, number][] = [], R: [number, number][] = [];
  for (let i = 0; i <= S; i++) {
    const u = i / S;
    let off = l.lean * l.H * u * u + bal * l.H * 0.5 * Math.pow(u, 1.6);
    if (l.onda) off += Math.sin(u * 6 - t * 2.1 + l.fase) * u * l.H * 0.07;
    const x = l.x + off, y = by - l.H * u;
    const hw = Math.max(0.2, l.w * 0.5 * Math.pow(1 - u, 0.85));
    L.push([x - hw, y]); R.push([x + hw, y]);
  }
  const g = ctx.createLinearGradient(0, by, 0, by - l.H);
  g.addColorStop(0, l.c0); g.addColorStop(1, l.c1);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(L[0][0], L[0][1]);
  for (let i = 1; i <= S; i++) ctx.lineTo(L[i][0], L[i][1]);
  for (let i = S; i >= 0; i--) ctx.lineTo(R[i][0], R[i][1]);
  ctx.closePath();
  ctx.fill();
}

function flor(ctx: CanvasRenderingContext2D, f: Flor, t: number) {
  const bal = (corrente(t, f.x) + 0.3 * Math.sin(t * 1.1 + f.fase)) * 0.2;
  const by = BASE + 2;
  const tx = f.x + f.lean * f.H + bal * f.H * 0.5, ty = by - f.H;
  const cx = f.x + f.lean * f.H * 0.3 + bal * f.H * 0.12, cy = by - f.H * 0.55;
  ctx.save();
  ctx.globalAlpha = Math.min(1, f.alfa + 0.1); // a haste some junto com a flor
  ctx.strokeStyle = '#2f7a55'; ctx.lineWidth = 1.4 + f.esc * 0.8; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(f.x, by); ctx.quadraticCurveTo(cx, cy, tx, ty); ctx.stroke();
  // folha na haste
  ctx.fillStyle = '#3f8f63';
  ctx.beginPath(); ctx.ellipse(cx + 5 * f.esc, cy + 6, 6 * f.esc + 2, 2.4 * f.esc + 0.6, -0.5 + bal, 0, 6.283); ctx.fill();
  // flor: tamanho, número de pétalas, forma e transparência diferentes em cada uma
  ctx.globalAlpha = f.alfa;
  ctx.translate(tx, ty);
  ctx.rotate(bal * 0.8 + f.fase * 0.3);
  ctx.scale(f.esc, f.esc);
  for (let k = 0; k < f.petalas; k++) {
    ctx.save();
    ctx.rotate((k / f.petalas) * 6.283 + Math.sin(t * 0.9 + f.fase + k) * 0.05);
    const g = ctx.createLinearGradient(0, 0, 0, -10 * f.comp);
    g.addColorStop(0, f.miolo); g.addColorStop(1, f.cor);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, -5 * f.comp, 2.8 * f.larg, 5.6 * f.comp, 0, 0, 6.283); ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#f5c542';
  ctx.beginPath(); ctx.arc(0, 0, 2.3, 0, 6.283); ctx.fill();
  ctx.restore();
}

function folha(ctx: CanvasRenderingContext2D, f: Folha, t: number) {
  const bal = corrente(t, f.x) * 0.1 + Math.sin(t * 1.0 + f.fase) * 0.04;
  const by = BASE + 2;
  const tx = f.x + bal * f.H * 2, ty = by - f.H;
  ctx.strokeStyle = '#2d7050'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(f.x, by); ctx.quadraticCurveTo(f.x + bal * f.H, by - f.H * 0.5, tx, ty); ctx.stroke();
  const g = ctx.createRadialGradient(tx - f.r * 0.3, ty - f.r * 0.2, 1, tx, ty, f.r);
  g.addColorStop(0, '#7bd08a'); g.addColorStop(1, '#2f7d56');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(tx, ty, f.r, f.r * 0.5, bal * 1.5, 0, 6.283); ctx.fill();
}

function pedra(ctx: CanvasRenderingContext2D, p: Pedra) {
  const n = p.pts.length;
  const pt = (i: number): [number, number] => {
    const a = (i / n) * 6.283;
    const k = p.pts[i % n];
    return [p.x + Math.cos(a) * p.r * k, p.y + Math.sin(a) * p.r * k * p.achata];
  };
  const caminho = new Path2D();
  const m0 = pt(0), m1 = pt(1);
  caminho.moveTo((m0[0] + m1[0]) / 2, (m0[1] + m1[1]) / 2);
  for (let i = 1; i <= n; i++) {
    const a = pt(i), b = pt(i + 1);
    caminho.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  }
  caminho.closePath();
  const g = ctx.createRadialGradient(p.x - p.r * 0.35, p.y - p.r * 0.3 * p.achata, p.r * 0.1, p.x, p.y, p.r * 1.1);
  g.addColorStop(0, '#a3b1ba'); g.addColorStop(0.35, p.cor); g.addColorStop(1, '#222f38');
  ctx.fillStyle = g;
  ctx.fill(caminho);
  if (p.musgo) {
    ctx.save();
    ctx.clip(caminho);
    ctx.fillStyle = 'rgb(70 140 80 / 0.55)';
    ctx.beginPath();
    ctx.ellipse(p.x - p.r * 0.1, p.y - p.r * p.achata * 0.85, p.r * 0.85, p.r * p.achata * 0.45, 0, 0, 6.283);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = 'rgb(10 25 35 / 0.45)'; ctx.lineWidth = 1;
  ctx.stroke(caminho);
}

export const RioFundo: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const parado = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let visivel = true;
    let cena: Cena | null = null;
    let dpr = 1;

    const medir = () => {
      const w = canvas.parentElement?.clientWidth || canvas.clientWidth;
      if (!w) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(ALTURA * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${ALTURA}px`;
      cena = montar(w);
    };
    medir();
    const ro = new ResizeObserver(medir);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    const io = new IntersectionObserver(([e]) => { visivel = e.isIntersecting; }, { rootMargin: '200px' });
    io.observe(canvas);

    const desenhar = (agora: number) => {
      frame = requestAnimationFrame(desenhar);
      if (!cena || !visivel) return;
      const t = parado ? 0 : agora / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cena.w, ALTURA);
      // chão
      const chao = ctx.createLinearGradient(0, BASE - 6, 0, ALTURA);
      chao.addColorStop(0, 'rgb(52 74 80 / 0.95)'); chao.addColorStop(1, 'rgb(20 38 52 / 0)');
      ctx.fillStyle = chao;
      ctx.beginPath(); ctx.moveTo(0, ALTURA);
      for (let x = 0; x <= cena.w; x += 14) ctx.lineTo(x, BASE - 4 + Math.sin(x * 0.03) * 2 + Math.sin(x * 0.11) * 1.2);
      ctx.lineTo(cena.w, ALTURA); ctx.closePath(); ctx.fill();
      for (const s of cena.seixos) { ctx.fillStyle = s.cor; ctx.beginPath(); ctx.ellipse(s.x, BASE + 1, s.r, s.r * 0.6, 0, 0, 6.283); ctx.fill(); }
      // atrás das pedras
      for (const l of cena.laminas) if (!l.frente) lamina(ctx, l, t);
      for (const f of cena.flores) flor(ctx, f, t);
      for (const p of cena.pedras) pedra(ctx, p);
      // na frente
      for (const l of cena.laminas) if (l.frente) lamina(ctx, l, t);
      for (const f of cena.folhas) folha(ctx, f, t);
      // cor da água por cima de tudo: o fundo fica azulado e mais escuro
      ctx.globalCompositeOperation = 'source-atop';
      const agua = ctx.createLinearGradient(0, 0, 0, ALTURA);
      agua.addColorStop(0, 'rgb(14 70 140 / 0.10)'); agua.addColorStop(1, 'rgb(6 30 70 / 0.38)');
      ctx.fillStyle = agua; ctx.fillRect(0, 0, cena.w, ALTURA);
      ctx.globalCompositeOperation = 'source-over';
    };
    frame = requestAnimationFrame(desenhar);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); io.disconnect(); };
  }, []);

  return (
    <div className="pointer-events-none absolute left-0 right-0 hidden lg:block" style={{ bottom: 0, height: ALTURA, opacity: OPACIDADE }} aria-hidden data-rio-fundo>
      <canvas ref={canvasRef} className="block" />
    </div>
  );
};
