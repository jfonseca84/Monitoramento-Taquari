import React, { useMemo } from 'react';
import { STATUS_COLORS } from '../components/homeTheme';
import { fetchProjectionScore, fetchRainForecast, type ProjectionScore, type RainForecast } from './api-prev';
import { ViewCtx, useLoad } from './ctx';
import { HOUR, fmt, fmtDateTime } from './stats';
import { SaudeDadosPanel } from './saude-dados';
import { SIT_COLORS, rainColor, sitFrom } from './situacao';
import { COLOR, Empty, Panel, Pill, Stat } from './ui';

/**
 * Sala de situação: um resumo de uma tela, só com o que os outros painéis já calculam (nada novo é inventado aqui):
 * quais estações estão acima das cotas, a chuva prevista para a cidade escolhida, quanto as projeções acertaram e a saúde dos dados.
 */
const ORDER = ['inundacao', 'alerta', 'atencao'] as const;
const LABEL = { inundacao: 'Inundação', alerta: 'Alerta', atencao: 'Atenção' } as const;

export function SalaView({ ctx }: { ctx: ViewCtx }) {
  const { bySlug, city } = ctx;
  const laj = bySlug.get('lajeado');
  const fc = useLoad<RainForecast>(city ? () => fetchRainForecast(city.id) : null, [city?.id]);
  const score = useLoad<ProjectionScore>(laj ? () => fetchProjectionScore(laj.id, 30) : null, [laj?.id]);

  const groups = useMemo(() => {
    const out: Record<(typeof ORDER)[number], { slug: string; name: string; level: number | null }[]> = { inundacao: [], alerta: [], atencao: [] };
    for (const c of bySlug.values()) {
      const s = c.status_level as keyof typeof out | null | undefined;
      if (s && s in out) out[s].push({ slug: c.slug, name: c.name, level: c.current_level ?? null });
    }
    return out;
  }, [bySlug]);
  const total = ORDER.reduce((n, k) => n + groups[k].length, 0);

  const rain = useMemo(() => {
    if (!fc) return null;
    const models = Object.values(fc.models).filter((p) => p.length);
    if (!models.length) return null;
    const first = Math.min(...models.map((p) => p[0].t));
    const sum = (h: number) => models.map((p) => p.filter((x) => x.t < first + h * HOUR).reduce((a, b) => a + b.mm, 0));
    const row = (h: number) => { const v = sum(h); return { mean: v.reduce((a, b) => a + b, 0) / v.length, min: Math.min(...v), max: Math.max(...v) }; };
    return { h24: row(24), h48: row(48), h72: row(72) };
  }, [fc]);
  const s6 = score?.byHorizon.find((x) => x.h === 6);

  return (
    <div className="ca-stack">
      <Panel accent={total ? STATUS_COLORS[groups.inundacao.length ? 'inundacao' : groups.alerta.length ? 'alerta' : 'atencao'] : STATUS_COLORS.normal} kicker="Situação" title="dos rios agora"
        subtitle="Estações com nível acima das cotas de atenção, alerta ou inundação, pela última leitura de cada uma."
        right={<Pill color={total ? STATUS_COLORS.alerta : STATUS_COLORS.normal}>{total ? `${total} estações acima das cotas` : 'Nenhuma acima das cotas'}</Pill>}>
        {total === 0 ? <Empty height={70}>Todas as estações estão abaixo da cota de atenção.</Empty> : (
          <div className="grid gap-3 md:grid-cols-3">
            {ORDER.map((k) => (
              <div key={k} className="rounded-lg border border-[var(--hm-line)] bg-[var(--hm-chip)] p-3">
                <div className="mb-1.5 flex items-center gap-2 text-[13px] font-extrabold"><span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLORS[k] }} />{LABEL[k]} · {groups[k].length}</div>
                {groups[k].length === 0 ? <div className="text-[12px] text-[var(--hm-muted)]">nenhuma</div> : groups[k].map((s) => (
                  <button key={s.slug} type="button" onClick={() => ctx.onPickSlug(s.slug)} className="flex w-full cursor-pointer items-center justify-between py-0.5 text-left text-[13px] hover:underline">
                    <span className="truncate font-bold">{s.name}</span><span className="tabular-nums text-[var(--hm-muted)]">{s.level != null ? `${fmt(s.level, 2)} m` : 'N/D'}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel accent={COLOR.proj} kicker="Chuva prevista" title={city ? `em ${city.name}` : 'na cidade escolhida'}
        subtitle="Média dos modelos para as próximas horas, com a faixa entre o menor e o maior. O detalhe fica na aba Meteorológico.">
        {fc === undefined && <Empty loading height={70}>Carregando…</Empty>}
        {(fc === null || (fc && !rain)) && <Empty height={70}>Sem previsão de chuva guardada para esta cidade.</Empty>}
        {rain && (
          <div className="grid auto-rows-fr grid-cols-1 gap-2.5 md:grid-cols-3">
            {([['Próximas 24 h', rain.h24, '24h'], ['Próximas 48 h', rain.h48, '48h'], ['Próximas 72 h', rain.h72, '72h']] as const).map(([label, v, win]) => (
              <Stat key={label} tile center label={label} value={fmt(v.mean, 0)} unit="mm" color={rainColor(v.mean, win)} hint={v.max - v.min >= 1 ? `modelos entre ${fmt(v.min, 0)} e ${fmt(v.max, 0)} mm` : 'modelos de acordo'} />
            ))}
          </div>
        )}
        {fc?.issuedAt && <div className="mt-2 text-[11.5px] text-[var(--hm-muted)]">Coletada {fmtDateTime(new Date(fc.issuedAt).getTime())}.</div>}
      </Panel>

      <Panel accent={COLOR.level} kicker="Confiança" title="nas projeções de Lajeado"
        subtitle="Quanto as projeções de 6 h acertaram nos últimos 30 dias, comparadas com o nível medido depois. Detalhe na aba Projeções.">
        {score === undefined && <Empty loading height={70}>Carregando…</Empty>}
        {(score === null || (score && !s6)) && <Empty height={70}>Ainda não há projeções conferidas.</Empty>}
        {s6 && (
          <div className="grid auto-rows-fr grid-cols-1 gap-2.5 md:grid-cols-3">
            <Stat tile center label="Erro médio em 6 h" value={fmt(s6.mae, 2)} unit="m" color={SIT_COLORS[sitFrom(s6.mae * 100, [15, 30, 60])]} hint={`${s6.n} projeções conferidas`} />
            <Stat tile center label="9 em 10 erros abaixo de" value={fmt(s6.p90, 2)} unit="m" color={SIT_COLORS[sitFrom(s6.p90 * 100, [30, 60, 100])]} />
            <Stat tile center label="Dentro da faixa anunciada" value={fmt(s6.withinBand * 100, 0)} unit="%" color={SIT_COLORS[sitFrom(100 - s6.withinBand * 100, [15, 30, 45])]} />
          </div>
        )}
      </Panel>

      <SaudeDadosPanel ctx={ctx} />
    </div>
  );
}
