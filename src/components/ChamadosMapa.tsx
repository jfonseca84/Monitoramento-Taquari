import React, { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { City, LevelStatus } from '../types';
import { HelpRow } from './HelpRequestsAdmin';
import { STATUS_COLORS, STATUS_LABELS } from './homeTheme';
import { pulseIcon, reguaIcon } from '../lib/mapIcons';
import { estacaoMaisProxima } from '../lib/pedidoRisco';

// Mapa com os chamados em aberto como ondas vermelhas (quanto mais chamados, maiores e mais espalhadas as ondas) e as réguas dos rios
// mais próximas das pessoas. Usado no painel da Central de chamados e na página de um pedido (com `focusId`).

const ABERTO = (s: string) => s === 'novo' || s === 'em_contato' || s === 'encaminhado';
const m2 = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? 'sem leitura' : `${v.toFixed(2).replace('.', ',')} m`);

export const ChamadosMapa: React.FC<{
  rows: HelpRow[];
  cities: City[];
  focusId?: string;
  onSelect?: (id: string) => void;
  selectedId?: string | null;
  fitKey?: string;
  className?: string;
}> = ({ rows, cities, focusId, onSelect, selectedId, fitKey, className }) => {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const fittedFor = useRef<string | null>(null);

  const pontos = useMemo(() => rows.filter((r) => r.latitude !== null && r.longitude !== null && (ABERTO(r.status) || r.id === focusId)), [rows, focusId]);

  // Mapa (criado uma vez)
  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { zoomControl: true, scrollWheelZoom: true }).setView([-29.35, -51.95], 8);
    const ruas = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Esri' });
    ruas.addTo(map);
    L.control.layers({ Ruas: ruas, Satélite: sat }, undefined, { collapsed: true }).addTo(map);
    mapRef.current = map;
    layerRef.current = L.layerGroup().addTo(map);
    return () => { map.remove(); mapRef.current = null; layerRef.current = null; fittedFor.current = null; };
  }, []);

  // Pedidos e réguas
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const bounds = L.latLngBounds([]);
    const n = pontos.length;
    const base = Math.min(150, 64 + n * 7); // mais chamados, ondas maiores e mais espalhadas

    const vistas = new Map<string, City>();
    pontos.forEach((r) => {
      const foco = r.id === focusId;
      const p: [number, number] = [r.latitude as number, r.longitude as number];
      bounds.extend(p);
      if (foco && r.accuracy_m) L.circle(p, { radius: r.accuracy_m, color: '#2563eb', weight: 1, fillOpacity: 0.1 }).addTo(layer);
      const size = foco ? base + 26 : base;
      const mk = L.marker(p, { icon: pulseIcon(size, foco), zIndexOffset: foco ? 1000 : 500, keyboard: false });
      mk.bindTooltip(`${r.name}${foco ? '' : ''}`, { direction: 'top', offset: [0, -10], permanent: foco });
      if (onSelect && !foco) mk.on('click', () => onSelect(r.id));
      mk.addTo(layer);
      const near = estacaoMaisProxima(cities, p[0], p[1], r.city_slug);
      if (near) vistas.set(near.c.id, near.c);
    });
    // Na página de um pedido, mostra também as 3 réguas seguintes mais próximas
    if (focusId) {
      const f = pontos.find((r) => r.id === focusId);
      if (f) {
        cities
          .filter((c) => Number.isFinite(c.current_level) && Number.isFinite(c.latitude))
          .map((c) => ({ c, d: Math.hypot(c.latitude - (f.latitude as number), c.longitude - (f.longitude as number)) }))
          .sort((a, b) => a.d - b.d).slice(0, 4).forEach(({ c }) => vistas.set(c.id, c));
      }
    }
    vistas.forEach((c) => {
      const st: LevelStatus = c.status_level ?? 'normal';
      const p: [number, number] = [c.latitude, c.longitude];
      bounds.extend(p);
      L.marker(p, { icon: reguaIcon(STATUS_COLORS[st]), keyboard: false })
        .bindTooltip(`Régua de ${c.name}${c.river ? ` (${c.river})` : ''}: ${m2(c.current_level)} · ${STATUS_LABELS[st]}`, { direction: 'top', offset: [0, -28] })
        .addTo(layer);
    });

    const key = `${focusId ?? ""}:${fitKey ?? ""}:${n > 0}`;
    if (fittedFor.current !== key && bounds.isValid()) {
      fittedFor.current = key;
      map.fitBounds(bounds.pad(0.3), { maxZoom: focusId ? 16 : 12 });
    }
  }, [pontos, cities, focusId, onSelect, fitKey]);

  // Selecionar um chamado na lista leva o mapa até ele
  useEffect(() => {
    const map = mapRef.current;
    const r = selectedId ? pontos.find((x) => x.id === selectedId) : null;
    if (map && r) map.flyTo([r.latitude as number, r.longitude as number], Math.max(map.getZoom(), 15), { duration: 0.8 });
  }, [selectedId]);

  return <div ref={el} className={className ?? 'h-[280px] w-full overflow-hidden rounded-[10px]'} />;
};
