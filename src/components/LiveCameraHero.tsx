import React, { useState, useEffect } from 'react';
import { City } from '../types';
import { getBrasiliaDateString, getBrasiliaTimeString } from '../lib/dateUtils';
import { fetchCityHistory } from '../lib/supabase';
import { getCityThresholds, hasCotas, getCotaNormal } from '../data/cityThresholds';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, Clock, Layers, Minus } from 'lucide-react';
import { hasFloodMaps } from '../data/floodMaps';
import { fetchRiverFlow, riverFlowFmt, RiverFlowReading } from '../data/riverFlowData';
import { checkInfo } from '../lib/checkTime';
import { useRefreshTick } from '../lib/refreshBus';
import { UpstreamRiseCard } from './UpstreamRiseCard';
import { CotaRuler } from './CotaRuler';
import { UPSTREAM_STATIONS } from '../data/upstreamStations';
import { useHourChanges } from '../lib/useHourChanges';
import { fetchHourlyReadings, hourlyRows, hourlyTable, lastMeasuredChange, LastChange, typicalGapMs, noRecentThresholdMs } from '../lib/hourlyLevels';
import { CitySearchHeader } from './CitySearchHeader';
import { CityWeatherForecast } from './CityWeatherForecast';
import { ProjecaoNivelCard } from './ProjecaoNivelCard';
import {
  STATUS_COLORS,
  STATUS_INK,
  STATUS_LABELS,
  SURFACE_A,
  LINE,
  MUTED,
  SECTION_PAD,
  formatLevel,
  isRealHistory,
  isValidNumber
} from './homeTheme';

// Cidades que têm as barragens do rio das Antas (CERAN) acima delas: Lajeado e as de baixo
export const DAMS_ABOVE = ['lajeado', 'estrela', 'cruzeirodosul', 'bomretirodosul', 'portomariante', 'taquari'];

// Foto de fundo do nível (somente Lajeado; uma foto para cada situação do rio): aproxima devagar (zoom) e vai e volta; parada com "reduzir movimento".
// Foto de fundo do hero de Lajeado por situação do rio
const LAJEADO_HERO_PHOTOS: Record<string, string> = {
  normal: '/images/hero-lajeado-normal-atencao.jpg?v=20261108c',
  atencao: '/images/hero-lajeado-normal-atencao.jpg?v=20261108c',
  alerta: '/images/hero-lajeado-alerta.jpg',
  inundacao: '/images/hero-lajeado-inundacao.jpg'
};

import { STATION_PHOTOS } from '../data/stationPhotos';
import { PhotoCredit } from './PhotoCredit';

const HeroPhoto: React.FC<{ src: string }> = ({ src }) => (
  <div className="hero-bg absolute inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden>
    <img src={src} alt="" className="hero-photo-zoom absolute inset-0 w-full h-full object-cover" />
    {/* Camada escura sobre toda a foto */}
    <div className="absolute inset-0 bg-[rgb(var(--hero-ov2)/var(--hero-flat))]" />
    {/* Degradê: bem escuro onde aparece o nível (esquerda), mais leve à direita, formando o fundo do card */}
    <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgb(var(--hero-ov)/var(--hero-g0)) 0%, rgb(var(--hero-ov)/var(--hero-g1)) 34%, rgb(var(--hero-ov)/var(--hero-g2)) 70%, rgb(var(--hero-ov)/var(--hero-g3)) 100%)' }} />
    {/* Topo em degradê da cor do cabeçalho: a foto surge de forma suave, sem uma linha marcando a divisão */}
    <div className="absolute inset-x-0 top-0 h-24" style={{ background: 'linear-gradient(180deg, rgb(var(--hero-top)) 0%, rgb(var(--hero-top)/0.7) 35%, rgb(var(--hero-top)/0) 100%)' }} />
    {/* Base escurecida para emendar com o bloco de cotas */}
    <div className="absolute inset-x-0 bottom-0 h-24" style={{ background: 'linear-gradient(180deg, rgb(var(--hero-bot)/0) 0%, rgb(var(--hero-bot)/0.45) 45%, rgb(var(--hero-bot)/0.85) 80%, rgb(var(--hero-bot)/1) 100%)' }} />
  </div>
);

interface LiveCameraHeroProps {
  selectedCity: City;
  onOpenCameraModal: () => void;
  onOpenInfoModal: () => void;
  onOpenDetailModal?: () => void;
  // Busca de cidades no cabeçalho
  cities?: City[];
  onSelectCity?: (city: City) => void;
  // Abre o menu de cotas com o mapa da mancha (só aparece nas cidades que têm dados)
  onOpenCotas?: () => void;
  // Quando o nível mostrado é uma simulação (controle do nível), avisa na tela para ninguém tomar por dado real
  simulacao?: { onVoltar?: () => void } | null;
  // Nível real da estação: as buscas de leituras usam este, mesmo quando o número mostrado é simulado (não refaz a busca a cada arrasto)
  nivelReal?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

interface LatestReading {
  level: number;
  recorded_at: string;
}

// Leitura gravada em river_levels que corresponde ao nível exibido, pelo endpoint de histórico
// que o worker já expõe. O painel e o histórico podem chegar em momentos diferentes (uma leitura
// nova pode já estar no histórico), então procura a leitura mais recente com o MESMO nível na tela.
// Sem o endpoint ou sem correspondência, retorna null e a tela mostra "--".
async function fetchReadingForLevel(cityId: string, currentLevel?: number): Promise<LatestReading | null> {
  if (!isValidNumber(currentLevel)) return null;
  try {
    // "v" muda a cada nova leitura para o navegador não reaproveitar uma resposta antiga do cache HTTP
    const res = await fetch(`/api/history?cityId=${encodeURIComponent(cityId)}&timeframe=6h&v=${encodeURIComponent(String(currentLevel))}`);
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows)) return null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const level = Number(rows[i]?.level);
      const recordedAt = rows[i]?.recorded_at;
      if (isValidNumber(level) && typeof recordedAt === 'string' && Math.abs(level - currentLevel) < 0.0005) {
        return { level, recorded_at: recordedAt };
      }
    }
    return null;
  } catch {
    return null;
  }
}

// Cabeçalho da cidade, nível atual (hero) e cotas de referência da página Início.
// A câmera ao vivo segue desativada (onOpenCameraModal é mantido na interface).
export const LiveCameraHero: React.FC<LiveCameraHeroProps> = ({ selectedCity, cities = [], onSelectCity, onOpenCotas, simulacao, nivelReal }) => {
  const nivelBase = nivelReal ?? selectedCity.current_level;
  // Teste de design (?agua=1, computador): quanto "Nível do rio" e o número dos metros andam para a esquerda,
  // até ficarem alinhados com a lupa da busca. Fica numa variável CSS (px na tela) lida em index.css.
  useEffect(() => {
    const sec = document.querySelector<HTMLElement>('section[data-hero-nivel]');
    const col = sec?.closest<HTMLElement>('[data-main-scroll]');
    if (!sec || !col) return;
    const medir = () => {
      if (window.innerWidth < 1280 || !col.classList.contains('agua-on')) { col.style.setProperty('--nivel-dx', '0px'); return; }
      const z = Number(col.style.getPropertyValue('--agua-zoom')) || 1;
      const naturalEsq = sec.getBoundingClientRect().left + (parseFloat(getComputedStyle(sec).paddingLeft) || 0) * z;
      const alvo = col.getBoundingClientRect().left + 130 * z; // mesmo x da lupa (padding-left do cabeçalho)
      col.style.setProperty('--nivel-dx', `${Math.round(alvo - naturalEsq)}px`);
    };
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(col);
    obs.observe(sec);
    window.addEventListener('resize', medir);
    return () => { obs.disconnect(); window.removeEventListener('resize', medir); };
  }, [selectedCity.slug]);

  // Máxima no dia: maior leitura real das últimas 24 h (histórico do banco, uma leitura por hora)
  const [maxToday, setMaxToday] = useState<number | null>(null);
  // Forqueta: máxima do mês corrente (histórico do banco), mostrada no card de cotas no lugar das cotas oficiais que a estação não tem
  const [maxMes, setMaxMes] = useState<number | null>(null);
  // Última medição gravada em river_levels (hora real da leitura exibida)
  const [latestReading, setLatestReading] = useState<LatestReading | null>(null);
  // Variação real da última hora (m) e de qual hora ela é; newest = medição mais nova da régua (ms)
  const [hourInfo, setHourInfo] = useState<{
    delta: number | null;
    deltaMark: number | null;
    isLatestRow: boolean;
    newest: number | null;
    last: LastChange | null; // variação entre as duas últimas medições, para régua sem duas leituras com 1 h entre elas
    typicalGap: number | null; // intervalo normal entre leituras da régua (ms)
  }>({
    delta: null,
    deltaMark: null,
    isLatestRow: true,
    newest: null,
    last: null,
    typicalGap: null
  });
  // Vazão real do rio (ANA), quando a cidade tem código de estação cadastrado (hoje só Lajeado)
  const [riverFlow, setRiverFlow] = useState<RiverFlowReading[]>([]);
  const refreshTick = useRefreshTick();

  // A vazão é buscada de novo quando chega medição nova da cidade (antes só era buscada ao abrir a página e nunca se atualizava).
  // O fetchRiverFlow guarda a resposta por 60 s, então não há consulta a mais por causa disso.
  useEffect(() => {
    let isMounted = true;
    fetchRiverFlow().then((data) => {
      // lista vazia = a busca falhou ou ainda não há dado: mantém a última vazão válida na tela (com o horário real dela)
      if (isMounted && data.length > 0) setRiverFlow(data);
    });
    return () => {
      isMounted = false;
    };
  }, [selectedCity.id, selectedCity.updated_at, refreshTick]);

  useEffect(() => {
    let isMounted = true;
    setMaxToday(null);
    fetchCityHistory(selectedCity.id, '24h')
      .then((points) => {
        if (!isMounted) return;
        if (!isRealHistory(points)) {
          setMaxToday(null);
          return;
        }
        const cutoff = Date.now() - DAY_MS;
        const levels = (points || [])
          .filter((p: any) => {
            const t = new Date(p?.timestamp).getTime();
            return !isNaN(t) && t >= cutoff;
          })
          .map((p: any) => Number(p?.level))
          .filter(isValidNumber);
        setMaxToday(levels.length > 0 ? Math.max(...levels) : null);
      })
      .catch(() => {
        if (isMounted) setMaxToday(null);
      });
    return () => {
      isMounted = false;
    };
  }, [selectedCity.id, nivelBase, selectedCity.updated_at]);

  useEffect(() => {
    let isMounted = true;
    setMaxMes(null);
    if (selectedCity.slug !== 'forqueta') return;
    // Leituras brutas do servidor (as do gráfico de 30 dias vêm em médias e escondem o pico)
    fetch(`/api/history/series?cityId=${encodeURIComponent(selectedCity.id)}&timeframe=30d&v=${encodeURIComponent(String(selectedCity.updated_at ?? ''))}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        if (!isMounted || !Array.isArray(rows)) return;
        const agora = new Date();
        const nivelAgora = Number(selectedCity.current_level);
        const levels = rows
          .filter((p: any) => { const d = new Date(p?.recorded_at); return !isNaN(d.getTime()) && d.getFullYear() === agora.getFullYear() && d.getMonth() === agora.getMonth(); })
          .map((p: any) => Number(p?.level))
          .filter(isValidNumber);
        if (isValidNumber(nivelAgora)) levels.push(nivelAgora);
        setMaxMes(levels.length > 0 ? Math.max(...levels) : null);
      })
      .catch(() => { if (isMounted) setMaxMes(null); });
    return () => { isMounted = false; };
  }, [selectedCity.id, selectedCity.slug, selectedCity.updated_at]);

  // Variação da última hora: calculada com as mesmas leituras e a mesma regra da tabela "Nível ao longo do dia" (src/lib/hourlyLevels.ts)
  useEffect(() => {
    let isMounted = true;
    setHourInfo({ delta: null, deltaMark: null, isLatestRow: true, newest: null, last: null, typicalGap: null });
    fetchHourlyReadings(selectedCity.id, `${selectedCity.updated_at ?? ''}|${nivelBase}`).then((readings) => {
      if (!isMounted) return;
      if (!readings || readings.length === 0) return;
      const table = hourlyTable(hourlyRows(readings));
      // A variação mostrada é a da primeira linha da tabela que tem variação real (a primeira, quando a régua está em dia)
      const withDelta = table.find((r) => r.delta !== null);
      const newest = readings.reduce((m, r) => Math.max(m, new Date(r.recorded_at).getTime()), 0);
      setHourInfo({
        delta: withDelta ? withDelta.delta : null,
        deltaMark: withDelta ? withDelta.mark : null,
        // "Em dia" = a variação é a da hora cheia atual. Com a leitura de fechamento ainda por chegar a tabela começa na hora anterior: aí mostra "medição das HHh"
        isLatestRow: !!withDelta && withDelta === table[0] && withDelta.mark >= Math.floor(Date.now() / 3600000) * 3600000,
        newest: newest > 0 ? newest : null,
        last: lastMeasuredChange(readings),
        typicalGap: typicalGapMs(readings)
      });
    });
    return () => {
      isMounted = false;
    };
  }, [selectedCity.id, nivelBase, selectedCity.updated_at]);

  useEffect(() => {
    let isMounted = true;
    setLatestReading(null);
    fetchReadingForLevel(selectedCity.id, nivelBase).then((reading) => {
      if (isMounted) setLatestReading(reading);
    });
    return () => {
      isMounted = false;
    };
  }, [selectedCity.id, nivelBase, selectedCity.updated_at]);

  // Rios acima da cidade: o card troca de estação mostrando a variação da última hora de cada uma
  const upstreamStations = (UPSTREAM_STATIONS[selectedCity.slug] || []).map((slug) => (cities || []).find((c) => c.slug === slug)).filter((c): c is City => !!c);
  const upstreamChanges = useHourChanges(upstreamStations);
  const thresholds = getCityThresholds(selectedCity);
  const status = selectedCity.status_level;
  const semCotas = !hasCotas(selectedCity); // régua sem cotas conhecidas: só nível, sem situação de alerta

  const riverName = selectedCity.river || '--';

  // Tendência: variação REAL da última hora = a mesma da primeira linha da tabela "Nível ao longo do dia" (diferença entre duas leituras
  // medidas com 1 hora entre elas). Nunca usa a taxa calculada pelo coletor nem estimativa: sem leitura da hora anterior, mostra "--".
  // Régua sem medição há 3 h ou mais: mostra a última variação medida COM o horário dela e o aviso "Desatualizado" (nunca esconde nem estima).
  // 3 h porque estações da ANA que medem de hora em hora chegam com 1 a 2,5 h de atraso normalmente.
  const STALE_MEASURE_MS = 3 * 60 * 60 * 1000;
  // Sem variação de 1 hora (régua que mede de 3 em 3 h, 2 vezes ao dia ou parou): mostra a variação entre as duas últimas medições válidas,
  // dizendo o intervalo real que ela cobre. Só aparece "--" se a régua tem uma única leitura.
  const measureAgeMs = hourInfo.newest !== null ? Date.now() - hourInfo.newest : null;
  // Sem leitura na última hora (medição parada): NÃO mostra variação alguma ("--") e avisa embaixo. Um "+0,12 m/h" ao lado de uma medição das 14h
  // faria quem lê o site entender que o rio subiu 12 cm na última hora.
  const noRecent = measureAgeMs !== null && measureAgeMs >= noRecentThresholdMs(hourInfo.typicalGap);
  const hasHourly = !noRecent && hourInfo.delta !== null;
  const spanChange = !noRecent && !hasHourly ? hourInfo.last : null;
  const rate = hasHourly ? hourInfo.delta : spanChange ? spanChange.delta : null;
  const measureStale = measureAgeMs !== null && measureAgeMs >= STALE_MEASURE_MS;
  const showUntil = !noRecent && hourInfo.deltaMark !== null && (measureStale || !hourInfo.isLatestRow);
  const fmtWhen = (ms: number) => {
    const d = new Date(ms);
    const time = d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
    const sameDay = d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) === new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    return sameDay ? time : `${d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })} ${time}`;
  };
  // "às 14h" (hoje) ou "em 20/11 às 14h" (outro dia)
  const lastReadingLabel = (ms: number) => {
    const m = /^(\d{2}\/\d{2}) (.+)$/.exec(fmtWhen(ms));
    const time = (m ? m[2] : fmtWhen(ms)).replace(/:00$/, 'h').replace(':', 'h');
    return m ? `em ${m[1]} às ${time}` : `às ${time}`;
  };
  const ageLabel = (ms: number) => {
    const h = Math.floor(ms / 3_600_000);
    return h >= 48 ? `há ${Math.floor(h / 24)} dias` : `há ${h} h`;
  };
  const isUp = rate !== null && rate > 0.005;
  const isDown = rate !== null && rate < -0.005;
  const trendArrow = isUp ? <ArrowUpRight className="h-[1em] w-[1em]" strokeWidth={3} /> : isDown ? <ArrowDownRight className="h-[1em] w-[1em]" strokeWidth={3} /> : <Minus className="h-[1em] w-[1em]" strokeWidth={3} />;
  const trendColor = isUp ? 'var(--hero-up)' : isDown ? 'var(--hero-down)' : 'var(--hm-text)';
  // Frase de apoio dentro do card da situação
  const statusNote = semCotas
    ? 'Régua sem cotas de referência'
    : status === 'normal'
      ? 'Abaixo da cota de atenção'
      : status === 'atencao'
        ? 'Acima da cota de atenção'
        : status === 'alerta'
          ? 'Acima da cota de alerta'
          : status === 'inundacao'
            ? 'Acima da cota de inundação'
            : '';
  // Número em cima e a unidade (M/H) embaixo, centralizados
  const rateNum = rate !== null ? `${isUp ? '+' : ''}${formatLevel(rate)}` : '--';
  const rateUnit = rate !== null && !hasHourly ? 'm' : 'm/h';
  const gapLabel = (ms: number) => {
    const min = Math.round(ms / 60_000);
    if (min < 90) return `${min} min`;
    const h = Math.round(ms / 3_600_000);
    return h >= 48 ? `${Math.round(h / 24)} dias` : `${h} h`;
  };

  // Hora da leitura exibida: recorded_at da linha de river_levels com o mesmo nível na tela
  // (cities.updated_at é a hora da execução do worker, não a da leitura)
  const reading = latestReading;
  // Hora REAL da última medição da cidade (vem na telemetria). Antes vinha só de uma busca que procurava a leitura com o MESMO nível na
  // tela e só era refeita quando o nível mudava: com o rio parado no mesmo valor, o horário ficava velho até recarregar a página.
  // Horário principal = última CONSULTA bem-sucedida (checked_at); o horário real da medição só aparece quando a consulta está desatualizada
  const checkIso = selectedCity.checked_at && !isNaN(new Date(selectedCity.checked_at).getTime()) ? selectedCity.checked_at : null;
  const checkState = checkInfo(selectedCity);
  // Formato: "23/09/2026 • Última atualização às 06h40" (a fonte fica no rodapé)
  const readingLabel = checkIso && !checkState.stale
    ? `${getBrasiliaDateString(checkIso)} • Atualizado às ${getBrasiliaTimeString(checkIso).replace(':', 'h')}`
    : checkState.label;

  // Cota normal: a medida nos dias secos (COTA_NORMAL_MEDIDA) quando existe; senão a cota normal cadastrada da estação.
  // Assim todas as estações com cotas mostram as quatro: normal, atenção, alerta e inundação.
  const cotaNormal = getCotaNormal(selectedCity) ?? (isValidNumber(thresholds.normal) ? thresholds.normal : null);
  const quotas = [
    ...(cotaNormal !== null ? [{ label: 'Cota normal', value: cotaNormal as number | null, prefix: '', color: STATUS_COLORS.normal }] : []),
    ...(selectedCity.slug === 'forqueta'
      ? [{ label: 'Máxima no mês', value: maxMes as number | null, prefix: '', color: STATUS_COLORS.atencao }] // Forqueta não tem cotas oficiais: normal e a máxima do mês
      : [
        { label: 'Cota de Atenção', value: thresholds.attention as number | null, prefix: '', color: STATUS_COLORS.atencao },
        { label: 'Cota de Alerta', value: thresholds.alert as number | null, prefix: '', color: STATUS_COLORS.alerta },
        { label: 'Cota de Inundação', value: thresholds.flood as number | null, prefix: '', color: STATUS_COLORS.inundacao }
      ])
  ];

  const stationPhoto = STATION_PHOTOS[selectedCity.slug];

  return (
    <div data-hero-raiz className="flex flex-col">
      {/* a) CABEÇALHO DA CIDADE */}
      <CitySearchHeader selectedCity={selectedCity} cities={cities} onSelectCity={onSelectCity} right={<CityWeatherForecast compact selectedCity={selectedCity} cities={cities} />} />

      {/* Composição centralizada (teste ?agua=1, computador): Situação à esquerda, nível no centro com os arcos, Variação à direita e as cotas embaixo.
          Fora do teste fica escondida. Os blocos originais continuam no lugar (escondidos) só para a altura da página não mudar. */}
      <div data-painel-corpo className="!absolute left-0 right-0 top-0 z-[3] flex-col items-center pt-[182px] pointer-events-none">
        <div className="flex w-[min(1200px,calc(100%-160px))] items-start justify-center gap-5">
          <div className="pv mt-[60px] flex max-w-[250px] flex-1 basis-0 items-center gap-3 rounded-2xl px-4 py-3">
            {status && !semCotas ? (
              status === 'normal'
                ? <CheckCircle2 className="h-11 w-11 shrink-0" style={{ color: STATUS_COLORS[status] }} strokeWidth={2.3} aria-hidden="true" />
                : <AlertTriangle className="h-11 w-11 shrink-0" style={{ color: STATUS_COLORS[status] }} strokeWidth={2.3} aria-hidden="true" />
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col items-center gap-0.5 text-center -translate-x-3">
              <span className="text-[12px] font-extrabold uppercase tracking-[0.08em]">Situação</span>
              <span
                className="rounded-full px-3.5 py-0.5 text-[15px] font-extrabold uppercase tracking-[0.03em]"
                style={status && !semCotas ? { backgroundColor: STATUS_COLORS[status], color: STATUS_INK[status] } : { backgroundColor: 'var(--hm-line)', color: 'var(--hm-text)' }}
              >
                {semCotas ? 'Sem cotas' : status ? STATUS_LABELS[status] : '--'}
              </span>
              <span className="text-[13px] font-semibold leading-tight opacity-90">{statusNote}</span>
            </div>
          </div>

          <div className="flex w-[580px] shrink-0 flex-col items-center">
            <div className="relative">
              <span className="text-[14px] font-extrabold uppercase tracking-[0.08em]">Nível do <span className="notranslate" translate="no">{riverName}</span></span>
              {simulacao && (
                <span className="pointer-events-auto absolute left-full top-1/2 ml-3 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full py-[3px] pl-2.5 pr-1 text-[10.5px] font-black uppercase tracking-[0.1em]" style={{ background: '#FFB020', color: '#3A2500', boxShadow: '0 2px 8px rgb(0 0 0 / 0.25)' }} data-testid="etiqueta-simulacao">
                  Simulação
                  {simulacao.onVoltar
                    ? <button type="button" onClick={simulacao.onVoltar} className="cursor-pointer rounded-full bg-[#3A2500] px-2 py-[2px] text-[10px] font-extrabold normal-case tracking-normal text-[#FFE2A8] hover:bg-black">Voltar ao real</button>
                    : <span className="pr-1.5" />}
                </span>
              )}
            </div>
            {/* Os parênteses acompanham a situação do rio: verde (normal), amarelo (atenção), laranja (alerta) e vermelho piscando (inundação) */}
            <div className="relative mt-2 flex items-end px-[44px] py-[14px]">
              <svg className={`absolute inset-0 h-full w-full overflow-visible ${status === 'inundacao' && !semCotas ? 'arco-pisca' : ''}`} viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" aria-hidden="true"
                style={{ color: status && !semCotas ? STATUS_COLORS[status] : '#7CC3E6', filter: 'drop-shadow(0 0 5px currentColor)' }}>
                <path d="M9 3 Q-3 50 9 97" stroke="currentColor" strokeWidth="6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                <path d="M91 3 Q103 50 91 97" stroke="currentColor" strokeWidth="6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              </svg>
              <span className="relative block text-[190px] font-black leading-[0.8] tracking-[-0.06em]">{formatLevel(selectedCity.current_level)}</span>
              {/* A unidade fica fora dos parênteses, pequena, no canto de cima à direita */}
              <span className="absolute -right-1 top-1 text-[22px] font-extrabold leading-none" aria-label="metros">m</span>
            </div>
            <div className="mt-3 inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-[13px] font-semibold" style={{ background: 'rgb(8 36 74 / 0.66)', color: '#FFFFFF', textShadow: 'none' }}>
              <Clock className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
              {readingLabel}
            </div>
          </div>

          <div className="pv mt-[60px] flex max-w-[250px] flex-1 basis-0 items-center gap-3 rounded-2xl px-4 py-3">
            <span className="inline-flex shrink-0 items-center text-[44px]" style={{ color: isUp ? '#F2A65A' : isDown ? '#7DCB9A' : '#A9BBD3' }} aria-hidden="true">{trendArrow}</span>
            <div className="flex min-w-0 flex-col items-start gap-0.5 translate-x-3">
              <span className="text-[12px] font-extrabold uppercase tracking-[0.08em]">Variação</span>
              <span className="flex items-end gap-1.5 leading-none">
                <span className="text-[30px] font-extrabold tracking-[0.01em]">{rateNum}</span>
                <span className="pb-[3px] text-[14px] font-extrabold">{rateUnit}</span>
              </span>
              <span className="text-[13px] font-semibold leading-tight opacity-90">
                {noRecent && hourInfo.newest !== null
                  ? 'sem leitura na última hora'
                  : showUntil && hasHourly && hourInfo.deltaMark !== null
                    ? `medição das ${fmtWhen(hourInfo.deltaMark).replace(/:00$/, 'h').replace(':', 'h')}`
                    : spanChange
                      ? `em ${gapLabel(spanChange.gapMs)} · até ${fmtWhen(spanChange.toMs)}`
                      : rate !== null
                        ? (isUp ? 'Rio subindo' : isDown ? 'Rio descendo' : 'Rio estável')
                        : ''}
              </span>
            </div>
          </div>
        </div>

        <div className="pv mt-11 w-[min(640px,calc(100%-260px))] rounded-xl px-5 py-2.5">
          {!semCotas && Number.isFinite(Number(selectedCity.current_level)) && (
            <CotaRuler compacto title={<span className="text-[11px] font-extrabold uppercase tracking-[0.06em]">Cotas de referência</span>} level={Number(selectedCity.current_level)} attention={thresholds.attention} alert={thresholds.alert} flood={thresholds.flood} />
          )}
          <div className="mt-2 grid gap-2" style={{ gridTemplateColumns: `repeat(${quotas.length}, minmax(0, 1fr))` }}>
            {quotas.map((q) => (
              <div key={q.label} className="flex min-w-0 flex-col border-l-[3px] pl-2" style={{ borderLeftColor: q.color }}>
                <span className="overflow-hidden text-ellipsis whitespace-nowrap text-[10.5px] font-semibold">{q.label}</span>
                <span className="whitespace-nowrap text-[15px] font-extrabold tracking-[-0.02em]">{isValidNumber(q.value) ? `${q.prefix}${formatLevel(q.value)} m` : '--'}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* b) NÍVEL ATUAL (HERO) */}
      <section data-hero-nivel className={`relative overflow-hidden -mb-px [&>*:not(.hero-bg)]:relative [&>*:not(.hero-bg)]:z-[1] ${SURFACE_A} ${SECTION_PAD} pt-3 sm:pt-3.5 pb-6 [@media(min-width:640px)_and_(min-height:821px)]:pb-6 [@media(max-height:820px)]:pt-3 [@media(max-height:820px)]:pb-5 flex flex-col gap-[30px] [@media(max-height:820px)]:gap-5`}>
        {selectedCity.slug === 'lajeado' && <HeroPhoto src={LAJEADO_HERO_PHOTOS[status ?? 'normal'] ?? LAJEADO_HERO_PHOTOS.normal} />}
        {stationPhoto && <HeroPhoto src={stationPhoto.src} />}
        {stationPhoto && <PhotoCredit photo={stationPhoto} />}

        {/* Canto superior direito: o nível projetado de Lajeado (só com o rio acima de 13,6 m) e, logo abaixo, o botão Cotas */}
        <div className="!absolute right-5 top-0 z-[2] flex flex-col items-end gap-2 sm:right-9 sm:top-0">
          <div className="hidden md:block">
            <ProjecaoNivelCard selectedCity={selectedCity} cities={cities} />
          </div>
          {onOpenCotas && hasFloodMaps(selectedCity.slug) && (
            <button
              type="button"
              onClick={onOpenCotas}
              aria-label="Abrir cotas e mapa da mancha de inundação"
              className="inline-flex items-center gap-2 rounded-lg border border-white/35 bg-white/10 backdrop-blur-sm px-3.5 py-2 text-xs font-extrabold uppercase tracking-[0.06em] text-white cursor-pointer hover:bg-white/20 transition-colors"
            >
              <Layers className="w-4 h-4" strokeWidth={2} />
              Cotas
            </button>
          )}
        </div>

        <div data-titulo-nivel className="text-lg font-light text-[var(--hm-soft)] max-sm:mt-5">
          Nível do <strong className="font-extrabold text-[var(--hm-text)] notranslate" translate="no">{riverName}</strong>
        </div>

        <div data-numero className="flex items-start leading-[0.8]">
          <span className="text-[clamp(56px,min(22cqw,20vh),200px)] font-black tracking-[-0.06em]">
            {formatLevel(selectedCity.current_level)}
          </span>
          <span className="text-[clamp(24px,min(7.3cqw,6.6vh),68px)] font-extrabold ml-2.5 mt-1.5">m</span>
        </div>

        {/* Faixa única: situação (esquerda) | variação da última hora (centro, menor) | rios das cabeceiras (direita, do tamanho da situação), tudo colado */}
        {/* Celular: situação + variação em cima e o card das cabeceiras embaixo (cada um com a sua sombra). Tela maior: tudo na mesma faixa (o bloco de cima vira "contents") */}
        <div className={`flex w-full flex-col gap-2 sm:flex-row sm:gap-0 sm:rounded-[4px] sm:shadow-[0_3px_10px_rgba(15,23,42,0.3)] ${upstreamStations.length > 0 ? 'max-w-[640px] [@media(max-height:820px)_and_(min-width:640px)]:max-w-[540px]' : 'max-w-[440px]'}`}>
        <div className={`flex w-full rounded-[4px] shadow-[0_3px_10px_rgba(15,23,42,0.3)] sm:contents`}>
          <div
            className={`flex-1 basis-0 min-w-[110px] flex flex-col items-center justify-center text-center gap-0.5 px-3.5 py-3 [@media(max-height:820px)]:py-2.5 rounded-l-[4px] ${status === 'inundacao' && !semCotas ? 'flood-badge-blink' : ''}`}
            style={
              status && !semCotas
                ? { backgroundColor: STATUS_COLORS[status], color: STATUS_INK[status] }
                : { backgroundColor: 'var(--hm-line)', color: 'var(--hm-text)' }
            }
          >
            <span className="text-[9px] font-extrabold uppercase tracking-[0.06em] leading-tight opacity-70">Situação</span>
            <span className="text-sm font-extrabold uppercase tracking-[0.03em]">{semCotas ? 'Sem cotas' : status ? STATUS_LABELS[status] : '--'}</span>
            <span className="text-[12.5px] font-semibold leading-tight opacity-80 max-sm:hidden" data-testid="status-note">{statusNote}</span>
          </div>
          <div
            className={`shrink-0 sm:w-[176px] min-w-[150px] px-3 py-3 [@media(max-height:820px)]:py-2.5 [@media(max-height:820px)_and_(min-width:640px)]:w-[148px] [@media(max-height:820px)_and_(min-width:640px)]:min-w-[140px] [@media(max-height:820px)_and_(min-width:640px)]:px-2 [@media(max-height:820px)_and_(min-width:640px)]:py-2 flex flex-col items-center justify-center gap-0.5 text-center font-extrabold uppercase bg-[#1F2A3D] text-white whitespace-nowrap ${upstreamStations.length > 0 ? 'max-sm:flex-1 max-sm:rounded-r-[4px]' : 'flex-1 rounded-r-[4px]'}`}
          >
            <span className="text-[9px] font-extrabold tracking-[0.06em] leading-tight text-[#9FB3CC]">Variação</span>
            <span className="flex items-center justify-center gap-2 leading-none">
              <span className="inline-flex items-center text-[16px] [@media(max-height:820px)_and_(min-width:640px)]:text-[14px]" style={{ color: isUp ? '#F2A65A' : isDown ? '#7DCB9A' : '#A9BBD3' }} aria-hidden="true">{trendArrow}</span>
              <span className="text-[21px] [@media(max-height:820px)_and_(min-width:640px)]:text-[18px] tracking-[0.01em]">{rateNum}</span>
              <span className="text-[12px] [@media(max-height:820px)_and_(min-width:640px)]:text-[11px] tracking-[0.06em] self-end pb-[3px]">{rateUnit}</span>
            </span>
            {noRecent && hourInfo.newest !== null ? (
              <span className="block whitespace-normal text-center text-[10px] leading-tight font-semibold normal-case tracking-normal text-[#A9BBD3]" data-testid="no-recent-reading">
                sem leitura na última hora
              </span>
            ) : showUntil && hasHourly && hourInfo.deltaMark !== null ? (
              <span className="block whitespace-normal text-center text-[10px] leading-tight font-semibold normal-case tracking-normal text-[#A9BBD3]" data-testid="delta-until">
                medição das {fmtWhen(hourInfo.deltaMark).replace(/:00$/, 'h').replace(':', 'h')}
              </span>
            ) : spanChange ? (
              <span className="block whitespace-normal text-center text-[10px] leading-tight font-semibold normal-case tracking-normal text-[#A9BBD3]" data-testid="delta-span">
                em {gapLabel(spanChange.gapMs)} · até {fmtWhen(spanChange.toMs)}
              </span>
            ) : rate !== null ? (
              <span className="block whitespace-normal text-center text-[10px] leading-tight font-semibold normal-case tracking-normal text-[#A9BBD3]" data-testid="trend-note">
                {isUp ? 'Rio subindo' : isDown ? 'Rio descendo' : 'Rio estável'}
              </span>
            ) : null}
          </div>
        </div>
          {upstreamStations.length > 0 && <UpstreamRiseCard stations={upstreamStations} changes={upstreamChanges} showDams={DAMS_ABOVE.includes(selectedCity.slug)} showRiver={selectedCity.slug === 'portoalegre'} />}
        </div>

        <div data-abaixo-dagua data-hora-leitura className={`text-[15px] [@media(min-width:640px)_and_(min-height:821px)]:-mt-3 ${MUTED}`}>
          {readingLabel}
          {noRecent && hourInfo.newest !== null && (
            <span className={`block ${measureStale ? 'font-semibold text-[#F2A65A]' : ''}`} data-testid="last-reading">
              Última leitura {lastReadingLabel(hourInfo.newest)}
              {measureStale && measureAgeMs !== null ? ` (${ageLabel(measureAgeMs)})` : ''}
            </span>
          )}
        </div>


        {checkState.stale && checkState.measureLine && (
          <div data-abaixo-dagua className={`text-[13px] leading-snug ${MUTED}`} data-testid="measure-line">{checkState.measureLine}</div>
        )}

        {(() => {
          const flow = riverFlow.find((f) => f.cityId === selectedCity.id && typeof f.vazaoM3s === 'number');
          if (!flow) return null;
          return (
            <div data-abaixo-dagua className={`text-[15px] ${MUTED}`}>
              Vazão do rio: <strong className="font-extrabold text-[var(--hm-text)]">{riverFlowFmt(flow.vazaoM3s)} m³/s</strong>
            </div>
          );
        })()}
      </section>

      {/* c) COTAS DE REFERÊNCIA */}
      <section data-cotas className={`relative z-[2] bg-[rgb(var(--hero-bot))] text-[var(--hm-text)] [.light_&]:!bg-white border-b border-[var(--hm-line)] ${SECTION_PAD} pt-4 pb-[22px] [@media(max-height:820px)]:pt-3 [@media(max-height:820px)]:pb-4 flex flex-col gap-3.5`}>
        {/* Título + régua das cotas (compacta, na mesma linha do resumo); sem régua (estação sem cotas), só o título */}
        {(() => {
          const titulo = (
            <>
              Cotas de referência em <strong className="font-extrabold notranslate" translate="no">{selectedCity.name}</strong>
            </>
          );
          return !semCotas && Number.isFinite(Number(selectedCity.current_level)) ? (
            <CotaRuler title={titulo} level={Number(selectedCity.current_level)} attention={thresholds.attention} alert={thresholds.alert} flood={thresholds.flood} />
          ) : (
            <div className="text-sm font-light">{titulo}</div>
          );
        })()}
        <div className="grid gap-1.5 sm:gap-4" style={{ gridTemplateColumns: `repeat(${quotas.length}, minmax(0, 1fr))` }}>
          {quotas.map((q) => (
            <div key={q.label} className="flex flex-col gap-0.5 border-l-[3px] pl-1.5 sm:pl-3 min-w-0" style={{ borderLeftColor: q.color }}>
              <span className="text-[clamp(7px,1.9cqw,12px)] max-sm:text-[9px] max-sm:leading-[1.15] max-sm:flex max-sm:min-h-[21px] max-sm:items-start font-semibold text-[var(--hm-soft)] whitespace-nowrap overflow-hidden text-ellipsis max-sm:whitespace-normal max-sm:overflow-visible">{q.label}</span>
              <span className="text-[clamp(9px,2.8cqw,20px)] max-sm:text-[clamp(10px,3.1cqw,14px)] font-extrabold tracking-[-0.02em] whitespace-nowrap overflow-hidden text-ellipsis max-sm:overflow-visible">
                {isValidNumber(q.value) ? `${q.prefix}${formatLevel(q.value)} m` : '--'}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
