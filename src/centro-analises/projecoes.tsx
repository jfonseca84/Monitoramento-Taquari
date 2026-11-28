import React, { useMemo } from 'react';
import { Info } from 'lucide-react';
import { PROPAGATION_STATIONS, lagsToDestination } from '../data/propagacaoSGB';
import { StationData, fetchStation } from './api';
import { ProjectionChart, TileChart } from './charts';
import { AcertoProjecoesPanel } from './acerto-projecoes';
import { AfluentesPanel } from './afluentes';
import { ProjecaoEstendidaPanel } from './projecao-estendida';
import { PortoAlegrePanel } from './portoalegre';
import { ProjHistoricoView } from './proj-historico';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, Projection, estimateLag, fmt, fmtDateTime, projectFromUpstream } from './stats';
import { SIT_COLORS, levelColor, riseColor, sitFrom } from './situacao';
import { COLOR, Empty, Legend, Notice, Panel, Pill, ScreenState, Stat, Strip } from './ui';

// Cidades com projeção, de montante para jusante (as do painel de referência)
const TARGETS = ['mucum', 'encantado', 'rocasales', 'lajeado', 'bomretirodosul', 'portomariante', 'taquari'];
const label = (slug: string) => PROPAGATION_STATIONS.find((s) => s.slug === slug)?.label ?? slug;

interface CityProjection { slug: string; projection: Projection | null; reason: string }

/** Seções das Projeções: uma tela por seção (menu no alto da área, como nas outras áreas) */
export type ProjSection = 'acertos' | 'historico' | 'agua' | 'baixo';
export const PROJ_SECTIONS: { id: ProjSection; label: string }[] = [
  { id: 'acertos', label: 'Quanto acertamos' },
  { id: 'historico', label: 'Cenário com base no histórico' },
  { id: 'agua', label: 'Cenário com base na onda de cheia' },
  { id: 'baixo', label: 'Porto Alegre, Guaíba e afluentes' },
];

export function ProjecoesView({ ctx, section = 'acertos' }: { ctx: ViewCtx; section?: ProjSection }) {
  const { bySlug, city, onPickSlug } = ctx;
  const window = 7;
  const all = useLoad<Record<string, StationData | null>>(
    bySlug.size ? async () => {
      const slugs = PROPAGATION_STATIONS.map((s) => s.slug);
      return Object.fromEntries(await Promise.all(slugs.map(async (s) => [s, bySlug.get(s) ? await fetchStation(bySlug.get(s)!.id, window) : null] as const)));
    } : null,
    [bySlug.size]
  );

  const results: CityProjection[] = useMemo(() => {
    if (!all) return [];
    return TARGETS.map((slug): CityProjection => {
      const down = all[slug]?.levels ?? [];
      if (down.length < 20) return { slug, projection: null, reason: 'sem leituras suficientes guardadas' };
      // candidatos: pontos de montante com atraso publicado pelo SGB; Roca Sales (sem atraso publicado) usa o atraso medido
      type Cand = { slug: string; lag: number; source: 'sgb' | 'medido' };
      let candidates: Cand[] = lagsToDestination(slug).filter((u) => !u.slug.startsWith('dam:') && u.lagHours >= 3).map((u): Cand => ({ slug: u.slug, lag: u.lagHours, source: 'sgb' }));
      if (slug === 'rocasales') {
        candidates = ['mucum', 'encantado'].map((s): Cand | null => {
          const m = estimateLag(all[s]?.levels ?? [], down);
          return m && m.lagHours >= 2 ? { slug: s, lag: m.lagHours, source: 'medido' } : null;
        }).filter((c): c is Cand => c !== null);
      }
      if (candidates.length === 0) return { slug, projection: null, reason: 'sem ponto a montante com atraso conhecido' };
      let best: Projection | null = null;
      for (const c of candidates) {
        const p = projectFromUpstream(all[c.slug]?.levels ?? [], down, c.lag, c.slug, c.source);
        if (p && (!best || p.r2 > best.r2)) best = p;
      }
      return best ? { slug, projection: best, reason: '' } : { slug, projection: null, reason: 'montante parada ou relação fraca nos dados guardados' };
    });
  }, [all]);

  const selectedSlug = city && TARGETS.includes(city.slug) ? city.slug : null;
  const current = results.find((r) => r.slug === selectedSlug);
  const available = results.filter((r) => r.projection);

  // As seções 'acertos' e 'baixo' não dependem do cálculo por propagação: aparecem logo
  if (section === 'acertos') return <div className="ca-stack"><AcertoProjecoesPanel ctx={ctx} /><ProjecaoEstendidaPanel ctx={ctx} /></div>;
  if (section === 'historico') return <ProjHistoricoView ctx={ctx} />;
  if (section === 'baixo') return <div className="ca-stack"><PortoAlegrePanel ctx={ctx} /><AfluentesPanel ctx={ctx} /></div>;

  if (all === undefined) return <ScreenState loading>Calculando projeções com os dados guardados…</ScreenState>;

  // 'seis': um único cartão (com rolagem) com a projeção da cidade escolhida e, logo abaixo, as de todas as cidades
  const p0 = current?.projection ?? null;
  return (
    <div className="ca-stack">
      <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_330px]">
      <Panel accent={COLOR.proj}
        kicker={p0 && selectedSlug ? `${label(selectedSlug)}: próximas` : 'Projeção'}
        title={p0 ? `${p0.lagHours} horas` : 'por cidade'}
        subtitle={p0 && selectedSlug ? `Baseada no que já subiu ou desceu em ${label(p0.upstreamSlug)}, ${p0.lagHours} h rio acima.` : 'Escolha uma cidade da lista (ou clique em um dos quadros abaixo) para ver a projeção dela.'}>
        <div className="mb-4"><Notice>
          Projeção <strong>experimental</strong>, calculada só com o que o site guardou: a variação observada em montante, deslocada pelo tempo que a água leva para chegar. Ela vale apenas até o horário em que a água de montante ainda está a caminho. Não substitui os boletins do SGB e da Defesa Civil.
        </Notice></div>

        {selectedSlug ? (
          p0 ? <Detail p={p0} slug={selectedSlug} ctx={ctx} upstream={all?.[p0.upstreamSlug]?.levels ?? []} /> : (
            <Empty height={140}>{label(selectedSlug)}: sem projeção agora ({current?.reason ?? 'sem dados'}). Nada é projetado sem base nos dados.</Empty>
          )
        ) : (
          <Empty height={120}>Esta estação não tem projeção por propagação. Selecione Muçum, Encantado, Roca Sales, Lajeado, Bom Retiro do Sul, Porto Mariante ou Taquari, ou clique em um dos quadros abaixo.</Empty>
        )}

        <div className="mt-6 border-t border-[var(--hm-line)] pt-4">
          <h3 className="text-[13px] font-extrabold">Todas as cidades</h3>
          <p className="mb-3 mt-0.5 text-[12px] text-[var(--hm-muted)]">Nível observado nas últimas 30 horas (azul) e projeção (laranja) com a faixa de erro típico. Clique para ver o detalhe acima.</p>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {results.map((r) => {
              const c = bySlug.get(r.slug);
              const p = r.projection;
              const lv = all?.[r.slug]?.levels ?? [];
              const last = p?.points[p.points.length - 1];
              return (
                <button key={r.slug} type="button" onClick={() => onPickSlug(r.slug)}
                  className={`ca-card p-3 text-left transition-colors hover:bg-[var(--hm-hover)] ${r.slug === selectedSlug ? '!border-[var(--hm-accent)]' : ''}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[14px] font-extrabold text-[var(--hm-text)]">{label(r.slug)}</span>
                    {p && last ? <span className="text-[12px] font-bold tabular-nums text-[var(--hm-muted)]">agora <strong className="text-[var(--hm-text)]">{fmt(p.nowLevel)}</strong> → <strong style={{ color: COLOR.proj }}>{fmt(last.central)} m</strong> em {p.lagHours} h</span> : null}
                  </div>
                  {p ? <ProjectionChart observed={lv.map((x) => ({ t: x.t, v: x.level }))} projection={p} th={{ attention: c?.attention_level, alert: c?.alert_level, flood: c?.flood_level }} height={170} compact />
                    : <div className="mt-2"><Empty height={130}>Sem projeção: {r.reason}</Empty></div>}
                </button>
              );
            })}
          </div>
          {available.length === 0 && <p className="mt-3 text-[12px] text-[var(--hm-muted)]">Nenhuma cidade tem dados suficientes para projetar agora.</p>}
        </div>

      </Panel>
      <ExplicaAgua />
      </div>
    </div>
  );
}

/** Cartão explicativo (à direita), no mesmo formato do "Como funciona o cálculo" da aba Pelo histórico */
function ExplicaAgua() {
  return (
    <Panel accent={COLOR.level} className="flex min-h-0 flex-col lg:sticky lg:top-2 lg:max-h-[calc(100vh-150px)]" title="Como funciona o cálculo">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 text-[12.5px] leading-snug text-[var(--hm-muted)]">
        <p>O site olha o que já aconteceu nas estações <strong className="text-[var(--hm-soft)]">rio acima</strong> (a montante) e calcula quando essa água chega à cidade, somando o nível de agora à variação que ainda está a caminho.</p>
        <p className="font-bold text-[var(--hm-text)]">Não é previsão de chuva: só vale até a água que já está no rio chegar.</p>
        <ol className="list-decimal space-y-1.5 pl-5">
          <li><strong className="text-[var(--hm-soft)]">Atraso:</strong> o tempo que a onda de cheia leva entre os pontos, publicado pelo SGB (ou medido nos nossos dados, no caso de Roca Sales).</li>
          <li><strong className="text-[var(--hm-soft)]">Ganho:</strong> com os dados guardados, medimos quanto o nível de jusante varia para cada metro que variou em montante.</li>
          <li><strong className="text-[var(--hm-soft)]">Projeção:</strong> nível de agora + ganho × (variação de montante já observada que ainda não chegou).</li>
          <li><strong className="text-[var(--hm-soft)]">Faixa:</strong> erro típico (80% dos casos), medido em dados guardados que ficaram de fora do ajuste.</li>
          <li><strong className="text-[var(--hm-soft)]">Limite:</strong> sem chuva futura. A projeção por chuva prevista e solo fica em &ldquo;Quanto acertamos&rdquo;, em avaliação.</li>
        </ol>
        <p>Projeção <strong className="text-[var(--hm-soft)]">experimental</strong>: não substitui os boletins do SGB e da Defesa Civil.</p>
      </div>
      <ul className="mt-2 shrink-0 space-y-1 border-t border-[var(--hm-line)] pt-2 text-left text-[13px] font-bold leading-tight text-[var(--hm-text)]">
        {([
          [<span key="a" className="h-1 w-7 shrink-0 rounded" style={{ background: COLOR.level }} />, 'Nível observado'],
          [<span key="b" className="h-0 w-7 shrink-0 border-t-4 border-dashed" style={{ borderColor: COLOR.proj }} />, 'Projeção central'],
          [<span key="c" className="h-4 w-7 shrink-0 rounded-sm" style={{ background: COLOR.proj, opacity: 0.35 }} />, 'Faixa de erro típico (80%)'],
        ] as [React.ReactNode, string][]).map(([ic, t]) => <li key={t} className="flex items-center gap-2.5 rounded-lg bg-[var(--hm-chip)] px-2.5 py-1"><span className="flex w-9 shrink-0 justify-center">{ic}</span>{t}</li>)}
      </ul>
    </Panel>
  );
}

function Detail({ p, slug, ctx, upstream }: { p: Projection; slug: string; ctx: ViewCtx; upstream: { t: number; level: number }[] }) {
  const { bySlug, station } = ctx;
  const c = bySlug.get(slug);
  const last = p.points[p.points.length - 1];
  const levels = station?.levels ?? [];
  const delta = last.central - p.nowLevel;
  const th = { attention: c?.attention_level, alert: c?.alert_level, flood: c?.flood_level };
  const cNow = levelColor(p.nowLevel, th), cProj = levelColor(last.central, th), cChg = riseColor(delta, Math.max(1, p.lagHours || 6)), cErr = SIT_COLORS[sitFrom(p.testError * 100, [15, 30, 60])];
  // Minigráficos: observado (30 h), projeção central, montante na janela do atraso e largura da faixa de erro por hora
  const obs30 = levels.filter((x) => x.t >= p.nowT - 30 * HOUR).map((x) => ({ t: x.t, v: x.level }));
  const projLine = [{ t: p.nowT, v: p.nowLevel }, ...p.points.map((x) => ({ t: x.t, v: x.central }))];
  const upLine = upstream.filter((x) => x.t >= p.nowT - (p.lagHours + 6) * HOUR).map((x) => ({ t: x.t, v: x.level }));
  const bandLine = p.points.map((x) => ({ t: x.t, v: (x.high - x.low) * 100 }));
  return (
    <>
      <div className="mb-4 grid auto-rows-fr grid-cols-2 gap-2.5 xl:grid-cols-4">
        <Stat tile label="Nível agora" value={fmt(p.nowLevel)} unit="m" color={cNow} big hint={fmtDateTime(p.nowT)}
          aside={<TileChart data={obs30} color={cNow} title="Nível observado nas últimas 30 h" />} />
        <Stat tile label={`Projeção para ${fmtDateTime(last.t).slice(-5)}`} value={fmt(last.central)} unit="m" color={cProj} big hint={`faixa ${fmt(last.low)} a ${fmt(last.high)} m`}
          aside={<TileChart data={projLine} color={cProj} title={`Projeção central para as próximas ${p.lagHours} h`} />} />
        <Stat tile label="Mudança esperada" value={`${delta > 0 ? '+' : ''}${fmt(delta)}`} unit="m" color={cChg} hint={delta > 0.05 ? 'subindo' : delta < -0.05 ? 'descendo' : 'estável'}
          aside={<TileChart data={upLine} color={cChg} title={`Nível em ${label(p.upstreamSlug)} (rio acima), que chega em ${p.lagHours} h`} />} />
        <Stat tile label="Erro típico nos testes" value={fmt(p.testError * 100, 0)} unit="cm" color={cErr} hint={`${p.testSamples} testes · ajuste R² ${fmt(p.r2, 2)}`}
          aside={<TileChart data={bandLine} color={cErr} title="Largura da faixa de erro (cm) em cada hora da projeção" />} />
      </div>
      <Legend items={[{ label: 'Nível observado', color: COLOR.level }, { label: 'Projeção central', color: COLOR.proj, dashed: true }, { label: 'Faixa de erro típico (80%)', color: COLOR.proj, box: true }]} />
      <ProjectionChart observed={levels.map((x) => ({ t: x.t, v: x.level }))} projection={p} th={{ attention: c?.attention_level, alert: c?.alert_level, flood: c?.flood_level }} height={320} />
      <div className="mt-2 flex flex-wrap gap-2 text-[11.5px] text-[var(--hm-muted)]">
        <Pill>Atraso {p.lagHours} h · {p.lagSource === 'sgb' ? 'publicado pelo SGB' : 'medido nos nossos dados'}</Pill>
        <Pill>Ganho {fmt(p.gain, 2)} m por metro</Pill>
      </div>
    </>
  );
}
