import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { STATUS_COLORS } from '../components/homeTheme';
import { CHAIN_HOURS, curveRange, discharge, levelFor, projectToLajeado } from '../data/estimativaSGB';
import { COLOR } from './ui';

const num = (s: string) => { const v = Number(s.replace(',', '.')); return Number.isFinite(v) ? v : null; };
const fm = (v: number | null, d = 2) => (v === null ? 'N/D' : v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));

/** Simulador de cheia: o usuário informa a vazão da usina, o nível de Muçum e o de Lajeado e vê quanto chega em Lajeado */
export function SimuladorCheia({ initial, onClose }: { initial: { usina: number | null; mucum: number | null; lajeado: number | null }; onClose: () => void }) {
  const [usina, setUsina] = useState(String(initial.usina !== null ? Math.round(initial.usina) : 3000));
  const [mucum, setMucum] = useState(String(initial.mucum ?? 8));
  const [lajeado, setLajeado] = useState(String(initial.lajeado !== null && initial.lajeado >= 13.6 ? initial.lajeado : 16));

  const res = useMemo(() => {
    const qU = num(usina), hM = num(mucum), hL = num(lajeado);
    if (qU === null || hM === null || hL === null) return null;
    const qM = discharge('mucum', hM);
    const qE = discharge('estrela', hL);
    if (qM === null || qE === null) return { error: `Fora da faixa das curvas-chave: Muçum de ${fm(curveRange('mucum')[0], 1)} a ${fm(curveRange('mucum')[1], 1)} m, Lajeado de ${fm(curveRange('estrela')[0], 2)} a ${fm(curveRange('estrela')[1], 1)} m.` } as const;
    const r = projectToLajeado({ upstreamQ: qU, upstreamIs: 'usina', mucumQ: qM, estrelaQ: qE });
    return { ...r, qM, qE, hL } as const;
  }, [usina, mucum, lajeado]);

  const field = (label: string, unit: string, value: string, set: (s: string) => void, hint: string) => (
    <label className="block">
      <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]">{label}</span>
      <span className="mt-1 flex items-center gap-2 rounded-lg border border-[var(--hm-line)] bg-[var(--hm-b)] px-3 py-2">
        <input value={value} onChange={(e) => set(e.target.value)} inputMode="decimal" className="w-full bg-transparent text-[18px] font-extrabold tabular-nums text-[var(--hm-text)] outline-none" />
        <span className="text-[13px] font-bold text-[var(--hm-muted)]">{unit}</span>
      </span>
      <span className="mt-0.5 block text-[10.5px] text-[var(--hm-muted)]">{hint}</span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true" aria-label="Simular cheia" onClick={onClose}>
      <div className="ca-root max-h-full w-full max-w-[720px] overflow-y-auto rounded-2xl border border-[var(--hm-line)] bg-[var(--hm-a)] p-5 text-[var(--hm-text)] shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[17px] font-extrabold">Simular cheia: quanto chega em Lajeado?</h3>
            <p className="mt-1 text-[12px] leading-snug text-[var(--hm-muted)]">Informe a situação a montante. O cálculo converte nível em vazão (curvas-chave do SGB), soma e aplica as equações de propagação do SGB até Lajeado.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-md p-1.5 text-[var(--hm-muted)] hover:bg-[var(--hm-chip)]"><X size={18} /></button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {field('Usina 14 de Julho', 'm³/s', usina, setUsina, 'vazão que ela está soltando')}
          {field('Muçum agora', 'm', mucum, setMucum, `nível; curva vale de ${fm(curveRange('mucum')[0], 1)} a ${fm(curveRange('mucum')[1], 1)} m`)}
          {field('Lajeado agora', 'm', lajeado, setLajeado, `nível; modelo vale acima de ${fm(curveRange('estrela')[0], 2)} m`)}
        </div>

        <div className="mt-4 rounded-xl border border-[var(--hm-line)] bg-[var(--hm-b)] p-4">
          {res === null && <div className="text-[13px] text-[var(--hm-muted)]">Preencha os três campos com números.</div>}
          {res && 'error' in res && <div className="text-[13px] font-semibold" style={{ color: STATUS_COLORS.alerta }}>{res.error}</div>}
          {res && !('error' in res) && (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]">Lajeado em cerca de {res.hours} h · margem típica ± 1,6 m</div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[44px] font-black leading-none tracking-[-0.04em] tabular-nums" style={{ color: COLOR.level }}>{res.estrelaLevel === null ? 'fora da faixa' : fm(res.estrelaLevel)}</span>
                    {res.estrelaLevel !== null && <span className="text-[18px] font-bold text-[var(--hm-muted)]">m</span>}
                  </div>
                </div>
                {res.estrelaLevel !== null && (
                  <div className="text-right">
                    <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--hm-muted)]">Variação esperada</div>
                    <div className="text-[24px] font-black tabular-nums" style={{ color: res.estrelaLevel - res.hL >= 0 ? STATUS_COLORS.alerta : STATUS_COLORS.normal }}>
                      {res.estrelaLevel - res.hL >= 0 ? '+' : '−'}{fm(Math.abs(res.estrelaLevel - res.hL))} m
                    </div>
                  </div>
                )}
              </div>
              <dl className="mt-3 divide-y divide-[var(--hm-line-soft)] border-t border-[var(--hm-line-soft)] text-[12.5px]">
                {[
                  ['Muçum vai receber', `${fm(res.mucumQ, 0)} m³/s`, `= 1,45 × usina − 0,20 × Muçum agora + 190 (em ${CHAIN_HOURS.usinaToMucum} h)`],
                  ['Encantado (junto com Muçum)', `${fm(res.encantadoQ, 0)} m³/s`, '= 1,15 × Muçum (o tempo entre os dois é desprezível)'],
                  ['Lajeado vai ficar com', `${fm(res.estrelaQ, 0)} m³/s`, `= 0,5 × Lajeado agora + 0,5 × Encantado + 1.000 (em mais ${CHAIN_HOURS.encantadoToEstrela} h)`],
                ].map(([l, v, n]) => (
                  <div key={l} className="py-2"><div className="flex justify-between gap-3"><dt className="text-[var(--hm-muted)]">{l}</dt><dd className="font-extrabold tabular-nums">{v}</dd></div><div className="text-[10.5px] text-[var(--hm-muted)]">{n}</div></div>
                ))}
              </dl>
            </>
          )}
        </div>

        <p className="mt-3 text-[11px] leading-snug text-[var(--hm-muted)]">
          Fonte: SGB/CPRM, Relatório do Sistema de Alerta da Bacia do Rio Taquari (2014), seções 5.4 e 5.6. É uma estimativa de referência, calibrada pelo SGB com cheias de 2003 a 2013. Testamos com a cheia de 21/09 a 01/10/2026 (Lajeado entre 14 e 25 m): o erro típico foi de 1,6 m no total e de 0,9 m só no último trecho (Encantado e Lajeado até Lajeado em 6 h), com a estimativa tendendo a sair alta quando o rio já está baixando. Não considera chuva nova, o Rio Guaporé (Santa Lúcia) nem o Forqueta, e só vale com Lajeado acima de 13,60 m. Não substitui a Defesa Civil.
        </p>
      </div>
    </div>
  );
}

export { levelFor };
