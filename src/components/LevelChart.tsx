import React, { useEffect, useRef, useState } from 'react';
import { ReadingSourceNote } from './ReadingSourceNote';
import { Timeframe, ChartDataPoint, City } from '../types';
import { getCityThresholds } from '../data/cityThresholds';
import { SURFACE_A, MUTED, SECTION_PAD, STATUS_COLORS, formatLevel, isRealHistory } from './homeTheme';
import { HourRow, fetchHourlyReadings, hourlyRows, hourlyTable } from '../lib/hourlyLevels';

interface LevelChartProps {
  selectedCity: City;
  chartData: ChartDataPoint[];
  timeframe: Timeframe;
  setTimeframe: (tf: Timeframe) => void;
}

const TZ = 'America/Sao_Paulo';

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
      let readings = await fetchHourlyReadings(selectedCity.id, readingVersion);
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
  // Uma linha por hora. Hora com leitura: mostra o nível medido. Hora SEM leitura nova: repete o último nível conhecido com a etiqueta "sem leitura nova"
  // (a pessoa vê que o rio seguia naquele nível, e que a régua não atualizou). A variação só aparece entre duas horas com leitura REAL, então é sempre a
  // da última hora; nas horas repetidas ela fica em branco para não afirmar uma variação que não foi medida.
  const fmtClock = (ms: number, withDate: boolean) => {
    const d = new Date(ms);
    const time = d.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const sameDay = d.toLocaleDateString('en-CA', { timeZone: TZ }) === todayKey;
    return sameDay || !withDate ? time : `${d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' })} ${time}`;
  };
  const rows = hourlyTable(hourly || []).map((r) => ({
    key: `${r.mark}`,
    label: fmtClock(r.mark, true),
    level: r.level,
    delta: r.delta,
    carried: r.carried,
    lastAt: r.carried ? fmtClock(r.carriedFrom as number, true) : '',
    // quando a leitura de fechamento falhou, a variação cobre menos de 1 h: mostra o tempo real
    spanMin: r.spanMin ?? 0
  }));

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
    <section className={`${SURFACE_A} ${SECTION_PAD} pt-11 max-sm:pt-7 pb-14 flex flex-col gap-3`}>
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
                <span className="flex flex-col">
                  <span className="text-sm sm:text-base font-extrabold tracking-[-0.02em] whitespace-nowrap">{r.label}</span>
                  {r.carried && (
                    <span className="text-[10px] sm:text-[11px] font-medium leading-[1.15] text-[var(--hm-soft)]" title={`Última leitura: ${r.lastAt}`}>
                      sem leitura nova · última {r.lastAt}
                    </span>
                  )}
                </span>
                <div className={`h-1.5 bg-[#38414C] rounded-[3px] overflow-hidden ${r.carried ? 'opacity-50' : ''}`}>
                  {r.level !== null && <div className="h-full rounded-[3px]" style={{ width: `${pct}%`, backgroundColor: bandColor(r.level) }} />}
                </div>
                <span className="flex flex-col items-end text-[13px] font-semibold whitespace-nowrap text-right" style={{ color: up ? '#F2A65A' : '#7DCB9A' }}>
                  {r.delta === null ? '' : `${up ? '▲ +' : down ? '▼ ' : '■ '}${formatLevel(r.delta)}`}
                  {r.delta !== null && r.spanMin > 0 && (
                    <span className="text-[10px] sm:text-[11px] font-medium leading-[1.15] text-[var(--hm-soft)]" title={`A leitura de fechamento da hora não chegou: a variação cobre ${r.spanMin} min`}>
                      em {r.spanMin} min
                    </span>
                  )}
                </span>
                <span className={`text-xl sm:text-2xl font-extrabold tracking-[-0.03em] text-right whitespace-nowrap ${r.carried ? 'opacity-60' : ''}`}>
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
