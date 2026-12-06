import React, { startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { City } from '../types';
import { STATION_PHOTOS } from '../data/stationPhotos';
import { getCityThresholds } from '../data/cityThresholds';
import { changeNoRecent } from '../lib/hourlyLevels';
import { useHourChanges } from '../lib/useHourChanges';
import { BASIN_STATIONS, BasinKey, STATUS_COLORS, STATUS_INK, STATUS_LABELS, formatLevel } from './homeTheme';
import { UpstreamRiseCard } from './UpstreamRiseCard';
import { UPSTREAM_STATIONS } from '../data/upstreamStations';
import { DAMS_ABOVE } from './LiveCameraHero';
import { preaquecerTempo } from './WaterBackground';

// TESTE DE DESIGN (modelo 1): "Rios e cidades da bacia" no layout de cards inclinados, com a cidade do meio em destaque
interface Props {
  cities: City[];
  basin: BasinKey;
  selectedCity: City;
  onSelectCity: (city: City) => void;
  // Controle provisório de teste: uma régua para subir e descer o nível (só no teste ?agua=1)
  testeNivel?: { min: number; max: number; attention: number; alert: number; flood: number; real: number; marcos?: { m: number; rotulo: string }[]; valor: number; onChange: (v: number | null) => void; ativo: boolean; chuva: boolean; onTempo: (t: 'sol' | 'chuva') => void; onReal: () => void };
}

const SERIFA = { fontFamily: 'Merriweather, Georgia, "Times New Roman", serif' };
const INCLINA = 9; // graus
const VAO = 3; // cards quase encostados

const fotoDe = (city: City) => (city.slug === 'lajeado' ? '/images/hero-lajeado-normal-atencao.jpg?v=20261108c' : STATION_PHOTOS[city.slug]?.src);

/** Texto reto dentro do card inclinado: cada linha anda para o lado até ficar no meio do card na altura dela */
const Linhas: React.FC<{ className: string; children: React.ReactNode }> = ({ className, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const card = box?.closest('article');
    if (!box || !card) return;
    let alturaAnt = -1;
    let raf = 0;
    const ajustar = () => {
      alturaAnt = card.clientHeight;
      for (const el of Array.from(box.children) as HTMLElement[]) {
        let y = el.offsetHeight / 2;
        for (let n: HTMLElement | null = el; n && n !== card; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
        el.style.transform = `translateX(${(card.clientHeight / 2 - y) * Math.tan((INCLINA * Math.PI) / 180)}px)`;
      }
    };
    ajustar();
    ajustar();
    // Só refaz quando a altura muda (a largura não mexe na posição vertical) e no máximo uma vez por quadro: evita engasgo durante a animação
    const obs = new ResizeObserver(() => {
      if (card.clientHeight === alturaAnt || raf) return;
      raf = requestAnimationFrame(() => { raf = 0; ajustar(); });
    });
    obs.observe(card);
    obs.observe(box);
    return () => { obs.disconnect(); cancelAnimationFrame(raf); };
  });
  return <div ref={ref} className={className}>{children}</div>;
};

// Controle de simulação: começa só com um botão redondo no canto direito, embaixo da régua das cotas, com a palavra "Simulação" em arco em cima dele.
// Ao clicar, o botão fica exatamente onde está (vira o ✕ de fechar, que também volta ao nível real) e a régua se estica para a esquerda, do menor nível (esquerda) ao maior (direita).
// A bolinha começa no nível real, perto do início, e a pessoa arrasta para a direita para o nível subir (ou usa as setas do teclado).
// A régua tem as cores das cotas do rio. O número do nível não repete aqui: ele já aparece no topo da tela.
const COR_VERDE = '#3DDC84', COR_AMARELO = '#FFD84A', COR_LARANJA = '#FF9A2E', COR_VERMELHO = '#FF4D4D';
const LARG = 720; // largura da régua aberta
const FOLGA_ESQ = 26, FOLGA_DIR = 57; // margens da régua dentro do painel (à direita fica o botão)
const ControleNivel: React.FC<{ t: NonNullable<Props['testeNivel']> }> = ({ t }) => {
  const [aberto, setAberto] = useState(false);
  const [mao, setMao] = useState<number | null>(null); // valor sob o dedo/mouse: a bolinha anda na hora, sem esperar a página
  const trilhoRef = useRef<HTMLDivElement>(null);
  const arrastando = useRef(false);
  const pendente = useRef<number | null>(null);
  const quadro = useRef(0);
  useEffect(() => () => cancelAnimationFrame(quadro.current), []);
  const { min, max, attention, alert: alerta, flood } = t;
  const valor = Math.min(max, Math.max(min, mao ?? (Number.isFinite(t.valor) ? t.valor : min)));
  const corDe = (m: number) => (m >= flood ? COR_VERMELHO : m >= alerta ? COR_LARANJA : m >= attention ? COR_AMARELO : COR_VERDE);
  const cor = corDe(valor);
  const situacao = valor >= flood ? 'Inundação' : valor >= alerta ? 'Alerta' : valor >= attention ? 'Atenção' : 'Normal';
  const pct = (m: number) => ((m - min) / (max - min)) * 100;
  const trilho = `linear-gradient(to right, ${COR_VERDE} 0 ${pct(attention)}%, ${COR_AMARELO} ${pct(attention)}% ${pct(alerta)}%, ${COR_LARANJA} ${pct(alerta)}% ${pct(flood)}%, ${COR_VERMELHO} ${pct(flood)}% 100%)`;
  const fechar = () => { t.onReal(); setAberto(false); }; // fechar a simulação volta ao nível real
  // Arrastar fino (centímetro a centímetro): a página recebe no máximo um valor por quadro
  const mexer = (v: number) => {
    const c = Math.min(max, Math.max(min, Math.round(v * 100) / 100));
    setMao(c);
    pendente.current = c;
    if (!quadro.current) quadro.current = requestAnimationFrame(() => { quadro.current = 0; if (pendente.current !== null) t.onChange(pendente.current); });
  };
  const soltar = () => { arrastando.current = false; setMao(null); };
  const doPonteiro = (clientX: number) => {
    const r = trilhoRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    mexer(min + ((clientX - r.left) / r.width) * (max - min));
  };
  const arrasto = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { arrastando.current = true; e.currentTarget.setPointerCapture(e.pointerId); doPonteiro(e.clientX); },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => { if (arrastando.current) doPonteiro(e.clientX); },
    onPointerUp: soltar,
    onPointerCancel: soltar,
  };
  const tecla = (e: React.KeyboardEvent) => {
    const passo = e.shiftKey ? 0.5 : 0.05;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); mexer(valor + passo); setTimeout(soltar, 0); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); mexer(valor - passo); setTimeout(soltar, 0); }
    else if (e.key === 'Home') { e.preventDefault(); mexer(min); setTimeout(soltar, 0); }
    else if (e.key === 'End') { e.preventDefault(); mexer(max); setTimeout(soltar, 0); }
    else if (e.key === 'Escape') fechar();
  };

  // Marcas da régua (a cada metro, com número a cada 2 m): só dependem do intervalo, não do valor
  const marcas = useMemo(() => {
    const r: { m: number; inteiro: boolean }[] = [];
    for (let m = Math.ceil(min); m <= max + 1e-9; m += 1) r.push({ m, inteiro: Math.round(m - min) % 2 === 0 }); // régua de 2 em 2: marca grande e número a cada 2 m, marca pequena nos metros do meio
    return r;
  }, [min, max]);
  const vidro = { background: 'rgb(6 24 48 / 0.58)', backdropFilter: 'blur(8px)', border: '1px solid rgb(255 255 255 / 0.25)' };
  const seg = (ativo: boolean) => `flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-extrabold [text-shadow:none] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FC3F7] ${ativo ? 'bg-white text-[#0B2545]' : 'text-white/85 hover:bg-white/15'}`;
  const ALT = 52; // altura do painel aberto: a régua (linha, marcas e números) fica centralizada nele e o X pequeno também
  const recorteFechado = `inset(3px 3px 3px calc(100% - 49px) round 23px)`; // fechado: só o círculo do botão, no canto direito do painel

  return (
    <div className="group absolute right-[47px] bottom-full z-30 mb-5 h-[46px] w-[46px] text-white [text-shadow:0_1px_3px_rgb(3_28_66/0.7)]" data-testid="teste-nivel">
      {/* Painel da régua: aparece esticando do botão para a esquerda */}
      <div
        aria-hidden={!aberto}
        className={`absolute -right-[3px] -top-[3px] max-w-[calc(100vw-24px)] overflow-hidden rounded-[28px] transition-[clip-path] duration-500 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none ${aberto ? '' : 'pointer-events-none'}`}
        style={{ ...vidro, width: LARG, height: ALT, clipPath: aberto ? 'inset(0px 0px 0px 0px round 28px)' : recorteFechado }}
      >
        <div className={`transition-opacity duration-300 motion-reduce:transition-none ${aberto ? 'opacity-100 delay-200' : 'opacity-0'}`}>
          {/* Faixa da régua: do menor nível (esquerda) ao maior (direita), com a bolinha que se arrasta */}
          <div className="relative h-[52px]">
            <div
              ref={trilhoRef}
              role="slider"
              tabIndex={aberto ? 0 : -1}
              onKeyDown={tecla}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuenow={Number(valor.toFixed(2))}
              aria-valuetext={`${valor.toFixed(2).replace('.', ',')} metros, ${situacao}`}
              aria-label="Nível simulado do rio"
              className="absolute top-0 h-full cursor-grab active:cursor-grabbing touch-none select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FC3F7]"
              style={{ left: FOLGA_ESQ, right: FOLGA_DIR }}
              {...arrasto}
            >
              <div className="pointer-events-none absolute inset-x-0 top-[23px] h-[2px] rounded-full opacity-90" style={{ background: trilho }} />
              {marcas.map(({ m, inteiro }) => (
                <span key={m} className="pointer-events-none absolute" style={{ left: `${pct(m)}%`, top: inteiro ? 18 : 20, width: 1.5, height: inteiro ? 12 : 8, marginLeft: -0.75, background: corDe(m), opacity: inteiro ? 0.9 : 0.5 }} />
              ))}
              {marcas.filter((k) => k.inteiro).map(({ m }) => (
                <span key={m} className={`pointer-events-none absolute -translate-x-1/2 text-[9.5px] font-bold leading-none tabular-nums opacity-85 `} style={{ left: `${pct(m)}%`, top: 32 }}>{m}</span>
              ))}
              {(t.marcos ?? []).filter((k) => k.m > min && k.m < max).map((k) => (
                <span key={k.rotulo} title={`${k.rotulo}: ${String(k.m).replace('.', ',')} m`} className="pointer-events-none absolute top-[1px] flex -translate-x-1/2 flex-col items-center" style={{ left: `${pct(k.m)}%` }}>
                  <span className="whitespace-nowrap rounded-sm bg-white px-1 text-[9px] font-extrabold leading-[12px] text-[#0B2545] [text-shadow:none]">{k.rotulo.replace('Cheia de ', '')}</span>
                  <span className="h-[8px] w-[2px] bg-white" />
                </span>
              ))}
              {Number.isFinite(t.real) && t.real >= min && t.real <= max && (
                <span title="Nível real agora" className="pointer-events-none absolute top-[15px] flex -translate-x-1/2 flex-col items-center" style={{ left: `${pct(t.real)}%` }}>
                  <span className="h-[18px] w-[3px] rounded-full bg-white" />
                </span>
              )}
              {/* A bolinha: brilha na cor da situação e acompanha o dedo */}
              <span
                className="pointer-events-none absolute top-[24px] grid h-[34px] w-[34px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full"
                style={{ left: `${pct(valor)}%`, background: 'rgb(10 30 58 / 0.95)', boxShadow: `0 0 16px 3px ${cor}88, inset 0 0 0 2px ${cor}` }}
              >
                <svg width="19" height="19" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7 6l-4 4 4 4M13 6l4 4-4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Dia e Chuva: botãozinho à parte, em cima do card da régua, do lado de fora e centralizado nele (em tela estreita fica no canto direito) */}
      <div
        aria-hidden={!aberto}
        className={`absolute right-0 bottom-[calc(100%+8px)] flex flex-row items-center gap-0.5 rounded-[10px] p-0.5 transition-opacity duration-300 motion-reduce:transition-none sm:right-[357px] sm:translate-x-1/2 ${aberto ? 'opacity-100 delay-200' : 'pointer-events-none opacity-0'}`}
        style={vidro}
        role="group"
        aria-label="Tempo da simulação"
      >
        <button type="button" tabIndex={aberto ? 0 : -1} className={seg(!t.chuva)} aria-pressed={!t.chuva} onClick={() => t.onTempo('sol')}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="3" fill="currentColor" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
          Dia
        </button>
        <button type="button" tabIndex={aberto ? 0 : -1} className={seg(t.chuva)} aria-pressed={t.chuva} onClick={() => t.onTempo('chuva')}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.5 10a3 3 0 0 1-.3-6 4 4 0 0 1 7.6 1A2.6 2.6 0 0 1 11.5 10z" fill="currentColor" /><path d="M5 12l-.8 2M8 12l-.8 2M11 12l-.8 2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
          Chuva
        </button>
      </div>

      {/* A palavra "Simulação" escrita uma vez só, em arco, em cima do botão (some quando a régua abre) */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => setAberto(true)}
        className={`absolute left-1/2 top-1/2 h-[70px] w-[70px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity duration-300 motion-reduce:transition-none ${aberto ? 'pointer-events-none opacity-0' : 'cursor-pointer opacity-100 group-hover:brightness-125'}`}
        style={{ ...vidro, background: 'rgb(6 24 48 / 0.45)', border: '1px solid rgb(255 255 255 / 0.3)' }}
      >
        <svg viewBox="-42 -42 84 84" className="absolute inset-0 h-full w-full" aria-hidden="true">
          <defs><path id="anel-simulacao" d="M -28.8 0 A 28.8 28.8 0 0 1 28.8 0" /></defs>
          <text fill="#fff" fontSize="10.5" fontWeight="800" letterSpacing="2.6" style={{ textShadow: 'none' }}>
            <textPath href="#anel-simulacao" startOffset="50%" textAnchor="middle">SIMULAÇÃO</textPath>
          </text>
        </svg>
      </button>

      {/* O botão: o mesmo lugar fechado e aberto. Fechado abre a régua; aberto vira o ✕ que fecha e volta ao nível real */}
      <button
        type="button"
        onClick={() => { if (aberto) fechar(); else setAberto(true); }}
        aria-label={aberto ? 'Fechar a simulação' : 'Abrir a simulação do nível do rio'}
        className={`absolute grid cursor-pointer place-items-center text-white transition-[inset,border-radius,box-shadow,background-color,filter] duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FC3F7] ${aberto ? 'inset-[6px] rounded-full hover:brightness-125' : 'inset-[4px] rounded-full group-hover:shadow-[0_0_0_4px_rgb(255_255_255/0.35)]'}`}
        style={{ ...vidro, background: aberto ? 'rgb(10 30 58 / 0.92)' : '#fff', border: aberto ? vidro.border : '1px solid #fff', boxShadow: aberto ? `0 0 18px 3px ${cor}88, inset 0 0 0 2px ${cor}` : undefined }}
      >
        {aberto ? (
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M2.5 6c1.25-1.7 2.5-1.7 3.75 0s2.5 1.7 3.75 0 2.5-1.7 3.75 0 2.5 1.7 3.75 0" stroke="#1565C0" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /><path d="M2.5 10.5c1.25-1.7 2.5-1.7 3.75 0s2.5 1.7 3.75 0 2.5-1.7 3.75 0 2.5 1.7 3.75 0" stroke="#1565C0" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /><path d="M2.5 15c1.25-1.7 2.5-1.7 3.75 0s2.5 1.7 3.75 0 2.5-1.7 3.75 0 2.5 1.7 3.75 0" stroke="#1565C0" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>
        )}
      </button>
    </div>
  );
};

export const RiverCardsCarousel: React.FC<Props> = ({ cities, basin, selectedCity, onSelectCity, testeNivel }) => {
  const list = BASIN_STATIONS[basin]
    .map((slug) => cities.find((c) => c.slug === slug))
    .filter((c): c is City => !!c);
  const n = list.length;
  const changes = useHourChanges(list);
  // "Rios acima" da cidade escolhida no topo: mesma conta do quadro que ficava ao lado da Variação
  const acima = (UPSTREAM_STATIONS[selectedCity.slug] || []).map((slug) => cities.find((c) => c.slug === slug)).filter((c): c is City => !!c);
  const acimaChanges = useHourChanges(acima);

  // Calcula antes o tempo (sol/chuva) de todas as cidades da fita: a escolhida abre já no estado certo, sem piscar
  useEffect(() => { preaquecerTempo(list); }, [basin, n]);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [largura, setLargura] = useState(1200);
  const [sobra, setSobra] = useState(360); // altura livre na primeira tela, abaixo do nível do rio
  const [desl, setDesl] = useState(0); // quanto a fita já andou para a esquerda, em px (a cidade escolhida não vai para o meio: fica onde está)
  const [pronto, setPronto] = useState(false); // só depois do primeiro posicionamento os cards animam
  const [puxa, setPuxa] = useState(0); // quanto o dedo/mouse arrastou, em px
  const [movendo, setMovendo] = useState(false);
  const timerMov = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timerMov.current), []);
  const drag = useRef({ down: false, moved: false, x: 0 });
  const zoomRef = useRef(1);
  const folgaRef = useRef(0);
  const heroRefRef = useRef({ k: '', v: 0 });

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const medir = () => setLargura(stage.clientWidth);
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(stage);
    return () => obs.disconnect();
  }, [n]);

  // No computador o bloco ocupa exatamente o que sobra da primeira tela (com limites, para não esmagar os cards)
  useEffect(() => {
    const root = rootRef.current;
    const coluna = root?.closest<HTMLElement>('[data-main-scroll]');
    if (!root || !coluna) return;
    const medir = () => {
      // Em telas baixas a primeira tela inteira encolhe junto, para os cards não ficarem fora dela (1019 = altura de referência)
      const z = window.innerWidth >= 1280 ? Math.min(1, Math.max(0.66, coluna.clientHeight / 1019)) : 1;
      coluna.style.setProperty('--agua-zoom', String(z));
      zoomRef.current = z;
      let topo = root.getBoundingClientRect().top - coluna.getBoundingClientRect().top + coluna.scrollTop;
      // Linhas extras que só aparecem em algumas cidades (vazão, medição, última leitura) não mudam o tamanho dos cards:
      // o tamanho é sempre o da cidade sem elas (o mesmo de Lajeado)
      const hero = root.previousElementSibling;
      if (hero) {
        let extra = 0;
        hero.querySelectorAll<HTMLElement>('[data-abaixo-dagua]:not([data-hora-leitura])').forEach((el) => {
          const ant = el.previousElementSibling;
          extra += el.getBoundingClientRect().height + (ant ? Math.max(0, el.getBoundingClientRect().top - ant.getBoundingClientRect().bottom) : 0);
        });
        hero.querySelectorAll<HTMLElement>('[data-testid="last-reading"]').forEach((el) => { extra += el.getBoundingClientRect().height; });
        // ...e em todas as cidades se reserva o espaço de uma linha extra, para o carrossel caber inteiro mesmo nas que a têm
        const gap = parseFloat(getComputedStyle(hero.querySelector('[data-hero-nivel]') ?? hero).rowGap) || 30;
        const reserva = (23 + gap) * z;
        // A posição do carrossel também é a mesma em todas as cidades: onde não há linha extra, a folga ocupa o lugar dela
        // Qualquer outra diferença de altura do topo entre cidades (ex.: Forqueta tem 10px a menos) também é compensada:
        // a referência é o topo mais alto já visto nesta tela (só cresce, e ignora saltos grandes de carregamento)
        const base = hero.getBoundingClientRect().height - extra;
        const chave = `${Math.round(coluna.clientHeight)}x${window.innerWidth}`;
        const ref = heroRefRef.current;
        if (ref.k !== chave || ref.v === 0) { ref.k = chave; ref.v = base; }
        else if (base > ref.v && base - ref.v <= 40 * z) ref.v = base;
        const margem = Math.max(0, ref.v - base + reserva - extra);
        topo += margem - folgaRef.current * z;
        folgaRef.current = margem / z;
        root.style.marginTop = `${folgaRef.current}px`;
      }
      const novo = Math.round(Math.min(580, Math.max(326, (coluna.clientHeight - topo) / z)));
      // Ao trocar de cidade o topo da página oscila por instantes (dados chegando): só vale a medida que se mantém por 300 ms,
      // para os cards nunca crescerem e encolherem no meio da troca
      clearTimeout(espera);
      if (!medido) { medido = true; setSobra(novo); } else espera = setTimeout(() => setSobra(novo), 300);
    };
    let espera: ReturnType<typeof setTimeout> | undefined;
    let medido = false;
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(coluna);
    obs.observe(root);
    if (root.previousElementSibling) obs.observe(root.previousElementSibling);
    return () => { obs.disconnect(); clearTimeout(espera); };
  }, [n]);

  const compacto = largura < 640;
  const HC = compacto ? 310 : Math.round(Math.max(224, Math.min((sobra - 16) * 1.06, sobra - 16))); // card escolhido: cabe o título em cima e fica um pouco acima do rodapé
  const H = HC - (compacto ? 40 : 34);
  const W = compacto ? 96 : Math.round(Math.max(124, HC * 0.5)); // card comum: estreito e alto (a fita ainda passa da tela e dá para arrastar)
  const passo = W + VAO;

  // Fita em ordem, da nascente para a foz: a cidade escolhida cresce e sobe onde está, sem ir para o meio.
  // Arrastar (ou as setas) só anda a fita; trocar a cidade do topo é clicar no card.
  const sel = list.findIndex((c) => c.id === selectedCity.id);
  const xs: number[] = [];
  let acc = 0;
  list.forEach(() => { xs.push(acc); acc += W + VAO; }); // todos do mesmo tamanho: o escolhido só sobe, nada é empurrado
  const total = acc - VAO;
  const maxDesl = Math.max(0, total - largura);
  const trava = (v: number) => Math.min(maxDesl, Math.max(0, v));
  const dEf = trava(desl - puxa);

  // Quando a cidade escolhida muda (menu, busca, clique) e não está inteira à vista, a fita anda o mínimo para mostrá-la
  useEffect(() => {
    if (sel < 0) return;
    const ini = xs[sel], fim = ini + W, margem = 24;
    setDesl((d) => {
      const dc = trava(d);
      if (ini - margem >= dc && fim + margem <= dc + largura) return dc;
      return trava(ini + W / 2 - largura / 2);
    });
    const r = requestAnimationFrame(() => setPronto(true));
    return () => cancelAnimationFrame(r);
  }, [sel, basin, n, largura, W]);

  if (!n) return null;

  // Enquanto os cards andam, o efeito de subir ao passar o mouse fica desligado (os cards passando sob o mouse faziam tudo pular)
  const mover = () => {
    setMovendo(true);
    clearTimeout(timerMov.current);
    timerMov.current = setTimeout(() => setMovendo(false), 750);
  };
  const rolar = (dir: number) => { mover(); setDesl(trava(dEf + dir * passo * 3)); };
  const escolher = (c: City) => {
    mover();
    // A troca da cidade do topo (página pesada) vai em segundo plano para não travar a animação dos cards
    if (c.id !== selectedCity.id) startTransition(() => onSelectCity(c));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag.current = { down: true, moved: false, x: e.clientX };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.down) return;
    const dx = (e.clientX - d.x) / zoomRef.current;
    if (!d.moved && Math.abs(dx) > 6) {
      d.moved = true;
      stageRef.current?.setPointerCapture(e.pointerId);
    }
    if (d.moved) setPuxa(dx);
  };
  const soltar = () => {
    if (!drag.current.down) return;
    drag.current.down = false;
    if (drag.current.moved) setDesl(dEf);
    setPuxa(0);
  };

  const verMais = (city: City) => {
    onSelectCity(city);
    rootRef.current?.closest<HTMLElement>('[data-main-scroll]')?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const seta = 'absolute top-1/2 -translate-y-1/2 z-30 grid place-items-center w-10 h-10 rounded-full bg-white text-[#0B2545] shadow-[0_6px_18px_rgb(11_37_69/0.28)] cursor-pointer hover:bg-[#EAF2FC] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1466C4]';

  return (
    <div ref={rootRef} data-testid="river-cards" className="relative overflow-x-clip text-white [text-shadow:none] flex flex-col justify-end pt-2" style={compacto ? undefined : { height: sobra }}>
      <div className="relative mt-2">
        {testeNivel && <ControleNivel t={testeNivel} />}
        {/* Título em uma linha, acima do card azul (passa da largura dele) */}
        <div className="px-5 mb-1 text-center lg:absolute lg:left-0 lg:bottom-full lg:mb-2.5 lg:pl-5 lg:text-left text-white [text-shadow:0_1px_6px_rgb(3_28_66/0.6)]">
          <h2 className="m-0 text-[23px] font-extrabold tracking-[-0.02em] leading-[1.08] lg:whitespace-nowrap lg:text-[32px]">Rios e cidades da bacia</h2>
          <p className="m-0 mt-1 text-[12px] font-light leading-snug lg:whitespace-nowrap lg:text-[14px]">Arraste para o lado para ver o nível de cada estação.</p>
        </div>

        {/* Card azul inclinado: mostra os rios acima (o mesmo quadro, só mudou de lugar) */}
        <div data-card-azul style={{ height: HC + 8 }} className="hidden lg:flex absolute left-0 top-0 z-20 w-[240px] items-stretch bg-gradient-to-b from-[#1D3F77] to-[#122A54] [clip-path:polygon(0_0,100%_0,calc(100%_-_56px)_100%,0_100%)]">
          {acima.length > 0 && (
            <div className="h-full w-[196px] pl-1">
              <UpstreamRiseCard key={selectedCity.slug} stations={acima} changes={acimaChanges} showDams={DAMS_ABOVE.includes(selectedCity.slug)} showRiver={selectedCity.slug === 'portoalegre'} destaque />
            </div>
          )}
          {/* Forqueta não tem rios acima com dados: o mesmo painel mostra o próprio rio (título, nome e variação por hora) */}
          {acima.length === 0 && selectedCity.slug === 'forqueta' && (
            <div className="h-full w-[196px] pl-1">
              <UpstreamRiseCard key={selectedCity.slug} stations={[selectedCity]} changes={changes} titulo="Rio Forqueta" destaque />
            </div>
          )}
        </div>

        <div className="relative mt-3 mb-3 lg:mt-0 lg:mb-0 lg:pb-[4px] lg:ml-[240px]">
          <div
            ref={stageRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={soltar}
            onPointerCancel={soltar}
            onPointerLeave={soltar}
            onClickCapture={(e) => {
              // Soltar depois de arrastar não conta como clique
              if (drag.current.moved) { e.preventDefault(); e.stopPropagation(); drag.current.moved = false; }
            }}
            onKeyDown={(e) => { if (e.key === 'ArrowLeft') rolar(-1); if (e.key === 'ArrowRight') rolar(1); }}
            tabIndex={0}
            aria-label="Cidades da bacia"
            className="relative w-full select-none cursor-grab active:cursor-grabbing touch-pan-y focus:outline-none"
            style={{ height: HC + 8 }}
          >
            {list.map((city, k) => {
              const meio = k === sel;
              const largo = W;
              const x = xs[k] - dEf;
              const longe = x > largura + passo || x + largo < -passo;

              const src = fotoDe(city);
              const ch = changes[city.id];
              // Mesma regra do topo e do menu: sem leitura recente não se mostra variação
              const delta = ch && ch.delta !== null && !changeNoRecent(ch) ? ch.delta : null;
              const up = delta !== null && delta > 0.005;
              const down = delta !== null && delta < -0.005;
              const flood = getCityThresholds(city).flood;
              const status = city.status_level;
              // Cores de tendência: descendo verde, subindo laranja, subindo em inundação vermelho
              const cor = up ? (status === 'inundacao' ? '#FF7A6E' : '#F2A65A') : down ? '#7DCB9A' : '#C3D2E8';
              const seta = up ? '▲' : down ? '▼' : '●';
              const palavra = up ? 'Subindo' : down ? 'Descendo' : 'Estável';
              // "M/H" só quando é a variação de 1 hora; entre medições espaçadas o valor é em metros
              const unidade = ch?.viaSpan ? 'M' : 'M/H';
              const ritmo = delta !== null && (up || down) ? `${formatLevel(Math.abs(delta))} ${unidade}` : '';
              // Tamanhos do card do meio acompanham a altura dele (telas baixas)

              return (
                <article
                  key={city.id}
                  data-atual={meio ? '' : undefined}
                  aria-hidden={longe}
                  onClick={meio ? undefined : () => escolher(city)}
                  className={`absolute overflow-hidden rounded-[14px] bg-[#1D3F77] [backface-visibility:hidden] [will-change:transform] border-[3px] border-white ${meio ? 'shadow-[0_0_0_2px_#fff,0_16px_30px_rgb(2_16_40/0.55)] z-10' : 'cursor-pointer'} ${!meio && !movendo && !puxa ? '[@media(hover:hover)]:hover:[--lev:-14px] [@media(hover:hover)]:hover:[--esc:1.04] hover:z-[5] hover:shadow-[0_12px_24px_rgb(2_16_40/0.45)]' : ''}`}
                  style={{
                    width: largo,
                    height: H,
                    top: 4 + (HC - H) / 2,
                    // O escolhido não muda de tamanho: só sobe (mesma conta do "subir" do mouse, mas mais alto e fixo)
                    transform: `translateX(${x}px) translateY(${meio ? `${-(HC - H) / 2 - 6}px` : 'var(--lev, 0px)'}) scale(var(--esc, 1)) skewX(-${INCLINA}deg)`,
                    left: 0,
                    visibility: longe ? 'hidden' : 'visible',
                    transition: puxa || !pronto ? 'none' : 'transform .5s cubic-bezier(.22,.9,.3,1), box-shadow .4s ease',
                  }}
                >
                  {/* Conteúdo "desinclinado" para a foto e o texto ficarem retos */}
                  <div className="absolute inset-y-0 -left-[46px] -right-[46px] flex flex-col" style={{ transform: `skewX(${INCLINA}deg)` }}>
                    <div className="relative flex-1 min-h-0 bg-gradient-to-b from-[#BFE0FA] to-[#2F7FD0]">
                      {src && (
                        <img src={src} alt="" loading="lazy" draggable={false} className={`absolute inset-0 w-full h-full object-cover transition-[filter] duration-500 ${meio ? '' : 'saturate-[0.78] brightness-[1.08]'}`} />
                      )}
                      {!meio && <div className="absolute inset-0 bg-white/10" />}
                      <div className={`absolute inset-0 ${meio ? 'bg-gradient-to-b from-[#07142C]/60 via-[#07142C]/72 via-55% to-[#07142C]/95' : 'bg-gradient-to-b from-[#0B2046]/5 via-[#0B2046]/40 via-45% to-[#0B2046]/95'}`} />


                      {meio ? (
                        <Linhas className="hm-swap absolute left-[46px] right-[46px] top-2 bottom-[6px] flex flex-col justify-center gap-[3px] text-center text-white leading-tight pointer-events-none [text-shadow:0_1px_6px_rgb(0_8_24/0.75)]">
                          <h3 className="m-0 px-1 -mt-1.5 text-[16px] font-bold leading-[1.1] text-white text-balance notranslate" style={SERIFA} translate="no">{city.name}</h3>
                          <div className="-mt-0.5 text-[10px] text-white/85">{city.river || ' '}</div>
                          <div className="font-black tracking-[-0.04em] leading-none tabular-nums whitespace-nowrap" style={{ fontSize: compacto ? 30 : 34 }}>
                            {formatLevel(city.current_level)}<span className="ml-[2px] text-[14px] font-extrabold">m</span>
                          </div>
                          <div className="flex justify-center">
                            {status && (
                              <span className="rounded-md px-2.5 py-[3px] text-[11.5px] font-extrabold uppercase [text-shadow:none]" style={{ backgroundColor: STATUS_COLORS[status], color: STATUS_INK[status] }}>{STATUS_LABELS[status]}</span>
                            )}
                          </div>
                          {delta !== null ? (
                            // Variação em destaque: o número em cima, subindo/descendo embaixo
                            <div className="mt-1.5 flex flex-col items-center font-extrabold leading-none tabular-nums" style={{ color: cor }}>
                              <div className="whitespace-nowrap text-[23px] font-black tracking-[-0.02em]">
                                <span className="mr-0.5 text-[12px] align-[1px]">{seta}</span>{formatLevel(Math.abs(delta))}<span className="ml-0.5 text-[11px]">{unidade}</span>
                              </div>
                              <div className="mt-[5px] text-[11px] uppercase tracking-[0.05em]">{palavra}{ch!.viaSpan && <span className="normal-case tracking-normal text-white/80"> entre medições</span>}</div>
                            </div>
                          ) : (
                            <div className="text-[10.5px] font-extrabold">{ch ? 'Sem leitura na última hora' : 'Carregando…'}</div>
                          )}
                          <div className="mt-1.5 text-[9.5px] leading-[1.15] text-white/80">
                            {typeof flood === 'number' && flood > 0 ? `Cota de inundação: ${formatLevel(flood)} m` : 'Sem cota de inundação'}
                          </div>
                        </Linhas>
                      ) : (
                        <Linhas className="absolute left-[46px] right-[46px] bottom-[14px] flex flex-col gap-1 text-center text-white leading-tight [text-shadow:0_1px_6px_rgb(0_8_24/0.75)]">
                          <h3 className={`m-0 px-1 font-bold leading-[1.1] text-white text-balance notranslate ${compacto ? 'text-[12px]' : 'text-[13.5px]'}`} style={SERIFA} translate="no">{city.name}</h3>
                          <div className={`font-black tracking-[-0.03em] leading-none tabular-nums ${compacto ? 'text-[18px]' : 'text-[23px]'}`}>
                            {formatLevel(city.current_level)}<span className="ml-0.5 text-[11px]">m</span>
                          </div>
                          {/* Subindo/descendo grande e na cor da tendência, para ler também em telas pequenas */}
                          <div className="mt-0.5 font-black leading-none tabular-nums whitespace-nowrap" style={{ color: delta !== null ? cor : '#C3D2E8' }}>
                            {delta !== null && (up || down) ? (
                              <span className={compacto ? 'text-[15px]' : 'text-[18px]'}>
                                <span className="mr-0.5 text-[0.68em] align-[1px]">{seta}</span>{formatLevel(Math.abs(delta))}<span className="ml-0.5 text-[0.55em] font-extrabold">{unidade}</span>
                              </span>
                            ) : (
                              <span className={compacto ? 'text-[11px]' : 'text-[14px]'}>{delta !== null ? '● Estável' : ch ? 'Sem leitura' : '…'}</span>
                            )}
                          </div>
                        </Linhas>
                      )}
                    </div>

                    {meio && (
                      <button
                        type="button"
                        onClick={() => verMais(city)}
                        className="shrink-0 flex items-center justify-center gap-1.5 bg-[#1D3F77] pl-[56px] pr-[62px] py-2 text-[9.5px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap text-white cursor-pointer hover:bg-[#255095] focus:outline-none focus-visible:underline"
                      >
                        Ver mais <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <button type="button" aria-label="Cidade anterior" className={`${seta} left-2 lg:left-3`} onClick={() => rolar(-1)}><ChevronLeft className="w-5 h-5" aria-hidden="true" /></button>
          <button type="button" aria-label="Próxima cidade" className={`${seta} right-2 lg:right-7`} onClick={() => rolar(1)}><ChevronRight className="w-5 h-5" aria-hidden="true" /></button>
        </div>
      </div>
    </div>
  );
};
