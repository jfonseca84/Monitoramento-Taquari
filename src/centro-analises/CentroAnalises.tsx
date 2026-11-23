import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, CloudRain, Database, Droplets, FlaskConical, HardDriveDownload, TrendingUp, Waves } from 'lucide-react';
import type { City } from '../types';
import { BASIN_LABELS, BASIN_STATIONS, BasinKey, HOME_FONT, SURFACE_A } from '../components/homeTheme';
import { CitySidebar } from '../components/CitySidebar';
import { Footer } from '../components/Footer';
import type { DamFlow } from '../data/damsData';
import type { HeadwaterRainSummary } from '../data/headwaterRainData';
import { CityLite, CoverageRow, DamsData, StationData, fetchCities, fetchCoverage, fetchDams, fetchStation } from './api';
import { ViewCtx, useLoad } from './ctx';
import { FLUVIO_SECTIONS, FluvioView, type FluvioSection } from './fluvio';
import { HidroView } from './hidro';
import { MeteoView } from './meteo';
import { ProjecoesView } from './projecoes';
import { ArmazenamentoView } from './armazenamento';
import { Pill, Segmented, THEME_CSS } from './ui';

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

type TabId = 'fluvio' | 'hidro' | 'meteo' | 'proj' | 'armaz';

const TABS: { id: TabId; label: string; short: string; desc: string; text: string; icon: React.ReactNode; period: boolean }[] = [
  { id: 'fluvio', label: 'Fluviológico', short: 'Rios e cotas', icon: <Waves size={16} />, period: true,
    desc: 'Régua de níveis dos rios, estações de monitoramento, cotas, alertas e evolução das medições.', text: 'Fluviológico' },
  { id: 'hidro', label: 'Hidrológico', short: 'Vazão e solo', icon: <Droplets size={16} />, period: true,
    desc: 'Visão geral da situação hídrica das bacias hidrográficas, disponibilidade de água e vazões.', text: 'Hidrológico' },
  { id: 'meteo', label: 'Meteorológico', short: 'Chuva e clima', icon: <CloudRain size={16} />, period: true,
    desc: 'Estações de chuva, precipitação acumulada, intensidade, temperatura, ventos e previsão.', text: 'Meteorológico' },
  { id: 'proj', label: 'Projeções', short: 'Próximas horas', icon: <TrendingUp size={16} />, period: false,
    desc: 'Projeção do nível dos rios para as próximas horas, calculada só com os dados que o site guarda.', text: 'Projeções' },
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

const readSub = (): FluvioSection => {
  try {
    const v = sessionStorage.getItem('ca-sub-fluvio');
    if (v && FLUVIO_SECTIONS.some((s) => s.id === v)) return v as FluvioSection;
  } catch { /* sem armazenamento: usa o padrão */ }
  return 'agora';
};

export function CentroAnalises({ theme, cities, selectedCity, onSelectCity, basin, onChangeBasin, damFlows, selectedDamName, onSelectDam, headwaterRain, lastUpdatedText }: Props) {
  const updDate = (lastUpdatedText || '').match(/(\d{2})\/(\d{2})\/\d{4}/);
  const updTime = (lastUpdatedText || '').match(/\d{1,2}:\d{2}/)?.[0];
  const updated = updDate && updTime ? `${updDate[1]}/${updDate[2]} às ${updTime}` : null;
  const [tab, setTab] = useState<TabId>(readTab);
  const [days, setDays] = useState<number>(1); // sempre abre em 24 h (o período não é guardado)
  useEffect(() => { try { sessionStorage.setItem('ca-tab', tab); } catch { /* ignora */ } }, [tab]);
  // Submenu do Fluviológico: uma seção por tela; ao trocar, volta ao topo da área de conteúdo
  const [sub, setSub] = useState<FluvioSection>(readSub);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => { try { sessionStorage.setItem('ca-sub-fluvio', sub); } catch { /* ignora */ } }, [sub]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [sub, tab]);

  const apiCities = useLoad<CityLite[]>(() => fetchCities().then((c) => (c.length ? c : null)), []);
  const bySlug = useMemo(() => new Map((apiCities || []).map((c) => [c.slug, c])), [apiCities]);
  const city = bySlug.get(selectedCity.slug) || null;

  const coverage = useLoad<CoverageRow[]>(() => fetchCoverage(), []);
  const station = useLoad<StationData>(city ? () => fetchStation(city.id, days) : null, [city?.id, days]);
  const dams = useLoad<DamsData>(() => fetchDams(days), [days]);

  const ctx: ViewCtx = {
    city, days, station, dams, coverage, bySlug,
    onPickSlug: (slug) => { const c = cities.find((x) => x.slug === slug); if (c) onSelectCity(c); },
  };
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

  const active = TABS.find((t) => t.id === tab)!;
  const title = tab === 'armaz' ? 'Banco de dados' : (city?.name ?? selectedCity.name);

  return (
    <div className={`${HOME_FONT} ca-root flex flex-col lg:grid lg:h-[calc(100vh-56px)] lg:grid-cols-[150px_minmax(0,1fr)_150px] lg:overflow-hidden`}>
      <style>{THEME_CSS}</style>

      {/* DIREITA: lista de estações, o mesmo componente da página inicial */}
      <div className="order-1 flex min-h-0 flex-col lg:order-3 lg:h-full">
        <CitySidebar
          cities={cities}
          selectedCity={selectedCity}
          onSelectCity={onSelectCity}
          basin={basin}
          onChangeBasin={onChangeBasin}
          selectedDamName={selectedDamName}
          onSelectDam={onSelectDam}
          damFlows={damFlows}
          headwaterRain={headwaterRain}
        />
      </div>

      {/* CENTRO: conteúdo rolável, na mesma superfície da página inicial */}
      <div ref={scrollRef} data-main-scroll className="order-2 min-w-0 bg-white no-scrollbar dark:bg-[#2B333D] lg:h-full lg:overflow-y-auto">
        <div className={`${SURFACE_A}`}>
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 pb-4 pt-4 sm:px-5 lg:flex-nowrap lg:px-6 lg:pt-5 [@media(max-height:860px)]:lg:pb-3 [@media(max-height:860px)]:lg:pt-3">
            <div className="w-full min-w-0 lg:w-auto lg:flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-[11.5px] font-extrabold uppercase tracking-[0.14em] text-[var(--hm-accent)]">{active.text}</span>
                <Pill color="var(--hm-warn)"><FlaskConical size={11} />CAMPO DE PESQUISA</Pill>
              </div>
              {tab === 'armaz' ? (
                <h1 className="m-0 mt-1 min-w-0 truncate text-[28px] font-black leading-[1.15] tracking-[-0.03em] sm:text-[34px]">{title}</h1>
              ) : (
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                  <h1 className="m-0 text-[28px] font-black leading-[1.15] tracking-[-0.03em] sm:text-[34px] [@media(max-height:860px)]:lg:text-[28px]">Cidade selecionada</h1>
                  {/* Caixa para trocar de cidade: mesma lista e mesma ordem do menu de estações */}
                  <label className="relative inline-flex min-w-0 max-w-full items-center">
                    <select
                      value={selectedCity.slug}
                      onChange={(e) => pickCity(e.target.value)}
                      aria-label="Escolher cidade"
                      translate="no"
                      style={{ colorScheme: theme === 'light' ? 'light' : 'dark' }}
                      className="notranslate w-[190px] max-w-full cursor-pointer appearance-none truncate rounded-lg border border-[var(--hm-line)] bg-[var(--hm-a)] py-1.5 pl-3 pr-9 text-[14px] font-bold text-[var(--hm-text)] outline-none transition-colors hover:border-[var(--hm-accent)] focus-visible:border-[var(--hm-accent)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--hm-accent)_30%,transparent)]"
                    >
                      {cityGroups.map((g) => (
                        <optgroup key={g.label} label={g.label}>
                          {g.cities.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                        </optgroup>
                      ))}
                    </select>
                    <ChevronDown size={16} strokeWidth={2.5} className="pointer-events-none absolute right-2.5 text-[var(--hm-muted)]" aria-hidden />
                  </label>
                </div>
              )}
              <p className="mt-0.5 max-w-[80ch] text-[13px] leading-snug text-[var(--hm-muted)] [@media(max-height:860px)]:lg:hidden">
                {active.desc}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-start gap-2.5 lg:items-end [@media(max-height:860px)]:lg:flex-row [@media(max-height:860px)]:lg:items-center">
              {/* Card de monitoramento: ao vivo + horário da leitura mais recente */}
              <div className="flex items-center gap-3 rounded-xl border px-3.5 py-2.5"
                style={{ borderColor: 'color-mix(in srgb, #2f9e5b 30%, var(--hm-line))', background: 'linear-gradient(135deg, color-mix(in srgb, #2f9e5b 12%, var(--hm-a)), var(--hm-a) 70%)' }}>
                {/* HD gravando, com um anel girando em volta (para quem prefere menos movimento, o anel fica parado) */}
                <span className="relative flex h-11 w-11 shrink-0 items-center justify-center" aria-hidden>
                  <span className="absolute inset-0 animate-spin rounded-full motion-reduce:animate-none"
                    style={{
                      animationDuration: '2.4s',
                      background: 'conic-gradient(from 0deg, transparent 0 35%, color-mix(in srgb, #2f9e5b 35%, transparent) 60%, #2f9e5b 100%)',
                      WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2.5px))',
                      mask: 'radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2.5px))',
                    }} />
                  <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full text-[#2f9e5b]" style={{ background: 'color-mix(in srgb, #2f9e5b 16%, transparent)' }}>
                    <HardDriveDownload size={18} strokeWidth={2.3} />
                  </span>
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-extrabold text-[var(--hm-text)]">Dados monitorados 24h por dia</div>
                  <div className="mt-1 text-[12.5px] text-[var(--hm-muted)]">
                    Última atualização <strong className="tabular-nums text-[var(--hm-text)]">{updated ?? 'carregando…'}</strong>
                  </div>
                </div>
              </div>
              {active.period && <Segmented value={days} options={PERIODS} onChange={setDays} />}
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
        {tab === 'hidro' && <HidroView ctx={ctx} />}
        {tab === 'meteo' && <MeteoView ctx={ctx} />}
        {tab === 'proj' && <ProjecoesView ctx={ctx} />}
        {tab === 'armaz' && <ArmazenamentoView ctx={ctx} />}

        <p className="bg-[var(--hm-b)] px-4 pb-8 pt-3 text-[11.5px] leading-snug text-[var(--hm-muted)] sm:px-5 lg:px-6">
          Tudo vem do que o site guarda; quando falta dado aparece N/D e nada é preenchido por estimativa. É um espaço de pesquisa e pode ter erros: não substitui a Defesa Civil nem o SGB. Fontes: ANA, SGB/CPRM, CERAN, Defesa Civil RS e Open-Meteo.
        </p>
        <Footer className="hidden lg:block" />
      </div>

      {/* ESQUERDA: menu de dados, igual ao menu de cidades (sempre o inverso do tema; no celular fica na faixa de abas do topo) */}
      <nav aria-label="Dados coletados" className="hm-menu-inv order-3 hidden min-h-0 flex-col overflow-y-auto overscroll-contain bg-[var(--hm-side)] text-[var(--hm-text)] no-scrollbar lg:order-1 lg:flex lg:h-full">
        <div className="sticky top-0 z-10 shrink-0 bg-[var(--hm-side)] px-2 pb-0 pt-3.5 text-center leading-[1.1] shadow-[0_1px_0_rgba(255,255,255,0.03)]">
          <div className="whitespace-nowrap text-[12.5px] font-light">Dados</div>
          <div className="whitespace-nowrap text-[22px] font-extrabold">Coletados</div>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-full h-4 bg-gradient-to-b from-[var(--hm-side)] to-transparent" />
        </div>
        <div aria-hidden className="h-3 shrink-0" />
        {TABS.map((t, idx) => {
          const on = t.id === tab;
          return (
            <React.Fragment key={t.id}>
            <button
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={on ? 'true' : undefined}
              style={on ? { backgroundColor: 'var(--hm-sel-bg)', color: 'var(--hm-sel-text)' } : undefined}
              className={`relative flex h-[60px] shrink-0 cursor-pointer flex-col items-start justify-center gap-px pr-3 text-left pl-3.5 ${on ? '' : 'text-[var(--hm-text)] hover:bg-[var(--hm-hover)]'}${idx < TABS.length - 1 ? " after:absolute after:bottom-0 after:left-3.5 after:h-px after:w-6 after:bg-[var(--hm-line)] after:content-['']" : ''}`}
            >
              <span className="max-w-full truncate text-[14px] font-extrabold leading-[1.15]">{t.label}</span>
              <span className="max-w-full truncate text-[12px] opacity-70">{t.short}</span>
            </button>
            {/* Submenu: aparece embaixo do Fluviológico quando ele está aberto, com um fio vertical à esquerda */}
            {on && t.id === 'fluvio' && (
              <div role="list" aria-label="Seções do Fluviológico" className="relative shrink-0 py-1.5 pl-3.5">
                <span aria-hidden className="absolute bottom-2 left-[19px] top-2 w-px bg-[var(--hm-line)]" />
                {FLUVIO_SECTIONS.map((s) => {
                  const sOn = s.id === sub;
                  return (
                    <button key={s.id} type="button" role="listitem" onClick={() => setSub(s.id)} aria-current={sOn ? 'true' : undefined}
                      className={`relative flex w-full items-center py-[7px] pl-4 pr-2 text-left text-[12px] leading-[1.2] ${sOn ? 'font-extrabold text-[var(--hm-text)]' : 'font-semibold text-[var(--hm-text)] opacity-60 hover:opacity-100'}`}>
                      <span aria-hidden className={`absolute left-[3px] h-[9px] w-[9px] rounded-full border-2 ${sOn ? 'border-[var(--hm-sel-bg)] bg-[var(--hm-sel-bg)]' : 'border-[var(--hm-line)] bg-[var(--hm-side)]'}`} />
                      {s.label}
                    </button>
                  );
                })}
              </div>
            )}
            </React.Fragment>
          );
        })}
      </nav>
    </div>
  );
}
