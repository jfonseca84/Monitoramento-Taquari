import L from 'leaflet';

// Ícones dos mapas da Central de chamados: onda vermelha (pedido de ajuda) e régua do rio (estação). Os estilos estão em index.css (.nrt-pulse, .nrt-regua).

/** Onda vermelha: anéis que se expandem. `size` em px (diâmetro máximo da onda); `strong` deixa o pedido escolhido mais forte. */
export const pulseIcon = (size = 70, strong = false): L.DivIcon =>
  L.divIcon({
    className: 'nrt-pulse-wrap',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div class="nrt-pulse${strong ? ' nrt-pulse-strong' : ''}" style="width:${size}px;height:${size}px"><i></i><i></i><i></i><b></b></div>`
  });

/** Régua do rio: desenho de uma régua graduada com a marca da água, na cor da situação da estação. */
export const reguaIcon = (color: string): L.DivIcon =>
  L.divIcon({
    className: 'nrt-regua-wrap',
    iconSize: [22, 34],
    iconAnchor: [11, 30],
    html: `<svg class="nrt-regua" viewBox="0 0 22 34" width="22" height="34" aria-hidden="true">
      <rect x="6" y="1" width="10" height="30" rx="2" fill="#fff" stroke="#1B222B" stroke-width="1.5"/>
      <path d="M6 7h4M6 12h6M6 17h4M6 22h6M6 27h4" stroke="#1B222B" stroke-width="1.2"/>
      <rect x="7" y="18" width="8" height="12" rx="1" fill="${color}" opacity=".95"/>
      <path d="M3 18.5c2-1.6 3-1.6 5 0s3 1.6 5 0 3-1.6 6 0" fill="none" stroke="${color}" stroke-width="1.6"/>
    </svg>`
  });
