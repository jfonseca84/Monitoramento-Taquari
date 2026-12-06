import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Header } from './components/Header';
import { CitySidebar } from './components/CitySidebar';
import { LiveCameraHero } from './components/LiveCameraHero';
import { LevelChart } from './components/LevelChart';
import { BasinMap } from './components/BasinMap';
// Mapa novo (MapLibre) carregado SOB DEMANDA: quem não usa essa visualização não baixa a biblioteca do mapa
const BasinMapGL = React.lazy(() => import('./components/BasinMapGL').then((m) => ({ default: m.BasinMapGL })));

// Mapa novo (MapLibre): é o mapa padrão. ?gl=0 volta ao mapa antigo (e lembra durante a sessão, pois a troca de bacia muda a URL); ?gl=1 volta a ligar.
// Para desligar o mapa novo para todos sem publicar código novo: variável VITE_MAPA_GL=false (vale a partir do próximo build).
const glDefault = () => String(import.meta.env.VITE_MAPA_GL ?? '') !== 'false';
const glEnabled = () => {
  try {
    const q = new URLSearchParams(window.location.search).get('gl');
    if (q === '1' || q === '0') sessionStorage.setItem('mapaGl', q);
    const s = sessionStorage.getItem('mapaGl');
    return s === '1' ? true : s === '0' ? false : glDefault();
  } catch {
    return glDefault();
  }
};
import { StationInfoCard } from './components/StationInfoCard';
import { DamHero } from './components/DamHero';
import { DAM_LOCATIONS, DamFlow, fetchDamFlow } from './data/damsData';
import { HeadwaterHero } from './components/HeadwaterHero';
import { HeadwaterRainSummary, fetchHeadwaterRain } from './data/headwaterRainData';
import { HOME_FONT, BASIN_DEFAULT_CITY, BASIN_STATIONS, BasinKey, basinOfCity, CENTRO_ANALISES_ENABLED } from './components/homeTheme';
import { NewsSection } from './components/NewsSection';
import { Footer } from './components/Footer';
import { isAdminPath } from './lib/adminRoute';
import { parseRoute, buildPath, RouteState } from './lib/siteRoute';
import { NotFoundPage } from './components/NotFoundPage';
// O painel administrativo só é baixado quando o endereço reservado é aberto
import { ManchaPanel } from './components/ManchaPanel';
import { HomeBottomNav } from './components/HomeBottomNav';
import { LocationPrompt } from './components/LocationPrompt';
import { InstallPrompt } from './components/InstallPrompt';
import { AdminAlertasPage } from './components/AdminAlertasPage';
import { HelpRequestMapPage } from './components/HelpRequestMapPage';
import { PainelChamadosPage, lerTokenPainel } from './components/PainelChamadosPage';
import { PortalMunicipal } from './components/sos/PortalMunicipal';
import { PushAlertsPanel, PushAutoPrompt } from './components/PushAlertsPanel';
import { HelpRequestPanel } from './components/HelpRequestPanel';
import { FLOOD_MAPS, hasFloodMaps, ManchaSource } from './data/floodMaps';
import { getCityThresholds, getCotaNormal } from './data/cityThresholds';
import { calculateStatusLevel } from './data/initialData';
const FloodMapView = React.lazy(() => import('./components/FloodMapView').then((m) => ({ default: m.FloodMapView })));
const AdminDashboard = React.lazy(() => import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
import { HistoricoPage } from './components/HistoricoPage';
import { FloodDetailPanel } from './components/FloodDetailPanel';
import { FloodDetailModal } from './components/FloodDetailModal';
import { SiteScrollbar } from './components/SiteScrollbar';
import { RiverCardsCarousel } from './components/RiverCardsCarousel';
import { AGUA_ON, WaterBackground, fotoDaEstacao, useChuvaAgora } from './components/WaterBackground';
import { RuaNivel } from './components/RuaNivel';
import { definirNivel, escalaDe, NIVEL_TESTE, estadoRegua, MARCOS_LAJEADO } from './lib/regua';
import { CeuNuvens } from './components/CeuNuvens';
import { useFloodEvents } from './lib/useFloodEvents';
import { InstitucionalPage } from './components/InstitucionalPage';
import { AboutPage } from './components/AboutPage';
import { ContactPage } from './components/ContactPage';
import { CentroAnalisesView } from './components/CentroAnalisesView';
import { CentroAnalises } from './centro-analises/CentroAnalises';
import { CentroForaDoAr } from './components/CentroForaDoAr';
import { useVisualEditor } from './context/VisualEditorContext';
import { RiverLevelDetailModal } from './components/RiverLevelDetailModal';
import { LiveCamerasView } from './components/LiveCamerasView';
import { RiskAlertSignup } from './components/RiskAlertSignup';

import { SituationDetailModal } from './components/SituationDetailModal';
import { AssistantChatWidget } from './components/AssistantChatWidget';

// Botão de conversa com a IA: desligado (escondido) até ser pedido de novo
const SHOW_AI_CHAT = false;
import { CityWeatherForecast } from './components/CityWeatherForecast';

import { EditableComponent } from './components/visualEditor/EditableComponent';
import { AdminEditorBar } from './components/visualEditor/AdminEditorBar';
import { ComponentConfigModal } from './components/visualEditor/ComponentConfigModal';
import { LayoutBehaviorWrapper } from './components/LayoutBehaviorWrapper';

import { City, NewsItem, Timeframe, ChartDataPoint, AlertItem } from './types';
import { fetchBootstrapData, fetchServerEpoch, hasBootstrapInMemory, fetchCities, fetchNews, fetchCityHistory, fetchAlerts, localStore, ConnectionStatusType } from './lib/supabase';
import { REFRESH_MS, firstRefreshDelay, nextRefreshDelay, wakeDelay } from './lib/refreshSchedule';
import { emitRefresh, useRefreshTick } from './lib/refreshBus';
import { relabelCities } from './lib/checkTime';
import { getBrasiliaFullDateTimeString } from './lib/dateUtils';
import { X, Radio, Video, ChevronRight } from 'lucide-react';

export default function App() {
  // O Centro de Análises só abre para o administrador logado; o público vê "fora do ar"
  const { isAdmin } = useVisualEditor();
  // Centro de Análises: só administrador logado. No servidor de desenvolvimento (localhost, npm run dev) fica liberado para teste;
  // import.meta.env.DEV é falso no site publicado, então isto nunca libera nada em produção.
  const centroLiberado = isAdmin || import.meta.env.DEV;
  // Por enquanto só a página Início está ativa (as demais aguardam o novo design)
  const [activeTab, setActiveTab] = useState<string>('inicio');
  const ENABLED_TABS = ['inicio', ...(CENTRO_ANALISES_ENABLED ? ['centro-analises'] : []), 'historico', 'prefeituras', 'defesa-civil', 'contato', 'sobre', ...(centroLiberado ? ['alertas'] : [])];

  // Sobe ao topo da página; usada ao trocar de aba e também ao clicar em "Início" já estando nela
  // (nesse caso o React não dispara o efeito de troca de aba, porque o valor não muda).
  const scrollToTop = () => {
    if (typeof window === 'undefined') return;
    window.scrollTo({ top: 0 });
    document.querySelectorAll<HTMLElement>('[data-main-scroll]').forEach((el) => { el.scrollTop = 0; });
  };
  // Endereço sem rota conhecida (ex.: /xyz): mostra a página "não encontrada" e não mexe no endereço
  const [notFound, setNotFound] = useState(false);
  const handleTabChange = (tab: string) => {
    if (!ENABLED_TABS.includes(tab)) return;
    const samePage = tab === activeTab;
    // Tela de login/painel aberta: qualquer item do menu (ou a logo) fecha o painel e abre a página escolhida
    if (isAdminOpen) closeAdmin();
    setNotFound(false);
    setActiveTab(tab);
    if (samePage) scrollToTop(); // já estava nessa aba: o efeito abaixo não dispara sozinho
    // "Início" sempre volta pro mapa de bacia (Taquari/Guaíba) de verdade: Barragens e Cabeceiras são
    // sub-telas de tela cheia dentro da própria aba Início, então clicar em Início com uma delas aberta
    // não muda de aba (activeTab já era 'inicio') e, sem isso, nada acontecia além de rolar a página.
    if (tab === 'inicio') {
      // Início volta para a cidade (e a bacia) em que a pessoa entrou no site: Porto Alegre para quem entrou por lá,
      // Estrela para quem entrou por Estrela etc. Sem registro, cai na cidade padrão (Lajeado).
      const entrada = homeRef.current;
      setBasin(entrada?.basin ?? 'taquari');
      const home = cities.find((c) => c.slug === (entrada?.slug ?? BASIN_DEFAULT_CITY.taquari));
      if (home && selectedCity?.slug !== home.slug) setSelectedCity(home);
    }
  };
  // Ao trocar de página (Sobre, Histórico...), ela sempre abre no início. Trocar de CIDADE não passa por aqui: a posição é mantida.
  useEffect(() => {
    scrollToTop();
  }, [activeTab]);
  const [cities, setCities] = useState<City[]>([]);
  const [selectedCity, setSelectedCity] = useState<City | null>(null);
  const [tempoSim, setTempoSim] = useState<'sol' | 'chuva' | null>(null); // dia/chuva escolhido na simulação
  const [nivelTeste, setNivelTeste] = useState<number | null>(null); // controle provisório de teste do nível (?agua=1)
  // Cheia clicada no gráfico da aba Histórico (aparece no painel da esquerda); volta ao recorde ao trocar de cidade
  const [selectedFloodId, setSelectedFloodId] = useState<string | null>(null);
  // Em telas estreitas os detalhes abrem em um pop-up (em telas largas ficam no painel da esquerda)
  const [floodModalOpen, setFloodModalOpen] = useState(false);
  useEffect(() => {
    setSelectedFloodId(null);
    setFloodModalOpen(false);
  }, [selectedCity?.slug]);
  useEffect(() => {
    if (activeTab !== 'historico') setFloodModalOpen(false);
  }, [activeTab]);
  const closeFloodModal = useCallback(() => setFloodModalOpen(false), []);
  const handleSelectFlood = (id: string) => {
    setSelectedFloodId(id);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) setFloodModalOpen(true);
  };
  // Menu de cotas + mapa da mancha de inundação (só nas cidades com dados)
  const [cotasMode, setCotasMode] = useState(false);
  const [selectedCota, setSelectedCota] = useState<number>(19);
  const [manchaSource, setManchaSource] = useState<ManchaSource>('sgb');
  useEffect(() => {
    setCotasMode(false);
  }, [selectedCity?.slug, activeTab]);
  // Bacia exibida no mapa e no menu de estações da página Início
  const [basin, setBasin] = useState<BasinKey>('taquari');
  // Cidade e bacia em que a pessoa ENTROU no site (endereço ou padrão): é pra lá que o botão Início volta
  const homeRef = useRef<{ slug: string; basin: BasinKey } | null>(null);
  // Barragem selecionada quando basin === 'barragens' (compartilhada pelo mapa e pelo menu lateral)
  const [selectedDamName, setSelectedDamName] = useState<string>(DAM_LOCATIONS[0].name);
  const [damFlows, setDamFlows] = useState<DamFlow[]>([]);
  const refreshTick = useRefreshTick();
  useEffect(() => {
    if (basin !== 'barragens') return;
    let alive = true;
    fetchDamFlow().then((data) => alive && data.length > 0 && setDamFlows(data));
    return () => {
      alive = false;
    };
  }, [basin, refreshTick]);
  const [headwaterRain, setHeadwaterRain] = useState<HeadwaterRainSummary[]>([]);
  useEffect(() => {
    if (basin !== 'cabeceiras') return;
    let alive = true;
    fetchHeadwaterRain().then((data) => alive && data.length > 0 && setHeadwaterRain(data));
    return () => {
      alive = false;
    };
  }, [basin, refreshTick]);
  const handleBasinChange = (next: BasinKey) => {
    setBasin(next);
    if (next === 'barragens') return;
    if (next === 'cabeceiras') {
      if (selectedCity?.basin_section !== 'cabeceira') {
        const target = cities.find((c) => c.basin_section === 'cabeceira');
        if (target) setSelectedCity(target);
      }
      return;
    }
    if (basinOfCity(selectedCity?.slug) !== next) {
      const target = cities.find((c) => c.slug === BASIN_DEFAULT_CITY[next])
        || cities.find((c) => BASIN_STATIONS[next].includes(c.slug));
      if (target) setSelectedCity(target);
    }
  };
  const [news, setNews] = useState<NewsItem[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [timeframe, setTimeframe] = useState<Timeframe>('24h');
  const [chartData, setChartData] = useState<ChartDataPoint[]>([]);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatusType>('online');
  const [lastUpdatedText, setLastUpdatedText] = useState<string>(() => getBrasiliaFullDateTimeString());

  // Refs for active selection to prevent stale closures in realtime callbacks
  const selectedCityRef = useRef<City | null>(selectedCity);
  useEffect(() => {
    selectedCityRef.current = selectedCity;
  }, [selectedCity]);

  const timeframeRef = useRef<Timeframe>(timeframe);
  useEffect(() => {
    timeframeRef.current = timeframe;
  }, [timeframe]);

  // O site sempre inicia no modo claro; o visitante pode alternar para escuro durante a sessão
  const [theme, setTheme] = useState<'dark' | 'light'>('light');

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Modals & Admin Route Handling
  const [isAdminOpen, setIsAdminOpen] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      // Aviso de pedido de ajuda (toque na notificação): abre o painel do administrador (pede login, se preciso) na lista de pedidos
      return isAdminPath(window.location.pathname) || new URLSearchParams(window.location.search).has('ajuda');
    }
    return false;
  });
  const [isCameraModalOpen, setIsCameraModalOpen] = useState<boolean>(false);
  const [isInfoModalOpen, setIsInfoModalOpen] = useState<boolean>(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState<boolean>(false);
  const [isSituationModalOpen, setIsSituationModalOpen] = useState<boolean>(false);
  const [situationModalCity, setSituationModalCity] = useState<City | null>(null);

  useEffect(() => {
    const handlePopState = () => {
      if (isAdminPath(window.location.pathname)) {
        setIsAdminOpen(true);
      } else {
        setIsAdminOpen(false);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const closeAdmin = () => {
    setIsAdminOpen(false);
    if (isAdminPath(window.location.pathname)) {
      try {
        window.history.pushState({}, '', '/');
      } catch (e) {}
    }
  };

  // Endereço <-> estado: /contato, /historico/lajeado, /barragens, /porto alegre...
  const citiesRef = useRef<City[]>([]);
  useEffect(() => {
    citiesRef.current = cities;
  }, [cities]);
  const isUnknownPath = (pathname: string, route: RouteState | null) =>
    !route && pathname.replace(/\/+$/, '') !== '' && !isAdminPath(pathname);
  const applyRoute = (route: RouteState) => {
    setNotFound(false);
    setActiveTab(route.tab);
    if (route.city) {
      setSelectedCity(route.city);
      setBasin(route.city.basin_section === 'cabeceira' ? 'cabeceiras' : basinOfCity(route.city.slug) ?? 'taquari');
    }
    if (route.basin) setBasin(route.basin);
  };
  // Voltar/avançar do navegador
  useEffect(() => {
    const onPop = () => {
      if (isAdminPath(window.location.pathname)) return;
      const route = parseRoute(window.location.pathname, citiesRef.current);
      if (isUnknownPath(window.location.pathname, route)) setNotFound(true);
      else applyRoute(route ?? { tab: 'inicio' });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Estado -> endereço. Só mexe no histórico quando o endereço realmente muda; a raiz "/" no estado
  // padrão (Início, Lajeado) fica como está. A primeira sincronização troca o endereço sem criar
  // entrada no histórico (ex.: "/Porto Alegre" vira "/portoalegre").
  const urlSynced = useRef(false);
  useEffect(() => {
    if (!selectedCity || isAdminOpen || notFound || typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).has('pedido') || new URLSearchParams(window.location.search).has('painel') || new URLSearchParams(window.location.search).has('sos') || /painel=/.test(window.location.hash)) return; // páginas do pedido e do painel de chamados: não mexe no endereço
    const current = decodeURIComponent(window.location.pathname).replace(/\/+$/, '') || '/';
    if (isAdminPath(current)) return;
    const path = buildPath(activeTab, selectedCity, basin);
    const isDefaultHome = current === '/' && activeTab === 'inicio' && selectedCity.slug === 'lajeado' && basin === 'taquari';
    if (!isDefaultHome && current !== path) {
      try {
        window.history[urlSynced.current ? 'pushState' : 'replaceState']({}, '', path);
      } catch (e) {}
    }
    urlSynced.current = true;
  }, [activeTab, selectedCity?.slug, basin, isAdminOpen, notFound]);

  // Canonical por página: o index.html aponta para "/", o que faria o Google tratar /lajeado,
  // /contato etc. como cópias da página inicial. Aqui ele acompanha o endereço mostrado.
  useEffect(() => {
    if (!selectedCity || isAdminOpen || notFound || typeof document === 'undefined') return;
    const link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) return;
    const atRoot = window.location.pathname === '/';
    link.href = 'https://nivelriotaquari.com.br' + (atRoot ? '/' : buildPath(activeTab, selectedCity, basin));
  }, [activeTab, selectedCity?.slug, basin, isAdminOpen, notFound]);

  // Load & Refresh All Data
  // isRealtimeTrigger = true: atualização em segundo plano (a cada 60 s, ao voltar para a aba, ao abrir o Histórico)
  const lastLoadAt = useRef(0);
  // Época dos dados do servidor vista por último. A atualização é disparada pelo CACHE do servidor: a cada ciclo o navegador pergunta só pela
  // época (~30 bytes); se ela não mudou, não há nada novo (não busca nada e não redesenha as telas); se mudou, busca tudo e avisa as telas.
  const lastEpoch = useRef<string | null>(null);
  const loadData = async (isRealtimeTrigger = false): Promise<boolean> => {
    lastLoadAt.current = Date.now();
    let ok = false;
    const epoch = await fetchServerEpoch();
    if (isRealtimeTrigger && epoch && epoch === lastEpoch.current && hasBootstrapInMemory()) {
      // Servidor sem conteúdo novo desde a última busca: só reavalia os textos que dependem do relógio (ex.: "Desatualizado" depois de 60 min
      // sem consulta bem-sucedida). Mesmos objetos quando nada muda: nenhuma tela é redesenhada e nenhum dado válido é tocado.
      setCities((prev) => relabelCities(prev));
      setSelectedCity((prev) => (prev ? relabelCities([prev])[0] : prev));
      setConnectionStatus('online');
      return true;
    }
    if (isRealtimeTrigger) {
      setIsSyncing(true);
      setConnectionStatus('updating');
    }
    try {
      const bootstrap = await fetchBootstrapData(isRealtimeTrigger);
      const cityList = bootstrap.cities;
      setCities(cityList);

      const currentSel = selectedCityRef.current;
      if (!currentSel && cityList.length > 0) {
        // Default select Lajeado or first city
        const route = isAdminPath(window.location.pathname) ? null : parseRoute(window.location.pathname, cityList);
        const defaultCity = route?.city || cityList.find((c) => c.slug === 'lajeado') || cityList[0];
        setSelectedCity(defaultCity);
        homeRef.current = { slug: defaultCity.slug, basin: basinOfCity(defaultCity.slug) ?? 'taquari' };
        if (route) applyRoute(route);
        else if (isUnknownPath(window.location.pathname, route)) setNotFound(true);
      } else if (currentSel) {
        // Refresh selected city reference
        const updated = cityList.find((c) => c.id === currentSel.id || c.slug === currentSel.slug);
        if (updated) setSelectedCity(updated);
      }

      setNews(bootstrap.news);
      setAlerts(bootstrap.alerts);

      if (currentSel || selectedCity) {
        const targetCity = currentSel || selectedCity;
        if (targetCity) {
          const freshHistory = await fetchCityHistory(targetCity.id, timeframeRef.current);
          setChartData(freshHistory);
        }
      }

      // Dado do servidor: online e hora atualizada. Servidor indisponível: continua mostrando o último dado
      // válido, marca "offline" e NÃO atualiza a hora (ela continua sendo a da última atualização real).
      if (bootstrap.source === 'server') {
        ok = true;
        // Registra a época lida ANTES da busca: mudança ocorrida durante a busca é percebida no próximo ciclo
        if (epoch) lastEpoch.current = epoch;
        // Avisa as telas que carregam dados próprios (cabeceiras, barragens, vazão, eventos de cheia, previsão, histórico): elas refazem a busca
        if (isRealtimeTrigger) emitRefresh();
        // A hora exibida é a da leitura MAIS RECENTE medida (não a de quando o navegador buscou): uma cópia antiga entregue pelo
        // cache nunca "rejuvenesce" o horário. Sem horário de medição válido, mantém o anterior.
        const newestMs = Math.max(0, ...(bootstrap.cities || []).map((c: any) => Date.parse(c?.updated_at)).filter((n: number) => !Number.isNaN(n)));
        if (newestMs > 0) setLastUpdatedText(getBrasiliaFullDateTimeString(newestMs));
        setConnectionStatus('online');
      } else {
        setConnectionStatus('offline');
      }
    } catch (e) {
      console.error('Error loading realtime telemetry data:', e);
      setConnectionStatus('offline');
    } finally {
      setIsSyncing(false);
    }
    return ok;
  };

  // Atualização automática: SEM conexão em tempo real com o banco. Cada visitante busca no cache do servidor
  // 1 vez por minuto; o primeiro disparo é sorteado dentro do próprio minuto, então os visitantes ficam
  // espalhados por todo o intervalo. Se a busca falhar, o intervalo dobra (até 5 min) com sorteio de ±25%
  // (ver src/lib/refreshSchedule.ts). Os dados que não mudaram não geram corpo novo: o navegador pergunta
  // com ETag e o servidor responde 304; o gráfico só é buscado de novo quando a leitura da cidade muda.
  useEffect(() => {
    loadData(false);

    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      let ok = true;
      if (document.visibilityState !== 'hidden' && navigator.onLine !== false) ok = await loadData(true);
      failures = ok ? 0 : failures + 1;
      timer = setTimeout(tick, nextRefreshDelay(failures));
    };
    timer = setTimeout(tick, firstRefreshDelay());

    // Voltou para a aba / a internet voltou: se os dados têm mais de 1 minuto, atualiza (com atraso sorteado de
    // até 15 s, para vários aparelhos que acordam juntos não baterem no servidor no mesmo instante).
    let wake: ReturnType<typeof setTimeout> | undefined;
    const refreshIfStale = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastLoadAt.current <= REFRESH_MS) return;
      clearTimeout(wake);
      wake = setTimeout(() => loadData(true), wakeDelay());
    };
    document.addEventListener('visibilitychange', refreshIfStale);
    window.addEventListener('online', refreshIfStale);

    return () => {
      clearTimeout(timer);
      clearTimeout(wake);
      document.removeEventListener('visibilitychange', refreshIfStale);
      window.removeEventListener('online', refreshIfStale);
    };
  }, []);

  // Ao abrir a aba Histórico, busca os níveis mais recentes na hora (sem esperar o próximo ciclo de 1 min)
  const firstHistoricoLoad = useRef(true);
  useEffect(() => {
    if (activeTab !== 'historico') return;
    // Na primeira carga da página o loadData inicial já busca tudo: não duplica
    if (firstHistoricoLoad.current) {
      firstHistoricoLoad.current = false;
      return;
    }
    loadData(true);
  }, [activeTab]);

  // Update chart data whenever selectedCity or timeframe changes manually
  useEffect(() => {
    if (selectedCity) {
      fetchCityHistory(selectedCity.id, timeframe).then((data) => {
        setChartData(data);
      });
    }
  }, [selectedCity, timeframe]);

  // Modo cotas: só na Início e só em cidades com mancha de inundação cadastrada
  const floodSlug = selectedCity?.slug ?? '';
  const cotasActive = cotasMode && activeTab === 'inicio' && hasFloodMaps(floodSlug);
  const damsHomeActive = !cotasActive && activeTab === 'inicio' && basin === 'barragens';
  const cabeceirasHomeActive = !cotasActive && activeTab === 'inicio' && basin === 'cabeceiras';
  const floodCfg = FLOOD_MAPS[floodSlug];
  const floodCotas = floodCfg ? Array.from({ length: floodCfg.maxCota - floodCfg.minCota + 1 }, (_, i) => floodCfg.minCota + i) : [];

  // Teste de design (?agua=1): fundo de água só na Início com o rio
  const aguaHome = AGUA_ON && activeTab === 'inicio' && !cotasActive && !damsHomeActive && !cabeceirasHomeActive;
  // Nível para a régua e para a altura da água, na escala (cotas) do rio que está na tela
  estadoRegua.teste = nivelTeste ?? NaN;
  estadoRegua.marcos = aguaHome && selectedCity && /^lajeado$/i.test(selectedCity.name) ? MARCOS_LAJEADO : [];
  // Forqueta não tem cotas oficiais: a régua usa só o normal (15 m) e a máxima medida na última enchente (19,90 m em 25/11/2026), sem faixas intermediárias
  const escalaDaRegua = aguaHome && selectedCity
    ? (selectedCity.slug === 'forqueta' ? escalaDe({ normal: 15, attention: 19.9, alert: 19.9, flood: 19.9 }) : escalaDe({ ...getCityThresholds(selectedCity), normal: getCotaNormal(selectedCity) ?? getCityThresholds(selectedCity).normal }))
    : null;
  const escalaTopo = escalaDaRegua;
  definirNivel(aguaHome && selectedCity ? selectedCity.current_level : undefined, escalaDaRegua);

  // Só no teste (?agua=1&nivel=16): o topo da Início mostra esse nível e a situação correspondente ao rio da tela
  const nivelDeTeste = nivelTeste ?? (Number.isFinite(NIVEL_TESTE) && NIVEL_TESTE > 0 ? NIVEL_TESTE : null);
  const cidadeDoTopo = aguaHome && selectedCity && nivelDeTeste !== null
    ? { ...selectedCity, current_level: nivelDeTeste, status_level: calculateStatusLevel(nivelDeTeste, { ...getCityThresholds(selectedCity), normal: getCotaNormal(selectedCity) ?? getCityThresholds(selectedCity).normal }) }
    : selectedCity;
  const tempoReal = useChuvaAgora(aguaHome ? selectedCity?.id : undefined, selectedCity ? { latitude: selectedCity.latitude, longitude: selectedCity.longitude } : undefined);
  const chove = tempoSim ? tempoSim === 'chuva' : tempoReal.chove; // a pessoa pode escolher dia ou chuva na simulação
  const caindo = tempoSim ? tempoSim === 'chuva' : tempoReal.caindo; // chuva caindo: pluviômetro medindo 0,1 mm/h ou mais

  // Início e Histórico usam o mesmo layout: mapa | conteúdo central | lista de estações
  const isHomeLayout = !notFound && (activeTab === 'inicio' || activeTab === 'historico' || activeTab === 'contato' || activeTab === 'sobre' || activeTab === 'prefeituras' || activeTab === 'defesa-civil');
  // A aba Centro de Análises usa a mesma estrutura de colunas da página inicial (rodapé dentro da coluna central no computador)
  const centroNovo = activeTab === 'centro-analises' && CENTRO_ANALISES_ENABLED && centroLiberado;

  // Catálogo oficial de cheias + cheias reais detectadas depois pelo próprio monitoramento.
  const floodEvents = useFloodEvents(selectedCity);

  // Nova guia aberta pelo painel: local de um pedido de ajuda (mapa + rio na região)
  const pedidoId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('pedido') : null;
  if (pedidoId) return <HelpRequestMapPage id={pedidoId} cities={cities} />;
  // SOS municipal: portal das Defesas Civis (login individual)
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('sos')) return <PortalMunicipal />;
  // Painel de chamados em tempo real: link de visualização (#painel=código) ou administrador logado (/?painel)
  const painelToken = lerTokenPainel();
  if (painelToken || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('painel'))) return <PainelChamadosPage token={painelToken} cities={cities} />;

  if (!selectedCity) {
    return (
      <div className="min-h-screen bg-[#2B333D] flex items-center justify-center text-white font-[family-name:Figtree,system-ui,sans-serif]">
        <div role="status" aria-label="Carregando" className="w-10 h-10 border-[3px] border-[#7CC3E6] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#2B333D] text-white font-sans selection:bg-[#7CC3E6] selection:text-[#1B222B] flex flex-col justify-between notranslate transition-colors duration-300 overflow-x-clip w-full max-w-full" translate="no">
      
      {/* HEADER */}
      <Header
        activeTab={activeTab}
        setActiveTab={handleTabChange}
        isSyncing={isSyncing}
        theme={theme}
        onToggleTheme={toggleTheme}
        connectionStatus={connectionStatus}
        lastUpdatedText={lastUpdatedText}
      />

      {/* Celular/tablet: oferece abrir o site na cidade do usuário (posição usada só no aparelho) */}
      {activeTab === 'inicio' && !notFound && (
        <LocationPrompt
          enabled
          cities={cities}
          onLocated={(city) => {
            const b = basinOfCity(city.slug);
            if (b) setBasin(b);
            setSelectedCity(city);
          }}
        />
      )}

      {/* Pedir ajuda: painel aberto pelo botão do menu inferior */}
      <HelpRequestPanel selectedCity={selectedCity} />

      {/* Avisos no celular: painel aberto pelo sino do cabeçalho */}
      <PushAlertsPanel cities={cities} selectedCity={selectedCity} />
      {activeTab === 'inicio' && !notFound && cities.length > 0 && <PushAutoPrompt enabled />}

      {/* Celular/tablet: convite para instalar o site como aplicativo na tela inicial */}
      {activeTab === 'inicio' && !notFound && <InstallPrompt enabled />}

      {/* MAIN CONTENT CANVAS */}
      <main
        className={
          isHomeLayout || centroNovo || (activeTab === 'alertas' && centroLiberado)
            ? 'w-full flex-1 min-w-0'
            : 'max-w-[1600px] w-full mx-auto px-2.5 sm:px-4 lg:px-8 py-4 sm:py-6 flex-1 min-w-0'
        }
      >

        {/* VIEW ROUTER */}
        {notFound ? (
          <NotFoundPage onGoHome={() => handleTabChange('inicio')} />
        ) : activeTab === 'prefeituras' || activeTab === 'defesa-civil' ? (
          <InstitucionalPage key={activeTab} kind={activeTab} />
        ) : activeTab === 'sobre' ? (
          <AboutPage onGoHome={() => handleTabChange('inicio')} />
        ) : activeTab === 'contato' ? (
          <ContactPage onNavigateToDefesaCivil={() => handleTabChange('defesa-civil')} onGoHome={() => handleTabChange('inicio')} />
        ) : isHomeLayout ? (
          /* PÁGINA INÍCIO: mapa da bacia | conteúdo rolável | lista de estações (empilha abaixo de lg) */
          <div className={`${HOME_FONT} flex flex-col ${aguaHome ? '' : 'lg:grid lg:grid-cols-[minmax(260px,0.62fr)_minmax(0,1.6fr)_150px]'} lg:h-[calc(100vh-56px)] lg:overflow-hidden`}>

            {/* DIREITA: LISTA DE ESTAÇÕES (no celular vira o menu recolhível, no topo) */}
            {!aguaHome && (
            <LayoutBehaviorWrapper pageKey="inicio" componentKey="sidebar" className="order-1 lg:order-3 lg:h-full min-h-0 flex flex-col">
              <EditableComponent id="inicio_sidebar_cidades" name="Sidebar de Cidades" type="panel" className="w-full h-full flex flex-col flex-1 min-h-0">
                <CitySidebar
                  cities={cities}
                  selectedCity={selectedCity}
                  onSelectCity={(city) => setSelectedCity(city)}
                  onOpenInfoModal={() => setIsInfoModalOpen(true)}
                  basin={basin}
                  onChangeBasin={handleBasinChange}
                  selectedDamName={selectedDamName}
                  onSelectDam={setSelectedDamName}
                  damFlows={damFlows}
                  headwaterRain={headwaterRain}
                  cotasMenu={cotasActive ? {
                    cotas: floodCotas,
                    selected: selectedCota,
                    onSelect: setSelectedCota,
                    onExit: () => setCotasMode(false),
                    officialCotas: floodCfg.sgb.cotas,
                    thresholds: getCityThresholds(selectedCity)
                  } : undefined}
                />
              </EditableComponent>
            </LayoutBehaviorWrapper>
            )}

            {/* CENTRO: CONTEÚDO ROLÁVEL */}
            <div data-main-scroll className={`order-2 lg:order-2 min-w-0 lg:h-full lg:overflow-y-auto no-scrollbar dark:bg-[#2B333D] bg-white ${aguaHome ? `agua-on ${chove ? 'agua-chuva' : 'agua-sol'}` : ''}`}>
              {aguaHome && <WaterBackground key={fotoDaEstacao(selectedCity?.slug, chove).src} chove={chove} caindo={caindo} slug={selectedCity?.slug} />}
              {aguaHome && <CeuNuvens chove={chove} caindo={caindo} />}
              {/* Régua do nível à esquerda da foto (teste de design) */}
              {aguaHome && <RuaNivel />}
              {activeTab === 'historico' ? (
                <HistoricoPage selectedCity={selectedCity} selectedFloodId={selectedFloodId} onSelectFlood={handleSelectFlood} lastUpdatedText={lastUpdatedText} />
              ) : cotasActive ? (
                <React.Suspense fallback={<div className="h-[72vh] lg:h-full flex items-center justify-center"><div role="status" aria-label="Carregando" className="w-10 h-10 border-[3px] border-[#7CC3E6] border-t-transparent rounded-full animate-spin" /></div>}>
                  <FloodMapView city={selectedCity} cota={selectedCota} source={manchaSource} onClose={() => setCotasMode(false)} />
                </React.Suspense>
              ) : damsHomeActive ? (
                <LayoutBehaviorWrapper pageKey="inicio" componentKey="operational_panel">
                  <EditableComponent id="inicio_dam_hero" name="Vazão da Barragem" type="card">
                    <DamHero selectedDamName={selectedDamName} onSelectDam={setSelectedDamName} />
                  </EditableComponent>
                </LayoutBehaviorWrapper>
              ) : cabeceirasHomeActive ? (
                <LayoutBehaviorWrapper pageKey="inicio" componentKey="operational_panel">
                  <EditableComponent id="inicio_headwater_hero" name="Chuva nas Cabeceiras" type="card">
                    <HeadwaterHero selectedCity={selectedCity} />
                  </EditableComponent>
                </LayoutBehaviorWrapper>
              ) : (
              <LayoutBehaviorWrapper pageKey="inicio" componentKey="operational_panel">
                <LayoutBehaviorWrapper pageKey="inicio" componentKey="camera_hero">
                  <EditableComponent id="inicio_camera_hero" name="Câmera ao Vivo Hero" type="card">
                    <LiveCameraHero
                      selectedCity={cidadeDoTopo}
                      nivelReal={selectedCity.current_level}
                      simulacao={nivelTeste !== null || tempoSim !== null ? { onVoltar: () => { setNivelTeste(null); setTempoSim(null); } } : nivelDeTeste !== null ? {} : null}
                      onOpenCameraModal={() => { /* desativado temporariamente (em desenvolvimento) */ }}
                      onOpenInfoModal={() => setIsInfoModalOpen(true)}
                      onOpenDetailModal={() => setIsDetailModalOpen(true)}
                      onOpenCotas={() => setCotasMode(true)}
                      cities={cities}
                      onSelectCity={(city) => {
                        // Busca: mostra a cidade e leva o mapa e o menu para a bacia dela
                        const cityBasin = basinOfCity(city.slug);
                        if (cityBasin) setBasin(cityBasin);
                        setSelectedCity(city);
                      }}
                    />
                  </EditableComponent>
                </LayoutBehaviorWrapper>

                {aguaHome && <RiverCardsCarousel cities={cities} basin={basin} selectedCity={selectedCity} onSelectCity={(city) => setSelectedCity(city)} testeNivel={escalaTopo ? { min: escalaTopo.normal, max: escalaTopo.topo, attention: escalaTopo.attention, alert: escalaTopo.alert, flood: escalaTopo.flood, real: Number(selectedCity.current_level), marcos: estadoRegua.marcos, valor: nivelDeTeste ?? Number(selectedCity.current_level), onChange: setNivelTeste, ativo: nivelTeste !== null || tempoSim !== null, chuva: chove, onTempo: setTempoSim, onReal: () => { setNivelTeste(null); setTempoSim(null); } } : undefined} />}

                <LayoutBehaviorWrapper pageKey="inicio" componentKey="level_chart">
                  <EditableComponent id="inicio_grafico_nivel" name="Gráfico Telemétrico de Nível" type="chart">
                    <LevelChart
                      selectedCity={selectedCity}
                      chartData={chartData}
                      timeframe={timeframe}
                      setTimeframe={setTimeframe}
                    />
                  </EditableComponent>
                </LayoutBehaviorWrapper>

                <LayoutBehaviorWrapper pageKey="inicio" componentKey="weather_forecast">
                  <EditableComponent id="inicio_previsao_tempo" name="Previsão do Tempo" type="widget">
                    <CityWeatherForecast selectedCity={selectedCity} cities={cities} />
                  </EditableComponent>
                </LayoutBehaviorWrapper>

                <LayoutBehaviorWrapper pageKey="inicio" componentKey="news" className="w-full">
                  <EditableComponent id="inicio_noticias" name="Seção de Notícias e Comunicados" type="table">
                    <NewsSection news={news} />
                  </EditableComponent>
                </LayoutBehaviorWrapper>
              </LayoutBehaviorWrapper>
              )}

              {/* RODAPÉ no fim da coluna central (no celular ele vai para o fim da página) */}
              <Footer className="hidden lg:block" fundoDoRio={aguaHome} />
            </div>

            {/* ESQUERDA: MAPA DA BACIA na Início; detalhes da enchente selecionada no Histórico (no celular fica por último) */}
            {aguaHome ? null : activeTab === 'historico' ? (
              <div className="hidden lg:flex lg:order-1 relative z-0 lg:h-full min-h-0 flex-col">
                <FloodDetailPanel city={selectedCity} events={floodEvents} selectedId={selectedFloodId} />
              </div>
            ) : cotasActive ? (
              <div className="order-3 lg:order-1 relative z-0 lg:h-full min-h-0 flex flex-col">
                <ManchaPanel city={selectedCity} source={manchaSource} onChangeSource={setManchaSource} cota={selectedCota} />
              </div>
            ) : (
            <LayoutBehaviorWrapper pageKey="inicio" componentKey="map" className="order-3 lg:order-1 relative z-0 isolate h-[440px] lg:h-full">
              <EditableComponent id="inicio_mapa_interativo" name="Mapa Hidrológico Regional" type="map" className="relative z-0 isolate w-full h-full">
                {glEnabled() ? (
                  <React.Suspense fallback={<div className="w-full h-full min-h-[420px] bg-[var(--map-bg)]" aria-busy="true" />}>
                  <BasinMapGL cities={cities} selectedCity={selectedCity} onSelectCity={(city) => setSelectedCity(city)} basin={basin} onChangeBasin={handleBasinChange} infoCard={<StationInfoCard city={selectedCity} />} selectedDamName={selectedDamName} onSelectDamName={setSelectedDamName} />
                  </React.Suspense>
                ) : (
                <BasinMap
                  cities={cities}
                  selectedCity={selectedCity}
                  onSelectCity={(city) => setSelectedCity(city)}
                  basin={basin}
                  onChangeBasin={handleBasinChange}
                  infoCard={<StationInfoCard city={selectedCity} />}
                  selectedDamName={selectedDamName}
                  onSelectDamName={setSelectedDamName}
                />
                )}
              </EditableComponent>
            </LayoutBehaviorWrapper>
            )}

          </div>
        ) : activeTab === 'centro-analises' && !centroLiberado ? (
          <CentroForaDoAr cities={cities} damFlows={damFlows} />
        ) : activeTab === 'centro-analises' && CENTRO_ANALISES_ENABLED ? (
          <CentroAnalises
            theme={theme}
            cities={cities}
            selectedCity={selectedCity}
            onSelectCity={(city) => setSelectedCity(city)}
            basin={basin}
            onChangeBasin={handleBasinChange}
            damFlows={damFlows}
            selectedDamName={selectedDamName}
            onSelectDam={setSelectedDamName}
            headwaterRain={headwaterRain}
            lastUpdatedText={lastUpdatedText}
          />
        ) : activeTab === 'nivel' || activeTab === 'centro-analises' ? (
          <CentroAnalisesView
            theme={theme}
            cities={cities}
            selectedCity={selectedCity}
            onSelectCity={(city) => setSelectedCity(city)}
          />
        ) : activeTab === 'receber-alertas' ? (
          <EditableComponent id="risk_alert_signup_module" name="Módulo Cadastro de Alertas de Risco" type="module">
            <RiskAlertSignup cities={cities} />
          </EditableComponent>
        ) : activeTab === 'cameras' ? (
          <EditableComponent id="live_cameras_module" name="Módulo Câmeras ao Vivo em Tempo Real" type="module">
            <LiveCamerasView
              selectedCity={selectedCity}
              cities={cities}
              onSelectCity={(city) => setSelectedCity(city)}
            />
          </EditableComponent>
        ) : activeTab === 'alertas' && centroLiberado ? (
          <AdminAlertasPage cities={cities} />
        ) : activeTab === 'alertas' || activeTab === 'receber-alertas' ? (
          <EditableComponent id="risk_alert_signup_module_2" name="Módulo Cadastro de Alertas" type="module">
            <RiskAlertSignup cities={cities} />
          </EditableComponent>
        ) : (
          <EditableComponent id="news_full_module" name="Módulo Notícias em Página Inteira" type="module">
            <NewsSection news={news} isFullPage={true} />
          </EditableComponent>
        )}

      </main>

      {/* FOOTER (na página Início, no desktop, ele fica dentro da coluna central) */}
      <Footer className={isHomeLayout || centroNovo || (activeTab === 'centro-analises' && !centroLiberado) ? 'lg:hidden' : ''} />
      {/* Celular: espaço para a barra fixa de ícones das abas Sobre e Contato não cobrir o fim da página */}
      {(activeTab === 'sobre' || activeTab === 'contato' || activeTab === 'inicio' || activeTab === 'historico') && <div aria-hidden className="lg:hidden h-[92px] bg-[var(--hm-b)]" />}
      {/* Celular e tablet: menu inferior da Início e do Histórico (Início, Estações, Dados, Contato) */}
      {(activeTab === 'inicio' || activeTab === 'historico') && <HomeBottomNav activeTab={activeTab} onNavigate={handleTabChange} />}

      {/* BARRA DE ROLAGEM fina e branca na borda direita (telas largas) */}
      <SiteScrollbar />

      {/* DETALHES DA ENCHENTE (celular): pop-up com botão de fechar fixo embaixo */}
      {activeTab === 'historico' && (
        <FloodDetailModal open={floodModalOpen} onClose={closeFloodModal}>
          <FloodDetailPanel city={selectedCity} events={floodEvents} selectedId={selectedFloodId} />
        </FloodDetailModal>
      )}

      {/* ADMINISTRATIVE DASHBOARD MODAL */}
      {isAdminOpen && (
        <React.Suspense fallback={null}>
          <AdminDashboard
            isOpen={isAdminOpen}
            onClose={closeAdmin}
            cities={cities}
            onRefreshData={loadData}
          />
        </React.Suspense>
      )}

      {/* AVISO DE SITE EM DESENVOLVIMENTO */}

      {/* LIVE CAMERA STREAM MODAL */}
      {isCameraModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#0F172A] border border-slate-700 rounded-3xl max-w-5xl w-full p-6 shadow-2xl relative animate-fade-in my-8 max-h-[92vh] overflow-y-auto">
            <button
              onClick={() => setIsCameraModalOpen(false)}
              className="absolute top-4 right-4 p-2.5 text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-full z-20 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <LiveCamerasView
              selectedCity={selectedCity}
              cities={cities}
              onSelectCity={(city) => setSelectedCity(city)}
            />
          </div>
        </div>
      )}

      {/* INFO MODAL ("ENTENDA OS NÍVEIS") */}
      {isInfoModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="dark:bg-[#0F172A] bg-white dark:border-slate-700 border-slate-200 rounded-3xl max-w-lg w-full p-6 shadow-2xl relative animate-fade-in">
            <button
              onClick={() => setIsInfoModalOpen(false)}
              className="absolute top-4 right-4 p-2 dark:text-slate-400 text-slate-600 dark:hover:text-white hover:text-slate-900 dark:bg-slate-800 bg-slate-100 rounded-full cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <h3 className="text-base font-bold dark:text-white text-slate-900 mb-3">
              Cotas Hidrológicas de Referência (Rio Taquari)
            </h3>

            <div className="space-y-3 text-xs dark:text-slate-300 text-slate-700">
              <div className="p-3 rounded-xl bg-emerald-950/60 dark:border-emerald-800 border-emerald-300 border">
                <span className="font-bold text-emerald-600 dark:text-emerald-400">🟢 Normal (até 3,00 m):</span>
                <p className="mt-1 dark:text-slate-300 text-slate-700">Calha do rio operando em estado de vazão regular, sem risco às populações ribeirinhas.</p>
              </div>

              <div className="p-3 rounded-xl bg-amber-950/60 dark:border-amber-800 border-amber-300 border">
                <span className="font-bold text-amber-600 dark:text-amber-300">🟡 Atenção (3,00 m – 6,00 m):</span>
                <p className="mt-1 dark:text-slate-300 text-slate-700">Início do estado de vigilância. As equipes municipais monitoram a taxa de elevação por hora.</p>
              </div>

              <div className="p-3 rounded-xl bg-orange-950/60 dark:border-orange-800 border-orange-300 border">
                <span className="font-bold text-orange-600 dark:text-orange-400">🟠 Alerta (6,00 m – 8,50 m):</span>
                <p className="mt-1 dark:text-slate-300 text-slate-700">Risco iminente de extravasamento em cotas baixas. Moradores devem preparar remoção.</p>
              </div>

              <div className="p-3 rounded-xl bg-red-950/60 dark:border-red-800 border-red-300 border">
                <span className="font-bold text-red-600 dark:text-red-400">🔴 Inundação (acima de 8,50 m):</span>
                <p className="mt-1 dark:text-slate-300 text-slate-700">Atingimento de áreas urbanas habitadas. Ativação total do plano de emergência da Defesa Civil.</p>
              </div>
            </div>

            <button
              onClick={() => setIsInfoModalOpen(false)}
              className="w-full mt-5 dark:bg-slate-800 bg-slate-100 dark:hover:bg-slate-700 hover:bg-slate-200 dark:text-white text-slate-900 text-xs font-bold py-2.5 rounded-xl transition-colors cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {/* RIVER LEVEL DETAILED ANALYTICS MODAL */}
      <RiverLevelDetailModal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        selectedCity={selectedCity}
        chartData={chartData}
        timeframe={timeframe}
        setTimeframe={setTimeframe}
        onNavigateToMap={() => {
          const mapEl = document.getElementById('mapa-estacoes');
          if (mapEl) {
            mapEl.scrollIntoView({ behavior: 'smooth' });
          } else {
            setActiveTab('mapa');
          }
        }}
      />

      {/* PAINEL DE SITUAÇÃO DETALHADO MODAL */}
      <SituationDetailModal
        isOpen={isSituationModalOpen}
        onClose={() => setIsSituationModalOpen(false)}
        cities={cities}
        initialCity={situationModalCity || selectedCity}
        onSelectCityForChart={(city) => {
          setSelectedCity(city);
          setActiveTab('inicio');
        }}
      />

      {/* FLOATING ASSISTANT CHAT WIDGET - APENAS NA ABA CENTRO DE ANÁLISES. Escondido por enquanto: para voltar, troque SHOW_AI_CHAT para true. */}
      {SHOW_AI_CHAT && (activeTab === 'centro-analises' || activeTab === 'nivel') && (
        <AssistantChatWidget currentCityName={selectedCity?.name} />
      )}

      {/* UNIVERSAL VISUAL EDITOR FLOATING CONTROLS & CONFIG MODAL */}
      <AdminEditorBar />
      <ComponentConfigModal />

    </div>
  );
}
