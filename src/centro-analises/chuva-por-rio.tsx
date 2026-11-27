import React from 'react';
import { fetchRainByRiver, type RainByRiver } from './api-prev';
import { useLoad } from './ctx';
import { fmt } from './stats';
import { COLOR, Empty, Legend, Notice, Panel } from './ui';

/** Chuva rio a rio: medida nas últimas 72 h e prevista nas próximas 72 h, na média das estações de cada rio. */
export function ChuvaPorRioPanel() {
  const data = useLoad<RainByRiver>(() => fetchRainByRiver(), []);
  const groups = (data?.groups ?? []).filter((g) => g.observed72h !== null || g.forecast72h !== null);
  const max = Math.max(10, ...groups.flatMap((g) => [g.observed72h ?? 0, g.forecast72hMax ?? g.forecast72h ?? 0]));
  return (
    <Panel accent={COLOR.proj} kicker="Chuva" title="rio a rio"
      subtitle="Média das estações de cada rio: o que já choveu nas últimas 72 h (azul) e o que os modelos preveem para as próximas 72 h (laranja, com a faixa entre o menor e o maior modelo). Mostra onde a chuva se concentra, não é média de área.">
      {data === undefined && <Empty loading>Carregando…</Empty>}
      {data === null && <Notice tone="warn">A rota <code>/api/analise/chuva-por-rio</code> ainda não foi publicada no servidor.</Notice>}
      {data && groups.length === 0 && <Empty>Nenhuma estação com chuva medida ou prevista agora.</Empty>}
      {data && groups.length > 0 && (
        <>
          <Legend items={[{ label: 'Medida nas últimas 72 h', color: COLOR.level }, { label: 'Prevista nas próximas 72 h', color: COLOR.proj }]} />
          <div className="mt-2 flex flex-col gap-2.5">
            {groups.map((g) => (
              <div key={g.river} className="grid grid-cols-[minmax(0,180px)_1fr] items-center gap-3" title={g.stations.map((s) => s.name).join(', ')}>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-bold">{g.river}</div>
                  <div className="text-[11px] text-[var(--hm-muted)]">{g.stations.length} {g.stations.length === 1 ? 'estação' : 'estações'}</div>
                </div>
                <div className="flex flex-col gap-1">
                  <Bar value={g.observed72h} max={max} color={COLOR.level} label="medida" />
                  <Bar value={g.forecast72h} max={max} color={COLOR.proj} label="prevista" lo={g.forecast72hMin} hi={g.forecast72hMax} />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}

function Bar({ value, max, color, label, lo, hi }: { value: number | null; max: number; color: string; label: string; lo?: number | null; hi?: number | null }) {
  const w = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-3 flex-1 overflow-hidden rounded-full bg-[var(--hm-line-soft)]">
        {value !== null && <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: w(value), background: color }} />}
        {lo != null && hi != null && hi - lo > 0.5 && <div className="absolute inset-y-[3px] rounded-full bg-black/35" style={{ left: w(lo), width: `calc(${w(hi)} - ${w(lo)})` }} />}
      </div>
      <span className="w-[96px] shrink-0 text-right text-[12px] font-extrabold tabular-nums" aria-label={label}>{value === null ? 'N/D' : `${fmt(value, 0)} mm`}{hi != null && lo != null && hi - lo > 0.5 ? <span className="ml-1 text-[10.5px] font-semibold text-[var(--hm-muted)]">({fmt(lo, 0)}–{fmt(hi, 0)})</span> : null}</span>
    </div>
  );
}
