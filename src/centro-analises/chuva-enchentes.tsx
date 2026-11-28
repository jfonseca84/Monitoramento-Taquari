import React, { useMemo, useState } from 'react';
import { useLoad } from './ctx';
import { SubBasinRainChart } from './charts';
import { SIT, levelColor, rainColor } from './situacao';
import { COLOR, Empty, Legend, MiniBars, Notice, Panel, Stat } from './ui';

// Histórico da chuva em cada enchente da bacia Taquari-Antas, com a cota que o Lajeado atingiu.
// Fonte: registros do @enchentesnotaquari (estações do CEMADEN, exceto "afluentes menores"; cotas: Ceran, SGB e prefeituras). Vem de /api/flood-history.

interface FloodDTO {
  id: string; date: string; title: string; flood: boolean; window: string; windowHours: number;
  rain: [string, string, number][]; peaks: Record<string, number | null>; notes?: string;
}

const SUB_ORDER = ['Rio das Antas', 'Rio da Prata', 'Rio Carreiro', 'Rio Guaporé', 'Rio Forqueta', 'Rio Taquari', 'Afluentes menores'];
const mm = (n: number) => `${Math.round(n).toLocaleString('pt-BR')} mm`;
const m2 = (n: number) => `${n.toFixed(2).replace('.', ',')} m`;
const avgOf = (rows: [string, string, number][]) => rows.reduce((s, r) => s + r[2], 0) / rows.length;
const dmy = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const TILE_COLORS = [COLOR.level, COLOR.rain, COLOR.flow, COLOR.proj, COLOR.muted, COLOR.soil];
const lajPeak = (e: FloodDTO) => e.peaks.lajeado ?? e.peaks.estrela ?? null;
// cor de cada enchente = a gravidade dela: a cota que o Lajeado atingiu (15 m atenção, 17 m alerta, 19 m inundação) ou, sem cota, a chuva média da bacia
const LAJ_TH = { attention: 15, alert: 17, flood: 19 };
const eventColor = (e: FloodDTO) => { const l = lajPeak(e); return l !== null ? levelColor(l, LAJ_TH) : rainColor(avgOf(e.rain), '72h'); };

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--hm-line)]" aria-hidden>
      <div className="h-full rounded-full" style={{ width: `${Math.max(2, Math.min(100, (value / max) * 100))}%`, background: color }} />
    </div>
  );
}

export function ChuvaEnchentesPanel() {
  const events = useLoad<FloodDTO[]>(() => fetch('/api/flood-history').then((r) => (r.ok ? r.json() : null)).then((d) => (d && Array.isArray(d.events) ? d.events : null)).catch(() => null), []);
  const list = useMemo(() => [...(events ?? [])].sort((a, b) => b.date.localeCompare(a.date)), [events]);
  const [sel, setSel] = useState<string | null>(null);
  const ev = list.find((e) => e.id === sel) ?? list[0] ?? null;

  const evColor = ev ? eventColor(ev) : SIT.ok;
  const detail = useMemo(() => {
    if (!ev) return null;
    const avg = avgOf(ev.rain);
    const top = [...ev.rain].sort((a, b) => b[2] - a[2])[0];
    const groups = SUB_ORDER.map((name) => {
      const g = ev.rain.filter((r) => r[0] === name);
      return g.length ? { name, g: [...g].sort((a, b) => b[2] - a[2]), avg: avgOf(g) } : null;
    }).filter((x): x is { name: string; g: [string, string, number][]; avg: number } => !!x);
    return { avg, top, groups, maxStation: Math.max(...ev.rain.map((r) => r[2])), laj: lajPeak(ev) };
  }, [ev]);


  return (
    <Panel accent={COLOR.proj} kicker="Chuva" title="nas enchentes de Lajeado"
      subtitle="Quanto choveu na bacia em cada enchente registrada e até onde o Lajeado subiu. É o histórico usado para comparar a chuva de agora. Clique no card da enchente para ver, logo abaixo, a chuva por sub-bacia e por estação daquela data.">
      {events === undefined && <Empty loading>Carregando…</Empty>}
      {events === null && <Notice tone="warn">A rota <code>/api/flood-history</code> ainda não foi publicada no servidor.</Notice>}
      {ev && detail && (
        <>
          {/* Seletor: um cartão por enchente, no estilo dos Indicadores do período. Clique para ver a chuva daquela data logo abaixo */}
          <div className="mb-2 text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]">Escolha a enchente</div>
          <div role="tablist" aria-label="Enchente" className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
            {list.map((e, i) => {
              const a = avgOf(e.rain);
              const laj = lajPeak(e);
              const on = e.id === ev.id;
              // uma barra por estação, agrupadas por sub-bacia: mostra onde choveu mais
              const bars = SUB_ORDER.flatMap((n) => e.rain.filter((r) => r[0] === n).map((r) => r[2]));
              return (
                <button key={e.id} type="button" role="tab" aria-selected={on} onClick={() => setSel(e.id)}
                  className={`relative cursor-pointer rounded-[6px] text-left transition-all ${on ? 'ring-2 ring-[#3B9BF0] ring-offset-2 ring-offset-[var(--hm-a)]' : 'opacity-85 hover:opacity-100'}`}>
                  <Stat tile big centerText label={<span className="text-[17px] font-black normal-case leading-none tracking-normal text-[var(--hm-text)]">{dmy(e.date)}</span>} value={String(Math.round(a))} unit="mm"
                    color={eventColor(e)}
                    hint={<span>Lajeado: <b>{laj === null ? '—' : m2(laj)}</b>{e.flood ? '' : ' · sem enchente'}</span>}
                    aside={<MiniBars values={bars} color={eventColor(e)} />} />
                  <span className="absolute right-2 top-2 rounded-full bg-black/30 px-2 py-0.5 text-[10px] font-extrabold leading-none text-white">{e.windowHours} h</span>
                </button>
              );
            })}
          </div>

          {/* Detalhe da enchente escolhida */}
          <div className="mt-4 border-t border-[var(--hm-line)] pt-4">
            <div className="mb-2 text-[13px] font-extrabold">{ev.title}</div>
            <p className="mb-3 text-[12px] text-[var(--hm-muted)]">Chuva: {ev.window}</p>
            <div className="mb-3 grid grid-cols-2 gap-2.5 md:grid-cols-4">
              <Stat tile label="Média da bacia" value={String(Math.round(detail.avg))} unit="mm" big color={evColor} />
              <Stat tile label={`Maior estação · ${detail.top[1]}`} value={String(Math.round(detail.top[2]))} unit="mm" big color={evColor} />
              <Stat tile label="Cota em Lajeado" value={detail.laj === null ? '—' : detail.laj.toFixed(2).replace('.', ',')} unit={detail.laj === null ? '' : 'm'} big color={evColor} />
              <Stat tile label="Estações" value={String(ev.rain.length)} unit="" big color={evColor} />
            </div>
            {ev.notes && <p className="mb-3 text-[12px] leading-snug text-[var(--hm-muted)]">{ev.notes}</p>}
            <div className="mb-4 rounded-xl border border-[var(--hm-line)] bg-[var(--hm-a)] p-3.5">
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[11.5px] font-extrabold uppercase tracking-wide">Chuva por sub-bacia</span>
                <Legend items={[{ label: 'Média da sub-bacia', color: COLOR.rain }, { label: 'Maior estação', color: COLOR.proj }]} />
              </div>
              <SubBasinRainChart basinAvg={detail.avg} rows={detail.groups.map((g) => ({ name: g.name.replace(/^Rio /, '').replace('Afluentes menores', 'Afluentes'), avg: g.avg, max: g.g[0][2], maxName: g.g[0][1] }))} />
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {detail.groups.map((grp) => (
                <div key={grp.name} className="flex flex-col gap-2 rounded-xl border border-[var(--hm-line)] bg-[var(--hm-a)] p-3.5">
                  <div className="flex items-baseline justify-between gap-2 border-b border-[var(--hm-line)] pb-1.5">
                    <span className="text-[11.5px] font-extrabold uppercase tracking-wide">{grp.name}</span>
                    <span className="text-[11px] text-[var(--hm-muted)]">média <b className="text-[13px] text-[var(--hm-text)]">{mm(grp.avg)}</b></span>
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {grp.g.map((r) => (
                      <li key={`${grp.name}-${r[1]}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 text-[12px]">
                        <span className="truncate notranslate" translate="no">{r[1]}</span>
                        <b className="text-right">{mm(r[2])}</b>
                        <span className="col-span-2"><Bar value={r[2]} max={detail.maxStation} color={r[2] >= detail.avg ? COLOR.rain : 'var(--hm-muted)'} /></span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-snug text-[var(--hm-muted)]">
              Fonte: @enchentesnotaquari (trabalho voluntário); chuva do CEMADEN, cotas da Ceran, SGB e prefeituras. Cada enchente tem uma combinação própria de fatores (solo encharcado, chuva anterior, rios cheios): serve de referência, não de previsão exata.
            </p>
          </div>
        </>
      )}
    </Panel>
  );
}
