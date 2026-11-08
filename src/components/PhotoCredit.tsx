import React from 'react';
import type { StationPhoto } from '../data/stationPhotos';

/**
 * Crédito da foto de fundo: bloco mínimo no canto superior direito da área da foto (junto ao menu de estações),
 * "Créditos" em cima e, embaixo, o nome da prefeitura (ou do autor). Nunca no meio da tela.
 * `!absolute`: as seções do hero forçam `relative` nos filhos diretos e o crédito precisa ficar solto no canto.
 */
export const PhotoCredit: React.FC<{ photo: StationPhoto }> = ({ photo }) => (!photo.credit && !photo.author) ? null : (
  <div className="!absolute right-2 top-1 z-[2] max-w-[55%] text-right text-[9px] leading-[1.2] opacity-50 text-[var(--hm-faint,rgba(255,255,255,.65))] pointer-events-none sm:pointer-events-auto">
    <div>Créditos</div>
    {photo.credit ? (
      <div className="truncate">{photo.credit}</div>
    ) : (
      <div className="truncate">
        {photo.author}
        {photo.license ? <> · <a href={photo.url} target="_blank" rel="noopener noreferrer" className="underline">{photo.license}</a></> : null}
      </div>
    )}
  </div>
);
