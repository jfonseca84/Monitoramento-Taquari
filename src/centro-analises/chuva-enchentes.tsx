import React, { useMemo, useState } from 'react';
import { useLoad } from './ctx';
import { COLOR, Empty, Notice, Panel, Stat } from './ui';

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
const lajPeak = (e: FloodDTO) => e.peaks.lajeado ?? e.peaks.estrela ?? null;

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

  const maxAvg = Math.max(1, ...list.map((e) => avgOf(e.rain)));

  return (
    <Panel accent={COLOR.proj} kicker="Chuva" title="nas enchentes de Lajeado"
      subtitle="Quanto choveu na bacia em cada enchente registrada e até onde o Lajeado subiu. É o histórico usado para comparar a chuva de agora. Escolha uma enchente para ver a chuva por sub-bacia e por estação.">
      {events === undefined && <Empty loading>Carregando…</Empty>}
      {events === null && <Notice tone="warn">A rota <code>/api/flood-history</code> ainda não foi publicada no servidor.</Notice>}
      {ev && detail && (
        <>
          {/* Todas as enchentes lado a lado */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-[12.5px]">
              <thead className="text-[10.5px] uppercase tracking-[0.06em] text-[var(--hm-muted)]">
                <tr>
                  <th className="py-1.5 pr-3 font-extrabold">Evento</th>
                  <th className="py-1.5 pr-3 font-extrabold">Janela da chuva</th>
                  <th className="py-1.5 pr-3 font-extrabold">Média da bacia</th>
                  <th className="py-1.5 font-extrabold">Cota em Lajeado</th>
                </tr>
              </thead>
              <tbody>
                {list.map((e) => {
                  const a = avgOf(e.rain);
                  const laj = lajPeak(e);
                  const on = e.id === ev.id;
                  return (
                    <tr key={e.id} onClick={() => setSel(e.id)} className={`cursor-pointer border-t border-[var(--hm-line)] ${on ? 'bg-[var(--hm-b)]' : 'hover:bg-[var(--hm-b)]'}`} aria-selected={on}>
                      <td className="py-2 pr-3 font-bold whitespace-nowrap">{dmy(e.date)}{e.flood ? '' : ' (sem enchente)'}</td>
                      <td className="py-2 pr-3 text-[var(--hm-muted)]">{e.windowHours} h</td>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2"><b className="w-[58px] shrink-0">{mm(a)}</b><div className="w-full min-w-[80px]"><Bar value={a} max={maxAvg} color={e.flood ? COLOR.rain : 'var(--hm-muted)'} /></div></div>
                      </td>
                      <td className="py-2 font-bold">{laj === null ? '—' : m2(laj)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Detalhe da enchente escolhida */}
          <div className="mt-4 border-t border-[var(--hm-line)] pt-4">
            <div className="mb-2 text-[13px] font-extrabold">{ev.title}</div>
            <p className="mb-3 text-[12px] text-[var(--hm-muted)]">Chuva: {ev.window}</p>
            <div className="mb-3 grid grid-cols-2 gap-2.5 md:grid-cols-4">
              <Stat tile label="Média da bacia" value={String(Math.round(detail.avg))} unit="mm" big color={COLOR.rain} />
              <Stat tile label={`Maior estação · ${detail.top[1]}`} value={String(Math.round(detail.top[2]))} unit="mm" big color={COLOR.proj} />
              <Stat tile label="Cota em Lajeado" value={detail.laj === null ? '—' : detail.laj.toFixed(2).replace('.', ',')} unit={detail.laj === null ? '' : 'm'} big color={COLOR.level} />
              <Stat tile label="Estações" value={String(ev.rain.length)} unit="" big color={COLOR.level} />
            </div>
            {ev.notes && <p className="mb-3 text-[12px] leading-snug text-[var(--hm-muted)]">{ev.notes}</p>}
            <div className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
              {detail.groups.map((grp) => (
                <div key={grp.name} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-[11px] font-extrabold uppercase tracking-wide"><span>{grp.name}</span><span>média {mm(grp.avg)}</span></div>
                  <ul className="flex flex-col gap-1">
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
