import React, { useEffect, useMemo, useState } from 'react';
import { fetchBasinRain, BasinRain } from '../data/headwaterRainData';
import { MUTED } from './homeTheme';

// Histórico da chuva nas enchentes da bacia Taquari-Antas (mais uma chuva forte sem enchente, como referência), na aba Histórico.
// Um seletor de data mostra UMA enchente por vez (ou a chuva de agora comparada com todas). Dados de /api/flood-history
// (fonte: registros do @enchentesnotaquari, estações do CEMADEN).

interface FloodEventDTO {
  id: string;
  date: string;
  title: string;
  flood: boolean;
  window: string;
  windowHours: number;
  rain: [string, string, number][];
  peaks: Record<string, number | null>;
  notes?: string;
}

const SUB_ORDER = ['Rio das Antas', 'Rio da Prata', 'Rio Carreiro', 'Rio Guaporé', 'Rio Forqueta', 'Rio Taquari', 'Afluentes menores'];
const CARD = 'rounded-2xl border border-[var(--hm-line)] bg-[var(--hm-a)]';
const mm = (n: number) => `${Math.round(n).toLocaleString('pt-BR')} mm`;
const m2 = (n: number) => `${n.toFixed(2).replace('.', ',')} m`;
const avgOf = (rows: [string, string, number][]) => rows.reduce((s, r) => s + r[2], 0) / rows.length;
const dayBR = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
const dayShort = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

const Bar: React.FC<{ value: number; max: number; tone?: 'accent' | 'muted' | 'warn' }> = ({ value, max, tone = 'accent' }) => (
  <div className="h-2 rounded-full bg-[var(--hm-line)] overflow-hidden" aria-hidden>
    <div
      className="h-full rounded-full"
      style={{ width: `${Math.max(2, Math.min(100, (value / max) * 100))}%`, background: tone === 'accent' ? 'var(--hm-accent)' : tone === 'warn' ? '#D9770A' : '#8A929B' }}
    />
  </div>
);

export const ChuvaEnchentesSection: React.FC = () => {
  const [events, setEvents] = useState<FloodEventDTO[]>([]);
  const [basin, setBasin] = useState<BasinRain | null>(null);
  const [failed, setFailed] = useState(false);
  // 'agora' = chuva de agora × todas as enchentes; senão, o id da enchente escolhida
  const [view, setView] = useState<string>('agora');

  useEffect(() => {
    let alive = true;
    fetch('/api/flood-history')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { if (alive && Array.isArray(d?.events)) setEvents([...d.events].sort((a: FloodEventDTO, b: FloodEventDTO) => b.date.localeCompare(a.date))); })
      .catch(() => { if (alive) setFailed(true); });
    fetchBasinRain().then((b) => { if (alive) setBasin(b); });
    return () => { alive = false; };
  }, []);

  const rows = useMemo(() => events.map((e) => ({ e, avg: avgOf(e.rain) })), [events]);
  const nowEq = basin?.avg72hEq ?? null;
  const scaleMax = useMemo(() => Math.max(1, ...rows.map((r) => r.avg), nowEq ?? 0), [rows, nowEq]);
  const sel = rows.find((r) => r.e.id === view) ?? null;

  if (failed || !rows.length) return null;
  const an = basin?.analog ?? null;

  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
      active ? 'border-[var(--hm-accent)] bg-[var(--hm-accent)] text-[var(--hm-a)]' : 'border-[var(--hm-line)] bg-[var(--hm-a)] hover:border-[var(--hm-accent)]'
    }`;

  return (
    <div className="flex flex-col gap-4" aria-label="Chuva nas enchentes">
      <div>
        <h2 className="text-xl font-extrabold">Chuva nas enchentes</h2>
        <p className={`text-xs ${MUTED} mt-1`}>
          Quanto choveu na bacia do Taquari-Antas em cada enchente registrada. Escolha a data da enchente para ver o histórico dela, ou “Chuva de agora” para compará-la com todas.
        </p>
      </div>

      {/* Seletor por data */}
      <div role="tablist" aria-label="Enchente" className="flex gap-2 overflow-x-auto pb-1">
        <button type="button" role="tab" aria-selected={view === 'agora'} onClick={() => setView('agora')} className={chip(view === 'agora')}>Chuva de agora</button>
        {rows.map(({ e }) => (
          <button key={e.id} type="button" role="tab" aria-selected={view === e.id} onClick={() => setView(e.id)} className={chip(view === e.id)}>
            {dayShort(e.date)}{e.flood ? '' : ' · sem enchente'}
          </button>
        ))}
      </div>

      {/* Chuva de agora × enchentes */}
      {!sel && (
        <div className={`${CARD} px-5 py-4 flex flex-col gap-3`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-xs font-extrabold uppercase tracking-wider">Chuva de agora na bacia</h3>
            <span className={`text-xs ${MUTED}`}>{basin ? `média de ${basin.stations} estações` : 'carregando…'}</span>
          </div>
          {basin ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className={`text-[11px] font-semibold ${MUTED}`}>Últimas 24 h</div>
                  <div className="text-2xl font-extrabold leading-tight">{basin.avg24h === null ? 'N/D' : mm(basin.avg24h)}</div>
                </div>
                <div>
                  <div className={`text-[11px] font-semibold ${MUTED}`}>Últimas 72 h</div>
                  <div className="text-2xl font-extrabold leading-tight">{basin.avg72h === null ? 'N/D' : mm(basin.avg72h)}</div>
                </div>
              </div>
              <p className="text-sm leading-snug">
                {an
                  ? an.ratio >= 1
                    ? <>A chuva das últimas 72 h já chegou a <b>{Math.round(an.ratio * 100)}%</b> da {an.flood ? 'enchente' : 'chuva'} de <b>{dayBR(an.date)}</b>{an.flood ? ' — igual ou maior' : ''}.</>
                    : <>A chuva das últimas 72 h está em <b>{Math.round(an.ratio * 100)}%</b> da {an.flood ? 'enchente' : 'chuva'} de <b>{dayBR(an.date)}</b>.</>
                  : <span className={MUTED}>A chuva de agora ainda está longe de todos os eventos registrados.</span>}
              </p>
              {basin.projected !== null && (
                <p className="text-sm leading-snug border-t border-[var(--hm-line)] pt-2">
                  <span className={`text-[11px] font-extrabold uppercase tracking-wide ${MUTED}`}>Com a previsão · </span>
                  {basin.analogProjected
                    ? <>se a previsão dos modelos se confirmar ({mm(basin.projected)} somando as últimas 24 h e as próximas 72 h), a chuva chega a <b>{Math.round(basin.analogProjected.ratio * 100)}%</b> da {basin.analogProjected.flood ? 'enchente' : 'chuva'} de <b>{dayBR(basin.analogProjected.date)}</b>. É uma estimativa: o modelo pode errar.</>
                    : <span className={MUTED}>mesmo somando a previsão ({mm(basin.projected)}), a chuva fica longe dos eventos registrados.</span>}
                </p>
              )}
            </>
          ) : (
            <p className={`text-sm ${MUTED}`}>Não foi possível carregar a chuva de agora.</p>
          )}
          <ul className="flex flex-col gap-2 pt-1">
            {basin && (
              <li className="flex flex-col gap-1">
                <div className="flex justify-between text-xs font-bold"><span>Agora (últimas 72 h, na escala do CEMADEN)</span><span>{nowEq === null ? 'N/D' : mm(nowEq)}</span></div>
                <Bar value={nowEq ?? 0} max={scaleMax} tone="warn" />
              </li>
            )}
            {rows.map(({ e, avg }) => (
              <li key={`bar-${e.id}`} className="flex flex-col gap-1">
                <div className="flex justify-between text-xs"><span className="truncate pr-2">{dayShort(e.date)}{e.flood ? '' : ' (sem enchente)'}</span><span className="font-bold shrink-0">{mm(avg)}</span></div>
                <Bar value={avg} max={scaleMax} tone={e.flood ? 'accent' : 'muted'} />
              </li>
            ))}
          </ul>
          <p className={`text-[11px] ${MUTED}`}>A comparação usa sempre a chuva das últimas 72 h. As nossas estações medem menos que os pluviômetros do CEMADEN nos temporais (em 29/09/2026: 106 contra 152 mm), então a chuva de agora é convertida para a escala do CEMADEN antes de entrar nas barras.</p>
        </div>
      )}

      {/* Uma enchente por vez */}
      {sel && (() => {
        const { e, avg } = sel;
        const laj = e.peaks.lajeado ?? e.peaks.estrela ?? null;
        const top = [...e.rain].sort((a, b) => b[2] - a[2])[0];
        const maxStation = Math.max(...e.rain.map((r) => r[2]));
        const groups = SUB_ORDER.map((name) => {
          const g = e.rain.filter((r) => r[0] === name).sort((a, b) => b[2] - a[2]);
          return g.length ? { name, g, avg: avgOf(g) } : null;
        }).filter((x): x is { name: string; g: [string, string, number][]; avg: number } => !!x);
        return (
          <article className={`${CARD} px-5 py-4 flex flex-col gap-4`}>
            <div>
              <h3 className="text-base font-extrabold leading-tight">{e.title}</h3>
              <p className={`text-xs ${MUTED} mt-0.5`}>Chuva: {e.window}</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div><div className={`text-[11px] font-semibold ${MUTED}`}>Média da bacia</div><div className="text-xl font-extrabold leading-tight">{mm(avg)}</div></div>
              <div><div className={`text-[11px] font-semibold ${MUTED}`}>Maior estação</div><div className="text-xl font-extrabold leading-tight">{mm(top[2])}</div><div className={`text-[11px] ${MUTED} truncate`}>{top[1]}</div></div>
              <div><div className={`text-[11px] font-semibold ${MUTED}`}>Cota em Lajeado</div><div className="text-xl font-extrabold leading-tight">{laj === null ? '—' : m2(laj)}</div><div className={`text-[11px] ${MUTED}`}>{e.flood ? 'pico' : 'sem enchente'}</div></div>
              <div><div className={`text-[11px] font-semibold ${MUTED}`}>Estações</div><div className="text-xl font-extrabold leading-tight">{e.rain.length}</div></div>
            </div>
            {e.notes && <p className={`text-xs leading-snug ${MUTED}`}>{e.notes}</p>}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
              {groups.map((grp) => (
                <div key={grp.name} className="flex flex-col gap-1.5">
                  <div className="flex justify-between text-xs font-extrabold uppercase tracking-wide"><span>{grp.name}</span><span>média {mm(grp.avg)}</span></div>
                  <ul className="flex flex-col gap-1">
                    {grp.g.map((r) => (
                      <li key={`${grp.name}-${r[1]}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 text-xs">
                        <span className="truncate notranslate" translate="no">{r[1]}</span>
                        <span className="font-bold text-right">{mm(r[2])}</span>
                        <span className="col-span-2"><Bar value={r[2]} max={maxStation} tone={r[2] >= avg ? 'accent' : 'muted'} /></span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </article>
        );
      })()}

      <p className={`text-[11px] leading-snug ${MUTED}`}>
        Fonte: registros do perfil @enchentesnotaquari (trabalho voluntário). Chuva: estações do CEMADEN (exceto “afluentes menores”); cotas: Ceran, SGB e prefeituras. Cada enchente tem uma combinação própria de fatores (chão encharcado, chuva anterior, rios cheios): use como referência, não como previsão exata.
      </p>
    </div>
  );
};
