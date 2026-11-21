import React, { useEffect, useRef, useState } from 'react';
import { ReadingSourceNote } from './ReadingSourceNote';
import { Timeframe, ChartDataPoint, City } from '../types';
import { getCityThresholds } from '../data/cityThresholds';
import { SURFACE_A, MUTED, SECTION_PAD, STATUS_COLORS, formatLevel, isRealHistory, isValidNumber } from './homeTheme';

interface LevelChartProps {
  selectedCity: City;
  chartData: ChartDataPoint[];
  timeframe: Timeframe;
  setTimeframe: (tf: Timeframe) => void;
}

interface Reading {
  level: number;
  recorded_at: string;
}

const HOURS_TO_SHOW = 12;
const TZ = 'America/Sao_Paulo';
const HOUR_MS = 60 * 60 * 1000;
// A fonte mede de 15 em 15 min: a linha de cada hora cheia usa a leitura mais próxima dela, até 15 min de distância
const HOUR_TOLERANCE_MS = 15 * 60 * 1000;

// Leituras brutas de river_levels pelo endpoint de histórico que o worker já expõe.
// timeframe=7d traz as ~200 leituras mais recentes (mais de 13 h, que é o que a tabela horária precisa);
// "all" traz as mais recentes existentes (estação parada há dias).
async function fetchReadings(cityId: string, timeframe: '7d' | 'all', version?: number | string): Promise<Reading[] | null> {
  try {
    const res = await fetch(
      `/api/history?cityId=${encodeURIComponent(cityId)}&timeframe=${timeframe}&v=${encodeURIComponent(String(version ?? ''))}`
    );
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows)) return null;
    return rows
      .map((r: any) => ({ level: Number(r?.level), recorded_at: r?.recorded_at }))
      .filter((r: Reading) => isValidNumber(r.level) && typeof r.recorded_at === 'string' && !isNaN(new Date(r.recorded_at).getTime()));
  } catch {
    return null;
  }
}

interface HourRow {
  mark: number; // hora cheia (ms), ex.: 21:00
  level: number | null; // null = sem leitura perto dessa hora (nunca se inventa valor)
}

// Linhas SEMPRE em horas cheias (21:00, 20:00, 19:00...), da mais recente para a mais antiga.
// Assim a variação entre duas linhas seguidas é exatamente a da última hora (nunca 15, 20 ou 45 min).
// A linha mais recente é a última hora cheia já alcançada pela leitura mais nova.
function hourlyRows(readings: Reading[], now: number = Date.now()): HourRow[] {
  const points = readings.map((r) => ({ t: new Date(r.recorded_at).getTime(), level: r.level }));
  if (points.length === 0) return [];
  const newest = points.reduce((m, p) => (p.t > m ? p.t : m), 0);
  let anchor = Math.round(newest / HOUR_MS) * HOUR_MS;
  if (anchor > now) anchor -= HOUR_MS;
  const rows: HourRow[] = [];
  for (let i = 0; i <= HOURS_TO_SHOW; i++) {
    const mark = anchor - i * HOUR_MS;
    let best: { t: number; level: number } | null = null;
    for (const p of points) {
      const dist = Math.abs(p.t - mark);
      if (dist <= HOUR_TOLERANCE_MS && (!best || dist < Math.abs(best.t - mark))) best = p;
    }
    rows.push({ mark, level: best ? best.level : null });
  }
  return rows;
}

// "Nível ao longo do dia": últimas 12 horas cheias (21:00, 20:00...) com leituras reais, mais recentes primeiro
export const LevelChart: React.FC<LevelChartProps> = ({ selectedCity, chartData }) => {
  const thresholds = getCityThresholds(selectedCity);
  const [hourly, setHourly] = useState<HourRow[] | null>(null);

  // Ao trocar de cidade limpa; a cada leitura nova (mesmo com o MESMO nível) a tabela é refeita sem piscar
  const loadedCity = useRef('');
  useEffect(() => {
    let alive = true;
    if (loadedCity.current !== selectedCity.id) {
      loadedCity.current = selectedCity.id;
      setHourly(null);
    }
    const readingVersion = `${selectedCity.updated_at ?? ''}|${selectedCity.current_level}`;
    (async () => {
      let readings = await fetchReadings(selectedCity.id, '7d', readingVersion);
      // Sem leitura recente (estação parada): mostra as horas mais recentes que existirem
      if (readings && readings.length === 0) {
        readings = await fetchReadings(selectedCity.id, 'all', readingVersion);
      }
      // Sem o endpoint do worker: usa o histórico do banco já carregado (nunca o ilustrativo)
      if (!readings) {
        readings = isRealHistory(chartData)
          ? chartData.map((p) => ({ level: Number(p.level), recorded_at: p.timestamp }))
          : [];
      }
      if (alive) setHourly(hourlyRows(readings));
    })();
    return () => {
      alive = false;
    };
    // chartData só é usado como alternativa quando o endpoint não responde
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCity.id, selectedCity.current_level, selectedCity.updated_at]);

  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  const rows = (hourly || []).slice(0, HOURS_TO_SHOW).map((r, i, list) => {
    const d = new Date(r.mark);
    const time = d.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const sameDay = d.toLocaleDateString('en-CA', { timeZone: TZ }) === todayKey;
    const label = sameDay ? time : `${d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' })} ${time}`;
    // Variação na última hora: contra a hora cheia imediatamente anterior (só existe se as duas têm leitura)
    const older = (hourly || [])[i + 1] ?? list[i + 1];
    const delta = r.level !== null && older && older.level !== null ? r.level - older.level : null;
    return { key: `${r.mark}`, label, level: r.level, delta };
  });

  // Barra = nível ÷ cota de inundação (cheia a partir da cota de inundação),
  // na cor da faixa da leitura: inundação, alerta, atenção ou normal
  const toPct = (v: number) => (thresholds.flood > 0 ? Math.max(0, Math.min(100, (v / thresholds.flood) * 100)) : 0);
  const bandColor = (v: number) =>
    v >= thresholds.flood
      ? STATUS_COLORS.inundacao
      : v >= thresholds.alert
        ? STATUS_COLORS.alerta
        : v >= thresholds.attention
          ? STATUS_COLORS.atencao
          : STATUS_COLORS.normal;

  return (
    <section className={`${SURFACE_A} ${SECTION_PAD} pt-4 pb-14 flex flex-col gap-3`}>
      <div className="leading-[1.2]">
        <div className="text-lg font-light">Nível ao</div>
        <div className="text-[26px] font-extrabold">Longo do dia</div>
        <ReadingSourceNote city={selectedCity} showSource className={`mt-1 text-[13px] font-normal leading-snug ${MUTED}`} />
      </div>

      {hourly === null ? (
        <p className={`text-sm ${MUTED}`}>Carregando leituras...</p>
      ) : rows.length === 0 ? (
        <p className={`text-sm ${MUTED}`}>Nenhuma leitura registrada para esta estação.</p>
      ) : (
        <div className="flex flex-col">
          {rows.map((r) => {
            const pct = r.level === null ? 0 : toPct(r.level);
            const up = r.delta !== null && r.delta > 0.005;
            const down = r.delta !== null && r.delta < -0.005;
            return (
              <div
                key={r.key}
                className="grid grid-cols-[76px_minmax(0,1fr)_64px_92px] sm:grid-cols-[104px_minmax(0,1fr)_76px_112px] gap-3 sm:gap-4 items-center py-3.5 border-b border-[#333C47]"
              >
                <span className="text-sm sm:text-base font-extrabold tracking-[-0.02em] whitespace-nowrap">{r.label}</span>
                <div className="h-1.5 bg-[#38414C] rounded-[3px] overflow-hidden">
                  {r.level !== null && <div className="h-full rounded-[3px]" style={{ width: `${pct}%`, backgroundColor: bandColor(r.level) }} />}
                </div>
                <span className="text-[13px] font-semibold whitespace-nowrap text-right" style={{ color: up ? '#F2A65A' : '#7DCB9A' }}>
                  {r.delta === null ? '' : `${up ? '▲ +' : down ? '▼ ' : '■ '}${formatLevel(r.delta)}`}
                </span>
                <span className="text-xl sm:text-2xl font-extrabold tracking-[-0.03em] text-right whitespace-nowrap">
                  {r.level === null ? '--' : `${formatLevel(r.level)} m`}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
