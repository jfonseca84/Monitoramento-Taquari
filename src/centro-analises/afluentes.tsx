import React from 'react';
import { PROPAGATION_REACHES } from '../data/propagacaoSGB';
import { fetchStation, type LevelPoint } from './api';
import { ViewCtx, useLoad } from './ctx';
import { estimateLag } from './stats';
import { COLOR, Empty, Notice, Panel, Pill } from './ui';

/**
 * Afluentes e remanso, só com o que está guardado.
 *  - Afluentes: quanto tempo a variação do nível leva de cada afluente (ou rio acima) até a estação de jusante, medido por correlação.
 *    O tempo publicado pelo SGB aparece ao lado quando existe. A posição da confluência é pela ordem dos rios, não por medição.
 *  - Remanso (baixo Taquari): o nível de Porto Mariante e Taquari acompanha mais o rio de cima (Lajeado) ou o rio de baixo (Porto Alegre)?
 *    Se acompanha mais o de baixo, o nível ali pode estar sendo segurado pelo Guaíba e a projeção só pelo rio de cima erra.
 */
const WINDOW_DAYS = 60;

interface Pair { up: string; down: string; note: string }
const PAIRS: Pair[] = [
  { up: 'passocarreiro', down: 'mucum', note: 'Rio Carreiro entra no Taquari' },
  { up: 'linhacolombo', down: 'encantado', note: 'Rio Guaporé entra no Taquari' },
  { up: 'barradofao', down: 'forqueta', note: 'Rio Forqueta, de cima para baixo' },
  { up: 'forqueta', down: 'lajeado', note: 'Rio Forqueta chega ao Taquari' },
  { up: 'lajeado', down: 'bomretirodosul', note: 'Taquari, trecho publicado' },
  { up: 'bomretirodosul', down: 'portomariante', note: 'Taquari, trecho publicado' },
];

const SLUGS = [...new Set(PAIRS.flatMap((p) => [p.up, p.down]).concat(['portoalegre', 'taquari']))];

interface Row { pair: Pair; lag: ReturnType<typeof estimateLag>; published: number | null; reason: string | null }
interface Backwater { slug: string; label: string; upLag: ReturnType<typeof estimateLag>; downLag: ReturnType<typeof estimateLag> }

export function AfluentesPanel({ ctx }: { ctx: ViewCtx }) {
  const { bySlug } = ctx;
  const data = useLoad<{ rows: Row[]; back: Backwater[] }>(bySlug.size ? async () => {
    const levels: Record<string, LevelPoint[]> = {};
    await Promise.all(SLUGS.map(async (s) => { const c = bySlug.get(s); if (c) levels[s] = (await fetchStation(c.id, WINDOW_DAYS))?.levels ?? []; }));
    const rows: Row[] = PAIRS.map((p) => {
      const up = levels[p.up], down = levels[p.down];
      const published = PROPAGATION_REACHES.find((r) => r.from === p.up && r.to === p.down)?.lagHours ?? null;
      if (!up || !down) return { pair: p, lag: null, published, reason: 'Estação sem dados guardados' };
      const lag = estimateLag(up, down, 36);
      return { pair: p, lag, published, reason: lag ? null : 'Dados insuficientes ou sem variação para medir' };
    });
    const back: Backwater[] = ['portomariante', 'taquari'].map((s) => ({
      slug: s, label: bySlug.get(s)?.name ?? s,
      upLag: levels.lajeado && levels[s] ? estimateLag(levels.lajeado, levels[s], 36) : null,
      downLag: levels.portoalegre && levels[s] ? estimateLag(levels.portoalegre, levels[s], 12) : null,
    }));
    return { rows, back };
  } : null, [bySlug.size]);
  const name = (s: string) => bySlug.get(s)?.name ?? s;

  return (
    <Panel accent={COLOR.flow} kicker="Afluentes" title="e remanso no baixo Taquari"
      subtitle={`Quanto tempo a variação do nível leva de um ponto ao seguinte, medido nos últimos ${WINDOW_DAYS} dias guardados, ao lado do tempo publicado pelo SGB quando existe.`}>
      {data === undefined && <Empty loading>Medindo com os dados guardados…</Empty>}
      {data === null && <Empty>Sem lista de estações agora.</Empty>}
      {data && (
        <div className="flex flex-col gap-4">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--hm-muted)]">
                  <th className="py-1.5 pr-3">De → para</th><th className="px-2 py-1.5 text-right">Publicado (SGB)</th><th className="px-2 py-1.5 text-right">Medido</th><th className="px-2 py-1.5 text-right">Correlação</th><th className="px-2 py-1.5">Observação</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.pair.up + r.pair.down} className="border-t border-[var(--hm-line-soft)]">
                    <td className="py-1.5 pr-3 font-bold">{name(r.pair.up)} → {name(r.pair.down)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{r.published !== null ? `${r.published} h` : 'não publicado'}</td>
                    <td className="px-2 py-1.5 text-right font-extrabold tabular-nums">{r.lag ? `${r.lag.lagHours} h` : 'N/D'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{r.lag ? r.lag.correlation.toFixed(2).replace('.', ',') : '—'}</td>
                    <td className="px-2 py-1.5 text-[12px] text-[var(--hm-muted)]">{r.lag ? r.pair.note : `${r.pair.note}. ${r.reason}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <div className="mb-1.5 flex items-center gap-2 text-[13px] font-extrabold">Remanso <Pill>experimental</Pill></div>
            <div className="grid gap-2 md:grid-cols-2">
              {data.back.map((b) => {
                const u = b.upLag?.correlation ?? null, d = b.downLag?.correlation ?? null;
                const verdict = u === null || d === null ? null : d > u + 0.05 ? 'jusante' : u > d + 0.05 ? 'montante' : 'empate';
                return (
                  <div key={b.slug} className="rounded-lg border border-[var(--hm-line)] bg-[var(--hm-chip)] px-3 py-2.5">
                    <div className="text-[13px] font-bold">{b.label}</div>
                    <div className="mt-1 text-[12px] text-[var(--hm-muted)]">
                      Acompanha Lajeado (rio acima): {u !== null ? <strong className="text-[var(--hm-text)]">{u.toFixed(2).replace('.', ',')}</strong> : 'N/D'} ·
                      Acompanha Porto Alegre (rio abaixo): {d !== null ? <strong className="text-[var(--hm-text)]">{d.toFixed(2).replace('.', ',')}</strong> : 'N/D'}
                    </div>
                    <div className="mt-1 text-[12.5px] font-bold" style={{ color: verdict === 'jusante' ? COLOR.alert : undefined }}>
                      {verdict === 'jusante' ? 'Acompanha mais o rio de baixo: o nível aqui pode estar sendo segurado pelo Guaíba.' : verdict === 'montante' ? 'Acompanha mais o rio de cima: o nível vem do Taquari.' : verdict === 'empate' ? 'Os dois influenciam de forma parecida.' : 'Dados insuficientes para comparar.'}
                    </div>
                  </div>
                );
              })}
            </div>
            <Notice>A correlação compara as variações horárias do nível. Não é medição de vazão: serve para indicar de onde o nível está vindo, e não prova remanso sozinha.</Notice>
          </div>
        </div>
      )}
    </Panel>
  );
}
