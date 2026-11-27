import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { City } from '../types';
import { ChevronDown, ArrowLeft } from 'lucide-react';
import { ThinScrollbar } from './ThinScrollbar';
import { BASIN_LABELS, BASIN_STATIONS, BasinKey, CABECEIRAS_ENABLED, HOME_FONT, STATUS_COLORS, STATUS_INK, formatLevel } from './homeTheme';
import { ConnectionStatusType } from '../lib/supabase';
import { DAM_LOCATIONS, DamFlow, damFlowFmt, fetchDamHistory } from '../data/damsData';
import { HeadwaterRainSummary, rainFmt, fetchWeatherHistory } from '../data/headwaterRainData';
import { fetchHourlyReadings, hourChangeSummary, HourChange, HOUR_CHANGE_CACHE, changeNoRecent } from '../lib/hourlyLevels';

// Variação da última hora por estação, guardada enquanto a leitura dela não mudar (chave: id + atualização + nível)

// Valor da linha do histórico que está 1 hora antes de "atMs" (tolerância de 15 min); null se não houver. Serve às abas Barragens e Chuva na bacia.
function valueOneHourBefore<T extends { recorded_at: string }>(rows: T[], atMs: number, pick: (r: T) => number | null): number | null {
  let best: { d: number; v: number } | null = null;
  for (const r of rows) {
    const d = Math.abs(new Date(r.recorded_at).getTime() - (atMs - 3_600_000));
    const v = pick(r);
    if (d <= 15 * 60_000 && v !== null && Number.isFinite(v) && (!best || d < best.d)) best = { d, v };
  }
  return best ? best.v : null;
}
const PREV_HOUR_CACHE = new Map<string, number | null>();

interface RowTrend { glyph: string; color: string; dim?: boolean; title?: string; label?: string }
interface RowDelta { text: React.ReactNode; color: string; dim?: boolean; title?: string }

// Duas linhas de cada item do menu, em colunas fixas para tudo ficar alinhado entre as estações:
//  linha 1: nome;
//  linha 2: triângulo (sobe/desce; no lugar da bolinha de situação, que só aparece quando não há variação) | nível | barrinha | variação, em colunas de largura fixa; os números CENTRALIZADOS dentro de cada coluna.
// A largura do menu não muda: as colunas têm largura fixa e pequena.
const MenuRowLines: React.FC<{
  name: string;
  trend: RowTrend | null;
  dotColor: string;
  dotTitle?: string;
  value: React.ReactNode;
  delta: RowDelta | null;
  levelW: number;
  deltaW: number;
}> = ({ name, trend, dotColor, dotTitle, value, delta, levelW, deltaW }) => (
  <>
    <span className="flex items-center gap-1.5 max-w-full min-w-0">
      <span className="text-xs font-extrabold leading-[1.1] truncate min-w-0 notranslate" translate="no">{name}</span>
    </span>
    <span className="grid items-center w-full min-w-0" style={{ gridTemplateColumns: `8px ${levelW}px 1px ${deltaW}px`, columnGap: 4 }}>
      {trend ? (
        <span
          className={`text-[10px] leading-none text-center ${trend.dim ? 'opacity-60' : ''}`}
          style={{ color: trend.color }}
          title={trend.title}
          aria-label={trend.label}
        >
          {trend.glyph}
        </span>
      ) : (
        <span className="w-[7px] h-[7px] rounded-full" style={{ backgroundColor: dotColor }} title={dotTitle} />
      )}
      <span className="justify-self-center text-center whitespace-nowrap tabular-nums max-w-full overflow-hidden text-ellipsis">{value}</span>
      <span className={`w-px h-[13px] bg-current ${delta ? 'opacity-30' : 'opacity-0'}`} aria-hidden />
      <span
        className={`text-center whitespace-nowrap tabular-nums font-extrabold tracking-[-0.02em] ${delta?.dim ? 'opacity-60' : ''}`}
        style={{ color: delta?.color }}
        title={delta?.title}
      >
        {delta?.text}
      </span>
    </span>
  </>
);


interface CitySidebarProps {
  cities: City[];
  selectedCity: City;
  onSelectCity: (city: City) => void;
  onOpenInfoModal?: () => void;
  basin?: BasinKey;
  onChangeBasin?: (basin: BasinKey) => void;
  connectionStatus?: ConnectionStatusType;
  lastUpdatedText?: string;
  // Quando informado, o menu mostra as cotas (mancha de inundação) no lugar das cidades
  cotasMenu?: {
    cotas: number[];
    selected: number;
    onSelect: (cota: number) => void;
    onExit: () => void;
    officialCotas: number[];
    thresholds: { attention: number; alert: number; flood: number };
  };
  // Modo "Barragens" (basin === 'barragens'): a lista mostra as barragens em vez das cidades
  damFlows?: DamFlow[];
  selectedDamName?: string;
  onSelectDam?: (name: string) => void;
  // Modo "Cabeceiras" (basin === 'cabeceiras'): a lista mostra as estações de chuva em vez das cidades
  headwaterRain?: HeadwaterRainSummary[];
}

const SELECTED_CLIP = 'polygon(14px 0,100% 0,100% 100%,14px 100%,0 50%)';

// Cor do status de vazão, igual à usada no mapa (referência estatística, não limite oficial)
// Tons de "subindo" (laranja) e "descendo" (verde) sobre a barra do item selecionado, escolhidos para contrastar com a cor da barra
// (verde = normal, amarelo = atenção, laranja = alerta, vermelho = inundação, branca = sem situação). 'flat' = estável: cor do texto da barra.
type CardKey = 'normal' | 'atencao' | 'alerta' | 'inundacao' | 'none';
const SELECTED_TONES: Record<CardKey, { up: string; down: string; flat: string }> = {
  normal: { up: '#7A2E00', down: '#0B3D22', flat: 'inherit' },
  atencao: { up: '#8A3A00', down: '#0F5A2E', flat: 'inherit' },
  // Laranja e vermelho: todo o texto da barra (nome, nível, seta e variação) fica branco
  alerta: { up: 'inherit', down: 'inherit', flat: 'inherit' },
  inundacao: { up: 'inherit', down: 'inherit', flat: 'inherit' },
  none: { up: '#C4600B', down: '#217A4A', flat: 'inherit' }
};
const selectedTone = (key: CardKey, dir: 'up' | 'down' | 'flat') => SELECTED_TONES[key][dir];

// Cor do texto sobre a barra do item selecionado de cada situação da vazão
const DAM_STATUS_INK: Record<string, string> = {
  normal: STATUS_INK.normal,
  elevada: STATUS_INK.atencao,
  muito_elevada: '#FFFFFF'
};

const DAM_STATUS_DOT: Record<string, string> = {
  normal: STATUS_COLORS.normal,
  elevada: STATUS_COLORS.atencao,
  muito_elevada: STATUS_COLORS.alerta,
  indisponivel: '#8A9199'
};

// Cor do indicador de chuva por faixa de mm em 24h, mesma referência do mapa (BasinMap.tsx)
const rainDot = (mm: number | null): string => {
  if (mm === null) return '#8A9199';
  if (mm >= 80) return STATUS_COLORS.alerta;
  if (mm >= 50) return STATUS_COLORS.atencao;
  if (mm >= 20) return '#4F9BD0';
  return STATUS_COLORS.normal;
};

// Breakpoint "lg" do Tailwind (1024px): abaixo dele a lista vira painel/gaveta no celular
const DESKTOP_QUERY = '(min-width: 1024px)';

export const CitySidebar: React.FC<CitySidebarProps> = ({
  cities,
  selectedCity,
  onSelectCity,
  basin = 'taquari',
  onChangeBasin,
  cotasMenu,
  damFlows = [],
  selectedDamName,
  onSelectDam,
  headwaterRain = []
}) => {
  // Somente celular/tablet: a lista de estações fica recolhida dentro de um menu
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // O botão "Estações" do menu inferior (celular/tablet) abre/fecha esta lista
  useEffect(() => {
    const toggle = () => setMobileMenuOpen((o) => !o); // o botão "Estações" do menu inferior abre e fecha
    const close = () => setMobileMenuOpen(false);
    window.addEventListener('toggle-station-menu', toggle);
    window.addEventListener('close-overlay-menus', close); // outro menu (superior ou inferior) foi usado: recolhe este
    return () => {
      window.removeEventListener('toggle-station-menu', toggle);
      window.removeEventListener('close-overlay-menus', close);
    };
  }, []);

  // Informa ao menu inferior se o painel está aberto (o botão "Estações" fica branco enquanto estiver)
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('station-menu-state', { detail: mobileMenuOpen }));
  }, [mobileMenuOpen]);

  // Celular: mede onde termina a barra de botões de bacia, pra a lista (painel lateral) começar
  // logo abaixo dela — nunca sobre os botões — deixando-os sempre visíveis e clicáveis.
  // Importante: usa a ALTURA da barra (independe da rolagem), não a posição dela na tela
  // (getBoundingClientRect().bottom) — essa posição muda com o scroll, e o celular dispara um
  // "resize" quando a barra de endereço recolhe durante a rolagem, recalculando o painel com um
  // valor errado (a barra de bacia já rolou pra fora da tela) e jogando o menu pra fora da viewport.
  const HEADER_HEIGHT = 56; // <header> fica sticky no topo com essa altura (Header.tsx: h-14)
  const triggerBarRef = useRef<HTMLDivElement>(null); // barra do modo cotas, sempre visível
  const basinBarRef = useRef<HTMLDivElement>(null); // seletor de bacia, no fluxo normal, só aparece com o painel aberto
  const [panelTop, setPanelTop] = useState(112);
  const [basinBarH, setBasinBarH] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      // Mede a ALTURA da barra acima da lista (não a posição dela na tela — essa muda com o
      // scroll, e o celular dispara "resize" quando a barra de endereço recolhe durante a
      // rolagem, o que recalcularia o painel com um valor errado e o jogaria pra fora da tela)
      const bar = cotasMenu ? triggerBarRef.current : basinBarRef.current;
      const barH = bar ? Math.round(bar.getBoundingClientRect().height) : 0;
      if (!cotasMenu) setBasinBarH(barH);
      setPanelTop(HEADER_HEIGHT + barH);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [cotasMenu, basin]);

  // No celular, o painel/gaveta de estações é retirado do fluxo do React (portal pro <body>) e
  // renderizado fora da árvore de componentes: alguns wrappers do layout (ex.: EditableComponent,
  // usado no editor visual) aplicam "container-type" via classe "@container", que por spec cria
  // um containing block novo pra descendentes "position: fixed" — sem o portal, o painel deixava
  // de ficar fixo na tela de verdade e "rolava junto" com a página por trás dele.
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia(DESKTOP_QUERY).matches);
  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setIsDesktop(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  // Estações da bacia escolhida no mapa, de montante para jusante
  const slugs = BASIN_STATIONS[basin];
  const stations = cities
    .filter((c) => slugs.includes(c.slug))
    .sort((a, b) => slugs.indexOf(a.slug) - slugs.indexOf(b.slug));

  // Altura das linhas no computador: a lista é ajustada à altura da tela. Cabendo todas, aparecem todas; senão, Lajeado é a última visível (as de baixo rolam).
  // Sem Lajeado na lista (outra bacia), ajusta para caber todas. Fica entre 38 e 56 px.
  const fitCount = (() => { const i = stations.findIndex((c) => c.slug === 'lajeado'); return i >= 0 ? i + 1 : stations.length; })();
  useLayoutEffect(() => {
    if (!isDesktop) return;
    const nav = document.getElementById('city-menu-panel');
    if (!nav) return;
    const fit = () => {
      const first = nav.querySelector('[data-city-item]') as HTMLElement | null;
      if (!first || !fitCount) return;
      const top = first.getBoundingClientRect().top - nav.getBoundingClientRect().top + nav.scrollTop;
      // Cabendo todas as estações com pelo menos 44 px por linha (telas grandes, como 1920x1080), mostra todas sem rolar.
      // Senão (telas baixas), ajusta para Lajeado ser a última visível e as de baixo rolam.
      const avail = nav.clientHeight - top;
      const total = nav.querySelectorAll('[data-city-item]').length || fitCount;
      const cut = (v: number) => Math.floor(v * 100) / 100; // fração de pixel: a lista chega rente à base, sem sobra
      const hAll = cut(avail / total);
      const h = hAll >= 44 ? Math.min(66, hAll) : Math.max(38, Math.min(56, cut(avail / fitCount)));
      if (nav.style.getPropertyValue('--row-h') !== `${h}px`) {
        nav.style.setProperty('--row-h', `${h}px`);
        window.dispatchEvent(new Event('resize'));
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [isDesktop, fitCount, basin, cotasMenu]);

  // Variação REAL da última hora de cada estação da lista (a mesma regra do topo e da tabela "Nível ao longo do dia", src/lib/hourlyLevels.ts).
  // Busca as leituras das últimas 12 h de cada estação (respostas já guardadas em cache pelo servidor) em lotes de 6 e guarda o resultado
  // enquanto a leitura da estação não mudar.
  const [hourChanges, setHourChanges] = useState<Record<string, HourChange>>({});
  const stationsKey = stations.map((c) => `${c.id}:${c.updated_at ?? ''}:${c.current_level}`).join('|');
  useEffect(() => {
    let alive = true;
    const keyOf = (c: City) => `${c.id}:${c.updated_at ?? ''}:${c.current_level}`;
    const publish = () => {
      const next: Record<string, HourChange> = {};
      for (const c of stations) {
        const v = HOUR_CHANGE_CACHE.get(keyOf(c));
        if (v) next[c.id] = v;
      }
      setHourChanges(next);
    };
    (async () => {
      publish();
      const todo = stations.filter((c) => !HOUR_CHANGE_CACHE.has(keyOf(c)));
      for (let i = 0; i < todo.length; i += 6) {
        await Promise.all(
          todo.slice(i, i + 6).map(async (c) => {
            const readings = await fetchHourlyReadings(c.id, `${c.updated_at ?? ''}|${c.current_level}`, '12h');
            if (readings && readings.length > 0) HOUR_CHANGE_CACHE.set(keyOf(c), hourChangeSummary(readings));
          })
        );
        if (!alive) return;
        publish();
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stationsKey]);

  const scrollNav = (dir: 1 | -1) => {
    const nav = document.getElementById('city-menu-panel');
    nav?.scrollBy({ top: dir * Math.round((nav.clientHeight || 300) * 0.6), behavior: 'smooth' });
  };
  // Teclado: setas ↑/↓ passam de uma cidade para a outra (a lista acompanha), PageUp/PageDown rolam, Home/End vão ao começo/fim
  const onNavKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const nav = e.currentTarget;
    const items = Array.from(nav.querySelectorAll('button[data-city-item]')) as HTMLButtonElement[];
    const at = items.findIndex((b) => b === document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (items.length === 0) return;
      e.preventDefault();
      const to = at < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      items[to].focus();
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      scrollNav(e.key === 'PageDown' ? 1 : -1);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      nav.scrollTo({ top: e.key === 'Home' ? 0 : nav.scrollHeight, behavior: 'smooth' });
    }
  };

  const isSelected = (c: City) => selectedCity.id === c.id || selectedCity.slug === c.slug;
  const currentCity = cities.find(isSelected) || selectedCity;
  const dotColor = (c: City) => (c.status_level ? STATUS_COLORS[c.status_level] : '#8A9199');

  const damsActive = !cotasMenu && basin === 'barragens';
  const currentDam = damsActive ? DAM_LOCATIONS.find((d) => d.name === selectedDamName) || DAM_LOCATIONS[0] : null;
  const currentDamFlow = currentDam ? damFlows.find((f) => f.stationCode === currentDam.stationCode) || null : null;

  const cabeceirasActive = !cotasMenu && basin === 'cabeceiras';
  const cabeceiraCities = cabeceirasActive ? cities.filter((c) => c.active !== false && c.basin_section === 'cabeceira') : [];
  const currentHeadwaterRain = cabeceirasActive ? headwaterRain.find((h) => h.cityId === currentCity.id) || null : null;

  // Hora anterior (para a tendência): vazão de cada barragem (Barragens) e chuva da hora anterior de cada estação (Chuva na bacia).
  // Leituras horárias que o servidor já guarda; busca em lotes e guarda enquanto a leitura não mudar.
  const [damPrev, setDamPrev] = useState<Record<string, number | null>>({});
  const damsKey = damsActive ? damFlows.map((f) => `${f.stationCode}:${f.recordedAt ?? ''}`).join('|') : '';
  useEffect(() => {
    if (!damsActive) return;
    let alive = true;
    (async () => {
      const next: Record<string, number | null> = {};
      for (const dam of DAM_LOCATIONS) {
        const flow = damFlows.find((f) => f.stationCode === dam.stationCode);
        if (!flow || !flow.recordedAt) continue;
        const k = `dam:${dam.stationCode}:${flow.recordedAt}`;
        if (!PREV_HOUR_CACHE.has(k)) {
          const rows = await fetchDamHistory(dam.stationCode);
          PREV_HOUR_CACHE.set(k, rows.length ? valueOneHourBefore(rows, new Date(flow.recordedAt).getTime(), (r) => r.vazao_defluente) : null);
        }
        next[dam.stationCode] = PREV_HOUR_CACHE.get(k) ?? null;
      }
      if (alive) setDamPrev(next);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [damsKey]);

  const [rainPrev, setRainPrev] = useState<Record<string, number | null>>({});
  const rainKey = cabeceirasActive ? headwaterRain.map((h) => `${h.cityId}:${h.recordedAt ?? ''}`).join('|') : '';
  useEffect(() => {
    if (!cabeceirasActive) return;
    let alive = true;
    (async () => {
      const list = headwaterRain.filter((h) => h.recordedAt);
      const keyOf = (h: HeadwaterRainSummary) => `rain:${h.cityId}:${h.recordedAt}`;
      const publish = () => {
        const next: Record<string, number | null> = {};
        for (const h of list) if (PREV_HOUR_CACHE.has(keyOf(h))) next[h.cityId] = PREV_HOUR_CACHE.get(keyOf(h)) ?? null;
        setRainPrev(next);
      };
      publish();
      const todo = list.filter((h) => !PREV_HOUR_CACHE.has(keyOf(h)));
      for (let i = 0; i < todo.length; i += 6) {
        await Promise.all(
          todo.slice(i, i + 6).map(async (h) => {
            const rows = await fetchWeatherHistory(h.cityId);
            PREV_HOUR_CACHE.set(keyOf(h), rows.length ? valueOneHourBefore(rows, new Date(h.recordedAt as string).getTime(), (r) => r.rain_1h_mm) : null);
          })
        );
        if (!alive) return;
        publish();
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rainKey]);

  // Painel/gaveta de estações (toque-fora-fecha + lista). No computador é a coluna normal da
  // direita (renderizada no lugar); no celular vira uma gaveta "fixed" — indo por portal direto
  // pro <body> pra garantir que "fixed" seja relativo à tela mesmo dentro de ancestrais com
  // "container-type"/transform que quebrariam esse posicionamento.
  // Computador fora das telas largas (≥1800x860, onde a lista cabe inteira e o próprio item sai do fundo
  // escuro via CSS): a lista rola dentro do painel, que recortaria a ponta. Então a ponta da seta do item
  // selecionado é desenhada à parte, fixa na tela, colada à borda esquerda do painel.
  const WIDE_QUERY = '(min-width: 1800px) and (min-height: 860px)';
  const [wideFit, setWideFit] = useState(() => typeof window !== 'undefined' && window.matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    const mql = window.matchMedia(WIDE_QUERY);
    const onChange = () => setWideFit(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  const [tip, setTip] = useState<{ left: number; top: number; h: number; color: string } | null>(null);
  useEffect(() => {
    const nav = document.getElementById('city-menu-panel');
    // Celular/tablet: sem seta, só a faixa branca no item selecionado. Telas largas: a seta sai via CSS.
    if (!isDesktop || wideFit || !nav) { setTip(null); return; }
    const measure = () => {
      const sel = nav.querySelector<HTMLElement>('.hm-sel-pop');
      if (!sel) { setTip(null); return; }
      const nr = nav.getBoundingClientRect();
      const r = sel.getBoundingClientRect();
      // título fixo no topo da lista (só no computador) cobre parte da rolagem
      const head = nav.querySelector<HTMLElement>('.sticky');
      const headBottom = head ? head.getBoundingClientRect().bottom : nr.top;
      // só mostra a ponta com o item inteiro visível na lista
      if (r.top < Math.max(nr.top, headBottom) - 1 || r.bottom > nr.bottom + 1) { setTip(null); return; }
      setTip({ left: nr.left, top: r.top, h: r.height, color: getComputedStyle(sel).backgroundColor });
    };
    measure();
    nav.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, { passive: true });
    return () => { nav.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure); };
  // damFlows/selectedDamName/status: a cor da barra depende da situação (que carrega depois); a ponta da seta precisa ser medida de novo
  }, [isDesktop, wideFit, selectedCity.id, selectedCity.status_level, basin, stations.length, cotasMenu, damFlows, selectedDamName]);

  const stationPanel = (
    <>
      {tip && (
        // A sombra da ponta é recortada na altura exata do item (overflow-hidden): sem isso ela borra
        // acima e abaixo da ponta e vira um risco escuro na emenda com o item.
        <div aria-hidden className="fixed z-[41] pointer-events-none overflow-hidden" style={{ left: tip.left - 14 - 8, top: tip.top, width: 17 + 8, height: tip.h }}>
          <div style={{ marginLeft: 8, width: 17, height: tip.h, filter: 'drop-shadow(-2px 0 3px rgba(0,0,0,0.35))' }}>
            <div className="w-full h-full" style={{ background: tip.color, clipPath: 'polygon(0 50%, 14px 0, 100% 0, 100% 100%, 14px 100%)' }} />
          </div>
        </div>
      )}
      {/* Celular: toque fora do menu (na parte da esquerda) fecha. Começa abaixo da barra de
          botões de bacia, pra ela continuar visível e clicável com a lista aberta */}
      <button
        type="button"
        aria-label="Fechar menu de estações"
        tabIndex={mobileMenuOpen ? 0 : -1}
        onClick={() => setMobileMenuOpen(false)}
        style={{ top: panelTop }}
        className={`lg:hidden fixed inset-x-0 bottom-0 z-30 bg-black/25 cursor-default transition-opacity duration-300 ${mobileMenuOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      />


      {/* LISTA DE ESTAÇÕES: no celular abre como painel na lateral DIREITA, começando logo abaixo
          da barra de bacia (nunca sobre ela). Entra com um pequeno atraso em relação à barra, pra
          dar a sensação de sequência: primeiro a barra desce, depois a lista entra da direita */}
      <nav
        id="city-menu-panel"
        aria-label="Estações da Bacia"
        onKeyDown={onNavKeyDown}
        style={{ top: panelTop, transitionDelay: mobileMenuOpen ? '120ms' : '0ms' }}
        className={`hm-menu-home ${
          // Celular/tablet: painel fixo que desliza da direita ao abrir e volta ao fechar (no computador é a coluna da direita)
          mobileMenuOpen
            ? 'max-lg:translate-x-0 max-lg:shadow-[-10px_0_28px_rgba(0,0,0,0.55)]'
            : 'max-lg:translate-x-full max-lg:invisible'
        } max-lg:fixed max-lg:right-0 max-lg:bottom-0 max-lg:w-max max-lg:min-w-[120px] max-lg:max-w-[172px] max-lg:z-40 max-lg:bg-[color-mix(in_srgb,var(--hm-side)_88%,transparent)] max-lg:backdrop-blur-[6px] max-lg:border-l max-lg:border-[var(--hm-line)]/60 max-lg:transition-[translate,visibility,box-shadow] max-lg:duration-300 max-lg:ease-out max-lg:will-change-transform max-lg:[backface-visibility:hidden] max-lg:isolate flex flex-col flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar bg-[var(--hm-side)]`}
      >
        {/* MODO COTAS: voltar às cidades + lista de cotas (rola) */}
        {cotasMenu && (
          <>
            <div className="sticky top-0 z-10 shrink-0 pt-3.5 pb-2 px-2 text-center leading-[1.1] bg-[var(--hm-side)]">
              <div className="text-[11px] font-light whitespace-nowrap">Cotas na régua de</div>
              <div className="text-xl font-extrabold whitespace-nowrap">Estrela</div>
              <button
                type="button"
                onClick={cotasMenu.onExit}
                className="mt-2 inline-flex items-center gap-1 rounded-md border border-[var(--hm-line-soft)] px-2 py-1 text-[11px] font-bold text-[var(--hm-soft)] cursor-pointer hover:bg-[var(--hm-hover)]"
              >
                <ArrowLeft className="w-3 h-3" />
                Cidades
              </button>
            </div>
            {cotasMenu.cotas.map((c) => {
              const on = c === cotasMenu.selected;
              const st = c >= cotasMenu.thresholds.flood ? 'inundacao' : c >= cotasMenu.thresholds.alert ? 'alerta' : c >= cotasMenu.thresholds.attention ? 'atencao' : 'normal';
              const official = cotasMenu.officialCotas.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    cotasMenu.onSelect(c);
                    setMobileMenuOpen(false);
                  }}
                  aria-current={on ? 'true' : undefined}
                  style={on ? { clipPath: SELECTED_CLIP, backgroundColor: 'var(--hm-sel-bg)', color: 'var(--hm-sel-text)' } : undefined}
                  className={`shrink-0 h-[50px] pr-3 max-lg:pr-2 flex flex-col justify-center items-start gap-px text-left cursor-pointer ${on ? 'pl-3.5 max-lg:pl-3' : 'text-[var(--hm-text)] pl-3.5 max-lg:pl-3 hover:bg-[var(--hm-hover)]'}`}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="w-[7px] h-[7px] rounded-full shrink-0" style={{ backgroundColor: STATUS_COLORS[st] }} />
                    <span className="text-[17px] font-light">{c} m</span>
                    {official && (
                      <span className={`shrink-0 text-[8px] font-extrabold tracking-[0.04em] px-1 py-px rounded-[3px] ${on ? 'bg-[color-mix(in_srgb,var(--hm-sel-text)_14%,transparent)] text-[var(--hm-sel-text)]' : 'bg-[var(--hm-line-soft)] text-[var(--hm-soft)]'}`}>SGB</span>
                    )}
                  </span>
                </button>
              );
            })}
          </>
        )}

        <div className={`${cotasMenu ? 'hidden' : 'hidden lg:block'} sticky top-0 z-10 shrink-0 pt-2 pb-0 px-2 text-center leading-[1.1] bg-[var(--hm-side)] shadow-[0_1px_0_rgba(255,255,255,0.03)]`}>
          {damsActive ? (
            <div className="text-xl font-extrabold whitespace-nowrap">Barragens</div>
          ) : cabeceirasActive ? (
            <div className="text-xl font-extrabold whitespace-nowrap">Chuva na bacia</div>
          ) : (
            <>
              <div className="text-[11px] font-light whitespace-nowrap">Estações da</div>
              <div className="text-xl font-extrabold whitespace-nowrap">Bacia</div>
            </>
          )}
          {/* Sombra suave sob o título: no lugar de uma linha, as cidades vão esmaecendo ao passar por baixo */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-full h-4 bg-gradient-to-b from-[var(--hm-side)] to-transparent" />
        </div>
        {/* Espaço entre a linha do título e a primeira cidade */}
        <div aria-hidden className={`${cotasMenu ? 'hidden' : 'hidden lg:block'} shrink-0 h-2`} />

        {!cotasMenu && damsActive && DAM_LOCATIONS.map((dam, idx) => {
          const on = dam.name === (selectedDamName ?? DAM_LOCATIONS[0].name);
          const flow = damFlows.find((f) => f.stationCode === dam.stationCode) || null;
          const status = flow?.status ?? 'indisponivel';
          // Barra do item selecionado na cor da situação da vazão (verde normal, amarelo elevada, laranja muito elevada); sem dado, branca
          const selectedBg = status !== 'indisponivel' ? DAM_STATUS_DOT[status] : 'var(--hm-sel-bg)';
          const selectedInk = DAM_STATUS_INK[status] ?? 'var(--hm-sel-text)';
          // Variação REAL da vazão na última hora (leitura horária da barragem menos a da hora anterior); sem a hora anterior, não mostra variação
          const dPrev = damPrev[dam.stationCode];
          const dDelta = flow && typeof flow.vazaoM3s === 'number' && typeof dPrev === 'number' ? flow.vazaoM3s - dPrev : null;
          const dUp = dDelta !== null && dDelta > 0.05;
          const dDown = dDelta !== null && dDelta < -0.05;
          // Cor pela direção: laranja subindo, verde descendo. No item selecionado usa a cor do texto, que já contrasta com a barra colorida
          const damCard: CardKey = status === 'normal' ? 'normal' : status === 'elevada' ? 'atencao' : status === 'muito_elevada' ? 'alerta' : 'none';
          const dColor = on ? selectedTone(damCard, dUp ? 'up' : dDown ? 'down' : 'flat') : dUp ? '#F2A65A' : dDown ? '#7DCB9A' : 'var(--hm-soft)';
          return (
            <button
              key={dam.name}
              type="button"
              onClick={() => {
                onSelectDam?.(dam.name);
              }}
              aria-current={on ? 'true' : undefined}
              style={on ? ({ clipPath: SELECTED_CLIP, backgroundColor: selectedBg, color: selectedInk, '--sel-bg': selectedBg } as React.CSSProperties) : undefined}
              className={`${on ? 'hm-sel-pop ' : ''}relative shrink-0 h-[50px] max-lg:h-auto max-lg:min-h-[50px] max-lg:grow min-[1800px]:h-auto min-[1800px]:min-h-[50px] min-[1800px]:grow pr-3 max-lg:pr-2 flex flex-col justify-center items-start gap-px text-left cursor-pointer ${
                on ? 'pl-3.5 max-lg:pl-3' : 'text-[var(--hm-text)] pl-3.5 max-lg:pl-3 hover:bg-[var(--hm-hover)]'
              }${idx < DAM_LOCATIONS.length - 1 ? " after:content-[''] after:absolute after:bottom-0 after:left-3.5 max-lg:after:left-3 after:w-6 after:h-px after:bg-[var(--hm-line)]" : ''}`}
            >
              <MenuRowLines
                name={dam.name}
                trend={dDelta !== null ? { glyph: dUp ? '▲' : dDown ? '▼' : '■', color: dColor, title: 'Variação da vazão na última hora', label: dUp ? 'vazão subindo' : dDown ? 'vazão descendo' : 'vazão estável' } : null}
                dotColor={on ? selectedInk : DAM_STATUS_DOT[status]}
                dotTitle={status}
                value={<span className="text-[13px] font-light" title="Vazão defluente (m³/s)">{typeof flow?.vazaoM3s === 'number' && flow.vazaoM3s >= 100 ? String(Math.round(flow.vazaoM3s)) : damFlowFmt(flow?.vazaoM3s ?? null)}</span>}
                delta={dDelta !== null ? { text: <span className="text-[12px]">{`${dUp ? '+' : ''}${damFlowFmt(dDelta)}`}</span>, color: dColor, title: 'Variação da vazão na última hora (m³/s)' } : null}
                levelW={38}
                deltaW={36}
              />
            </button>
          );
        })}

        {!cotasMenu && cabeceirasActive && cabeceiraCities.map((city, idx) => {
          const on = isSelected(city);
          const rain = headwaterRain.find((h) => h.cityId === city.id) || null;
          const dot = rainDot(rain?.rain24h ?? null);
          // Chuva da última hora e a tendência em relação à hora anterior (mais chuva ▲, menos chuva ▼; sem triângulo quando igual ou sem a hora anterior)
          const r1 = rain?.rain1h ?? null;
          const rP = rainPrev[city.id];
          const rUp = r1 !== null && typeof rP === 'number' && r1 > rP + 0.05;
          const rDown = r1 !== null && typeof rP === 'number' && r1 < rP - 0.05;
          // Cor pela direção: laranja chovendo mais, verde chovendo menos; no item selecionado, a cor do texto
          const rColor = on ? selectedTone('none', rUp ? 'up' : rDown ? 'down' : 'flat') : rUp ? '#F2A65A' : rDown ? '#7DCB9A' : 'var(--hm-soft)';
          return (
            <button
              key={city.id}
              type="button"
              data-city-item
              onClick={() => {
                onSelectCity(city);
              }}
              aria-current={on ? 'true' : undefined}
              style={on ? ({ clipPath: SELECTED_CLIP, backgroundColor: 'var(--hm-sel-bg)', color: 'var(--hm-sel-text)', '--sel-bg': 'var(--hm-sel-bg)' } as React.CSSProperties) : undefined}
              className={`${on ? 'hm-sel-pop ' : ''}relative shrink-0 h-[50px] max-lg:h-auto max-lg:min-h-[50px] max-lg:grow min-[1800px]:h-auto min-[1800px]:min-h-[50px] min-[1800px]:grow pr-3 max-lg:pr-2 flex flex-col justify-center items-start gap-px text-left cursor-pointer ${
                on ? 'pl-3.5 max-lg:pl-3' : 'text-[var(--hm-text)] pl-3.5 max-lg:pl-3 hover:bg-[var(--hm-hover)]'
              }${idx < cabeceiraCities.length - 1 ? " after:content-[''] after:absolute after:bottom-0 after:left-3.5 max-lg:after:left-3 after:w-6 after:h-px after:bg-[var(--hm-line)]" : ''}`}
            >
              <MenuRowLines
                name={city.name}
                trend={rUp || rDown ? { glyph: rUp ? '▲' : '▼', color: rColor, title: 'Chuva da última hora em relação à hora anterior', label: rUp ? 'chovendo mais' : 'chovendo menos' } : null}
                dotColor={dot}
                value={<span className="text-[9.5px] opacity-65">{rainFmt(rain?.rain24h ?? null)} mm/24h</span>}
                delta={
                  r1 !== null
                    ? {
                        text: (
                          <>
                            <span className="text-[13px]">{rainFmt(r1)}</span>
                            <span className="text-[8px] font-semibold opacity-70"> mm/h</span>
                          </>
                        ),
                        color: rColor,
                        title: 'Chuva na última hora (mm)'
                      }
                    : null
                }
                levelW={62}
                deltaW={40}
              />
            </button>
          );
        })}

        {!cotasMenu && !damsActive && !cabeceirasActive && stations.map((city, idx) => {
          const on = isSelected(city);
          // Barra da estação selecionada na cor da situação: verde (normal), amarelo (atenção), laranja (alerta), vermelho (inundação);
          // branca quando a régua não tem cotas
          const hasStatus = !!city.status_level;
          const selectedBg = hasStatus ? STATUS_COLORS[city.status_level!] : 'var(--hm-sel-bg)';
          const selectedInk = hasStatus ? (city.status_level === 'alerta' ? '#FFFFFF' : STATUS_INK[city.status_level!]) : 'var(--hm-sel-text)';

          // Variação real da última hora (mesma regra do topo e da tabela). Sem variação de 1 h, a das duas últimas medições (com o intervalo na dica).
          // Triângulo ao lado do nome (sobe/desce) e o número, com sinal, depois de uma barrinha ao lado do nível.
          const ch = hourChanges[city.id];
          // Sem leitura na última hora: nenhuma variação é mostrada (um "+0,12" ao lado de uma medição parada passaria a ideia de que o rio subiu agora)
          const hasChange = !!ch && ch.delta !== null && !changeNoRecent(ch);
          const chDelta = hasChange ? (ch.delta as number) : 0;
          const chUp = hasChange && chDelta > 0.005;
          const chDown = hasChange && chDelta < -0.005;
          const chStale = !!ch && ch.newest !== null && Date.now() - ch.newest >= 3 * 3_600_000;
          // Cor pela SITUAÇÃO do rio (verde, amarelo, laranja, vermelho), mesmo quando está descendo: a seta e o número não contradizem a situação.
          // Sem situação conhecida (régua sem cotas), cai na cor pela direção. No item selecionado usa a cor do texto, que já contrasta com a barra colorida
          const chColor = on
            ? selectedTone((city.status_level as CardKey) ?? 'none', chUp ? 'up' : chDown ? 'down' : 'flat')
            : city.status_level
              ? STATUS_COLORS[city.status_level]
              : chUp ? '#F2A65A' : chDown ? '#7DCB9A' : 'var(--hm-soft)';
          const chHours = ch && ch.gapMs !== null ? Math.max(1, Math.round(ch.gapMs / 3_600_000)) : null;
          const chTitle = ch
            ? `${ch.viaSpan ? `Variação entre as duas últimas medições (em ${chHours} h)` : 'Variação na última hora'}${chStale ? ' · régua desatualizada' : ''}`
            : undefined;
          const chDim = !!ch && (chStale || ch.viaSpan);

          return (
            <button
              key={city.id}
              type="button"
              data-city-item
              onClick={() => {
                onSelectCity(city);
              }}
              aria-current={on ? 'true' : undefined}
              style={on ? ({ clipPath: SELECTED_CLIP, backgroundColor: selectedBg, color: selectedInk, '--sel-bg': selectedBg } as React.CSSProperties) : undefined}
              className={`${on ? 'hm-sel-pop ' : ''}relative shrink-0 h-[50px] lg:h-[var(--row-h,50px)] max-lg:h-auto max-lg:min-h-[50px] max-lg:grow pr-3 max-lg:pr-2 flex flex-col justify-center items-start gap-px text-left cursor-pointer ${
                on ? 'pl-3.5 max-lg:pl-3' : 'text-[var(--hm-text)] pl-3.5 max-lg:pl-3 hover:bg-[var(--hm-hover)]'
              }${idx < stations.length - 1 ? " after:content-[''] after:absolute after:bottom-0 after:left-3.5 max-lg:after:left-3 after:w-6 after:h-px after:bg-[var(--hm-line)]" : ''}`}
            >
              <MenuRowLines
                name={city.name}
                trend={hasChange ? { glyph: chUp ? '▲' : chDown ? '▼' : '■', color: chColor, dim: chDim, title: chTitle, label: chUp ? 'subindo' : chDown ? 'descendo' : 'estável' } : null}
                dotColor={on ? selectedInk : dotColor(city)}
                dotTitle={city.status_level || undefined}
                value={<span className="text-[14px] font-light">{formatLevel(city.current_level)} m</span>}
                delta={hasChange ? { text: <span className="text-[13px]">{`${chUp ? '+' : ''}${formatLevel(chDelta)}`}</span>, color: chColor, dim: chDim, title: chTitle } : null}
                levelW={58}
                deltaW={36}
              />
            </button>
          );
        })}
      </nav>
    </>
  );

  return (
    <aside className={`hm-menu-home relative w-full flex flex-col shrink-0 h-full min-h-0 bg-[var(--hm-side)] text-[var(--hm-text)] ${HOME_FONT}`}>
      {/* Barra fina e arrastável (computador) FORA do menu, encostada na borda esquerda dele: move o conteúdo central. O card da cidade selecionada (e a seta dele)
          ficam acima dela. A barra branca da ponta direita da tela (SiteScrollbar) move o menu de cidades. */}
      <ThinScrollbar targetSelector="[data-main-scroll]" side="left" outside label="Rolar o conteúdo da página" color="rgba(138,145,153,0.9)" />

      {/* MOBILE MENU TRIGGER (oculto no computador), só no modo cotas: botão único (nome da régua
          + chevron), sempre visível pra indicar a régua atual e abrir/fechar o painel. */}
      {cotasMenu && (
        <div ref={triggerBarRef} className="lg:hidden w-full flex items-stretch gap-1.5 px-3 py-2 border-b border-[var(--hm-line-soft)]">
          <button
            type="button"
            onClick={() => {
              if (!mobileMenuOpen) window.dispatchEvent(new Event('close-overlay-menus'));
              setMobileMenuOpen((open) => !open);
            }}
            aria-expanded={mobileMenuOpen}
            aria-controls="city-menu-panel"
            className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer"
          >
            <span className="w-[7px] h-[7px] rounded-full shrink-0" style={{ backgroundColor: dotColor(currentCity) }} />
            <span className="flex flex-col items-start min-w-0">
              <span className="text-[10px] uppercase tracking-wider font-bold text-[var(--hm-muted)]">Cotas de inundação</span>
              <span className="text-sm font-extrabold truncate notranslate" translate="no">{cotasMenu.selected} m na régua</span>
            </span>
            <ChevronDown className={`w-4 h-4 text-[var(--hm-muted)] transition-transform shrink-0 ${mobileMenuOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      )}

      {/* SELETOR DE BACIA (celular, fora do modo cotas): fica no FLUXO normal da página (empurra o
          conteúdo abaixo, como o resto do site — nunca sobrepõe o título da cidade) e só aparece
          (crescendo de altura 0) ao abrir o painel pelo botão "Estações" do menu inferior. */}
      {!cotasMenu && onChangeBasin && (
        <div
          aria-hidden={!mobileMenuOpen}
          style={{ maxHeight: mobileMenuOpen ? basinBarH || 999 : 0, transition: 'max-height 300ms ease-out' }}
          className="lg:hidden w-full overflow-hidden"
        >
          <div ref={basinBarRef} className="w-full flex items-stretch gap-1.5 px-3 py-2 border-b border-[var(--hm-line-soft)]">
            {(Object.keys(BASIN_LABELS) as BasinKey[])
              .filter((key) => key !== 'cabeceiras' || CABECEIRAS_ENABLED)
              .map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={basin === key}
                  tabIndex={mobileMenuOpen ? 0 : -1}
                  onClick={() => onChangeBasin(key)}
                  className={`flex-1 min-w-0 px-1 py-1.5 rounded-[6px] text-[10px] leading-[1.15] font-bold text-center cursor-pointer ${
                    basin === key ? 'bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)]' : 'bg-[var(--hm-line-soft)] text-[var(--hm-soft)]'
                  }`}
                >
                  {BASIN_LABELS[key]}
                </button>
              ))}
          </div>
        </div>
      )}

      {isDesktop ? stationPanel : createPortal(stationPanel, document.body)}

    </aside>
  );
};
