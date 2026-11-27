import React, { useEffect, useMemo, useState } from 'react';
import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { City } from '../types';
import { fetchStation, type StationData } from '../centro-analises/api';
import { useVisualEditor } from '../context/VisualEditorContext';
import { analogProjection, errorAt, MIN_LEVEL } from '../centro-analises/analogos';

/**
 * Nível projetado de Lajeado para daqui a 3, 6 e 9 horas, na página inicial (teste).
 * É o mesmo cálculo da aba Projeção do nível do Centro de Análises (situações parecidas do passado) e só aparece
 * com Lajeado acima de 13,6 m, que é onde o método foi testado. Fora disso, ou sem dados, o cartão não aparece.
 * No momento só o administrador logado o vê (o worker grava a cada hora o que ele prevê e o que de fato aconteceu).
 */
const HOURS = [3, 6, 9];
// A mínima já registrada em Lajeado é 12,01 m (29/08/2026): a projeção nunca fica abaixo disso
const FLOOR_LEVEL = 12.0;
const fmt = (v: number, d = 2) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });

export const ProjecaoNivelCard: React.FC<{ selectedCity: City; cities?: City[] }> = ({ selectedCity, cities = [] }) => {
  // Em teste: só o administrador logado vê o cartão. Enquanto o erro dele não é conferido com dados novos, o público não o vê.
  const { isAdmin } = useVisualEditor();
  const isLajeado = isAdmin && selectedCity.slug === 'lajeado';
  const level = selectedCity.current_level;
  const eligible = isLajeado && typeof level === 'number' && level >= MIN_LEVEL;
  const [series, setSeries] = useState<Record<string, StationData | null> | null>(null);

  const ids = useMemo(() => {
    const by = (slug: string) => cities.find((c) => c.slug === slug)?.id;
    return { laj: selectedCity.id, muc: by('mucum'), enc: by('encantado') };
  }, [cities, selectedCity.id]);

  useEffect(() => {
    if (!eligible || !ids.muc || !ids.enc) { setSeries(null); return; }
    let alive = true;
    Promise.all([fetchStation(ids.laj, 60), fetchStation(ids.muc, 60), fetchStation(ids.enc, 60)])
      .then(([l, m, e]) => alive && setSeries({ laj: l, muc: m, enc: e }))
      .catch(() => alive && setSeries(null));
    return () => { alive = false; };
  }, [eligible, ids.laj, ids.muc, ids.enc]);

  const res = useMemo(() => {
    if (!series?.laj?.levels || !series.muc?.levels || !series.enc?.levels) return null;
    return analogProjection(series.laj.levels, series.muc.levels, series.enc.levels);
  }, [series]);

  if (!eligible || !res || !res.ok) return null;
  const d = res.data;
  // A variação é sempre a partir do nível que a página mostra agora (última leitura), não da média da hora que o cálculo usa por dentro:
  // assim o que está no cartão fecha com a conta de quem lê (nível de agora + variação = nível previsto).
  const ref = typeof level === 'number' ? level : d.base;

  return (
    <div role="group" aria-label="Nível projetado de Lajeado, em teste" className="w-[196px] overflow-hidden rounded-md border border-[var(--hm-line)] bg-[var(--hm-b)] shadow-[0_2px_10px_rgba(15,23,32,0.12)] min-[1700px]:w-[226px] min-[1700px]:rounded-lg">
      <div className="flex items-center justify-center gap-1.5 border-b border-[var(--hm-line)] py-[3px] text-[8px] font-extrabold uppercase tracking-[0.08em] text-[var(--hm-muted)] min-[1700px]:text-[9px]">
        Nível projetado
        <span className="rounded-[3px] bg-[#E9C145] px-1 py-px text-[7.5px] text-[#3D2C00] min-[1700px]:text-[8.5px]">em teste</span>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
      {HOURS.map((h) => {
        const m = Math.max(FLOOR_LEVEL, ref + d.median[h - 1]);
        const delta = m - ref;
        const up = delta > 0.02, down = delta < -0.02;
        const Icon = up ? TrendingUp : down ? TrendingDown : Minus;
        const tone = up ? '#C4600B' : down ? '#217A4A' : 'var(--hm-muted)';
        const sign = up ? '+' : down ? '−' : '';
        return (
          <div key={h} title={`Mudança a partir de agora (${fmt(ref)} m), não entre uma coluna e outra. Erro típico de até ${fmt(errorAt(h))} m (9 em cada 10 casos).`} className="flex flex-col items-center gap-px border-l border-[var(--hm-line)] px-0.5 pb-1.5 pt-1.5 first:border-l-0">
            <span className="text-[9px] font-extrabold uppercase tracking-wide min-[1700px]:text-[10px]">em {h} h</span>
            <Icon className="mt-0.5 h-4 w-4 min-[1700px]:h-5 min-[1700px]:w-5" style={{ color: tone }} strokeWidth={2} aria-hidden />
            <span className="text-[14px] font-extrabold leading-tight tabular-nums min-[1700px]:text-[16px]" style={{ color: tone }}>{sign}{fmt(Math.abs(delta))}</span>
            <span className="text-[9px] font-semibold tabular-nums text-[var(--hm-muted)] min-[1700px]:text-[10px]">≈ {fmt(m)} m</span>
          </div>
        );
      })}
      </div>
    </div>
  );
};
