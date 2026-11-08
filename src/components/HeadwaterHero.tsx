import React, { useEffect, useState } from 'react';
import { City } from '../types';
import { CloudRain } from 'lucide-react';
import { fetchWeatherBundle, WeatherBundle } from '../lib/supabase';
import { useRefreshTick } from '../lib/refreshBus';
import { fetchWeatherHistory, WeatherHistoryRow, rainFmt, rainDate } from '../data/headwaterRainData';
import { STATUS_COLORS, STATUS_INK, SURFACE_A, SURFACE_B, SECTION_PAD, MUTED } from './homeTheme';

interface HeadwaterHeroProps {
  selectedCity: City;
}

// Foto de fundo do céu de tempestade, igual para todas as 12 estações de cabeceira (mesmo efeito
// Ken Burns/overlay do hero de Lajeado e das barragens, ver DamHero.tsx)
import { STATION_PHOTOS } from '../data/stationPhotos';
const HEADWATER_HERO_PHOTO = '/images/hero-cabeceiras.jpg';

const HeroPhoto: React.FC<{ src: string }> = ({ src }) => (
  <div className="hero-bg absolute inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden>
    <img src={src} alt="" className="hero-photo-zoom absolute inset-0 w-full h-full object-cover" />
    <div className="absolute inset-0 bg-[rgb(var(--hero-ov2)/0.66)]" />
    <div
      className="absolute inset-0"
      style={{ background: 'linear-gradient(90deg, rgb(var(--hero-ov)/0.98) 0%, rgb(var(--hero-ov)/0.93) 34%, rgb(var(--hero-ov)/0.71) 70%, rgb(var(--hero-ov)/0.4) 100%)' }}
    />
    <div
      className="absolute inset-x-0 top-0 h-24"
      style={{ background: 'linear-gradient(180deg, rgb(var(--hero-top)) 0%, rgb(var(--hero-top)/0.7) 35%, rgb(var(--hero-top)/0) 100%)' }}
    />
    <div
      className="absolute inset-x-0 bottom-0 h-16"
      style={{ background: 'linear-gradient(180deg, rgb(var(--hero-bot)/0) 0%, rgb(var(--hero-bot)/0.9) 100%)' }}
    />
  </div>
);

const HOURS_TO_SHOW = 12;
const TZ = 'America/Sao_Paulo';

// Soma a chuva prevista (mm) nas próximas `hours` horas a partir de agora — mesma fórmula usada
// pelo worker (weather-cache.service.ts) para o resumo das cabeceiras na página inicial.
function sumForecastWindow(rows: WeatherBundle['forecast'], hours: number): number | null {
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

const isMeasured = (source?: string | null) => /ana|dcrs/.test(source ?? '');

export const HeadwaterHero: React.FC<HeadwaterHeroProps> = ({ selectedCity }) => {
  const [bundle, setBundle] = useState<WeatherBundle | null>(null);
  const [history, setHistory] = useState<WeatherHistoryRow[] | null>(null);

  const refreshTick = useRefreshTick();
  // Ao trocar de estação limpa; a cada batida de atualização só troca o dado quando a busca devolve algo (falha mantém o último válido)
  useEffect(() => {
    setBundle(null);
    setHistory(null);
  }, [selectedCity.id]);

  useEffect(() => {
    let alive = true;
    fetchWeatherBundle(selectedCity.id).then((data) => alive && data && setBundle(data));
    return () => {
      alive = false;
    };
  }, [selectedCity.id, refreshTick]);

  useEffect(() => {
    let alive = true;
    fetchWeatherHistory(selectedCity.id).then((rows) => alive && rows && setHistory(rows));
    return () => {
      alive = false;
    };
  }, [selectedCity.id, refreshTick]);

  const reading = bundle?.reading ?? null;
  const measured = isMeasured(reading?.source);
  const readingLabel = reading?.recorded_at ? `Leitura de ${rainDate(reading.recorded_at)}` : 'Sem leitura recente disponível';

  const forecast = bundle?.forecast ?? [];
  const cards = [
    { label: 'Prevista 12h', value: `${rainFmt(sumForecastWindow(forecast, 12))} mm` },
    { label: 'Prevista 24h', value: `${rainFmt(sumForecastWindow(forecast, 24))} mm` },
    { label: 'Prevista 72h', value: `${rainFmt(sumForecastWindow(forecast, 72))} mm` }
  ];

  // "Chuva ao longo do dia": últimas leituras horárias salvas em weather_readings, mais recente primeiro
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  const hourlyRows = (history || []).slice(0, HOURS_TO_SHOW).map((r) => {
    const d = new Date(r.recorded_at);
    const time = d.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const sameDay = d.toLocaleDateString('en-CA', { timeZone: TZ }) === todayKey;
    const label = sameDay ? time : `${d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' })} ${time}`;
    // Prefere rain_1h_mm (medido pela Defesa Civil RS/ANA quando disponível, senão o modelo) em vez
    // de precipitation_mm (sempre a estimativa crua do Open-Meteo) — senão o valor de cada hora
    // não bate com o total medido de 24h mostrado acima, mesmo vindo da mesma estação/horário.
    return { key: r.recorded_at, label, mm: r.rain_1h_mm ?? r.precipitation_mm };
  });
  const maxMm = Math.max(1, ...hourlyRows.map((r) => r.mm ?? 0));
  const toPct = (v: number) => Math.max(0, Math.min(100, (v / maxMm) * 100));

  const stationPhoto = STATION_PHOTOS[selectedCity.slug];

  return (
    <div className="flex flex-col">
      <div className={`relative overflow-hidden [&>*:not(.hero-bg)]:relative [&>*:not(.hero-bg)]:z-[1] ${SURFACE_A}`}>
        <HeroPhoto src={stationPhoto?.src ?? HEADWATER_HERO_PHOTO} />
        {stationPhoto && (
          <div className="absolute right-3 bottom-2 z-[2] max-w-[70%] text-right text-[10px] leading-tight text-[var(--hm-faint,rgba(255,255,255,.65))]">
            {stationPhoto.ilustrativa ? 'Foto ilustrativa' : 'Foto'}: {stationPhoto.what} · {stationPhoto.author} ·{' '}
            <a href={stationPhoto.url} target="_blank" rel="noopener noreferrer" className="underline">{stationPhoto.license}</a> · Wikimedia Commons
          </div>
        )}
        <div className="flex items-center gap-5 sm:gap-7 py-5 sm:py-[26px] px-5 sm:px-9">
          <h1 className="m-0 text-[32px] sm:text-[50px] font-black tracking-[-0.03em] leading-[1.15] truncate notranslate" translate="no">
            {selectedCity.name}
          </h1>
        </div>

        <section className={`${SECTION_PAD} pt-4 sm:pt-6 pb-12 flex flex-col gap-[30px]`}>
          <div className="text-lg font-light text-[var(--hm-soft)]">
            Chuva na estação{selectedCity.river ? <> (<strong className="font-extrabold text-[var(--hm-text)] notranslate" translate="no">{selectedCity.river}</strong>)</> : null}
          </div>

          <div className="flex items-start leading-[0.8]">
            <span className="text-[clamp(56px,min(22cqw,20vh),200px)] font-black tracking-[-0.06em]">
              {rainFmt(reading?.rain_24h_mm ?? null)}
            </span>
            <span className="text-[clamp(24px,min(7.3cqw,6.6vh),68px)] font-extrabold ml-2.5 mt-1.5">mm</span>
          </div>

          <div className="flex max-w-[440px] w-full rounded-[4px]">
            <div
              className="flex-1 flex items-center gap-2.5 px-5 py-4 text-sm font-extrabold uppercase tracking-[0.03em] rounded-l-[4px]"
              style={{ backgroundColor: measured ? STATUS_COLORS.normal : 'var(--hm-line)', color: measured ? STATUS_INK.normal : 'var(--hm-text)' }}
            >
              {measured ? 'Chuva medida' : 'Estimativa do modelo'}
            </div>
            <div className="flex-1 px-5 py-4 text-sm font-extrabold uppercase tracking-[0.03em] rounded-r-[4px] bg-[var(--hm-chip)] whitespace-nowrap text-[var(--hm-text)]">
              72h: {rainFmt(reading?.rain_72h_mm ?? null)} mm
            </div>
          </div>

          <div className={`text-[15px] ${MUTED}`}>{readingLabel}</div>
        </section>
      </div>

      <section className={`${SURFACE_B} ${SECTION_PAD} py-[22px] flex flex-col gap-3.5`}>
        <div className="text-sm font-light flex items-center gap-2">
          <CloudRain className="w-4 h-4" strokeWidth={2} />
          Previsão de chuva
        </div>
        <div className="grid grid-cols-3 gap-1.5 sm:gap-4">
          {cards.map((c) => (
            <div key={c.label} className="flex flex-col gap-0.5 border-l-[3px] pl-1.5 sm:pl-3 min-w-0" style={{ borderLeftColor: '#4F9BD0' }}>
              <span className="text-[clamp(7px,1.9cqw,12px)] font-semibold text-[var(--hm-soft)] whitespace-nowrap overflow-hidden text-ellipsis">{c.label}</span>
              <span className="text-[clamp(9px,2.8cqw,20px)] font-extrabold tracking-[-0.02em] whitespace-nowrap overflow-hidden text-ellipsis">{c.value}</span>
            </div>
          ))}
        </div>
        <p className={`text-[11px] leading-snug ${MUTED}`}>
          A chuva acumulada (24h/72h) prefere o pluviômetro medido (ANA ou Defesa Civil RS) quando disponível; sem ele, usa a
          estimativa do modelo Open-Meteo. A previsão deste quadro vem sempre do modelo Open-Meteo (fonte principal).
        </p>
        <p className={`text-[11px] leading-snug ${MUTED}`}>
          No mapa, a fonte de cada camada é sempre identificada: «Previsão» usa a Open-Meteo e, se ela estiver indisponível, o modelo
          ECMWF (marcado como alternativa); «Chuva observada» usa o radar RainViewer e, se ele estiver indisponível, passa a «Chuva
          estimada», uma estimativa por satélite e pluviômetros (MERGE/CPTEC-INPE) que NÃO é radar e chega com cerca de 4 h de atraso.
        </p>
      </section>

      <section className={`${SURFACE_A} ${SECTION_PAD} pt-14 pb-14 flex flex-col gap-[30px]`}>
        <div className="leading-[1.2]">
          <div className="text-lg font-light">Chuva ao</div>
          <div className="text-[26px] font-extrabold">Longo do dia</div>
        </div>

        {history === null ? (
          <p className={`text-sm ${MUTED}`}>Carregando leituras...</p>
        ) : hourlyRows.length === 0 ? (
          <p className={`text-sm ${MUTED}`}>Ainda não há leituras salvas para esta estação.</p>
        ) : (
          <div className="flex flex-col">
            {hourlyRows.map((r) => (
              <div
                key={r.key}
                className="grid grid-cols-[76px_minmax(0,1fr)_92px] sm:grid-cols-[104px_minmax(0,1fr)_112px] gap-3 sm:gap-4 items-center py-3.5 border-b border-[#333C47]"
              >
                <span className="text-sm sm:text-base font-extrabold tracking-[-0.02em] whitespace-nowrap">{r.label}</span>
                <div className="h-1.5 bg-[#38414C] rounded-[3px] overflow-hidden">
                  {r.mm !== null && <div className="h-full rounded-[3px]" style={{ width: `${toPct(r.mm)}%`, backgroundColor: '#4F9BD0' }} />}
                </div>
                <span className="text-xl sm:text-2xl font-extrabold tracking-[-0.03em] text-right whitespace-nowrap">
                  {rainFmt(r.mm)} mm
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
