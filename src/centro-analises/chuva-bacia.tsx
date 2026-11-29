import React, { useMemo } from 'react';
import { BasinRain, BasinRainHistory, fetchBasinRain, fetchBasinRainHistory } from '../data/headwaterRainData';
import { BasinRainHistoryChart } from './charts';
import { useLoad } from './ctx';
import { fmt } from './stats';
import { SIT_COLORS, rainColor, sitFrom } from './situacao';
import { COLOR, Empty, Legend, Notice, Panel, Stat, useFillHeight } from './ui';

// Chuva média da bacia ao longo do tempo × as enchentes registradas. As linhas tracejadas são as enchentes já medidas pelo
// @enchentesnotaquari (pluviômetros do CEMADEN), convertidas para a escala das nossas estações (70%, igual aos avisos do site).
const OWN_SCALE = 0.7;

interface FloodDTO { id: string; date: string; title: string; flood: boolean; rain: [string, string, number][] }

const dm = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const dmy = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export function ChuvaBaciaPanel() {
  // espaço até o fim da tela a partir daqui: o gráfico usa o que sobra depois dos indicadores e da legenda (a lista de chuvas fica abaixo, rolando)
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(260, 0);
  const chartH = Math.min(fillH > 560 ? 345 : 285, Math.max(170, fillH - 150));
  const hist = useLoad<BasinRainHistory>(() => fetchBasinRainHistory(), []);
  const now = useLoad<BasinRain>(() => fetchBasinRain(), []);
  const events = useLoad<FloodDTO[]>(() => fetch('/api/flood-history').then((r) => (r.ok ? r.json() : null)).then((d) => (d && Array.isArray(d.events) ? d.events : null)).catch(() => null), []);

  const refs = useMemo(() => (events ?? []).map((e) => ({
    label: `${dm(e.date)}${e.flood ? '' : ' (sem enchente)'}`,
    mm: (e.rain.reduce((s, r) => s + r[2], 0) / e.rain.length) * OWN_SCALE,
    flood: e.flood
  })).sort((a, b) => a.mm - b.mm), [events]);

  const chart = useMemo(() => (hist?.points ?? []).map((p) => ({ t: p.t, v72: p.avg72h, v24: p.avg24h })), [hist]);

  // Episódios de chuva forte guardados: o pico de cada dia em que a média de 72 h passou de 50 mm
  const peaks = useMemo(() => {
    const byDay = new Map<string, { day: string; max72: number; max24: number }>();
    for (const p of hist?.points ?? []) {
      const day = new Date(p.t).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
      const e = byDay.get(day) ?? { day, max72: 0, max24: 0 };
      e.max72 = Math.max(e.max72, p.avg72h ?? 0);
      e.max24 = Math.max(e.max24, p.avg24h);
      byDay.set(day, e);
    }
    return [...byDay.values()].filter((d) => d.max72 >= 50).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 12);
  }, [hist]);

  const since = chart.length ? new Date(chart[0].t).toLocaleDateString('pt-BR') : null;
  const an = now?.analog ?? null;

  return (
    <Panel accent={COLOR.rain} kicker="Chuva" title="média da bacia × enchentes registradas"
      subtitle={`Média hora a hora das ${hist?.stations ?? 25} estações a montante de Lajeado${since ? `, desde ${since}` : ''}. As linhas tracejadas mostram o quanto choveu em cada enchente já registrada (convertido para a escala das nossas estações). Quando a curva azul chega nelas, a chuva é do tamanho daquela enchente.`}>
      {hist === undefined && <Empty loading>Carregando…</Empty>}
      {hist === null && <Notice tone="warn">A rota <code>/api/analise/chuva-bacia-historico</code> ainda não foi publicada no servidor.</Notice>}
      {hist && chart.length === 0 && <Empty>Ainda não há leituras suficientes (mínimo de 5 estações por hora).</Empty>}
      {hist && chart.length > 0 && (
        <>
          <div ref={fillRef} className="mb-3 grid grid-cols-2 gap-2.5 md:grid-cols-4">
            <Stat tile label="Agora · 24 h" value={fmt(now?.avg24h, 1)} unit="mm" big color={rainColor(now?.avg24h, '24h')} />
            <Stat tile label="Agora · 72 h" value={fmt(now?.avg72h, 1)} unit="mm" big color={rainColor(now?.avg72h, '72h')} />
            <Stat tile label="Estações acima de 50 mm" value={now ? `${now.n50}/${now.stations}` : '—'} unit="" big color={SIT_COLORS[sitFrom(now ? (now.n50 / Math.max(1, now.stations)) * 100 : null, [10, 30, 60])]} />
            <Stat tile label="Parecida com" value={an ? `${Math.round(an.ratio * 100)}%` : '—'} unit={an ? `de ${dm(an.date)}` : ''} big color={SIT_COLORS[sitFrom(an ? an.ratio * 100 : null, [50, 75, 100])]} />
          </div>
          <Legend items={[{ label: 'Média da bacia, últimas 72 h', color: COLOR.rain }, { label: 'Últimas 24 h', color: COLOR.proj }, { label: 'Enchente registrada', color: '#C0392B' }, { label: 'Chuva forte sem enchente', color: '#8A929B' }]} />
          <BasinRainHistoryChart data={chart} refs={refs} height={chartH} />
          {peaks.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]">Maiores chuvas guardadas (dias com média de 72 h acima de 50 mm)</div>
              <ul className="grid grid-cols-1 gap-x-6 gap-y-1 text-[12.5px] sm:grid-cols-2">
                {peaks.map((d) => (
                  <li key={d.day} className="flex justify-between gap-3 border-b border-[var(--hm-line)] py-1">
                    <span className="font-semibold">{dmy(d.day)}</span>
                    <span className="text-[var(--hm-muted)]">72 h: <b className="text-[var(--hm-text)]">{fmt(d.max72, 0)} mm</b> · 24 h: <b className="text-[var(--hm-text)]">{fmt(d.max24, 0)} mm</b></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-3 text-[11px] leading-snug text-[var(--hm-muted)]">
            Antes de 24/09/2026 poucas estações tinham leitura (10 a 17 por hora), então a média desse período é menos firme. As enchentes de jun/2025, 22/07 e 29/07/2026 aparecem só como linhas de referência: o site não guardava a chuva nessas datas.
          </p>
        </>
      )}
    </Panel>
  );
}
