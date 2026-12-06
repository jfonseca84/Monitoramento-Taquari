import React, { useEffect, useState } from 'react';
import { City } from '../types';
import { HourChange, changeNoRecent } from '../lib/hourlyLevels';
import { formatLevel } from './homeTheme';
import { DamFlow, DAM_STATUS_LABELS, fetchDamFlow } from '../data/damsData';

interface UpstreamRiseCardProps {
  /** Estações acima da cidade, na ordem em que o card troca de uma para a outra */
  stations: City[];
  changes: Record<string, HourChange>;
  /** Inclui as barragens do rio das Antas (acima de Lajeado) no rodízio do card */
  showDams?: boolean;
  /** Mostra o nome do rio de cada estação no título (usado em Porto Alegre, onde chegam vários rios) */
  showRiver?: boolean;
  /** Versão grande, em linhas, para o card azul da Início em teste (?agua=1); mesmos dados e mesmo rodízio */
  destaque?: boolean;
  /** Troca o título "Rios acima" (usado quando o painel mostra o próprio rio) */
  titulo?: string;
  /** Troca o nome da estação na linha do nome */
  nome?: string;
}

const DAM_COLORS: Record<string, string> = { normal: '#7DCB9A', elevada: '#F2A65A', muito_elevada: '#F27A6B', indisponivel: '#A9BBD3' };
const damVazaoFmt = (v: number | null) => (typeof v === 'number' && isFinite(v) ? Math.round(v).toLocaleString('pt-BR') : 'N/D');

const SWAP_MS = 3200;

// Card dos rios acima: troca sozinho de estação mostrando quanto o nível dela variou na última hora (mesma regra do topo, do menu e da tabela).
// Estação sem leitura na última hora mostra "sem leitura" (nunca uma variação velha). Pausa com o mouse em cima ou com o foco.
export const UpstreamRiseCard: React.FC<UpstreamRiseCardProps> = ({ stations, changes, showDams = false, showRiver = false, destaque = false, titulo, nome }) => {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [dams, setDams] = useState<DamFlow[]>([]);

  // Barragens: mesma leitura usada no mapa e na aba Barragens (/api/dam-flow); falha = só os rios continuam no rodízio
  useEffect(() => {
    if (!showDams) { setDams([]); return; }
    let alive = true;
    // só a última usina (14 de Julho): as três estão em fila no mesmo rio e a água dela já inclui a das de cima
    const load = () => fetchDamFlow().then((d) => { if (alive) setDams(d.filter((x) => x.stationCode === 'UHQJ')); });
    load();
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, [showDams]);

  const total = stations.length + dams.length;

  useEffect(() => {
    if (total < 2 || paused) return;
    const t = setInterval(() => setI((x) => x + 1), SWAP_MS);
    return () => clearInterval(t);
  }, [total, paused]);

  if (total === 0) return null;
  const idx = i % total;
  const dam = idx >= stations.length ? dams[idx - stations.length] : null;
  const c = stations[Math.min(idx, stations.length - 1)] ?? ({ id: '', name: '' } as City);
  const ch = changes[c.id];
  const hasChange = !!ch && ch.delta !== null && !changeNoRecent(ch);
  const delta = hasChange ? (ch.delta as number) : 0;
  const up = hasChange && delta > 0.005;
  const down = hasChange && delta < -0.005;
  const color = up ? '#F2A65A' : down ? '#7DCB9A' : '#A9BBD3';

  if (destaque) {
    return (
      <div
        role="group"
        aria-label="Rios acima: variação por hora de cada estação e vazão das barragens"
        className="h-full w-full grid grid-rows-[1fr_auto_1fr] justify-items-center text-center text-white"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
      >
        <div className="row-start-1 self-end flex flex-col items-center">
        <div className="text-[16px] font-extrabold uppercase tracking-[0.14em] leading-tight text-[#BFD2EE]" data-testid="upstream-title">{dam ? 'Barragens' : titulo ?? (showRiver && c.river ? c.river.replace(/\s*\(.*\)\s*$/, '') : 'Rios acima')}</div>
        <div className="mt-2.5 mb-4 h-[3px] w-10 rounded-full bg-white/70" aria-hidden="true" />
        </div>
        <div key={dam ? `dam-${dam.stationCode}` : c.id} className="hm-swap row-start-2 row-span-2 grid w-full grid-rows-[subgrid] justify-items-center" data-testid="upstream-rise">
          {/* Faixa do nome com altura fixa (uma linha): título, nome e número ficam sempre no mesmo lugar, como em Lajeado.
              Nome comprido encolhe para caber em uma linha; "Saída das barragens" usa duas linhas centradas na mesma faixa. */}
          <span className="relative block h-[26px] w-full notranslate" translate="no">
            <span
              className={`absolute inset-x-0 top-1/2 block -translate-y-1/2 text-[24px] font-black uppercase tracking-[-0.01em] leading-[1.08] ${dam ? '' : 'whitespace-nowrap'}`}
              style={dam ? { fontSize: 24 } : { fontSize: Math.min(24, Math.floor(184 / (Math.max(1, (nome ?? c.name).length) * 0.72))) }}
            >
              {dam ? <>Saída das<br />barragens</> : (nome ?? c.name)}
            </span>
          </span>
          {dam ? (
            <span className="mt-2.5 self-start flex flex-col items-center font-extrabold" style={{ color: DAM_COLORS[dam.status] ?? '#A9BBD3' }} data-testid="upstream-note">
              {dam.status !== 'indisponivel' && <span className="text-[14px] uppercase leading-tight">{dam.status === 'muito_elevada' ? 'Muito alta' : DAM_STATUS_LABELS[dam.status]}</span>}
              <span className="mt-1 text-[32px] font-black leading-none tabular-nums">{damVazaoFmt(dam.vazaoM3s)}</span>
              <span className="mt-1 text-[13px]">m³/s</span>
            </span>
          ) : hasChange ? (
            <span className="mt-2.5 self-start flex flex-col items-center font-extrabold" style={{ color }} data-testid="upstream-note">
              <span className="text-[14px] uppercase leading-tight">{up ? 'Subindo' : down ? 'Descendo' : 'Estável'}</span>
              <span className="mt-1 text-[35px] font-black tracking-[-0.03em] leading-none tabular-nums">{up ? '+' : ''}{formatLevel(delta)}</span>
              <span className="mt-1 text-[13px]">M/H</span>
            </span>
          ) : (
            <span className="mt-2.5 self-start text-[15px] font-extrabold" style={{ color }} data-testid="upstream-note">sem leitura</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label="Rios acima: variação por hora de cada estação e vazão das barragens"
      className="flex-1 basis-0 max-sm:flex-none max-sm:basis-auto max-sm:w-full max-sm:rounded-[4px] max-sm:shadow-[0_3px_10px_rgba(15,23,42,0.3)] min-w-[170px] flex flex-col items-center justify-center text-center gap-1 px-3 py-2.5 [@media(max-height:820px)]:py-2 [@media(max-height:820px)_and_(min-width:640px)]:min-w-[196px] [@media(max-height:820px)_and_(min-width:640px)]:gap-0.5 [@media(max-height:820px)_and_(min-width:640px)]:px-2.5 rounded-r-[4px] bg-[#1F2A3D] text-white overflow-hidden sm:border-l sm:border-white/20"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="max-w-full whitespace-nowrap text-[9px] font-extrabold uppercase tracking-[0.03em] leading-tight text-[#9FB3CC]" data-testid="upstream-title">{dam ? 'Barragens' : showRiver && c.river ? c.river.replace(/\s*\(.*\)\s*$/, '') : 'Rios acima'}</div>
      <div key={dam ? `dam-${dam.stationCode}` : c.id} className="hm-swap flex flex-col items-center gap-0.5 w-full min-h-[44px]" data-testid="upstream-rise">
        <span className="text-[18px] [@media(max-height:820px)_and_(min-width:640px)]:text-[16px] font-extrabold leading-tight max-w-full truncate notranslate" translate="no">{dam ? 'Saída das barragens' : c.name}</span>
        {dam ? (
          <span className="text-[13px] [@media(max-height:820px)_and_(min-width:640px)]:text-[12px] font-extrabold whitespace-nowrap" style={{ color: DAM_COLORS[dam.status] ?? '#A9BBD3' }} data-testid="upstream-note">
            {damVazaoFmt(dam.vazaoM3s)} m³/s{dam.status !== 'indisponivel' ? ` · ${dam.status === 'muito_elevada' ? 'Muito alta' : DAM_STATUS_LABELS[dam.status]}` : ''}
          </span>
        ) : (
          <span className="text-[13px] [@media(max-height:820px)_and_(min-width:640px)]:text-[12px] font-extrabold whitespace-nowrap" style={{ color }} data-testid="upstream-note">
            {hasChange ? `${up ? 'Subindo +' : down ? 'Descendo ' : 'Estável '}${formatLevel(delta)} M/H` : 'sem leitura'}
          </span>
        )}
      </div>
    </div>
  );
};
