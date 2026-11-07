import React, { useEffect, useMemo, useState } from 'react';
import { CloudRain, Database, Droplets, FlaskConical, TrendingUp, Waves } from 'lucide-react';
import type { City } from '../types';
import { BasinKey, HOME_FONT, SURFACE_A } from '../components/homeTheme';
import { CitySidebar } from '../components/CitySidebar';
import { Footer } from '../components/Footer';
import type { DamFlow } from '../data/damsData';
import type { HeadwaterRainSummary } from '../data/headwaterRainData';
import { CityLite, CoverageRow, DamsData, StationData, fetchCities, fetchCoverage, fetchDams, fetchStation } from './api';
import { ViewCtx, useLoad } from './ctx';
import { FluvioView } from './fluvio';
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

export function CentroAnalises({ cities, selectedCity, onSelectCity, basin, onChangeBasin, damFlows, selectedDamName, onSelectDam, headwaterRain }: Props) {
  const [tab, setTab] = useState<TabId>(readTab);
  const [days, setDays] = useState<number>(7);
  useEffect(() => { try { sessionStorage.setItem('ca-tab', tab); } catch { /* ignora */ } }, [tab]);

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
      <div data-main-scroll className="order-2 min-w-0 bg-white no-scrollbar dark:bg-[#2B333D] lg:h-full lg:overflow-y-auto">
        <div className={`${SURFACE_A}`}>
          <div className="px-5 pb-5 pt-5 sm:px-9 sm:pt-[26px]">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[13px] font-extrabold uppercase tracking-[0.14em] text-[var(--hm-accent)]">{active.text}</span>
              <Pill color="var(--hm-warn)"><FlaskConical size={11} />CAMPO DE PESQUISA</Pill>
            </div>
            <div className="mt-2 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <h1 className="m-0 min-w-0 truncate text-[32px] font-black leading-[1.15] tracking-[-0.03em] notranslate sm:text-[50px]" translate="no">{title}</h1>
              {active.period && <Segmented value={days} options={PERIODS} onChange={setDays} />}
            </div>
            <p className="mt-2 max-w-[72ch] text-[15px] leading-snug text-[var(--hm-muted)]">{active.desc}</p>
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
        </div>

        {tab === 'fluvio' && <FluvioView ctx={ctx} />}
        {tab === 'hidro' && <HidroView ctx={ctx} />}
        {tab === 'meteo' && <MeteoView ctx={ctx} />}
        {tab === 'proj' && <ProjecoesView ctx={ctx} />}
        {tab === 'armaz' && <ArmazenamentoView ctx={ctx} />}

        <p className="bg-[var(--hm-a)] px-5 pb-10 pt-6 text-[11.5px] leading-snug text-[var(--hm-muted)] sm:pr-9 sm:pl-[clamp(24px,5vw,86px)] lg:pl-[86px]">
          Tudo vem do que o site guarda; quando falta dado aparece N/D e nada é preenchido por estimativa. É um espaço de pesquisa e pode ter erros: não substitui a Defesa Civil nem o SGB. Fontes: ANA, SGB/CPRM, CERAN, Defesa Civil RS e Open-Meteo.
        </p>
        <Footer className="hidden lg:block" />
      </div>

      {/* ESQUERDA: menu de dados, igual ao menu de cidades (sempre o inverso do tema; no celular fica na faixa de abas do topo) */}
      <nav aria-label="Tipos de dados" className="hm-menu-inv order-3 hidden min-h-0 flex-col overflow-y-auto overscroll-contain bg-[var(--hm-side)] text-[var(--hm-text)] no-scrollbar lg:order-1 lg:flex lg:h-full">
        <div className="sticky top-0 z-10 shrink-0 bg-[var(--hm-side)] px-2 pb-0 pt-3.5 text-center leading-[1.1] shadow-[0_1px_0_rgba(255,255,255,0.03)]">
          <div className="whitespace-nowrap text-[11px] font-light">Tipos de</div>
          <div className="whitespace-nowrap text-xl font-extrabold">Dados</div>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-full h-4 bg-gradient-to-b from-[var(--hm-side)] to-transparent" />
        </div>
        <div aria-hidden className="h-3 shrink-0" />
        {TABS.map((t, idx) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={on ? 'true' : undefined}
              style={on ? { backgroundColor: 'var(--hm-sel-bg)', color: 'var(--hm-sel-text)' } : undefined}
              className={`relative flex h-[50px] shrink-0 cursor-pointer flex-col items-start justify-center gap-px pr-3 text-left pl-3.5 ${on ? '' : 'text-[var(--hm-text)] hover:bg-[var(--hm-hover)]'}${idx < TABS.length - 1 ? " after:absolute after:bottom-0 after:left-3.5 after:h-px after:w-6 after:bg-[var(--hm-line)] after:content-['']" : ''}`}
            >
              <span className="max-w-full truncate text-xs font-extrabold leading-[1.1]">{t.label}</span>
              <span className="max-w-full truncate text-[10px] opacity-65">{t.short}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
