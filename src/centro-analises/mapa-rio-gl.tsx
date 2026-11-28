import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { withGeoVersion } from '../data/geoVersion';
import type { LL, RFeat } from './rios-grafo';
import { GuaibaMapData, MapDest, MapItem, RiverMap, mainCourse } from './mapa-rio';

// Mapa do Resumo da projeção com o mesmo motor da página inicial (MapLibre): satélite de fundo, a bacia em destaque, rios reais com a água
// correndo e as estações com nome. Se o navegador não conseguir criar o mapa (sem WebGL), cai no desenho em SVG (mapa-rio.tsx).
maplibregl.setWorkerUrl(maplibreWorkerUrl);

const ESRI_SAT = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const EDGE = '#CFE3F3';
const DASH_SEQ: number[][] = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]
];

interface Geo { rivers: RFeat[]; outline: any }
let geoPromise: Promise<Geo> | null = null;
function loadGeo(): Promise<Geo> {
  if (!geoPromise) {
    geoPromise = Promise.all([
      fetch(withGeoVersion('/geo/rios-taquari.json')).then((r) => r.json()),
      fetch(withGeoVersion('/geo/bacia-taquari-antas.json')).then((r) => r.json()),
    ]).then(([rv, bs]) => ({ rivers: rv.features as RFeat[], outline: (bs.features as any[]).find((f) => f.properties?.isBasinOutline) ?? bs.features[0] })).catch((e) => { geoPromise = null; throw e; });
  }
  return geoPromise;
}

const empty = { type: 'FeatureCollection', features: [] } as any;
const line = (coords: LL[]) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });

const dotColor = (tr: string) => (tr === 'up' ? '#F87171' : tr === 'down' ? '#4ADE80' : '#FFFFFF');

function markerEl(it: MapItem | { label: string; last: true; lag: string; tr: 'none' }, last: boolean, left: boolean) {
  const el = document.createElement('div');
  const c = last ? '#FB923C' : dotColor((it as MapItem).tr);
  const dot = `<span style="flex:none;width:${last ? 13 : 11}px;height:${last ? 13 : 11}px;border-radius:50%;background:${last ? '#FB923C' : '#0B1B33'};border:${last ? 2.5 : 2.2}px solid ${last ? '#fff' : c};box-shadow:0 0 0 ${last ? 5 : 3}px ${c}33"></span>`;
  const txt = `<span style="display:flex;flex-direction:column;align-items:${left ? 'flex-end' : 'flex-start'};line-height:1.05;text-shadow:0 0 3px #0B1B33,0 0 3px #0B1B33,0 1px 2px #0B1B33">` +
    `<span style="font:800 ${last ? 12 : 11}px Figtree,system-ui,sans-serif;color:#fff;white-space:nowrap">${it.label}</span>` +
    (it.lag ? `<span style="font:700 10px Figtree,system-ui,sans-serif;color:#7DD3E8;white-space:nowrap">${it.lag}</span>` : '') + `</span>`;
  el.style.cssText = `display:flex;align-items:center;gap:6px;pointer-events:none;${last ? 'z-index:2;' : ''}`;
  el.innerHTML = left ? txt + dot : dot + txt;
  return el;
}

export function RiverMapGL(props: { items: MapItem[]; dest: MapDest; guaiba?: GuaibaMapData | null }) {
  const { items, dest, guaiba } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [geoT, setGeoT] = useState<Geo | null | undefined>(undefined);
  const isG = guaiba !== undefined;

  useEffect(() => {
    if (isG) return;
    let alive = true;
    loadGeo().then((g) => alive && setGeoT(g)).catch(() => alive && setGeoT(null));
    return () => { alive = false; };
  }, [isG]);

  // Cria o mapa uma vez
  useEffect(() => {
    if (!boxRef.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: boxRef.current,
        style: {
          version: 8,
          sources: { base: { type: 'raster', tiles: [ESRI_SAT], tileSize: 256, maxzoom: 18, attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' } },
          layers: [{ id: 'fundo', type: 'background', paint: { 'background-color': '#0B1118' } }, { id: 'base', type: 'raster', source: 'base' }]
        },
        center: [-52, -29.2],
        zoom: 8,
        scrollZoom: false,
        attributionControl: { compact: true }
      });
    } catch {
      setFailed(true);
      return;
    }
    mapRef.current = map;
    if (import.meta.env.DEV) (window as any).__mapRioGL = map; // só no desenvolvimento, para depurar
    // sem botões de + e −: o mapa já enquadra tudo sozinho e os botões cobriam os nomes das estações
    map.on('load', () => {
      for (const id of ['mascara', 'bacia', 'trib', 'up', 'main']) map.addSource(id, { type: 'geojson', data: empty });
      map.addLayer({ id: 'mascara', type: 'fill', source: 'mascara', paint: { 'fill-color': '#05090F', 'fill-opacity': 0.55 } });
      map.addLayer({ id: 'bacia-brilho', type: 'line', source: 'bacia', paint: { 'line-color': EDGE, 'line-width': 6, 'line-blur': 5, 'line-opacity': 0.22 } });
      map.addLayer({ id: 'trib', type: 'line', source: 'trib', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#4FA8F5', 'line-width': 1.4, 'line-opacity': 0.85 } });
      map.addLayer({ id: 'up', type: 'line', source: 'up', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#4FB6FF', 'line-width': 2, 'line-opacity': 0.95 } });
      map.addLayer({ id: 'main-brilho', type: 'line', source: 'main', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2F9BFF', 'line-width': 9, 'line-blur': 5, 'line-opacity': 0.45 } });
      map.addLayer({ id: 'main-base', type: 'line', source: 'main', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#38BDF8', 'line-width': 3.4 } });
      map.addLayer({ id: 'main-fluxo', type: 'line', source: 'main', layout: { 'line-join': 'round' }, paint: { 'line-color': '#E0F2FE', 'line-width': 2, 'line-opacity': 0.95, 'line-dasharray': DASH_SEQ[0] } });
      map.addLayer({ id: 'bacia-linha', type: 'line', source: 'bacia', paint: { 'line-color': EDGE, 'line-width': 1.2, 'line-opacity': 0.8 } });
      // Crédito das imagens recolhido no ícone "i"
      const attrib = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      attrib?.classList.remove('maplibregl-compact-show');
      attrib?.removeAttribute('open');
      setReady(true);
    });
    map.on('error', (e: any) => { if (e?.error?.message && /webgl/i.test(e.error.message)) setFailed(true); });
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(boxRef.current);
    // a água correndo pelo rio principal
    let step = 0, last = 0, raf = 0;
    const tick = (t: number) => {
      if (t - last > 110 && !document.hidden) {
        last = t; step = (step + 1) % DASH_SEQ.length;
        if (map.getLayer('main-fluxo')) map.setPaintProperty('main-fluxo', 'line-dasharray', DASH_SEQ[step]);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  const built = useMemo(() => {
    if (dest.lat == null || dest.lon == null) return null;
    if (isG ? !guaiba : !geoT) return null;
    const placed = items.filter((i) => i.lat != null && i.lon != null) as (MapItem & { lat: number; lon: number })[];
    if (!placed.length) return null;
    const destLL: LL = [dest.lon, dest.lat];
    const rivers = isG ? guaiba!.geo.rivers : geoT!.rivers;
    const head = placed.find((i) => /Antas|Taquari/.test(i.river ?? '')) ?? placed[0];
    const course = isG ? null : mainCourse(rivers, [head.lon, head.lat], destLL);
    const all: LL[] = [...placed.map((i) => [i.lon, i.lat] as LL), destLL, ...(course ? course.pts : [])];
    const x0 = Math.min(...all.map((p) => p[0])) - 0.3, x1 = Math.max(...all.map((p) => p[0])) + 0.3;
    const y0 = Math.min(...all.map((p) => p[1])) - 0.3, y1 = Math.max(...all.map((p) => p[1])) + 0.3;
    const inWin = (f: RFeat) => f.geometry.coordinates.some(([lo, la]) => lo > x0 && lo < x1 && la > y0 && la < y1);
    const vis = rivers.filter(inWin);
    let trib: RFeat[], up: RFeat[] = [], main: any[];
    if (isG) {
      const A = guaiba!.analysis;
      trib = vis.filter((f) => !A.upIds.has(f.properties.id) && f.properties.nome);
      up = vis.filter((f) => A.upIds.has(f.properties.id) && !A.mainIds.has(f.properties.id) && f.properties.nome);
      main = vis.filter((f) => A.mainIds.has(f.properties.id)).map((f) => line(f.geometry.coordinates as LL[]));
    } else {
      trib = vis.filter((f) => !course?.ids.has(f.properties.id) && f.properties.nome);
      main = course ? [line(course.pts)] : [];
    }
    const outlineFeat = isG
      ? ((guaiba!.geo.outline as any[]).find((f) => f.properties?.isBasinOutline) ?? (guaiba!.geo.outline as any[])[0])
      : geoT!.outline;
    return { placed, destLL, all, trib, up, main, outlineFeat };
  }, [geoT, guaiba, items, dest, isG]);

  // Desenha os dados no mapa e enquadra as estações
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !built) return;
    const { placed, destLL, all, trib, up, main, outlineFeat } = built;
    const fc = (fs: any[]) => ({ type: 'FeatureCollection', features: fs }) as any;
    (map.getSource('trib') as maplibregl.GeoJSONSource).setData(fc(trib.map((f) => line(f.geometry.coordinates as LL[]))));
    (map.getSource('up') as maplibregl.GeoJSONSource).setData(fc(up.map((f) => line(f.geometry.coordinates as LL[]))));
    (map.getSource('main') as maplibregl.GeoJSONSource).setData(fc(main));
    if (outlineFeat) {
      const holes: number[][][] = outlineFeat.geometry.type === 'MultiPolygon' ? outlineFeat.geometry.coordinates.map((p: number[][][]) => p[0]) : [outlineFeat.geometry.coordinates[0]];
      (map.getSource('mascara') as maplibregl.GeoJSONSource).setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], ...holes] } } as any);
      (map.getSource('bacia') as maplibregl.GeoJSONSource).setData(outlineFeat);
    }
    // Enquadra primeiro; depois cria os marcadores, com o nome para o lado de DENTRO do mapa (nada fica cortado na borda)
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    const bnd = new maplibregl.LngLatBounds();
    all.forEach((p) => bnd.extend(p as [number, number]));
    map.resize();
    map.fitBounds(bnd, { padding: { top: 30, bottom: 30, left: 36, right: 60 }, maxZoom: 11, duration: 0 });
    const w = map.getContainer().clientWidth;
    placed.forEach((it) => {
      const left = map.project([it.lon, it.lat]).x > w * 0.5;
      markersRef.current.push(new maplibregl.Marker({ element: markerEl(it, false, left), anchor: left ? 'right' : 'left', offset: left ? [8, 0] : [-8, 0] }).setLngLat([it.lon, it.lat]).addTo(map));
    });
    const dLeft = map.project(destLL).x > w * 0.5;
    markersRef.current.push(new maplibregl.Marker({ element: markerEl({ label: dest.label, last: true, lag: '', tr: 'none' }, true, dLeft), anchor: dLeft ? 'right' : 'left', offset: dLeft ? [9, 0] : [-9, 0] }).setLngLat(destLL).addTo(map));
  }, [built, ready, dest.label]);

  if (failed) return <RiverMap items={items} dest={dest} guaiba={guaiba} />;
  const msg = built === null && (isG ? guaiba === null : geoT === null);
  return (
    <div className="absolute inset-0 overflow-hidden rounded-lg">
      {/* estilo direto: o CSS do MapLibre (.maplibregl-map) força position:relative e anularia o "absolute" de classe */}
      <div ref={boxRef} style={{ position: 'absolute', inset: 0 }} />
      {msg && <div className="absolute inset-0 flex items-center justify-center bg-[#0B1118]/80 text-center text-[12px] text-white/70">Mapa indisponível agora.</div>}
    </div>
  );
}

export default RiverMapGL;
