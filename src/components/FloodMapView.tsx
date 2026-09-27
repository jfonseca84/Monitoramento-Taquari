import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ArrowLeft } from 'lucide-react';
import { City } from '../types';
import { FLOOD_MAPS, ManchaSource, floodMapUrl } from '../data/floodMaps';
import { formatLevel } from './homeTheme';

interface FloodMapViewProps {
  city: City;
  cota: number;
  source: ManchaSource;
  onClose: () => void;
}

// Mapa central da aba de cotas: satélite/ruas com a mancha de inundação da cota escolhida
export const FloodMapView: React.FC<FloodMapViewProps> = ({ city, cota, source, onClose }) => {
  const cfg = FLOOD_MAPS[city.slug];
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<L.ImageOverlay | null>(null);
  const baseRef = useRef<L.ImageOverlay | null>(null);

  const available = !!cfg && cfg[source].cotas.includes(cota);

  // Cria o mapa uma vez por cidade
  useEffect(() => {
    if (!elRef.current || !cfg) return;
    const map = L.map(elRef.current, { zoomControl: true }).setView(cfg.center, cfg.zoom);
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Imagens © Esri, Maxar, Earthstar Geographics',
      maxZoom: 19
    });
    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', maxZoom: 19 });
    sat.addTo(map);
    L.control.layers({ Satélite: sat, Ruas: osm }, undefined, { position: 'topright' }).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
      baseRef.current = null;
    };
  }, [city.slug]);

  // Troca a camada quando muda a cota ou a fonte
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cfg) return;
    if (overlayRef.current) {
      map.removeLayer(overlayRef.current);
      overlayRef.current = null;
    }
    if (baseRef.current) {
      map.removeLayer(baseRef.current);
      baseRef.current = null;
    }
    if (!available) return;
    // Protótipo: parte sempre da mancha oficial do SGB (a maior cota oficial até a escolhida) e acrescenta o que o terreno indica a mais
    if (source === 'proto') {
      const official = cfg.sgb.cotas.filter((c) => c <= cota);
      if (official.length) {
        const ob = cfg.sgb.bounds;
        baseRef.current = L.imageOverlay(floodMapUrl(city.slug, 'sgb', Math.max(...official)), [[ob.south, ob.west], [ob.north, ob.east]], { interactive: false }).addTo(map);
      }
    }
    const b = cfg[source].bounds;
    overlayRef.current = L.imageOverlay(floodMapUrl(city.slug, source, cota), [[b.south, b.west], [b.north, b.east]], { interactive: false }).addTo(map);
  }, [city.slug, cota, source, available]);

  if (!cfg) return null;

  const isSgb = source === 'sgb';
  return (
    <div className="relative w-full h-[72vh] min-h-[420px] lg:h-full bg-[#2B333D]">
      <div ref={elRef} className="absolute inset-0 z-0" />

      {/* Barra superior: voltar + título da cota */}
      <div className="absolute top-3 left-3 right-14 z-[500] flex flex-col gap-2 pointer-events-none">
        <button
          type="button"
          onClick={onClose}
          className="pointer-events-auto self-start inline-flex items-center gap-1.5 rounded-lg bg-[#1B222B]/90 border border-[#3A434E] px-3 py-2 text-xs font-bold text-white cursor-pointer hover:bg-[#2B333D]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Voltar ao painel
        </button>
        <div className="self-start max-w-[340px] rounded-xl bg-[#1B222B]/92 border border-[#3A434E] px-4 py-3 text-white shadow-lg">
          <div className="text-[11px] font-semibold text-[#B4B9BF]">
            Mancha de inundação · <span className="notranslate" translate="no">{city.name}</span>
          </div>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-[34px] leading-none font-black tracking-[-0.03em]">{cota}</span>
            <span className="text-base font-light text-[#B4B9BF]">m na régua</span>
          </div>
          <div className="text-[11px] text-[#B4B9BF] mt-1">
            Nível atual: <b className="text-white">{formatLevel(city.current_level)} m</b> · Fonte: {isSgb ? 'Serviço Geológico do Brasil (oficial)' : 'protótipo (SGB + terreno de 30 m)'}
          </div>
        </div>
      </div>

      {!available && (
        <div className="absolute left-3 right-3 bottom-8 z-[500] mx-auto max-w-[420px] rounded-xl bg-[#1B222B]/94 border border-[#E9C145]/60 px-4 py-3 text-[13px] text-white shadow-lg">
          A mancha oficial do SGB ainda não está disponível para a cota de <b>{cota} m</b>. Ela existe para {cfg.sgb.cotas.map((c) => `${c} m`).join(', ')}; para as demais, escolha o protótipo no painel à esquerda.
        </div>
      )}

      <div className="absolute left-3 right-3 bottom-2 z-[500] pointer-events-none text-[10.5px] leading-snug text-white/85 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
        {isSgb
          ? 'Fonte da mancha: Serviço Geológico do Brasil (SACE), posicionada sobre o mapa por correspondência de ruas (erro da ordem de 10 a 25 m). Indicativo; não substitui os avisos da Defesa Civil.'
          : 'Protótipo: mantém a mancha oficial do SGB (19 m) e acrescenta o que o terreno de 30 m indica a mais, sem diques, ruas ou remanso. Fora do quadro do SGB é só a aproximação do terreno. Indicativo; não substitui os avisos da Defesa Civil.'}
      </div>
    </div>
  );
};
