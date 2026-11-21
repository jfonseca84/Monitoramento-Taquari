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
  mark: number; // hora (ms), ex.: 21:00
  level: number | null; // null = sem nenhuma leitura recente para sustentar essa hora
  carriedFrom?: number; // se definido: NÃO houve leitura nova nessa hora; o nível é o da última leitura anterior (ms da medição dela)
}

// Horas pesquisadas para trás: o histórico traz ~200 leituras, e as estações que só medem de 3 em 3 h precisam de janela maior
const SEARCH_HOURS = 36;
// Uma hora sem leitura nova repete a última leitura conhecida (com aviso) por até 6 h; depois disso a linha some (estação parada)
const CARRY_MAX_MS = 6 * HOUR_MS;

interface Point {
  t: number;
  level: number;
}

// Marcas de hora em hora a partir de "anchor" (anchor, anchor-1h, anchor-2h...). Cada marca usa a leitura mais próxima dentro da tolerância;
// se não houver, repete a última leitura anterior à marca, marcada como "sem leitura nova" (nunca se mostra como se fosse medição da hora).
function marksFrom(points: Point[], anchor: number): HourRow[] {
  const rows: HourRow[] = [];
  for (let i = 0; i <= SEARCH_HOURS; i++) {
    const mark = anchor - i * HOUR_MS;
    let best: Point | null = null;
    let before: Point | null = null;
    for (const p of points) {
      const dist = Math.abs(p.t - mark);
      if (dist <= HOUR_TOLERANCE_MS && (!best || dist < Math.abs(best.t - mark))) best = p;
      if (p.t < mark && (!before || p.t > before.t)) before = p;
    }
    if (best) rows.push({ mark, level: best.level });
    else if (before && mark - before.t <= CARRY_MAX_MS) rows.push({ mark, level: before.level, carriedFrom: before.t });
    else rows.push({ mark, level: null });
  }
  return rows;
}

// Marcas SEMPRE de hora em hora, da mais recente (a hora atual) para a mais antiga, para que a variação entre duas linhas seguidas seja exatamente a da
// última hora (nunca 15, 20 ou 45 min). Preferência pelas horas cheias (21:00, 20:00...). Estações que medem de hora em hora mas em outro minuto (ex.: :30)
// seguem o minuto da própria leitura mais nova (21:30, 20:30...). Vence a fase que tiver mais horas com leitura REAL nas últimas 12; empate fica com a hora cheia.
function hourlyRows(readings: Reading[], now: number = Date.now()): HourRow[] {
  const points: Point[] = readings.map((r) => ({ t: new Date(r.recorded_at).getTime(), level: r.level }));
  if (points.length === 0) return [];
  const newest = points.reduce((m, p) => (p.t > m ? p.t : m), 0);
  // Estação parada (última leitura há mais de 6 h): a lista começa na própria última leitura, em vez de horas vazias até agora
  const ref = now - newest > CARRY_MAX_MS ? newest : now;
  const top = Math.floor(ref / HOUR_MS) * HOUR_MS;
  const own = newest + Math.max(0, Math.floor((ref - newest) / HOUR_MS)) * HOUR_MS;
  const onTheHour = marksFrom(points, top);
  const ownPhase = marksFrom(points, own);
  const real = (rows: HourRow[]) => rows.slice(0, HOURS_TO_SHOW).filter((r) => r.level !== null && r.carriedFrom === undefined).length;
  return real(onTheHour) >= real(ownPhase) ? onTheHour : ownPhase;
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
  // Uma linha por hora. Hora com leitura: mostra o nível medido. Hora SEM leitura nova: repete o último nível conhecido com a etiqueta "sem leitura nova"
  // (a pessoa vê que o rio seguia naquele nível, e que a régua não atualizou). A variação só aparece entre duas horas com leitura REAL, então é sempre a
  // da última hora; nas horas repetidas ela fica em branco para não afirmar uma variação que não foi medida.
  const fmtClock = (ms: number, withDate: boolean) => {
    const d = new Date(ms);
    const time = d.toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
    const sameDay = d.toLocaleDateString('en-CA', { timeZone: TZ }) === todayKey;
    return sameDay || !withDate ? time : `${d.toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' })} ${time}`;
  };
  const all = hourly || [];
  const rows = all
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.level !== null)
    .slice(0, HOURS_TO_SHOW)
    .map(({ r, i }) => {
      const carried = r.carriedFrom !== undefined;
      const older = all[i + 1];
      const delta = !carried && older && older.level !== null && older.carriedFrom === undefined ? (r.level as number) - older.level : null;
      return {
        key: `${r.mark}`,
        label: fmtClock(r.mark, true),
        level: r.level as number,
        delta,
        carried,
        lastAt: carried ? fmtClock(r.carriedFrom as number, true) : ''
      };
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
                <span className="text-[13px] font-semibold whitespace-nowrap text-right" style={{ color: up ? '#F2A65A' : '#7DCB9A' }}>
                  {r.delta === null ? '' : `${up ? '▲ +' : down ? '▼ ' : '■ '}${formatLevel(r.delta)}`}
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
