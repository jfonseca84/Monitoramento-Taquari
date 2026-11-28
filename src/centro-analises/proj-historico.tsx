import React, { useMemo } from 'react';
import { CheckCircle2, CircleAlert } from 'lucide-react';
import { lagsToDestination, PROPAGATION_STATIONS } from '../data/propagacaoSGB';
import { StationData, fetchStation } from './api';
import { AnalogAudit, analogProjection, analogProjectionGeneric, errorAt } from './analogos';
import { ProjectionChart } from './charts';
import { ViewCtx, useLoad } from './ctx';
import { ProjecaoNivel } from './projecao-nivel';
import { HOUR, Projection, fmt } from './stats';
import { COLOR, Empty, Notice, Panel, Pill, useFillHeight } from './ui';

// Projeção PELO HISTÓRICO ("situações parecidas") dentro das Projeções. Em cima, o gráfico de Lajeado exatamente como estava no Fluviológico
// (ProjecaoNivel, sem alterações). Embaixo, as outras cidades no mesmo desenho das projeções "pela água a caminho", e a auditoria dos dados
// que alimentam o método: quanto histórico existe, quantas situações de cheia há para comparar e por que uma cidade ainda não projeta.

const TARGETS = ['mucum', 'encantado', 'rocasales', 'lajeado', 'bomretirodosul', 'portomariante', 'taquari'];
const label = (slug: string) => PROPAGATION_STATIONS.find((s) => s.slug === slug)?.label ?? slug;
/** O servidor entrega no máximo 60 dias por estação (ANALYSIS_MAX_DAYS). O banco guarda os níveis desde 05/2024: ampliar esta janela é o próximo passo. */
const WINDOW_DAYS = 60;
const SHOW_H = 9;

/** Estações de montante usadas como referência (as 2 mais próximas, com pelo menos 3 h de viagem); Roca Sales usa Muçum e Encantado */
const refsFor = (slug: string): string[] => {
  if (slug === 'lajeado') return ['mucum', 'encantado'];
  if (slug === 'rocasales') return ['mucum', 'encantado'];
  return lagsToDestination(slug).filter((u) => !u.slug.startsWith('dam:') && u.lagHours >= 3).sort((a, b) => a.lagHours - b.lagHours).slice(0, 2).map((u) => u.slug);
};

interface CityResult {
  slug: string;
  refs: string[];
  minLevel: number | null;
  projection: Projection | null;
  band: 'medida' | 'casos';
  reason: string;
  audit: AnalogAudit | null;
}

const toProjection = (nowT: number, base: number, median: number[], low: number[], high: number[]): Projection => ({
  upstreamSlug: '', lagHours: SHOW_H, lagSource: 'medido', gain: 0, r2: 0, nowT, nowLevel: base, testError: 0, testSamples: 0,
  points: Array.from({ length: SHOW_H }, (_, i) => ({ h: i + 1, t: nowT + (i + 1) * HOUR, central: base + median[i], low: base + low[i], high: base + high[i] })),
});

export function ProjHistoricoView({ ctx }: { ctx: ViewCtx }) {
  const { bySlug, onPickSlug, city } = ctx;
  const [fillRef, fillH] = useFillHeight<HTMLDivElement>(420, 0);
  const slugs = useMemo(() => [...new Set([...TARGETS, ...TARGETS.flatMap(refsFor)])], []);
  const all = useLoad<Record<string, StationData | null>>(
    bySlug.size ? async () => Object.fromEntries(await Promise.all(slugs.map(async (s) => [s, bySlug.get(s) ? await fetchStation(bySlug.get(s)!.id, WINDOW_DAYS) : null] as const))) : null,
    [bySlug.size]
  );

  const results: CityResult[] = useMemo(() => {
    if (!all) return [];
    return TARGETS.map((slug): CityResult => {
      const c = bySlug.get(slug);
      const refs = refsFor(slug);
      const lv = all[slug]?.levels ?? [];
      const att = c?.attention_level, fl = c?.flood_level;
      if (typeof att !== 'number' || typeof fl !== 'number') return { slug, refs, minLevel: null, projection: null, band: 'casos', reason: 'Sem cotas de atenção e inundação cadastradas para esta cidade.', audit: null };
      const minLevel = Math.round(att * 0.907 * 10) / 10;
      // Lajeado usa o método original, sem alteração (faixa = erro medido nos testes)
      if (slug === 'lajeado') {
        const r = analogProjection(all.lajeado?.levels ?? [], all.mucum?.levels ?? [], all.encantado?.levels ?? []);
        const base = analogProjectionGeneric(lv, refs.map((s) => all[s]?.levels ?? []), { minLevel, scale: 1 });
        const audit = base.audit;
        if ('reason' in r) return { slug, refs, minLevel, projection: null, band: 'medida', reason: r.reason, audit };
        const d = r.data;
        const e = (h: number) => errorAt(h);
        return { slug, refs, minLevel, band: 'medida', reason: '', audit, projection: toProjection(d.nowT, d.base, d.median, Array.from({ length: SHOW_H }, (_, i) => d.median[i] - e(i + 1)), Array.from({ length: SHOW_H }, (_, i) => d.median[i] + e(i + 1))) };
      }
      const scale = Math.min(3, Math.max(0.5, (fl - att) / 4));
      const r = analogProjectionGeneric(lv, refs.map((s) => all[s]?.levels ?? []), { minLevel, scale });
      if ('reason' in r) return { slug, refs, minLevel, projection: null, band: 'casos', reason: r.reason, audit: r.audit };
      return { slug, refs, minLevel, band: 'casos', reason: '', audit: r.audit, projection: toProjection(r.data.nowT, r.data.base, r.data.median, r.data.caseLow, r.data.caseHigh) };
    });
  }, [all, bySlug]);

  const available = results.filter((r) => r.projection).length;

  return (
    <>
      {/* Lajeado: o gráfico das situações parecidas, exatamente como era no Fluviológico */}
      <div ref={fillRef} className="ca-stack lg:h-[var(--fh)]" style={{ ['--fh' as string]: `${fillH}px` }}>
        <ProjecaoNivel ctx={ctx} fillH={fillH} />
      </div>

      <div className="ca-stack content-start">
        <Panel accent={COLOR.proj} kicker="Cenário com base no histórico" title="em todas as cidades"
          subtitle="Mesmo desenho das projeções pela água a caminho. Cada cidade é comparada com as situações do passado em que ela e as estações de montante estavam parecidas.">
          {all === undefined && <Empty loading height={160}>Comparando com as situações guardadas…</Empty>}
          {all !== undefined && (
            <>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {results.map((r) => {
                  const p = r.projection;
                  const lv = all?.[r.slug]?.levels ?? [];
                  const c = bySlug.get(r.slug);
                  const last = p?.points[p.points.length - 1];
                  return (
                    <button key={r.slug} type="button" onClick={() => onPickSlug(r.slug)}
                      className={`ca-card p-3 text-left transition-colors hover:bg-[var(--hm-hover)] ${city?.slug === r.slug ? '!border-[var(--hm-accent)]' : ''}`}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[14px] font-extrabold text-[var(--hm-text)]">{label(r.slug)}</span>
                        {p && last ? <span className="text-[12px] font-bold tabular-nums text-[var(--hm-muted)]">agora <strong className="text-[var(--hm-text)]">{fmt(p.nowLevel)}</strong> → <strong style={{ color: COLOR.proj }}>{fmt(last.central)} m</strong> em {SHOW_H} h</span> : null}
                      </div>
                      {p
                        ? <>
                            <ProjectionChart observed={lv.map((x) => ({ t: x.t, v: x.level }))} projection={p} th={{ attention: c?.attention_level, alert: c?.alert_level, flood: c?.flood_level }} height={170} compact />
                            <div className="mt-1 text-[10.5px] text-[var(--hm-muted)]">{r.band === 'medida' ? 'Faixa = erro medido nos testes de cheia.' : 'Faixa = menor e maior entre os casos parecidos (o erro desta cidade ainda não foi medido).'}</div>
                          </>
                        : <div className="mt-2"><Empty height={130}>{r.reason}</Empty></div>}
                    </button>
                  );
                })}
              </div>
              {available === 0 && <p className="mt-3 text-[12px] text-[var(--hm-muted)]">Nenhuma cidade está em subida ou cheia agora; por isso nenhuma projeção é mostrada. Isso é esperado com o rio calmo: o método só foi pensado para cheias.</p>}
            </>
          )}
        </Panel>

        {/* Auditoria: quanto dado existe por trás do método, cidade por cidade */}
        <Panel accent={COLOR.flow} kicker="Dados do método" title="auditoria do histórico"
          subtitle="O que está guardado para comparar, cidade por cidade. É daqui que se vê onde falta dado e por que uma cidade ainda não projeta.">
          {all === undefined && <Empty loading height={120}>Contando o que está guardado…</Empty>}
          {all !== undefined && (
            <>
              <div className="mb-2 flex flex-wrap gap-1.5">
                <Pill>janela lida: últimos {WINDOW_DAYS} dias</Pill>
                <Pill>mínimo para comparar: 8 situações de cheia</Pill>
                <Pill>projeta só em subida/cheia</Pill>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-[12.5px]">
                  <thead className="text-[10.5px] uppercase tracking-[0.06em] text-[var(--hm-muted)]">
                    <tr>
                      <th className="py-1.5 pr-3 font-extrabold">Cidade</th>
                      <th className="py-1.5 pr-3 font-extrabold">Estações de apoio</th>
                      <th className="py-1.5 pr-3 font-extrabold">Nível mínimo</th>
                      <th className="py-1.5 pr-3 font-extrabold">Horas guardadas</th>
                      <th className="py-1.5 pr-3 font-extrabold" title="Horas com nível acima do piso de comparação (92% do nível mínimo)">Horas acima do piso</th>
                      <th className="py-1.5 pr-3 font-extrabold">Situações p/ comparar</th>
                      <th className="py-1.5 font-extrabold">Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((r) => {
                      const a = r.audit;
                      const ok = !!r.projection;
                      const enough = (a?.candidates ?? 0) >= 8;
                      return (
                        <tr key={r.slug} className="border-t border-[var(--hm-line)]">
                          <td className="py-2 pr-3 font-bold">{label(r.slug)}</td>
                          <td className="py-2 pr-3 text-[var(--hm-muted)]">{r.refs.map((x) => bySlug.get(x)?.name ?? label(x)).join(', ') || '—'}</td>
                          <td className="py-2 pr-3 tabular-nums">{r.minLevel !== null ? `${fmt(r.minLevel, 1)} m` : '—'}</td>
                          <td className="py-2 pr-3 tabular-nums">{a ? a.hours.toLocaleString('pt-BR') : '—'}</td>
                          <td className="py-2 pr-3 tabular-nums">{a ? a.eventHours.toLocaleString('pt-BR') : '—'}</td>
                          <td className={`py-2 pr-3 font-bold tabular-nums ${enough ? '' : 'text-[var(--hm-warn)]'}`}>{a ? `${a.candidates.toLocaleString('pt-BR')} de 8` : '—'}</td>
                          <td className="py-2">
                            {ok ? <span className="inline-flex items-center gap-1 font-bold" style={{ color: COLOR.ok }}><CheckCircle2 size={14} />projetando</span>
                              : <span className="inline-flex items-center gap-1 text-[var(--hm-muted)]"><CircleAlert size={14} />{enough ? 'rio calmo agora' : 'faltam situações de cheia'}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-col gap-2">
                <Notice>
                  <strong>Por que algumas cidades não projetam ainda:</strong> o servidor entrega só os últimos {WINDOW_DAYS} dias de cada estação, e nesse período houve poucas cheias. O banco guarda os níveis desde 05/2024 (inclui a cheia recorde de maio/2024).
                  Ler esse histórico completo é o que libera o método para as outras cidades.
                </Notice>
                <ul className="m-0 list-disc space-y-1 pl-5 text-[12px] leading-snug text-[var(--hm-soft)]">
                  <li><strong>Falta 1 · histórico completo:</strong> ampliar a leitura de {WINDOW_DAYS} dias para desde 05/2024, por cidade.</li>
                  <li><strong>Falta 2 · erro medido por cidade:</strong> com o histórico completo, repetir o teste de Lajeado em cada cidade (escondendo ±96 h do evento testado) para ter a faixa de erro própria.</li>
                  <li><strong>Falta 3 · conferência contínua:</strong> registrar cada projeção e compará-la com o nível medido quando a hora chega (já existe para Lajeado), para todas as cidades e para os dois métodos.</li>
                  <li><strong>Falta 4 · chuva:</strong> estudos ou séries de chuva por bacia para incluir a chuva observada nas situações comparadas.</li>
                </ul>
              </div>
            </>
          )}
        </Panel>
      </div>
    </>
  );
}
