import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRefreshTick } from '../lib/refreshBus';
import { City } from '../types';
import { fetchWeatherForecast, fetchLatestWeatherReading, fetchWeatherBundle, fetchWeatherModels, WeatherModelsBundle, WeatherForecastRow, WeatherReadingRow } from '../lib/supabase';
import { Loader2, CloudRain, CloudDrizzle, Cloud, CloudSun, CloudMoon, Sun, Moon, Droplet, History, CalendarDays, Clock, Mountain, Sprout, TrendingUp, TrendingDown, Minus, LucideIcon } from 'lucide-react';
import { SECTION_PAD, basinOfCity } from './homeTheme';
import { WeatherDaySwitcher, WeatherDayStack, WdRainBox, WdDay } from './WeatherDaySwitcher';
import { buildForecastOutlook, trendOfRate, ModelsInput } from '../lib/forecastOutlook';
import { fetchHeadwaterRain, fetchBasinRain, BasinRain, HeadwaterRainSummary } from '../data/headwaterRainData';

interface CityWeatherForecastProps {
  selectedCity: City;
  cities?: City[];
  /** Versão pequena (só os 3 primeiros dias, em cartão), para o cabeçalho da página inicial. Usa os mesmos dados da previsão completa. */
  compact?: boolean;
}

interface DayForecast {
  dateKey: string;
  dayLabel: string;
  dateLabel: string;
  maxTemp: number | null;
  minTemp: number | null;
  rainSumMm: number;
  maxProbability: number;
  probSum: number;
  probCount: number;
  hours: number;
}

const DAY_LABELS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

// Agrupa as leituras horárias (weather_forecasts) em dias corridos no fuso de Brasília
function groupByDay(rows: WeatherForecastRow[]): DayForecast[] {
  const byDay = new Map<string, DayForecast>();

  for (const row of rows) {
    const d = new Date(row.forecast_for);
    const dateKey = d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); // YYYY-MM-DD estável para agrupar
    const weekday = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long' });
    const dateLabel = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });

    let entry = byDay.get(dateKey);
    if (!entry) {
      entry = {
        dateKey,
        dayLabel: DAY_LABELS.find((l) => weekday.startsWith(l.toLowerCase())) || weekday,
        dateLabel,
        maxTemp: null,
        minTemp: null,
        rainSumMm: 0,
        maxProbability: 0,
        probSum: 0,
        probCount: 0,
        hours: 0,
      };
      byDay.set(dateKey, entry);
    }
    entry.hours += 1;

    if (typeof row.temperature_2m === 'number' && !isNaN(row.temperature_2m)) {
      entry.maxTemp = entry.maxTemp === null ? row.temperature_2m : Math.max(entry.maxTemp, row.temperature_2m);
      entry.minTemp = entry.minTemp === null ? row.temperature_2m : Math.min(entry.minTemp, row.temperature_2m);
    }
    if (typeof row.precipitation_mm === 'number' && !isNaN(row.precipitation_mm)) {
      entry.rainSumMm += row.precipitation_mm;
    }
    if (typeof row.precipitation_probability === 'number' && !isNaN(row.precipitation_probability)) {
      entry.maxProbability = Math.max(entry.maxProbability, row.precipitation_probability);
      entry.probSum += row.precipitation_probability;
      entry.probCount += 1;
    }
  }

  return Array.from(byDay.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

// Condição do tempo estimada a partir da chuva prevista (mm) e da probabilidade de chuva:
// sem chuva não há ícone de chuva; quanto maior a probabilidade, mais nuvens
export interface Condition { label: string; Icon: LucideIcon }
export function conditionFor(rainMm: number, probability: number, night = false): Condition {
  if (rainMm >= 20) return { label: 'Chuva forte', Icon: CloudRain };
  if (rainMm >= 5) return { label: 'Chuva', Icon: CloudRain };
  if (rainMm >= 0.3) return { label: 'Chuva fraca', Icon: CloudDrizzle };
  if (probability >= 50) return { label: 'Nublado', Icon: Cloud };
  if (probability >= 20) return { label: 'Sol entre nuvens', Icon: night ? CloudMoon : CloudSun };
  return night ? { label: 'Céu limpo', Icon: Moon } : { label: 'Ensolarado', Icon: Sun };
}
const dayCondition = (d: DayForecast) => conditionFor(d.rainSumMm, d.probCount ? d.probSum / d.probCount : 0);
export const fmtTemp = (v: number | null | undefined) => (typeof v === 'number' && !isNaN(v) ? `${Math.round(v)}°` : '--');

// Soma a chuva prevista (mm) nas próximas `hours` horas a partir de agora
function sumWindow(rows: WeatherForecastRow[], hours: number): number | null {
  const now = Date.now();
  let total = 0;
  let hasAny = false;
  for (const r of rows) {
    const t = new Date(r.forecast_for).getTime();
    if (isNaN(t) || t < now || t > now + hours * 3600000) continue;
    if (typeof r.precipitation_mm === 'number' && !isNaN(r.precipitation_mm)) {
      total += r.precipitation_mm;
      hasAny = true;
    }
  }
  return hasAny ? total : null;
}
const avg = (vals: (number | null | undefined)[]): number | null => {
  const v = vals.filter((x): x is number => typeof x === 'number' && !isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

// Umidade do solo (m³/m³, camada 9–27 cm) em faixas simples: solo saturado repassa a chuva ao rio
function soilLevel(v: number | null | undefined): { label: string; pct: string } | null {
  if (typeof v !== 'number' || isNaN(v)) return null;
  return { label: v >= 0.35 ? 'Saturado' : v >= 0.2 ? 'Úmido' : 'Seco', pct: `${Math.round(v * 100)}%` };
}

// measured = quantas estações de cabeceira têm chuva medida em pluviômetro (ANA); 0 = só estimativa do modelo
interface HeadwaterRain { r24: number | null; r72: number | null; f72: number | null; measured: number }
const isMeasured = (r?: WeatherReadingRow | null) => /ana/.test(r?.source ?? '');

const DAYS_TO_SHOW = 5;
// A coleta de clima roda a cada 15 min e a leitura horária pode ter até ~15 min a mais de idade.
// Acima de 45 min (3 ciclos seguidos sem atualizar) a leitura deixa de ser tratada como atual.
// Mesmo corte usado pelo coletor (STALE_AFTER_MIN em weather.collector.ts).
const STALE_AFTER_MIN = 45;
// Dias futuros só entram com a previsão (quase) completa, para não subestimar a chuva do dia
const MIN_HOURS_FOR_FULL_DAY = 20;

const fmtMm = (v: number) => v.toFixed(1).replace('.', ',');
// Chuva do dia no cartão pequeno: 0 mm, "<1 mm" ou o total (uma casa abaixo de 10 mm)
const compactMm = (v: number) => (!(v > 0) ? '0 mm' : v < 1 ? '<1 mm' : `${v < 10 ? fmtMm(v) : Math.round(v)} mm`);

const HEADWATER_SLIDES_MAX = 10; // faixa de cidades abaixo do cartão: até 10 cabeceiras, as de situação mais séria primeiro e depois as com mais chuva em 24 h
const HEADWATER_SLIDE_MS = 6000;
const BASIN_SLIDE_MS = 10000; // a chuva na bacia é o foco do quadro: fica 10 s e volta depois de cada cabeceira

// Aviso de chuva forte no cartão pequeno (referência: níveis de aviso de chuva intensa do INMET): 0 = normal, 1 = atenção (laranja), 2 = alerta (vermelho)
const RAIN_ALERT = {
  hour: [20, 40],   // mm em 1 hora
  day: [50, 100],   // mm em um dia (medido nas últimas 24 h ou previsto para o dia)
  d72: [100, 200]   // mm previstos em 72 h
} as const;
type RainKind = keyof typeof RAIN_ALERT;
const rainLevel = (mm: number | null | undefined, kind: RainKind): 0 | 1 | 2 => {
  if (typeof mm !== 'number' || !isFinite(mm)) return 0;
  const [a, b] = RAIN_ALERT[kind];
  return mm >= b ? 2 : mm >= a ? 1 : 0;
};
const LEVEL_NAME = ['', 'Atenção: chuva forte', 'Alerta: chuva muito forte'];

// Chuva MÉDIA sobre a bacia (25 estações a montante de Lajeado): calculada e classificada no servidor (/api/basin-rain),
// com limites calibrados pelas enchentes registradas (ver river-updater/src/data/floodHistory.ts).
type BoxItem = HeadwaterRainSummary & { basin?: boolean; n50?: number; nStations?: number; levels?: [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] };
const basinSlideOf = (b: BasinRain | null): BoxItem | null => {
  if (!b || (b.avg1h === null && b.avg24h === null && b.avgForecast72h === null)) return null;
  return {
    cityId: 'bacia', slug: 'bacia', name: 'Chuva na bacia', latitude: 0, longitude: 0, rain1h: b.avg1h, rain24h: b.avg24h, rain72h: null, forecast72h: b.avgForecast72h,
    measured: true, recordedAt: null, basin: true, n50: b.n50, nStations: b.stations, levels: [b.level1h, b.level24h, b.level72h]
  };
};
// Cores da célula: vermelho (alerta) e laranja (atenção) valem mais que o destaque escuro do primeiro dia
const cellTone = (level: 0 | 1 | 2, active: boolean) =>
  level === 2 ? { cell: 'bg-[#C0392B] text-white', sub: 'text-white/80', icon: 'text-white' }
  : level === 1 ? { cell: 'bg-[#D9770A] text-white', sub: 'text-white/80', icon: 'text-white' }
  : active ? { cell: 'bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)]', sub: 'text-[color-mix(in_srgb,var(--hm-sel-text)_65%,transparent)]', icon: 'text-[var(--hm-sel-text)]' }
  : { cell: '', sub: 'text-[var(--hm-muted)]', icon: 'text-[var(--hm-muted)]' };

export const CityWeatherForecast: React.FC<CityWeatherForecastProps> = ({ selectedCity, cities = [], compact = false }) => {
  const [rows, setRows] = useState<WeatherForecastRow[]>([]);
  const [reading, setReading] = useState<WeatherReadingRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [headRain, setHeadRain] = useState<HeadwaterRain | null>(null);
  const [modelsData, setModelsData] = useState<WeatherModelsBundle | null>(null);
  const refreshTick = useRefreshTick();
  // Cartão pequeno do cabeçalho: além da cidade escolhida, passa pelas cabeceiras da bacia onde está chovendo (ou previsto chover)
  const [hwRain, setHwRain] = useState<HeadwaterRainSummary[]>([]);
  const [basinRain, setBasinRain] = useState<BasinRain | null>(null);
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!compact) return;
    let alive = true;
    const load = () => {
      fetchHeadwaterRain().then((d) => { if (alive && d.length) setHwRain(d); });
      fetchBasinRain().then((b) => { if (alive && b) setBasinRain(b); });
    };
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [compact]);
  const severity = (h: HeadwaterRainSummary) => Math.max(rainLevel(h.rain1h, 'hour'), rainLevel(h.rain24h, 'day'), rainLevel(h.forecast72h, 'd72'));
  const rainySlides = useMemo(
    () => hwRain
      // Só as cabeceiras onde chove (ou deve chover) de verdade: garoa e previsão mínima não entram, senão a caixa roda por todas as estações
      .filter((h) => (h.rain1h ?? 0) >= 1 || (h.rain24h ?? 0) >= 5 || (h.forecast72h ?? 0) >= 25)
      .sort((a, b) => severity(b) - severity(a) || (b.rain24h ?? 0) - (a.rain24h ?? 0) || (b.forecast72h ?? 0) - (a.forecast72h ?? 0))
      .slice(0, HEADWATER_SLIDES_MAX),
    [hwRain]
  );
  const basin = useMemo(() => basinSlideOf(basinRain), [basinRain]);
  // Sequência: bacia (10 s) → cabeceira (6 s) → bacia → próxima cabeceira… A bacia aparece sempre, chova ou não; sem cabeceiras com chuva, fica só ela
  const boxSlides = useMemo<BoxItem[]>(() => (basin ? (rainySlides.length ? rainySlides.flatMap((h) => [basin, h]) : [basin]) : rainySlides), [basin, rainySlides]);
  const slideCount = 1; // o cartão fica sempre na cidade escolhida (Lajeado); as cabeceiras trocam na caixa abaixo
  useEffect(() => {
    if (!compact || boxSlides.length < 2 || paused) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const cur = boxSlides[slide % boxSlides.length];
    const t = setTimeout(() => setSlide((x) => x + 1), cur?.basin ? BASIN_SLIDE_MS : HEADWATER_SLIDE_MS);
    return () => clearTimeout(t);
  }, [compact, boxSlides, paused, slide]);
  // Chaves já carregadas: a cada batida de atualização a tela NÃO é limpa (só troca o dado quando a busca devolve algo)
  const headLoadedKey = useRef('');
  const modelsLoadedKey = useRef('');
  const forecastLoadedKey = useRef('');

  // Estações de cabeceira da bacia da cidade selecionada (a chuva lá em cima chega depois à cidade)
  const basinKey = basinOfCity(selectedCity?.slug);
  const headwaters = useMemo(() => {
    const own = cities.filter((c) => c.basin_section === 'cabeceira' && basinKey && (basinOfCity(c.slug) === basinKey || (basinKey === 'guaiba' && c.basin === 'guaiba')));
    // Sem cabeceiras próprias, usa as do Taquari-Antas (a chuva de lá também chega ao Guaíba)
    return own.length || !basinKey ? own : cities.filter((c) => basinOfCity(c.slug) === 'taquari' && c.basin_section === 'cabeceira');
  }, [cities, basinKey]);
  const headKey = headwaters.map((c) => c.id).join(',');

  useEffect(() => {
    let cancelled = false;
    if (!headwaters.length) {
      setHeadRain(null);
      return;
    }
    if (headLoadedKey.current !== headKey) { setHeadRain(null); headLoadedKey.current = headKey; }
    // 1) Resumo pronto no cache do worker (0 consultas ao Supabase)
    const cityIdForBundle = selectedCity?.id;
    const fromServer = cityIdForBundle ? fetchWeatherBundle(cityIdForBundle, headwaters.map((c) => c.id)) : Promise.resolve(null);
    fromServer.then((bundle) => {
      if (cancelled) return;
      if (bundle?.headwaters) {
        const h = bundle.headwaters;
        setHeadRain({ r24: h.r24, r72: h.r72, f72: h.f72, measured: h.measured });
        return;
      }
      // 2) Sem o cache do worker: consulta direta como antes
      loadHeadwatersDirect();
    });

    function loadHeadwatersDirect() {
    Promise.all(
      headwaters.map((c) => Promise.all([fetchLatestWeatherReading(c.id), fetchWeatherForecast(c.id, 100)]))
    ).then((res) => {
      if (cancelled) return;
      // Prefere a chuva medida em pluviômetro; sem nenhuma estação medida, usa a estimativa do modelo
      const measured = res.filter(([r]) => isMeasured(r));
      const use = measured.length ? measured : res;
      setHeadRain({
        r24: avg(use.map(([r]) => r?.rain_24h_mm)),
        r72: avg(use.map(([r]) => r?.rain_72h_mm)),
        f72: avg(res.map(([, f]) => sumWindow(f, 72))),
        measured: measured.length
      });
    });
    }
    return () => { cancelled = true; };
  }, [headKey, refreshTick]);

  // Previsão por modelo (europeu, alemão, americano) da cidade e das cabeceiras; sem dado, o bloco some
  useEffect(() => {
    let cancelled = false;
    const mKey = `${selectedCity?.id}|${headKey}`;
    if (modelsLoadedKey.current !== mKey) { setModelsData(null); modelsLoadedKey.current = mKey; }
    if (selectedCity?.id) {
      fetchWeatherModels(selectedCity.id, headwaters.map((c) => c.id)).then((d) => { if (!cancelled && d) setModelsData(d); });
    }
    return () => { cancelled = true; };
  }, [selectedCity?.id, headKey, refreshTick]);

  useEffect(() => {
    let cancelled = false;
    const cityId = selectedCity?.id;
    const isNewCity = forecastLoadedKey.current !== String(cityId);
    forecastLoadedKey.current = String(cityId);
    if (isNewCity) setSelectedIdx(0);
    if (!cityId) {
      setRows([]);
      setReading(null);
      setLoading(false);
      return;
    }
    if (isNewCity) {
      setLoading(true);
      setRows([]);
      setReading(null);
    }
    // Cache do worker primeiro; se falhar, consulta direta ao Supabase como antes
    const load = async () => {
      const bundle = await fetchWeatherBundle(cityId, headwaters.map((c) => c.id));
      if (bundle) return [bundle.forecast, bundle.reading] as const;
      return Promise.all([fetchWeatherForecast(cityId, 160), fetchLatestWeatherReading(cityId)]);
    };
    load().then(([forecast, latest]) => {
      if (!cancelled) {
        setRows(forecast);
        setReading(latest);
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [selectedCity?.id, refreshTick]);

  // Só o presente em diante (a coleta guarda past_days também) e no máximo DAYS_TO_SHOW dias
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const days = groupByDay(rows)
    .filter((d) => d.dateKey === todayKey || (d.dateKey > todayKey && d.hours >= MIN_HOURS_FOR_FULL_DAY))
    .slice(0, DAYS_TO_SHOW);

  // Horário mais recente entre a previsão e a coleta de chuva medida, para mostrar que os dados são atuais
  const lastUpdateMs = Math.max(
    reading?.recorded_at ? new Date(reading.recorded_at).getTime() : 0,
    rows.reduce((max, r) => {
      const t = r.issued_at ? new Date(r.issued_at).getTime() : 0;
      return !isNaN(t) && t > max ? t : max;
    }, 0)
  );
  // Idade da leitura: a última linha do banco pode ser antiga se uma coleta falhou; ela continua visível,
  // mas não é apresentada como se fosse de agora
  const ageMin = lastUpdateMs ? Math.max(0, Math.round((Date.now() - lastUpdateMs) / 60000)) : null;
  const isStale = ageMin !== null && ageMin > STALE_AFTER_MIN;
  const lastUpdateLabel = lastUpdateMs
    ? new Date(lastUpdateMs)
        .toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
        .replace(', ', ' às ')
    : null;
  const fmtAgo = (m: number) => (m < 1 ? 'há menos de 1 min' : m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`);

  const rain24h = reading?.rain_24h_mm;
  const rain72h = reading?.rain_72h_mm;
  const hasMeasuredRain = typeof rain24h === 'number' || typeof rain72h === 'number';

  // Chuva PREVISTA daqui para frente (janela corrida a partir de agora, não por dia-calendário,
  // para poder comparar com o "medida" acima na mesma base: últimas Xh vs. próximas Xh)
  const nowMs = Date.now();
  const sumForecastWindow = (hours: number) => {
    let total = 0;
    let hasAny = false;
    for (const r of rows) {
      const t = new Date(r.forecast_for).getTime();
      if (isNaN(t) || t < nowMs || t > nowMs + hours * 60 * 60 * 1000) continue;
      if (typeof r.precipitation_mm === 'number' && !isNaN(r.precipitation_mm)) {
        total += r.precipitation_mm;
        hasAny = true;
      }
    }
    return hasAny ? Number(total.toFixed(1)) : null;
  };
  const rain72hForecast = sumForecastWindow(72);
  const hasForecastRain = rain72hForecast !== null;

  const hasRainData = hasMeasuredRain || hasForecastRain;

  const accumulated = [
    { label: 'Últimas 24h', value: typeof rain24h === 'number' ? rain24h : null, Icon: History },
    { label: 'Últimas 72h', value: typeof rain72h === 'number' ? rain72h : null, Icon: CalendarDays },
    { label: 'Próx. 72h (previsão)', value: rain72hForecast, Icon: Clock }
  ];

  const CARD = 'rounded-2xl border border-[var(--hm-line)] bg-[var(--hm-a)]';

  // Indicadores complementares para o rio: chuva nas cabeceiras, solo e reação do rio nas cabeceiras
  const soil = soilLevel(reading?.soil_moisture_9_27cm ?? reading?.soil_moisture_3_9cm);
  // Só estações com nível de rio entram na reação do rio (as de só chuva têm taxa fixa em 0)
  const headRate = avg(headwaters.filter((c) => c.source_origin !== 'Open-Meteo' && c.source_origin !== 'Defesa Civil RS').map((c) => c.rate_of_change));
  const river =
    headRate === null
      ? null
      : headRate > 0.02
        ? { label: 'Subindo', Icon: TrendingUp }
        : headRate < -0.02
          ? { label: 'Descendo', Icon: TrendingDown }
          : { label: 'Estável', Icon: Minus };
  const fmtRate = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2).replace('.', ',')} m/h`;
  // Celular: sem cartão, rótulo em cima, valor em negrito, centralizado e separado dos vizinhos por linha fina.
  // A partir de sm: cartão com ícone, como antes.
  const Chip: React.FC<{ Icon: LucideIcon; label: string; mobileLabel: string; value: React.ReactNode; sub?: string; mobileSub?: string; title?: string }> = ({ Icon, label, mobileLabel, value, sub, mobileSub, title }) => (
    <div
      title={title}
      className="min-w-0 flex-1 flex flex-col items-center justify-center text-center px-1 max-sm:not-first:border-l max-sm:border-[var(--hm-line)] sm:flex-row sm:text-left sm:gap-2.5 sm:rounded-xl sm:border sm:border-[var(--hm-line)] sm:bg-[var(--hm-a)] sm:px-3 sm:py-2 sm:min-w-[150px]"
    >
      <Icon className="hidden sm:block w-5 h-5 text-[var(--hm-accent)] shrink-0" strokeWidth={1.6} />
      <div className="leading-tight min-w-0">
        <div className="text-[11px] font-semibold text-[var(--hm-text)] sm:font-normal sm:text-[var(--hm-muted)]">
          <span className="sm:hidden">{mobileLabel}</span>
          <span className="hidden sm:inline">{label}</span>
        </div>
        <div className="text-[20px] sm:text-base font-extrabold">{value}</div>
        {sub && (
          <div className="text-[11px] text-[var(--hm-muted)]">
            <span className="sm:hidden">{mobileSub ?? sub}</span>
            <span className="hidden sm:inline">{sub}</span>
          </div>
        )}
      </div>
    </div>
  );
  const chips = [
    headwaters.length > 0 && headRain && (headRain.r24 !== null || headRain.r72 !== null || headRain.f72 !== null) && (
      <Chip
        key="chuva"
        Icon={Mountain}
        label={headRain.measured > 0 ? 'Chuva medida nas cabeceiras (24h)' : 'Chuva estimada nas cabeceiras (24h)'}
        title={headRain.measured > 0 ? `Média de ${headRain.measured} pluviômetro(s) da ANA; previsão: modelo Open-Meteo` : 'Estimativa do modelo Open-Meteo (sem pluviômetro nas cabeceiras)'}
        value={headRain.r24 !== null ? <>{fmtMm(headRain.r24)}<span className="text-xs font-normal text-[var(--hm-muted)] ml-1">mm</span></> : '--'}
        mobileLabel="Chuva 24h"
        sub={`72h: ${headRain.r72 !== null ? fmtMm(headRain.r72) : '--'} mm · prev. 72h: ${headRain.f72 !== null ? fmtMm(headRain.f72) : '--'} mm`}
        mobileSub={`72h: ${headRain.r72 !== null ? fmtMm(headRain.r72) : '--'} · prev.: ${headRain.f72 !== null ? fmtMm(headRain.f72) : '--'}`}
      />
    ),
    soil && <Chip key="solo" Icon={Sprout} label="Solo (umidade)" mobileLabel="Solo" value={soil.label} sub={soil.pct} />,
    river && headRate !== null && <Chip key="rio" Icon={river.Icon} label="Rio nas cabeceiras" mobileLabel="Rio" value={river.label} sub={fmtRate(headRate)} />
  ].filter(Boolean);

  // Modelos: usa a região com mais chuva prevista (cabeceiras x Vale), pela média dos modelos
  const MODEL_COLS = [
    { key: 'ecmwf' as const, id: 'ecmwf_ifs025', label: 'Europeu' },
    { key: 'icon' as const, id: 'icon_global', label: 'Alemão' },
    { key: 'gfs' as const, id: 'gfs_global', label: 'Americano' }
  ];
  const modelsInput: ModelsInput | null = (() => {
    if (!modelsData) return null;
    const pick = (src: Record<string, { mm72: number | null }> | null | undefined) => {
      const v = MODEL_COLS.map((c) => src?.[c.id]?.mm72 ?? null);
      return v.some((x) => x !== null) ? v : null;
    };
    const vale = pick(modelsData.models);
    const head = pick(modelsData.headwaters);
    const meanOf = (v: (number | null)[] | null) => { const n = (v ?? []).filter((x): x is number => x !== null); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : -1; };
    const useHead = !!head && meanOf(head) >= meanOf(vale);
    const v = useHead ? head : vale;
    if (!v) return null;
    const bestKey = MODEL_COLS.find((c) => c.id === modelsData.ranking?.best)?.key ?? null;
    return { region: useHead ? 'nas cabeceiras' : 'no Vale', ecmwf: v[0], icon: v[1], gfs: v[2], best: bestKey };
  })();

  // Texto de leitura da previsão do DIA SELECIONADO: a lógica fica em lib/forecastOutlook.ts (regras
  // conservadoras: começa pelo dia, separa chuva prevista de observada, nunca converte chuva em enchente).
  const buildOutlook = (day: DayForecast | undefined, idx: number): string | null => {
    if (!day) return null;
    const PERIODS = [
      { name: 'de madrugada', from: 0, to: 6 },
      { name: 'pela manhã', from: 6, to: 12 },
      { name: 'à tarde', from: 12, to: 17 },
      { name: 'ao fim da tarde', from: 17, to: 19 },
      { name: 'no início da noite', from: 19, to: 22 },
      { name: 'no fim da noite', from: 22, to: 24 }
    ];
    const perMm = PERIODS.map(() => 0);
    let maxHourMm: number | null = null;
    for (const r of rows) {
      const t = new Date(r.forecast_for);
      if (isNaN(t.getTime()) || typeof r.precipitation_mm !== 'number') continue;
      if (t.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) !== day.dateKey) continue;
      if (day.dateKey === todayKey && t.getTime() < nowMs - 60 * 60 * 1000) continue;
      maxHourMm = Math.max(maxHourMm ?? 0, r.precipitation_mm);
      const h = Number(t.toLocaleString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false })) % 24;
      const pi = PERIODS.findIndex((p) => h >= p.from && h < p.to);
      if (pi >= 0) perMm[pi] += r.precipitation_mm;
    }
    const totalPer = perMm.reduce((x, y) => x + y, 0);
    const rainy = PERIODS.filter((_, k) => totalPer >= 0.5 && perMm[k] >= totalPer * 0.25).map((p) => p.name);
    const isToday = day.dateKey === todayKey;
    return buildForecastOutlook({
      cityName: selectedCity?.name ?? 'a cidade',
      dayWhen: isToday ? 'hoje' : idx === 1 ? 'amanhã' : `${day.dayLabel.toLowerCase()} (${day.dateLabel})`,
      isToday,
      dayIdx: idx,
      dayCondition: dayCondition(day).label,
      valeDayMm: day.rainSumMm,
      periods: rainy,
      maxHourMm,
      headF72: headwaters.length > 0 ? headRain?.f72 ?? null : null,
      valeF72: rain72hForecast,
      valeR24: typeof rain24h === 'number' ? rain24h : null,
      headR24: headRain?.r24 ?? null,
      headMeasured: (headRain?.measured ?? 0) > 0,
      cityTrend: selectedCity?.trend ?? trendOfRate(selectedCity?.rate_of_change),
      headTrend: trendOfRate(headRate),
      soilSaturated: soil ? soil.label === 'Saturado' : null,
      models: modelsInput
    });
  };

  // Resumo do topo: dia selecionado (hoje = agora; demais dias = máxima/mínima)
  const activeIdx = Math.min(selectedIdx, Math.max(0, days.length - 1));
  const activeDay = days[activeIdx];
  const isTodayActive = !!activeDay && activeDay.dateKey === todayKey;
  const outlook = buildOutlook(activeDay, activeIdx);
  const nearestRow = rows.reduce<WeatherForecastRow | null>((best, r) => {
    const t = new Date(r.forecast_for).getTime();
    if (isNaN(t)) return best;
    return !best || Math.abs(t - nowMs) < Math.abs(new Date(best.forecast_for).getTime() - nowMs) ? r : best;
  }, null);
  const brtHour = Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false })) % 24;
  const isNight = brtHour < 6 || brtHour >= 18;
  const headline = !activeDay
    ? null
    : isTodayActive
      ? {
          temp: typeof reading?.temperature === 'number' ? reading.temperature : nearestRow?.temperature_2m ?? activeDay.maxTemp,
          sub: typeof reading?.apparent_temperature === 'number' ? `Sensação de ${fmtTemp(reading.apparent_temperature)}` : null,
          when: ageMin === null ? 'Agora' : isStale ? 'Desatualizado' : `Atualizado ${fmtAgo(ageMin)}`,
          cond: conditionFor(
            nearestRow?.precipitation_mm ?? 0,
            nearestRow?.precipitation_probability ?? (activeDay.probCount ? activeDay.probSum / activeDay.probCount : 0),
            isNight
          )
        }
      : { temp: activeDay.maxTemp, sub: `Mínima de ${fmtTemp(activeDay.minTemp)}`, when: 'O dia todo', cond: dayCondition(activeDay) };
  const dayName = (d: DayForecast, i: number) => (d.dateKey === todayKey ? 'Hoje' : i === 1 ? 'Amanhã' : d.dayLabel);
  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight') setSelectedIdx(Math.min(days.length - 1, activeIdx + 1));
    else if (e.key === 'ArrowLeft') setSelectedIdx(Math.max(0, activeIdx - 1));
    else return;
    e.preventDefault();
  };

  if (compact) {
    if (loading || !days.length) return null;
    const few = days.slice(0, 3);
    const cur = slide < slideCount ? slide : 0;
    const hw = cur > 0 ? rainySlides[cur - 1] : null;
    const title = hw ? hw.name : selectedCity.name;
    // Celular: o cartão fica em pé (cada dia/coluna em cima da outra, com o nome e o valor um sobre o outro). Tela maior: colunas lado a lado, como antes
    const cellCls = 'flex flex-col items-center gap-px px-0.5 py-0.5 max-md:border-t max-md:border-[var(--hm-line)] max-md:first:border-t-0 md:px-0.5 md:pb-2 md:pt-2 min-[1700px]:gap-0.5 min-[1700px]:pb-2.5 min-[1700px]:pt-2.5';
    const hwCols = hw
      ? [
          { label: 'Agora', sub: 'última hora', mm: hw.rain1h, level: rainLevel(hw.rain1h, 'hour') },
          { label: '24 h', sub: 'medido', mm: hw.rain24h, level: rainLevel(hw.rain24h, 'day') },
          { label: '72 h', sub: 'previsão', mm: hw.forecast72h, level: rainLevel(hw.forecast72h, 'd72') }
        ]
      : [];
    const boxItem: BoxItem | null = boxSlides.length > 0 ? boxSlides[slide % boxSlides.length] : null;
    const marquee = boxItem ? (
      <div className="absolute left-0 top-full mt-1.5 hidden w-full md:block">
        {(() => {
          const h = boxItem;
          const levelOf = (n: number | null, kind: 'hour' | 'day' | 'd72'): 0 | 1 | 2 => (h.basin && h.levels ? h.levels[kind === 'hour' ? 0 : kind === 'day' ? 1 : 2] : rainLevel(n, kind)) as 0 | 1 | 2;
          const val = (n: number | null) => (typeof n === 'number' && isFinite(n) ? compactMm(n).replace(' mm', '') : 'N/D');
          const Icon = conditionFor(h.rain1h ?? 0, 0).Icon;
          const cols = ([['Agora', h.rain1h, 'hour'], ['24 h', h.rain24h, 'day'], ['72 h', h.forecast72h, 'd72']] as [string, number | null, 'hour' | 'day' | 'd72'][]).map(([label, v, kind]) => ({ label, value: val(v), level: levelOf(v, kind) }));
          return (
            <WdRainBox
              name={h.basin ? 'Chuva na bacia' : h.name.split(' / ')[0]}
              icon={<Icon strokeWidth={1.8} aria-hidden />}
              cols={cols}
              ariaLabel="Chuva nas cabeceiras: agora, 24 horas e previsão de 72 horas"
              onEnter={() => setPaused(true)}
              onLeave={() => setPaused(false)}
            />
          );
        })()}
      </div>
    ) : null;
    // Card com troca animada entre os dias (fundo branco), no computador e no celular (156 px). O card antigo, em pé, fica escondido (hidden) só para comparação
    const switcherDays: WdDay[] = few.map((d, i) => {
      const c = dayCondition(d);
      const rain = c.label.startsWith('Chuva');
      // cor pela chuva do dia, com os mesmos níveis de aviso do site: 100 mm ou mais = vermelho (alerta), 50 mm ou mais = amarelo (atenção)
      const lvl = rainLevel(d.rainSumMm, 'day');
      const sky: WdDay['sky'] = lvl === 2 ? 'extreme' : lvl === 1 ? 'heavy' : c.label === 'Chuva forte' ? 'storm' : rain ? 'rain' : c.label === 'Nublado' ? 'cloudy' : 'clear';
      const icon: WdDay['icon'] = rain ? 'rain' : c.label === 'Nublado' ? 'cloud' : 'sun';
      const detail = d.maxTemp !== null || d.minTemp !== null ? `Máx. ${fmtTemp(d.maxTemp)} · Mín. ${fmtTemp(d.minTemp)}` : '';
      return { key: d.dateKey, tab: dayName(d, i), day: `${dayName(d, i)} · ${d.dateLabel}`, value: compactMm(d.rainSumMm).replace(' mm', ''), cond: c.label, sky, icon, detail };
    });
    return (
      <div className="relative">
      <div className="w-[78px] md:hidden">
        <WeatherDayStack place={title} days={switcherDays} />
      </div>
      <div className="hidden w-[204px] min-[1500px]:w-[236px] min-[1700px]:w-[276px] md:block">
        <WeatherDaySwitcher place={title} days={switcherDays} />
      </div>
      <div
        role="group"
        aria-label={hw ? `Chuva na cabeceira ${hw.name}` : 'Previsão dos próximos dias'}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
        className="relative hidden w-[72px] overflow-hidden rounded-md border border-[var(--hm-line)] bg-[var(--hm-b)] shadow-[0_2px_10px_rgba(15,23,32,0.12)]"
      >
        <div className="flex items-center justify-center border-b border-[var(--hm-line)] bg-[var(--hm-b)] px-1.5 py-[3px] text-[8.5px] font-extrabold uppercase tracking-[0.06em] text-[var(--hm-text)] min-[1700px]:text-[9.5px]">
          <span className="min-w-0 truncate" title={title}>{title}</span>
        </div>
        {hw ? (
          <div className="grid grid-cols-1 md:grid-cols-3">
            {hwCols.map((c, i) => {
              const v = typeof c.mm === 'number' && isFinite(c.mm) ? c.mm : null;
              const Icon = conditionFor(v ?? 0, 0).Icon;
              const tone = cellTone(c.level, i === 0);
              return (
                <div key={c.label} title={LEVEL_NAME[c.level] || undefined} className={`${cellCls} ${tone.cell} ${i > 0 && !c.level ? 'border-l border-[var(--hm-line)]' : ''}`}>
                  <span className="text-[9px] md:text-[11px] min-[1700px]:text-[12.5px] font-extrabold uppercase tracking-wide">{c.label}</span>
                  <span className={`text-[7.5px] md:text-[9.5px] min-[1700px]:text-[11px] ${tone.sub}`}>{c.sub}</span>
                  <Icon className={`h-3 w-3 md:my-0.5 md:h-6 md:w-6 min-[1700px]:h-7 min-[1700px]:w-7 ${tone.icon}`} strokeWidth={1.4} />
                  <span className="text-[9.5px] md:text-[12.5px] min-[1700px]:text-[14px] font-extrabold">{v === null ? 'N/D' : compactMm(v)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className={`grid grid-cols-1 ${few.length >= 3 ? 'md:grid-cols-3' : few.length === 2 ? 'md:grid-cols-2' : 'md:grid-cols-1'}`}>
            {few.map((d, i) => {
              const c = dayCondition(d);
              const level = rainLevel(d.rainSumMm, 'day');
              const tone = cellTone(level, i === 0);
              return (
                <div key={d.dateKey} title={LEVEL_NAME[level] || undefined} className={`${cellCls} ${tone.cell}`}>
                  <span className="text-[9px] md:text-[11px] min-[1700px]:text-[12.5px] font-extrabold uppercase tracking-wide">{dayName(d, i)}</span>
                  <span className={`text-[7.5px] md:text-[9.5px] min-[1700px]:text-[11px] ${tone.sub}`}>{d.dateLabel}</span>
                  <c.Icon className={`h-3 w-3 md:my-0.5 md:h-6 md:w-6 min-[1700px]:h-7 min-[1700px]:w-7 ${tone.icon}`} strokeWidth={1.4} />
                  <span className="text-[9.5px] md:text-[12.5px] min-[1700px]:text-[14px] font-extrabold">{compactMm(d.rainSumMm)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {marquee}
      </div>
    );
  }

  return (
    <section
      className={`${SECTION_PAD} pt-7 sm:pt-8 pb-8 sm:pb-10 flex flex-col gap-4 text-[var(--hm-text)] relative overflow-hidden bg-[var(--hm-b)]`}
    >
      <svg aria-hidden className="pointer-events-none absolute -top-6 right-0 w-[70%] max-w-[900px] opacity-10" viewBox="0 0 900 160" fill="none">
        <path d="M0 110C120 40 220 150 360 90S600 10 720 70s130 20 180-30" stroke="#4F9BD0" strokeWidth="2" />
        <path d="M0 130C130 60 240 165 380 108S620 30 740 90s120 10 160-20" stroke="#4F9BD0" strokeWidth="1.5" />
      </svg>

      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="self-stretch w-px bg-[var(--hm-line)]" />
          <div className="leading-[1.2]">
            <div className="text-sm font-light">Previsão para</div>
            <div className="text-[20px] sm:text-[22px] font-extrabold leading-[1.15]">Os próximos dias</div>
            <div className="text-xs text-[var(--hm-muted)] mt-1">Acompanhe a previsão de chuva e o impacto no nível do rio.</div>
          </div>
        </div>
      </div>

      {/* PREVISÃO DO TEMPO: resumo do dia selecionado + faixa de 5 dias com indicador móvel */}
      {!loading && days.length > 0 && headline && (
        <div className={`relative ${CARD}`}>
          <div className="flex items-center justify-between gap-4 px-5 py-4 bg-[var(--hm-b)] rounded-t-2xl">
            <div className="flex items-center gap-4">
              <headline.cond.Icon className="w-14 h-14 text-[var(--hm-muted)] shrink-0" strokeWidth={1.4} />
              <div className="leading-tight">
                <div className="text-xs font-extrabold uppercase tracking-wide text-[var(--hm-muted)] mb-1">{selectedCity.name}</div>
                <div className="text-[44px] font-extrabold leading-none">{fmtTemp(headline.temp)}</div>
                {headline.sub && <div className="text-sm text-[var(--hm-muted)] mt-1">{headline.sub}</div>}
              </div>
            </div>
            <div className="text-right leading-tight">
              <div className={`text-sm ${isStale && isTodayActive ? 'font-semibold text-[#E9C145]' : 'text-[var(--hm-muted)]'}`}>{headline.when}</div>
              <div className="text-lg font-extrabold">{headline.cond.label}</div>
              {isStale && isTodayActive && lastUpdateLabel && (
                <div className="text-xs text-[#E9C145] mt-0.5">Última leitura: {lastUpdateLabel}</div>
              )}
            </div>
          </div>

          <div className="h-px bg-[var(--hm-line)]" />

          <div
            role="tablist"
            aria-label="Dias da previsão"
            onKeyDown={onTabKey}
            className="relative grid bg-[var(--hm-b)] rounded-b-2xl"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          >
            {days.map((d, i) => {
              const c = dayCondition(d);
              const active = i === activeIdx;
              return (
                <button
                  key={d.dateKey}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setSelectedIdx(i)}
                  className={`flex flex-col items-center gap-1.5 pt-4 pb-5 first:rounded-bl-2xl last:rounded-br-2xl transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                    active ? 'bg-[var(--hm-sel-bg)] text-[var(--hm-sel-text)]' : 'hover:bg-[var(--hm-hover)]'
                  }`}
                >
                  <span className="text-xs font-extrabold uppercase tracking-wide">{dayName(d, i)}</span>
                  <span className={`text-xs ${active ? 'text-[color-mix(in_srgb,var(--hm-sel-text)_65%,transparent)]' : 'text-[var(--hm-muted)]'}`}>{d.dateLabel}</span>
                  <c.Icon className={`w-9 h-9 my-1 ${active ? 'text-[var(--hm-sel-text)]' : 'text-[var(--hm-muted)]'}`} strokeWidth={1.4} />
                  <span className="text-sm font-extrabold">
                    {fmtTemp(d.maxTemp)} <span className={`font-normal ${active ? 'text-[color-mix(in_srgb,var(--hm-sel-text)_65%,transparent)]' : 'text-[var(--hm-muted)]'}`}>/ {fmtTemp(d.minTemp)}</span>
                  </span>
                </button>
              );
            })}
            <div
              aria-hidden
              className="absolute -bottom-[11px] z-10 w-0 h-0 border-x-[11px] border-x-transparent border-t-[11px] border-t-[var(--hm-sel-bg)] transition-[left] duration-300 ease-out"
              style={{ left: `${((activeIdx + 0.5) / days.length) * 100}%`, transform: 'translateX(-50%)' }}
            />
          </div>
        </div>
      )}

      {!loading && days.length > 0 && outlook && (
        <div className="relative px-1 py-1">
          {/* Título com a barrinha antes e o texto fora de cartão (padrão do site) */}
          <div className="flex items-stretch gap-2">
            <span className="w-[3px] shrink-0 rounded-full bg-[var(--hm-text)]" />
            <div className="text-[17px] font-extrabold leading-tight">Leitura da previsão</div>
          </div>
          <div className="mt-2 flex flex-col gap-2 text-[13px] leading-relaxed text-[var(--hm-soft)]">
            {outlook.split('\n\n').map((p, k) => <p key={k}>{p}</p>)}
          </div>
        </div>
      )}

      {!loading && days.length > 0 && chips.length > 0 && (
        <>
          {/* Celular: linha horizontal separa os blocos; título acima, sem cartão */}
          <div aria-hidden className="sm:hidden relative h-px bg-[var(--hm-line)]" />
          <div className="sm:hidden relative -mb-2 flex items-center gap-2">
            <Mountain className="w-4 h-4 text-[var(--hm-accent)] shrink-0" strokeWidth={1.8} />
            <span className="text-sm font-semibold">Cabeceiras, solo e rio</span>
          </div>
          <div className="relative flex w-full items-stretch sm:flex-wrap sm:gap-2">{chips}</div>
        </>
      )}

      {loading ? (
        <div className="relative flex items-center gap-2 py-6 text-sm text-[var(--hm-muted)]">
          <Loader2 className="w-4 h-4 animate-spin" />
          Carregando previsão...
        </div>
      ) : days.length === 0 && !hasRainData ? (
        <p className="relative text-sm text-[var(--hm-muted)]">
          Previsão indisponível no momento para {selectedCity.name}.
        </p>
      ) : (
        <>
          {/* CHUVA ACUMULADA: medida (24h/72h) e prevista (72h à frente) */}
          {hasRainData && (
            <>
              {/* Celular: o título fica ACIMA do cartão, com linha horizontal separando do bloco anterior */}
              <div aria-hidden className="sm:hidden relative h-px bg-[var(--hm-line)]" />
              <div className="sm:hidden relative -mb-2 flex items-center gap-2">
                <Droplet className="w-4 h-4 text-[var(--hm-accent)] shrink-0" strokeWidth={1.8} />
                <span className="text-sm font-semibold">Histórico de chuva acumulada</span>
              </div>
              <div className="relative flex flex-wrap 2xl:flex-nowrap items-center sm:gap-x-4 sm:rounded-2xl sm:border sm:border-[var(--hm-line)] sm:bg-[var(--hm-a)] sm:overflow-hidden sm:py-3 sm:px-4">
                {/* Telas maiores: título dentro do cartão, ao lado dos valores */}
                <div className="hidden sm:flex items-center gap-2.5 flex-1 min-w-[150px]">
                  <span className="w-8 h-8 rounded-full bg-[var(--hm-chip)] flex items-center justify-center shrink-0">
                    <Droplet className="w-4 h-4 text-[var(--hm-accent)]" strokeWidth={1.8} />
                  </span>
                  <div className="text-sm font-semibold leading-tight">Histórico de chuva acumulada</div>
                </div>
                {/* Celular: só os 3 dados, em UMA linha, separados por linha fina e ocupando o cartão todo. A partir de sm: com ícone. */}
                <div className="flex w-full items-stretch sm:contents">
                  {accumulated.map(({ label, value, Icon }, i) => (
                    <div
                      key={label}
                      title={label}
                      className={`min-w-0 flex-1 flex flex-col items-center justify-center text-center px-1 ${i > 0 ? 'border-l border-[var(--hm-line)]' : ''} sm:flex-none sm:flex-row sm:items-center sm:text-left sm:gap-2 sm:shrink-0 sm:border-l sm:border-[var(--hm-line)] sm:pl-4 sm:pr-0`}
                    >
                      <span className="hidden sm:flex w-8 h-8 rounded-full bg-[var(--hm-chip)] items-center justify-center shrink-0">
                        <Icon className="w-4 h-4 text-[var(--hm-accent)]" strokeWidth={1.6} />
                      </span>
                      <div className="leading-tight min-w-0">
                        <div className="text-[11px] font-semibold text-[var(--hm-text)] sm:text-[13px] sm:font-normal sm:text-[var(--hm-accent)] whitespace-nowrap">
                          <span className="sm:hidden">{label.replace(' (previsão)', '')}</span>
                          <span className="hidden sm:inline">{label}</span>
                        </div>
                        <div className="whitespace-nowrap">
                          <span className="text-[20px] sm:text-xl font-extrabold tracking-[-0.02em]">{value !== null ? fmtMm(value) : '--'}</span>
                          {value !== null && <span className="text-xs text-[var(--hm-muted)] ml-1">mm</span>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {/* Modelos (europeu, alemão, americano): previsão de 72h de cada um, ao lado da prevista */}
                {modelsInput && (
                  <div className="flex w-full items-stretch max-2xl:mt-2 max-2xl:border-t max-2xl:border-[var(--hm-line)] max-2xl:pt-2 2xl:contents">
                    {MODEL_COLS.map((c, k) => {
                      const v = modelsInput[c.key];
                      const followed = modelsInput.best === c.key;
                      return (
                        <div
                          key={c.key}
                          title={`${c.label}: previsão de 72h ${modelsInput.region}${followed ? ' (modelo acompanhado)' : ''}`}
                          className={`min-w-0 flex-1 flex flex-col items-center justify-center text-center px-1 ${k > 0 ? 'border-l border-[var(--hm-line)]' : ''} 2xl:flex-none 2xl:items-start 2xl:text-left 2xl:border-l 2xl:border-[var(--hm-line)] 2xl:pl-4 2xl:pr-0`}
                        >
                          <div className="text-[11px] sm:text-[13px] text-[var(--hm-muted)] whitespace-nowrap leading-tight">
                            {c.label}{followed && <span className="text-[var(--hm-accent)]"> ✓</span>}
                          </div>
                          <div className="whitespace-nowrap leading-tight">
                            <span className="text-[17px] sm:text-lg font-extrabold tracking-[-0.02em]">{v !== null ? fmtMm(v) : '--'}</span>
                            {v !== null && <span className="text-xs text-[var(--hm-muted)] ml-1">mm</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
};
