import React, { useEffect, useState } from 'react';
import { City } from '../types';
import { HourChange, changeNoRecent } from '../lib/hourlyLevels';
import { formatLevel } from './homeTheme';

interface UpstreamRiseCardProps {
  /** Estações acima da cidade, na ordem em que o card troca de uma para a outra */
  stations: City[];
  changes: Record<string, HourChange>;
}

const SWAP_MS = 3200;

// Card dos rios acima: troca sozinho de estação mostrando quanto o nível dela variou na última hora (mesma regra do topo, do menu e da tabela).
// Estação sem leitura na última hora mostra "sem leitura" (nunca uma variação velha). Pausa com o mouse em cima ou com o foco.
export const UpstreamRiseCard: React.FC<UpstreamRiseCardProps> = ({ stations, changes }) => {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (stations.length < 2 || paused) return;
    const t = setInterval(() => setI((x) => x + 1), SWAP_MS);
    return () => clearInterval(t);
  }, [stations.length, paused]);

  if (stations.length === 0) return null;
  const idx = i % stations.length;
  const c = stations[idx];
  const ch = changes[c.id];
  const hasChange = !!ch && ch.delta !== null && !changeNoRecent(ch);
  const delta = hasChange ? (ch.delta as number) : 0;
  const up = hasChange && delta > 0.005;
  const down = hasChange && delta < -0.005;
  const color = up ? '#F2A65A' : down ? '#7DCB9A' : '#D5D9DD';

  return (
    <div
      role="group"
      aria-label="Comportamento nas cabeceiras: variação por hora de cada estação"
      className="flex-1 basis-0 max-sm:flex-none max-sm:basis-auto max-sm:w-full max-sm:rounded-[4px] max-sm:shadow-[0_3px_10px_rgba(15,23,42,0.3)] min-w-[170px] flex flex-col items-center justify-center text-center gap-1 px-3 py-2.5 [@media(max-height:820px)]:py-2 [@media(max-height:820px)_and_(min-width:640px)]:min-w-[196px] [@media(max-height:820px)_and_(min-width:640px)]:gap-0.5 [@media(max-height:820px)_and_(min-width:640px)]:px-2.5 rounded-r-[4px] bg-[#12304F] text-white overflow-hidden"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="max-w-full whitespace-nowrap text-[9px] font-extrabold uppercase tracking-[0.03em] leading-tight text-white/60" data-testid="upstream-title">Comportamento nas cabeceiras</div>
      <div key={c.id} className="hm-swap flex flex-col items-center gap-0.5 w-full min-h-[44px]" data-testid="upstream-rise">
        <span className="text-[18px] [@media(max-height:820px)_and_(min-width:640px)]:text-[16px] font-extrabold leading-tight max-w-full truncate notranslate" translate="no">{c.name}</span>
        <span className="text-[14px] [@media(max-height:820px)_and_(min-width:640px)]:text-[13px] font-extrabold whitespace-nowrap" style={{ color }}>
          {hasChange ? `${up ? '▲ +' : down ? '▼ ' : '■ '}${formatLevel(delta)} M/H` : 'sem leitura'}
        </span>
      </div>
    </div>
  );
};
