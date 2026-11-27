import React, { useMemo } from 'react';
import { fetchStation, type StationData } from './api';
import { ViewCtx, useLoad } from './ctx';
import { TileChart } from './charts';
import { HOUR, fmt } from './stats';
import { COLOR, Empty, Notice, Panel, Stat } from './ui';

/**
 * Estado da bacia: o quanto a chuva dos dias anteriores ainda "pesa" e a umidade do solo, comparados com os últimos 60 dias guardados.
 * Índice de chuva antecedente (IPA): soma da chuva de cada dia, com peso que cai 15% por dia (k = 0,85), fórmula clássica de hidrologia.
 * Não há limite calibrado para "solo saturado" nesta bacia: por isso o painel compara com o próprio histórico guardado, sem rotular saturação.
 */
const K = 0.85;
const WINDOW_DAYS = 60;
const SHOW_DAYS = 30;

// Brasília é UTC-3 o ano todo (sem horário de verão desde 2019)
const dayKey = (t: number) => Math.floor((t - 3 * HOUR) / (24 * HOUR));

export function EstadoBaciaPanel({ ctx }: { ctx: ViewCtx }) {
  const { city } = ctx;
  const st = useLoad<StationData>(city ? () => fetchStation(city.id, WINDOW_DAYS) : null, [city?.id]);
  const m = useMemo(() => (st ? build(st) : null), [st]);

  return (
    <Panel accent={COLOR.soil} kicker="Estado" title={city ? `da bacia em ${city.name}` : 'da bacia'}
      subtitle="Quanto a chuva dos últimos dias ainda pesa e como está a umidade do solo, comparados com os últimos 60 dias guardados. Solo úmido faz a mesma chuva virar mais água no rio.">
      {st === undefined && <Empty loading>Calculando…</Empty>}
      {st === null && <Empty>Sem dados guardados desta estação.</Empty>}
      {st && !m && <Empty>Poucos dias de chuva guardados para calcular. São necessários pelo menos 15 dias.</Empty>}
      {st && !st.full && <Notice tone="warn">Rotas novas ainda não publicadas: a janela de dados é curta e este painel não tem base para calcular.</Notice>}
      {m && (
        <div className="flex flex-col gap-3">
          <div className="grid auto-rows-fr grid-cols-2 gap-2.5 md:grid-cols-4">
            <Stat tile center label="Chuva antecedente" value={fmt(m.api, 0)} unit="mm" color={COLOR.soil}
              hint={`mais úmido que ${fmt(m.apiPct, 0)}% dos últimos ${m.apiDays} dias`} aside={<TileChart data={m.apiSeries} color={COLOR.soil} title="Índice de chuva antecedente" />} />
            <Stat tile center label="Chuva em 7 dias" value={fmt(m.r7, 0)} unit="mm" color={COLOR.level} hint="soma dos últimos 7 dias" />
            <Stat tile center label="Chuva em 15 dias" value={fmt(m.r15, 0)} unit="mm" color={COLOR.rain} hint="soma dos últimos 15 dias" />
            <Stat tile center label="Solo profundo (9–27 cm)" value={m.soil != null ? fmt(m.soil, 0) : 'N/D'} unit="%" color={COLOR.flow}
              hint={m.soilPct != null ? `mais úmido que ${fmt(m.soilPct, 0)}% das leituras dos últimos ${WINDOW_DAYS} dias` : 'sem leitura de solo'} />
          </div>
          <div className="text-[11.5px] leading-snug text-[var(--hm-muted)]">
            Como é calculado: a chuva de cada dia entra com peso 1 hoje, 0,85 ontem, 0,72 anteontem e assim por diante. O número em milímetros é essa soma. A porcentagem compara o dia de hoje com os outros {m.apiDays} dias guardados: não é um limite de saturação, é uma comparação com o que já aconteceu aqui.
          </div>
        </div>
      )}
    </Panel>
  );
}

function build(s: StationData) {
  // chuva de cada dia = soma das chuvas horárias (só dias com pelo menos 20 horas de leitura)
  const byDay = new Map<number, { mm: number; n: number }>();
  for (const w of s.weather) {
    if (w.rain1h === null) continue;
    const k = dayKey(w.t);
    const e = byDay.get(k) ?? { mm: 0, n: 0 };
    e.mm += w.rain1h; e.n += 1; byDay.set(k, e);
  }
  const keys = [...byDay.keys()].sort((a, b) => a - b);
  if (keys.length < 15) return null;
  const todayKey = keys[keys.length - 1];
  // índice de cada dia (dia sem leitura completa quebra a sequência: não é preenchido com zero)
  const apiAt = (k: number): number | null => {
    let sum = 0;
    for (let i = 0; i < WINDOW_DAYS; i++) {
      const e = byDay.get(k - i);
      if (!e || e.n < 20) { if (i < 15) return null; break; }
      sum += e.mm * Math.pow(K, i);
    }
    return sum;
  };
  const series = keys.slice(-SHOW_DAYS).map((k) => ({ k, v: apiAt(k) })).filter((p): p is { k: number; v: number } => p.v !== null);
  if (series.length < 8) return null;
  const today = series[series.length - 1];
  const below = series.filter((p) => p.v < today.v).length;
  const sum = (d: number) => { let t = 0; for (let i = 0; i < d; i++) t += byDay.get(todayKey - i)?.mm ?? 0; return t; };
  const soils = s.weather.map((w) => w.soil9_27).filter((v): v is number => v !== null);
  const soil = soils.length ? soils[soils.length - 1] * 100 : null; // o banco guarda fração (0,3); a tela mostra %
  const soilPct = soil != null && soils.length > 24 ? (soils.filter((v) => v * 100 < soil).length / soils.length) * 100 : null;
  return {
    api: today.v, apiPct: (below / series.length) * 100, apiDays: series.length, r7: sum(7), r15: sum(15), soil, soilPct,
    apiSeries: series.map((p) => ({ t: (p.k * 24 + 3) * HOUR, v: p.v })),
  };
}
