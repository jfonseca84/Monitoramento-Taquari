import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AudioWaveform, BarChart3, ChartLine, ChevronDown, CloudRain, CloudRainWind, Columns2, Database, Droplets, Gauge, GitBranch, HardDriveDownload, HeartPulse, History, Target, Waypoints, LayoutDashboard, Mountain, Sprout, TrendingUp, Waves, Workflow, Zap } from 'lucide-react';

// Ícone de cada seção do Fluviológico no menu da esquerda
const SECTION_ICONS: Record<FluvioSection, React.ReactNode> = {
  agora: <Gauge />, onda: <AudioWaveform />, nivel: <ChartLine />, lado: <Columns2 />,
};
// Ícone de cada seção das Projeções
const PROJ_ICONS: Record<ProjSection, React.ReactNode> = { acertos: <Target />, historico: <History />, agua: <Waves />, baixo: <Waypoints /> };
// Ícone de cada seção do Banco de dados
const ARMAZ_ICONS: Record<ArmazSection, React.ReactNode> = { saude: <HeartPulse />, inventario: <Database /> };
// Ícone de cada seção do Hidrológico
const HIDRO_ICONS: Record<HidroSection, React.ReactNode> = {
  barragens: <Zap />, cheias: <History />, saida: <Workflow />, vazao: <Waves />, solo: <Sprout />, estado: <Gauge />, curva: <ChartLine />,
};
// Ícone de cada seção do Meteorológico
const METEO_ICONS: Record<MeteoSection, React.ReactNode> = {
  agora: <CloudRain />, prevista: <CloudRainWind />, bacia: <BarChart3 />, enchentes: <History />, rio: <GitBranch />, cabeceiras: <Mountain />, modelos: <ChartLine />,
};
import type { City } from '../types';
import { BASIN_LABELS, BASIN_STATIONS, BasinKey, HOME_FONT, SURFACE_A } from '../components/homeTheme';
import type { DamFlow } from '../data/damsData';
import type { HeadwaterRainSummary } from '../data/headwaterRainData';
import { CityLite, CoverageRow, DamsData, StationData, fetchCities, fetchCoverage, fetchDams, fetchStation } from './api';
import { ViewCtx, useLoad } from './ctx';
import { FLUVIO_SECTIONS, FluvioView, type FluvioSection } from './fluvio';
import { HIDRO_PERIOD_SECTIONS, HIDRO_SECTIONS, HidroView, type HidroSection } from './hidro';
import { METEO_PERIOD_SECTIONS, METEO_SECTIONS, MeteoView, type MeteoSection } from './meteo';
import { PROJ_SECTIONS, ProjecoesView, type ProjSection } from './projecoes';
import { SalaView } from './sala';
import { ARMAZ_SECTIONS, ArmazenamentoView, type ArmazSection } from './armazenamento';
import { DataLongaCtx, Segmented, THEME_CSS, useSlidePill } from './ui';

interface Props {
  theme?: 'dark' | 'light';
  cities: City[];
  selectedCity: City;
  onSelectCity: (city: City) => void;
  basin: BasinKey;
  onChangeBasin: (basin: BasinKey) => void;
  damFlows: DamFlow[];
  selectedDamName: string;
  onSelectDam: (name: string) => void;
  headwaterRain: HeadwaterRainSummary[];
  /** Horário da leitura mais recente que o site recebeu ("DD/MM/AAAA HH:mm:ss"); o site confere o servidor a cada minuto */
  lastUpdatedText?: string;
}

type TabId = 'fluvio' | 'hidro' | 'meteo' | 'proj' | 'armaz' | 'sala';

// TESTE: menus trocados de lugar. true = as 5 áreas ficam na lateral esquerda e as 4 seções do Fluviológico no rodapé.
// false = como antes (áreas no rodapé, seções na lateral). É só trocar esta linha para voltar.
const SWAP_MENUS = true;
// Posição do menu das áreas: true = lateral esquerda (aba curva vertical), false = rodapé (aba curva horizontal).
const MENU_LEFT = SWAP_MENUS;
// As 4 seções do Fluviológico ficam num menu na lateral esquerda (só nessa área); o rodapé mantém as 5 áreas.
const SECTIONS_LEFT = !SWAP_MENUS;
// As 4 seções do Fluviológico ficam no rodapé (só nessa área), quando as áreas estão na lateral.
const SECTIONS_BOTTOM = SWAP_MENUS;
// Menu lateral no estilo "ícones sobre a cor": coluna do menu em degradê azul sobre o fundo branco da página; o item ativo é um bloco quadrado da cor do fundo atrás dos cards, colado ao conteúdo, que tem o canto esquerdo arredondado sobre a coluna
const SIDEBAR_W = 76;
const SIDEBAR_BG = { backgroundImage: 'linear-gradient(180deg, #1B222B 0%, #1B222B 100%)', backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat', backgroundPosition: 'left top' } as const;

const TABS: { id: TabId; label: string; short: string; desc: string; text: string; icon: React.ReactNode; period: boolean }[] = [
  { id: 'fluvio', label: 'Fluviológico', short: 'Rios e cotas', icon: <Waves size={16} />, period: true,
    desc: 'Régua de níveis dos rios, estações de monitoramento, cotas, alertas e evolução das medições.', text: 'Fluviológico' },
  { id: 'hidro', label: 'Hidrológico', short: 'Vazão e solo', icon: <Droplets size={16} />, period: true,
    desc: 'Visão geral da situação hídrica das bacias hidrográficas, disponibilidade de água e vazões.', text: 'Hidrológico' },
  { id: 'meteo', label: 'Meteorológico', short: 'Chuva e clima', icon: <CloudRain size={16} />, period: true,
    desc: 'Estações de chuva, precipitação acumulada, intensidade, temperatura, ventos e previsão.', text: 'Meteorológico' },
  { id: 'proj', label: 'Projeções', short: 'Próximas horas', icon: <TrendingUp size={16} />, period: false,
    desc: 'Projeção do nível dos rios para as próximas horas, calculada só com os dados que o site guarda.', text: 'Projeções' },
  { id: 'sala', label: 'Sala de situação', short: 'Resumo', icon: <LayoutDashboard size={16} />, period: false,
    desc: 'Resumo numa tela: estações acima das cotas, chuva prevista, confiança das projeções e saúde dos dados.', text: 'Sala de situação' },
  { id: 'armaz', label: 'Armazenamento', short: 'Banco de dados', icon: <Database size={16} />, period: false,
    desc: 'O que o site guarda hoje, desde quando e se fica para sempre ou é sobrescrito.', text: 'Armazenamento' },
];

const PERIODS = [
  { value: 1, label: '24 h' },
  { value: 3, label: '3 dias' },
  { value: 7, label: '7 dias' },
  { value: 30, label: '30 dias' },
];

const readTab = (): TabId => {
  try {
    const v = sessionStorage.getItem('ca-tab');
    if (v && TABS.some((t) => t.id === v)) return v as TabId;
  } catch { /* sem armazenamento: usa o padrão */ }
  return 'fluvio';
};

const readProjSub = (): ProjSection => {
  try {
    const v = sessionStorage.getItem('ca-sub-proj');
    if (v && PROJ_SECTIONS.some((s) => s.id === v)) return v as ProjSection;
  } catch { /* sem armazenamento: usa o padrão */ }
  return 'acertos';
};

const readArmazSub = (): ArmazSection => {
  try {
    const v = sessionStorage.getItem('ca-sub-armaz');
    if (v && ARMAZ_SECTIONS.some((s) => s.id === v)) return v as ArmazSection;
  } catch { /* sem armazenamento: usa o padrão */ }
  return 'saude';
};

const readHidroSub = (): HidroSection => {
  try {
    const v = sessionStorage.getItem('ca-sub-hidro');
    if (v && HIDRO_SECTIONS.some((s) => s.id === v)) return v as HidroSection;
  } catch { /* sem armazenamento: usa o padrão */ }
  return 'barragens';
};

const readMeteoSub = (): MeteoSection => {
  try {
    const v = sessionStorage.getItem('ca-sub-meteo');
    if (v && METEO_SECTIONS.some((s) => s.id === v)) return v as MeteoSection;
  } catch { /* sem armazenamento: usa o padrão */ }
  return 'agora';
};

const readSub = (): FluvioSection => {
  try {
    const v = sessionStorage.getItem('ca-sub-fluvio');
    if (v && FLUVIO_SECTIONS.some((s) => s.id === v)) return v as FluvioSection;
  } catch { /* sem armazenamento: usa o padrão */ }
  return 'agora';
};

/** Barra segmentada das seções, com o indicador que desliza entre as opções (computador) */
function SectionsBar({ label, items, value, onPick, icons, siteDark }: { label: string; items: { id: string; label: string; short?: string }[]; value: string; onPick: (id: string) => void; icons: Record<string, React.ReactNode>; siteDark: boolean }) {
  const { barRef, pillRef } = useSlidePill<HTMLDivElement>(value);
  return (
    <div ref={barRef} role="tablist" aria-label={label} className={`no-scrollbar relative flex max-w-full overflow-x-auto overflow-y-hidden rounded-lg border-[1.5px] ${siteDark ? 'border-white/25 bg-[#2B333D]' : 'border-[#1B222B] bg-white'}`}>
      <span ref={pillRef} aria-hidden className={`t-tabs-pill absolute left-0 top-0 opacity-0 max-lg:hidden ${siteDark ? 'bg-white' : 'bg-[#1B222B]'}`} />
      {items.map((x, idx) => {
        const sOn = x.id === value;
        return (
          <button key={x.id} type="button" role="tab" onClick={() => onPick(x.id)} aria-selected={sOn} aria-label={x.label} title={x.label} data-pill-on={sOn ? 'true' : undefined}
            className={`relative z-10 inline-flex shrink-0 cursor-pointer items-center gap-1.5 px-3 py-2 text-[11.5px] font-bold transition-colors duration-150 ${idx > 0 ? (siteDark ? 'border-l-[1.5px] border-white/25' : 'border-l-[1.5px] border-[#1B222B]') : ''} ${sOn ? (siteDark ? 'text-[#1B222B] max-lg:bg-white' : 'text-white max-lg:bg-[#1B222B]') : (siteDark ? 'text-white hover:bg-[#343D48]' : 'text-[#1B222B] hover:bg-[#EEF0F3]')}`}>
            <span className="flex h-4 w-4 items-center justify-center [&>svg]:h-4 [&>svg]:w-4">{icons[x.id]}</span>
            <span className="whitespace-nowrap">{x.short ?? x.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function CentroAnalises({ theme, cities, selectedCity, onSelectCity, basin, onChangeBasin, damFlows, selectedDamName, onSelectDam, headwaterRain, lastUpdatedText }: Props) {
  const updDate = (lastUpdatedText || '').match(/(\d{2})\/(\d{2})\/\d{4}/);
  const updTime = (lastUpdatedText || '').match(/\d{1,2}:\d{2}/)?.[0];
  const updated = updDate && updTime ? `${updDate[1]}/${updDate[2]} às ${updTime}` : null;
  const updDateFull = (lastUpdatedText || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  const dataLonga = (updDateFull ? new Date(Number(updDateFull[3]), Number(updDateFull[2]) - 1, Number(updDateFull[1])) : new Date()).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
  // Tema: acompanha o do site (claro/escuro). Antes ficava sempre escuro.
  const dark = true; // aba sempre no preto da página inicial (teste)
  // Com o menu azul à esquerda, a página é uma área sólida (branca/escura) cercada por uma moldura azul fina (2 px) que sai do menu
  // A página (a área de conteúdo) acompanha o tema escolhido no site: claro = branca, escuro = grafite. Os menus ficam escuros nos dois.
  const siteDark = theme === 'dark';
  const pageBg = siteDark ? 'hm-dark bg-[#222931]' : dark ? 'hm-light bg-white' : MENU_LEFT ? 'bg-white' : 'bg-[var(--hm-b)]';
  // Menus: abas escuras presas à borda, com cantos grandes e suaves (sem curvas côncavas) e o item ativo em azul
  const barBg = dark ? 'hm-dark bg-[#222931]' : 'bg-[var(--hm-b)]';
  const tabColor = dark ? '[--ca-tab:#2E3844]' : '[--ca-tab:#222931]';
  // Menu lateral azul; o item ativo e as curvas têm a cor do fundo da página (branca no tema claro), para o menu "se agarrar" a ela
  const sb = { on: dark ? 'z-[1] bg-white text-[#1B222B] shadow-[-5px_3px_14px_-3px_rgba(0,0,0,0.45)]' : 'z-[1] bg-white text-[#1F4E79] shadow-[-5px_3px_14px_-3px_rgba(8,28,56,0.6)]', off: 'text-white/90 hover:bg-white/15', title: 'text-white', sub: 'text-white/80', line: 'bg-white/30' };
  const mn = { circleOn: 'bg-[#3B9BF0] text-white', iconOff: 'text-white/75 group-hover:bg-white/10 group-hover:text-white', iconOffSide: 'text-white/75 group-hover:bg-white/10 group-hover:text-white', labelOn: 'text-white', labelOff: 'text-white/70 group-hover:text-white', labelOffSide: 'text-white/70 group-hover:text-white' };

  const [tab, setTab] = useState<TabId>(readTab);
  const [days, setDays] = useState<number>(1); // sempre abre em 24 h (o período não é guardado)
  useEffect(() => { try { sessionStorage.setItem('ca-tab', tab); } catch { /* ignora */ } }, [tab]);
  // Submenu do Fluviológico: uma seção por tela; ao trocar, volta ao topo da área de conteúdo
  const [sub, setSub] = useState<FluvioSection>(readSub);
  const [subProj, setSubProj] = useState<ProjSection>(readProjSub);
  useEffect(() => { try { sessionStorage.setItem('ca-sub-proj', subProj); } catch { /* ignora */ } }, [subProj]);
  const [subArmaz, setSubArmaz] = useState<ArmazSection>(readArmazSub);
  useEffect(() => { try { sessionStorage.setItem('ca-sub-armaz', subArmaz); } catch { /* ignora */ } }, [subArmaz]);
  const [subHidro, setSubHidro] = useState<HidroSection>(readHidroSub);
  useEffect(() => { try { sessionStorage.setItem('ca-sub-hidro', subHidro); } catch { /* ignora */ } }, [subHidro]);
  const [subMeteo, setSubMeteo] = useState<MeteoSection>(readMeteoSub);
  useEffect(() => { try { sessionStorage.setItem('ca-sub-meteo', subMeteo); } catch { /* ignora */ } }, [subMeteo]);
  const [fluvOpen, setFluvOpen] = useState(false); // menu das seções do Fluviológico (abre para cima, no rodapé)
  const fluvRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fluvOpen) return;
    const onDown = (e: MouseEvent) => { if (fluvRef.current && !fluvRef.current.contains(e.target as Node)) setFluvOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFluvOpen(false); };
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [fluvOpen]);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { try { sessionStorage.setItem('ca-sub-fluvio', sub); } catch { /* ignora */ } }, [sub]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [sub, subMeteo, subHidro, subArmaz, subProj, tab]);

  const apiCities = useLoad<CityLite[]>(() => fetchCities().then((c) => (c.length ? c : null)), []);
  const bySlug = useMemo(() => new Map((apiCities || []).map((c) => [c.slug, c])), [apiCities]);
  const city = bySlug.get(selectedCity.slug) || null;

  const coverage = useLoad<CoverageRow[]>(() => fetchCoverage(), []);
  const station = useLoad<StationData>(city ? () => fetchStation(city.id, days) : null, [city?.id, days]);
  const dams = useLoad<DamsData>(() => fetchDams(days), [days]);

  // Cidades da caixa de seleção, agrupadas por bacia, de montante para jusante (igual ao menu de estações)
  const cityGroups = useMemo(() => {
    const avail = cities.filter((c) => c.active !== false);
    const groups = (['taquari', 'guaiba'] as BasinKey[]).map((b) => ({
      label: BASIN_LABELS[b],
      cities: BASIN_STATIONS[b].map((s) => avail.find((c) => c.slug === s)).filter((c): c is City => !!c),
    }));
    const listed = new Set(groups.flatMap((g) => g.cities.map((c) => c.slug)));
    const others = avail.filter((c) => !listed.has(c.slug)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    if (others.length) groups.push({ label: 'Outras estações', cities: others });
    if (!avail.some((c) => c.slug === selectedCity.slug)) groups[0].cities.unshift(selectedCity);
    return groups.filter((g) => g.cities.length);
  }, [cities, selectedCity]);
  const pickCity = (slug: string) => {
    const c = cities.find((x) => x.slug === slug);
    if (!c) return;
    // Cidade de outra bacia: troca a bacia do menu de estações junto, para a lista mostrar a cidade escolhida
    const b = (['taquari', 'guaiba'] as BasinKey[]).find((k) => BASIN_STATIONS[k].includes(c.slug));
    if (b && b !== basin) onChangeBasin(b);
    onSelectCity(c);
  };

  // Card de monitoramento: ao vivo + horário da leitura mais recente (no computador largo fica no rodapé, ao lado do menu)
  const monitorCard = (
    <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#1B222B] px-2.5 py-1.5 text-white shadow-[0_4px_14px_-6px_rgba(15,23,42,0.5)] dark:bg-[#2E3844] lg:px-2 lg:py-1">
      {/* HD gravando, com um anel girando em volta. Gira sempre, mesmo com "reduzir movimento" ligado no sistema */}
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center lg:h-6 lg:w-6" aria-hidden>
        <span className="absolute inset-0 rounded-full"
          style={{
            animation: 'ca-ring-spin 1.6s linear infinite',
            background: 'conic-gradient(from 0deg, transparent 0 25%, color-mix(in srgb, #3b9bf0 45%, transparent) 60%, #3b9bf0 100%)',
            WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3.5px))',
            mask: 'radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3.5px))',
          }} />
        <span className="flex h-[28px] w-[28px] items-center justify-center rounded-full text-[#3b9bf0] lg:h-[18px] lg:w-[18px]" style={{ background: 'color-mix(in srgb, #3b9bf0 16%, transparent)' }}>
          <HardDriveDownload className="h-[15px] w-[15px] lg:h-[11px] lg:w-[11px]" strokeWidth={2.3} />
        </span>
      </span>
      <div className="min-w-0">
        <div className="text-[12px] font-extrabold leading-tight text-white lg:text-[10.5px]">Dados monitorados 24h por dia</div>
        <div className="mt-0.5 text-[11px] leading-tight text-white/65 lg:text-[9.5px]">
          Última atualização <strong className="tabular-nums text-white">{updated ?? 'carregando…'}</strong>
        </div>
      </div>
    </div>
  );

  // Versão compacta do cartão de monitoramento, para a base do menu lateral (coluna estreita)
  const [updDay, updHour] = (updated ?? '').split(' às ');
  const monitorMini = (
    <div className="mx-1.5 mb-4 mt-2 flex shrink-0 flex-col items-center gap-1.5 rounded-lg px-1 py-2 text-center text-white" title="Dados monitorados 24h por dia">
      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center" aria-hidden>
        <span className="absolute inset-0 rounded-full"
          style={{
            animation: 'ca-ring-spin 1.6s linear infinite',
            background: 'conic-gradient(from 0deg, transparent 0 25%, rgba(34,211,238,0.45) 60%, #22D3EE 100%)',
            WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 3.5px), #000 calc(100% - 3px))',
            mask: 'radial-gradient(farthest-side, transparent calc(100% - 3.5px), #000 calc(100% - 3px))',
          }} />
        <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[#22D3EE]/20 text-[#22D3EE]">
          <HardDriveDownload className="h-[13px] w-[13px]" strokeWidth={2.3} />
        </span>
      </span>
      <span className="text-[9px] font-extrabold leading-tight">Dados monitorados 24h por dia</span>
      <span className="text-[8.5px] leading-tight text-white/75">
        Atualizado
        <strong className="block tabular-nums text-white">{updDay ?? 'carregando…'}</strong>
        {updHour && <strong className="block tabular-nums text-white">{updHour}</strong>}
      </span>
    </div>
  );

  // Caixa para trocar de cidade: mesma lista e mesma ordem do menu de estações
  const renderCitySelect = (sizeCls: string) => (
    <label className="relative inline-flex min-w-0 max-w-full items-center">
      <select
        value={selectedCity.slug}
        onChange={(e) => pickCity(e.target.value)}
        aria-label="Escolher cidade"
        translate="no"
        style={{ colorScheme: dark ? 'dark' : 'light' }}
        className={`ca-light notranslate max-w-full cursor-pointer appearance-none truncate rounded-lg border border-[var(--hm-line)] bg-[var(--hm-a)] ${sizeCls} font-bold text-[var(--hm-text)] outline-none transition-colors hover:border-[var(--hm-accent)] focus-visible:border-[var(--hm-accent)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--hm-accent)_30%,transparent)]`}
      >
        {cityGroups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.cities.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </optgroup>
        ))}
      </select>
      <ChevronDown size={16} strokeWidth={2.5} className="pointer-events-none absolute right-2.5 text-[var(--hm-muted)]" aria-hidden />
    </label>
  );

  const active = TABS.find((t) => t.id === tab)!;
  // Seletor de período: Onda de cheia e Projeção do nível não usam o período
  const showPeriod = active.period && !(tab === 'fluvio' && (sub === 'onda' || sub === 'nivel')) && !(tab === 'meteo' && !METEO_PERIOD_SECTIONS.includes(subMeteo)) && !(tab === 'hidro' && !HIDRO_PERIOD_SECTIONS.includes(subHidro));
  // Em 'Nível agora' o seletor fica dentro do cartão Indicadores do período (telas largas): o topo não precisa dele
  const periodInCard = (tab === 'fluvio' && (sub === 'agora' || sub === 'lado')) || (tab === 'meteo' && METEO_PERIOD_SECTIONS.includes(subMeteo)) || (tab === 'hidro' && HIDRO_PERIOD_SECTIONS.includes(subHidro));
  // Menu das seções na lateral: só na área Fluviológico
  const sideOn = SECTIONS_LEFT && tab === 'fluvio';
  const title = tab === 'armaz' ? 'Banco de dados' : (city?.name ?? selectedCity.name);

  // Bloco "área + cidade selecionada" do canto esquerdo do rodapé (telas largas)
  // Data por extenso, igual em todas as abas
  const renderCityFooter = (cls = 'absolute bottom-1.5 left-8 min-w-0 hidden xl:block') => (
    <div className={cls}>
      <div className="text-[12px] font-extrabold uppercase leading-none tracking-[0.14em] text-[var(--hm-accent)]">{active.text}</div>
      {tab === 'armaz' ? (
        <div className="mt-1 flex items-center gap-3">
          <span className="text-[20px] font-black leading-tight tracking-[-0.02em]">{title}</span>
        </div>
      ) : (
        <div className="mt-1 flex items-center gap-2">
          <span className="whitespace-nowrap text-[20px] font-black leading-none tracking-[-0.02em]">Cidade selecionada</span>
          {renderCitySelect('w-[146px] py-1 pl-2.5 pr-8 text-[14.5px]')}
        </div>
      )}
    </div>
  );

  // Itens do menu das áreas. vertical = na lateral (o menu do Fluviológico abre para a direita); senão, no rodapé (abre para cima)
  const renderMenuItems = (vertical: boolean) => TABS.map((t) => {
    const on = t.id === tab;
    const hasSub = t.id === 'fluvio' && !SECTIONS_LEFT && !SECTIONS_BOTTOM;
    const open = hasSub && fluvOpen;
    const item = (
      <button
        type="button"
        onClick={() => { if (hasSub) { setTab(t.id); setFluvOpen((o) => !o); } else { setTab(t.id); setFluvOpen(false); } }}
        aria-current={on ? 'true' : undefined}
        aria-expanded={hasSub ? open : undefined}
        aria-haspopup={hasSub ? 'menu' : undefined}
        aria-label={`${t.label}: ${t.short}`}
        title={`${t.label} · ${t.short}`}
        className={`group relative flex shrink-0 cursor-pointer flex-col items-center ${vertical ? `-mr-px w-[calc(100%+1px)] gap-1 self-start px-0.5 py-2.5 text-center transition-colors min-[1600px]:gap-1.5 min-[1600px]:py-3.5 ${on ? sb.on : sb.off}` : 'w-[94px] gap-px px-0.5 pb-0.5'}`}
      >
        <span className={vertical ? 'flex h-6 w-6 items-center justify-center [&>svg]:h-[20px] [&>svg]:w-[20px] min-[1600px]:h-8 min-[1600px]:w-8 min-[1600px]:[&>svg]:h-[26px] min-[1600px]:[&>svg]:w-[26px]' : `flex h-7 w-7 items-center justify-center rounded-xl transition-colors ${on ? `${mn.circleOn} shadow-[0_2px_8px_rgba(0,0,0,0.25)] [&>svg]:h-[15px] [&>svg]:w-[15px]` : `${mn.iconOff} [&>svg]:h-[20px] [&>svg]:w-[20px]`}`}>{t.icon}</span>
        <span className={vertical ? `flex max-w-full items-center justify-center text-center text-[9.5px] leading-[1.1] min-[1600px]:text-[12.5px] ${on ? 'font-extrabold' : 'font-semibold'}` : `flex max-w-full items-center gap-0.5 leading-none text-[11.5px] ${on ? `font-extrabold ${mn.labelOn}` : `font-semibold ${mn.labelOff}`}`}>
          <span className="truncate">{t.label}</span>
          {hasSub && <ChevronDown aria-hidden className={`h-2.5 w-2.5 shrink-0 transition-transform duration-200 ${vertical ? (open ? '-rotate-90' : 'rotate-90') : (open ? '' : 'rotate-180')}`} strokeWidth={3} />}
        </span>
      </button>
    );
    if (!hasSub) return <React.Fragment key={t.id}>{item}</React.Fragment>;
    const popupPos = vertical
      ? `left-full top-1/2 ml-3 -translate-y-1/2 origin-left shadow-[6px_0_24px_-6px_rgba(0,0,0,0.6)] ${open ? 'translate-x-0 scale-100 opacity-100' : 'pointer-events-none -translate-x-2 scale-95 opacity-0'}`
      : `bottom-full left-1/2 mb-3 -translate-x-1/2 origin-bottom shadow-[0_-6px_24px_-6px_rgba(0,0,0,0.6)] ${open ? 'translate-y-0 scale-100 opacity-100' : 'pointer-events-none translate-y-2 scale-95 opacity-0'}`;
    return (
      <div key={t.id} ref={fluvRef} className="relative">
        {item}
        {/* Seções do Fluviológico: menu que abre para o lado (lateral) ou para cima (rodapé) */}
        <div role="menu" aria-label="Seções do Fluviológico" className={`absolute z-40 w-[210px] rounded-2xl bg-white p-1.5 transition-all duration-200 ease-out ${popupPos}`}>
          {FLUVIO_SECTIONS.map((x) => {
            const sOn = x.id === sub && tab === 'fluvio';
            return (
              <button key={x.id} type="button" role="menuitem" tabIndex={open ? 0 : -1} onClick={() => { setTab('fluvio'); setSub(x.id); setFluvOpen(false); }} aria-current={sOn ? 'true' : undefined}
                className={`group flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-left ${sOn ? 'bg-[#3B9BF0] text-[#1B222B]' : 'text-[#1B222B]/85 hover:bg-[#3B9BF0]/15 hover:text-[#1B222B]'}`}>
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full [&>svg]:h-[17px] [&>svg]:w-[17px] ${sOn ? 'bg-white/35 text-[#1B222B]' : 'bg-[#1B222B]/10 group-hover:bg-[#3B9BF0]/30'}`}>{SECTION_ICONS[x.id]}</span>
                <span className="text-[11.5px] font-bold leading-tight">{x.label}</span>
              </button>
            );
          })}
          {/* Setinha apontando para o Fluviológico */}
          <span aria-hidden className={`absolute h-3 w-3 rotate-45 bg-white ${vertical ? '-left-[6px] top-1/2 -translate-y-1/2' : '-bottom-[6px] left-1/2 -translate-x-1/2'}`} />
        </div>
      </div>
    );
  });

  const ctx: ViewCtx = {
    city, days, station, dams, coverage, bySlug,
    onPickSlug: (slug) => { const c = cities.find((x) => x.slug === slug); if (c) onSelectCity(c); },
    periodControl: <Segmented value={days} options={PERIODS} onChange={setDays} />,
    cityHeader: (
      <div>
        <div className="text-[clamp(11px,1.4vh,14px)] font-extrabold uppercase leading-none tracking-[0.14em] text-[var(--hm-accent)]">{TABS.find((t) => t.id === tab)?.text}</div>
        <div className="mt-1.5 flex items-center gap-3">
          <span className="whitespace-nowrap text-[clamp(24px,3.3vh,38px)] font-black leading-none tracking-[-0.03em]">Cidade selecionada</span>
          {renderCitySelect('w-[clamp(150px,10vw,210px)] py-1.5 pl-3 pr-9 text-[clamp(14px,1.9vh,17px)]')}
        </div>
      </div>
    ),
  };

  // Controle segmentado das seções (barra no topo da área de conteúdo): Fluviológico e Meteorológico
  const renderSections = (label: string, items: { id: string; label: string; short?: string }[], value: string, onPick: (id: string) => void, icons: Record<string, React.ReactNode>) => (
    <SectionsBar label={label} items={items} value={value} onPick={onPick} icons={icons} siteDark={siteDark} />
  );
  const sectionsControl = renderSections('Seções do Fluviológico', FLUVIO_SECTIONS.map((x) => ({ ...x, short: x.id === 'agora' ? 'Nível agora' : x.label })), sub, (id) => setSub(id as FluvioSection), SECTION_ICONS);
  const projSectionsControl = renderSections('Seções das Projeções', PROJ_SECTIONS, subProj, (id) => setSubProj(id as ProjSection), PROJ_ICONS);
  const armazSectionsControl = renderSections('Seções do Banco de dados', ARMAZ_SECTIONS, subArmaz, (id) => setSubArmaz(id as ArmazSection), ARMAZ_ICONS);
  const hidroSectionsControl = renderSections('Seções do Hidrológico', HIDRO_SECTIONS, subHidro, (id) => setSubHidro(id as HidroSection), HIDRO_ICONS);
  const meteoSectionsControl = renderSections('Seções do Meteorológico', METEO_SECTIONS, subMeteo, (id) => setSubMeteo(id as MeteoSection), METEO_ICONS);

  return (
    <DataLongaCtx.Provider value={dataLonga}>
    <div className={`${HOME_FONT} ca-root ${MENU_LEFT ? 'ca-onblue' : ''} ${dark ? 'hm-dark bg-[#222931]' : MENU_LEFT ? 'bg-white' : 'bg-[var(--hm-b)]'} flex flex-col lg:grid lg:h-[calc(100vh-56px)] ${MENU_LEFT ? 'lg:grid-cols-[76px_minmax(0,1fr)] 2xl:grid-cols-[112px_minmax(0,1fr)]' : sideOn ? 'lg:grid-cols-[66px_minmax(0,1fr)]' : 'lg:grid-cols-[minmax(0,1fr)]'} lg:grid-rows-[minmax(0,1fr)_auto] lg:overflow-hidden`} style={MENU_LEFT ? SIDEBAR_BG : undefined}> 
      <style>{THEME_CSS}</style>

      {/* CENTRO: conteúdo rolável, na mesma superfície da página inicial */}
      <div ref={scrollRef} data-main-scroll className={`order-2 min-w-0 ${pageBg} no-scrollbar ${sideOn || MENU_LEFT ? 'lg:col-start-2' : 'lg:col-start-1'} lg:row-start-1 ${MENU_LEFT ? 'lg:mb-[2px] lg:mr-[2px] lg:mt-[2px] lg:h-auto lg:rounded-r-[20px]' : 'lg:h-full'} lg:overflow-y-auto lg:pb-3`}>
        <div className={`${pageBg} text-[var(--hm-text)]`}>
          {/* Barra do topo (computador): cidade selecionada e seções do Fluviológico, acima dos cards */}
          {MENU_LEFT && (
            <div className="mx-5 mt-6 hidden items-center justify-between gap-6 px-1 py-1 lg:flex">
              {renderCityFooter('min-w-0 shrink-0')}
              {SECTIONS_BOTTOM && tab === 'fluvio' && sectionsControl}
              {SECTIONS_BOTTOM && tab === 'meteo' && meteoSectionsControl}
              {SECTIONS_BOTTOM && tab === 'hidro' && hidroSectionsControl}
              {SECTIONS_BOTTOM && tab === 'armaz' && armazSectionsControl}
              {SECTIONS_BOTTOM && tab === 'proj' && projSectionsControl}
            </div>
          )}
          <div className={`flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 pb-4 pt-4 sm:px-5 lg:flex-nowrap lg:px-6 lg:pt-4 lg:pb-3 xl:justify-end ${MENU_LEFT ? 'lg:justify-end' : ''} [@media(max-height:860px)]:lg:pb-2 [@media(max-height:860px)]:lg:pt-2.5 ${showPeriod && !periodInCard ? '' : 'xl:hidden'}`}>
            <div className={`w-full min-w-0 lg:w-auto lg:flex-1 xl:hidden ${MENU_LEFT ? 'lg:hidden' : ''}`}>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-[11.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--hm-accent)]">{active.text}</span>
              </div>
              {tab === 'armaz' ? (
                <h1 className="m-0 mt-1 min-w-0 truncate text-[28px] font-black leading-[1.15] tracking-[-0.03em] sm:text-[34px]">{title}</h1>
              ) : (
                <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 lg:flex-nowrap">
                  <h1 className="m-0 text-[28px] font-black leading-[1.15] tracking-[-0.03em] sm:text-[34px] lg:text-[26px] [@media(max-height:860px)]:lg:text-[22px] lg:whitespace-nowrap">Cidade selecionada</h1>
                  {renderCitySelect('w-[190px] py-1.5 pl-3 pr-9 text-[14px] lg:w-[170px] lg:py-1 lg:text-[13px]')}
                </div>
              )}
              <p className="mt-0.5 max-w-[80ch] text-[13px] leading-snug text-[var(--hm-muted)] xl:hidden [@media(max-height:860px)]:lg:hidden">
                {active.desc}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-start gap-2.5 lg:flex-row lg:items-center lg:gap-2.5">
              <div className="lg:hidden">{monitorCard}</div>
              {/* Onda de cheia e Projeção do nível não usam o período (variação de 6 h e série de 48 h fixas): sem o seletor nessas seções */}
              {showPeriod && <Segmented value={days} options={PERIODS} onChange={setDays} />}
            </div>
          </div>
          {/* Celular e tablet: o menu de dados vira uma faixa de abas */}
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto px-5 pb-4 lg:hidden" role="tablist" aria-label="Dados">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={() => setTab(t.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-[4px] px-3 py-2 text-[12.5px] font-extrabold ${t.id === tab ? 'bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)]' : 'bg-[var(--hm-chip)] text-[var(--hm-soft)]'}`}>
                {t.icon}{t.label}
              </button>
            ))}
          </div>
          {/* Celular e tablet: seções das Projeções numa segunda faixa */}
          {tab === 'proj' && (
            <div className="no-scrollbar -mt-2 flex gap-1 overflow-x-auto px-5 pb-4 lg:hidden" role="tablist" aria-label="Seções das Projeções">
              {PROJ_SECTIONS.map((x) => (
                <button key={x.id} type="button" role="tab" aria-selected={x.id === subProj} onClick={() => setSubProj(x.id)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-bold ${x.id === subProj ? 'border-[var(--hm-accent)] text-[var(--hm-text)]' : 'border-[var(--hm-line)] text-[var(--hm-muted)]'}`}
                  style={x.id === subProj ? { background: 'color-mix(in srgb, var(--hm-accent) 14%, transparent)' } : undefined}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
          {/* Celular e tablet: seções do Banco de dados numa segunda faixa */}
          {tab === 'armaz' && (
            <div className="no-scrollbar -mt-2 flex gap-1 overflow-x-auto px-5 pb-4 lg:hidden" role="tablist" aria-label="Seções do Banco de dados">
              {ARMAZ_SECTIONS.map((x) => (
                <button key={x.id} type="button" role="tab" aria-selected={x.id === subArmaz} onClick={() => setSubArmaz(x.id)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-bold ${x.id === subArmaz ? 'border-[var(--hm-accent)] text-[var(--hm-text)]' : 'border-[var(--hm-line)] text-[var(--hm-muted)]'}`}
                  style={x.id === subArmaz ? { background: 'color-mix(in srgb, var(--hm-accent) 14%, transparent)' } : undefined}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
          {/* Celular e tablet: seções do Hidrológico numa segunda faixa */}
          {tab === 'hidro' && (
            <div className="no-scrollbar -mt-2 flex gap-1 overflow-x-auto px-5 pb-4 lg:hidden" role="tablist" aria-label="Seções do Hidrológico">
              {HIDRO_SECTIONS.map((x) => (
                <button key={x.id} type="button" role="tab" aria-selected={x.id === subHidro} onClick={() => setSubHidro(x.id)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-bold ${x.id === subHidro ? 'border-[var(--hm-accent)] text-[var(--hm-text)]' : 'border-[var(--hm-line)] text-[var(--hm-muted)]'}`}
                  style={x.id === subHidro ? { background: 'color-mix(in srgb, var(--hm-accent) 14%, transparent)' } : undefined}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
          {/* Celular e tablet: seções do Meteorológico numa segunda faixa */}
          {tab === 'meteo' && (
            <div className="no-scrollbar -mt-2 flex gap-1 overflow-x-auto px-5 pb-4 lg:hidden" role="tablist" aria-label="Seções do Meteorológico">
              {METEO_SECTIONS.map((x) => (
                <button key={x.id} type="button" role="tab" aria-selected={x.id === subMeteo} onClick={() => setSubMeteo(x.id)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-bold ${x.id === subMeteo ? 'border-[var(--hm-accent)] text-[var(--hm-text)]' : 'border-[var(--hm-line)] text-[var(--hm-muted)]'}`}
                  style={x.id === subMeteo ? { background: 'color-mix(in srgb, var(--hm-accent) 14%, transparent)' } : undefined}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
          {/* Celular e tablet: seções do Fluviológico numa segunda faixa, logo abaixo das abas */}
          {tab === 'fluvio' && (
            <div className="no-scrollbar -mt-2 flex gap-1 overflow-x-auto px-5 pb-4 lg:hidden" role="tablist" aria-label="Seções do Fluviológico">
              {FLUVIO_SECTIONS.map((s) => (
                <button key={s.id} type="button" role="tab" aria-selected={s.id === sub} onClick={() => setSub(s.id)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-bold ${s.id === sub ? 'border-[var(--hm-accent)] text-[var(--hm-text)]' : 'border-[var(--hm-line)] text-[var(--hm-muted)]'}`}
                  style={s.id === sub ? { background: 'color-mix(in srgb, var(--hm-accent) 14%, transparent)' } : undefined}>
                  {s.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {tab === 'fluvio' && <FluvioView ctx={ctx} section={sub} />}
        {tab === 'hidro' && <HidroView ctx={ctx} section={subHidro} />}
        {tab === 'meteo' && <MeteoView ctx={ctx} section={subMeteo} />}
        {tab === 'proj' && <ProjecoesView ctx={ctx} section={subProj} />}
        {tab === 'sala' && <SalaView ctx={ctx} />}
        {tab === 'armaz' && <ArmazenamentoView ctx={ctx} section={subArmaz} />}
      </div>

      {sideOn && (
        /* LATERAL ESQUERDA: as 4 seções do Fluviológico, em aba curva vertical presa à borda (só na área Fluviológico) */
        <nav aria-label="Seções do Fluviológico" className={`order-3 hidden min-h-0 flex-col ${barBg} text-[var(--hm-text)] ${tabColor} lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:flex lg:h-full`}>
          <div className="flex min-h-0 flex-1 items-center">
            <div className="relative flex w-[56px] flex-col items-center gap-1.5 rounded-r-[28px] bg-[var(--ca-tab)] py-6 shadow-[6px_0_24px_-12px_rgba(0,0,0,0.5)] [@media(max-height:760px)]:gap-1 [@media(max-height:760px)]:py-3">
              {/* Curvas côncavas no alto e embaixo, ligando a aba à borda da tela */}
              {FLUVIO_SECTIONS.map((x) => {
                const sOn = x.id === sub;
                return (
                  <button key={x.id} type="button" onClick={() => setSub(x.id)} aria-current={sOn ? 'true' : undefined} aria-label={x.label} title={x.label}
                    className="group flex w-[52px] shrink-0 cursor-pointer flex-col items-center gap-1 px-0 py-1">
                    <span className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors [@media(max-height:760px)]:h-7 [@media(max-height:760px)]:w-7 ${sOn ? `${mn.circleOn} shadow-[0_2px_8px_rgba(0,0,0,0.25)] [&>svg]:h-[16px] [&>svg]:w-[16px]` : `${mn.iconOffSide} [&>svg]:h-[22px] [&>svg]:w-[22px]`}`}>{SECTION_ICONS[x.id]}</span>
                    <span className={`text-center text-[9px] leading-[1.1] ${sOn ? `font-extrabold ${mn.labelOn}` : `font-semibold ${mn.labelOffSide}`}`}>{x.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>
      )}
      {MENU_LEFT ? (
        <>
          {/* LATERAL ESQUERDA: menu de dados em forma de aba curva vertical presa à borda, com as áreas e (abrindo para o lado) as seções do Fluviológico */}
          <nav aria-label="Dados coletados" className={`order-3 hidden min-h-0 relative z-10 flex-col text-white lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:flex lg:h-full`} style={SIDEBAR_BG}>
            <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto pb-4 pt-5 no-scrollbar">
              {/* Título do menu, no alto da coluna */}
              <div className="mb-1 w-full text-center leading-[1.1]">
                <div className={`text-[10px] min-[1600px]:text-[12px] font-semibold ${sb.sub}`}>Dados</div>
                <div className={`text-[12.5px] min-[1600px]:text-[16px] font-extrabold ${sb.title}`}>Analisados</div>
              </div>
              <div aria-hidden className={`mb-1 h-px w-9 min-[1600px]:w-14 ${sb.line}`} />
              {renderMenuItems(true)}
            </div>
            {monitorMini}
            {/* Curvas para a direita, em direção aos cards: o azul do menu se abre no alto e na base e liga a coluna ao topo e à base da página */}
            <span aria-hidden className="pointer-events-none absolute left-full top-0 h-[22px] w-[22px]" style={{ background: 'radial-gradient(circle at 100% 100%, transparent 21.5px, #1B222B 22px)' }} />
            <span aria-hidden className="pointer-events-none absolute bottom-0 left-full h-[22px] w-[22px]" style={{ background: 'radial-gradient(circle at 100% 0%, transparent 21.5px, #1B222B 22px)' }} />
          </nav>
        </>
      ) : (
        <nav aria-label="Dados coletados" className={`order-3 hidden ${dark ? 'hm-dark bg-[#222931]' : 'bg-[var(--hm-b)]'} text-[var(--hm-text)] ${tabColor} lg:relative ${sideOn ? 'lg:col-start-2' : 'lg:col-start-1'} lg:row-start-2 lg:flex lg:justify-center lg:pt-1`}>
                    {renderCityFooter()}
          <div className="absolute bottom-1.5 right-10 hidden xl:block">{monitorCard}</div>
          <div className="relative flex h-[58px] items-center gap-0.5 rounded-t-[36px] bg-[var(--ca-tab)] px-10 pt-1 shadow-[0_-6px_24px_-12px_rgba(0,0,0,0.5)]">
            {/* Curvas côncavas nas duas pontas, ligando a aba à borda de baixo */}
            {renderMenuItems(false)}
          </div>
        </nav>
      )}
    </div>
    </DataLongaCtx.Provider>
  );
}
