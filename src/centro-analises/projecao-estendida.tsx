import React from 'react';
import { fetchExtendedProjection, type ExtendedProjection } from './api-prev';
import { ViewCtx, useLoad } from './ctx';
import { fmt, fmtDateTime } from './stats';
import { levelColor } from './situacao';
import { COLOR, Empty, Notice, Panel, Pill, Stat } from './ui';

/**
 * Projeção de 24, 48 e 72 h de Lajeado que usa também a chuva PREVISTA. É nova e o erro dela ainda não foi medido:
 * o site a registra a cada 6 h e a confere quando a hora chega. Enquanto não houver conferências suficientes, o valor aparece apagado
 * e marcado "em avaliação"; só depois disso o painel mostra a faixa de erro que ela realmente teve.
 */
const HORIZONS = [24, 48, 72];
const MIN_CHECKED = 50;

export function ProjecaoEstendidaPanel({ ctx }: { ctx: ViewCtx }) {
  const laj = ctx.bySlug.get('lajeado');
  const data = useLoad<ExtendedProjection>(laj ? () => fetchExtendedProjection(laj.id, 365) : null, [laj?.id]);
  const sc = (h: number) => data?.score.byHorizon.find((x) => x.h === h);
  const validated = (h: number) => (sc(h)?.n ?? 0) >= MIN_CHECKED;

  return (
    <Panel accent={COLOR.proj} kicker="Projeção" title="de 24 a 72 h em Lajeado, com a chuva prevista"
      subtitle="Compara o rio de agora e a chuva prevista para as próximas 24 h com situações parecidas do passado e mostra o que aconteceu depois. É um método novo: o valor só é apresentado como projeção depois de ser conferido várias vezes contra o nível medido."
      right={<Pill color={HORIZONS.every(validated) ? COLOR.rain : COLOR.attention}>{HORIZONS.every(validated) ? 'Validada' : 'Em avaliação'}</Pill>}>
      {data === undefined && <Empty loading>Consultando o registro…</Empty>}
      {data === null && <Notice tone="warn">A rota <code>/api/analise/projecao-estendida</code> ainda não foi publicada, ou a tabela <code>level_projection_log</code> não existe.</Notice>}
      {data && !data.madeAt && <Empty>Ainda não há projeção registrada. Ela só é feita com Lajeado acima de 13,6 m, com previsão de chuva disponível e com situações parecidas guardadas.</Empty>}
      {data && data.madeAt && (
        <div className="flex flex-col gap-3">
          <div className="text-[12px] text-[var(--hm-muted)]">Registrada em {fmtDateTime(new Date(data.madeAt).getTime())}, com Lajeado em {fmt(data.base, 2)} m.</div>
          <div className="grid auto-rows-fr grid-cols-1 gap-2.5 md:grid-cols-3">
            {HORIZONS.map((h) => {
              const r = data.rows.find((x) => x.h === h);
              const s = sc(h);
              const ok = validated(h);
              return (
                <div key={h} className={ok ? '' : 'opacity-60'}>
                  <Stat tile center label={`Lajeado em ${h} horas`} value={r ? fmt(r.predicted, 2) : 'N/D'} unit="m" color={ok && r ? levelColor(r.predicted, { attention: 15, alert: 17, flood: 19 }) : 'var(--hm-muted)'}
                    hint={ok && s ? `erro típico até ${fmt(s.p90, 2)} m (9 em 10 casos)` : `em avaliação: ${s?.n ?? 0} de ${MIN_CHECKED} conferências`} />
                </div>
              );
            })}
          </div>
          {!HORIZONS.every(validated) && <Notice>Valores apagados ainda não foram conferidos o bastante para serem tratados como projeção. Não use para decisão. Cada conferência acontece quando a hora prevista chega e o nível medido é comparado com o previsto.</Notice>}
        </div>
      )}
    </Panel>
  );
}
