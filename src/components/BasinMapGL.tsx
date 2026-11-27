import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Map as MapIcon, Satellite, ChevronDown, Check, Waves, Droplets, Landmark, CloudRain } from 'lucide-react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { City } from '../types';
import { BASIN_LABELS, BASIN_STATIONS, BasinKey, STATUS_COLORS, HOME_FONT, CABECEIRAS_ENABLED } from './homeTheme';
import { DAM_LOCATIONS, DamFlow, fetchDamFlow } from '../data/damsData';
import { HeadwaterRainSummary, fetchHeadwaterRain, rainFmt } from '../data/headwaterRainData';
import { useRefreshTick } from '../lib/refreshBus';
import { RainLayers } from './RainLayers';
import { DamInfoCard, HeadwaterInfoCard, DAM_STATUS_COLORS, rainColor } from './BasinMap';
import { withGeoVersion } from '../data/geoVersion';

// Mapa vetorial (MapLibre GL) com satélite de fundo, a bacia em destaque, rios reais com a água correndo
// (cor pela situação das estações) e as estações. Sem chave de API: blocos de imagem da Esri.
// Ativado com ?gl=1 na página inicial.
maplibregl.setWorkerUrl(maplibreWorkerUrl);

interface Props {
  cities: City[];
  selectedCity: City;
  onSelectCity: (city: City) => void;
  basin: BasinKey;
  onChangeBasin: (basin: BasinKey) => void;
  infoCard?: React.ReactNode;
  // Modo "Barragens": barragem selecionada (compartilhada com o menu)
  selectedDamName?: string;
  onSelectDamName?: (name: string) => void;
}

type BaseKey = 'satelite' | 'ruas';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const BASES: Record<BaseKey, { label: string; tiles: string; maxzoom: number }> = {
  satelite: { label: 'Satélite', tiles: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, maxzoom: 18 },
  ruas: { label: 'Mapa', tiles: `${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`, maxzoom: 18 }
};

// Arquivos de cada bacia: contorno + municípios e rios (OpenStreetMap), da cabeceira até o Guaíba
const BASIN_FILES: Record<'taquari' | 'guaiba', { outline: string; rios: string; label: string; mask: number }> = {
  taquari: { outline: withGeoVersion('/geo/bacia-taquari-antas.json'), rios: withGeoVersion('/geo/rios-taquari.json'), label: 'Bacia Taquari-Antas', mask: 0.62 },
  guaiba: { outline: withGeoVersion('/geo/bacia-guaiba-regiao.json'), rios: withGeoVersion('/geo/rios-guaiba.json'), label: 'Bacia do Guaíba', mask: 0.62 }
};
const EDGE = '#CFE3F3'; // contorno da bacia: claro e discreto, para não se confundir com o azul dos rios

// Card de dados e legenda: mesmas medidas e posição do mapa antigo (BasinMap.tsx)
// Em telas de 1700 px ou mais (monitor 1920 x 1080) o card e o texto ficam ~20% maiores; em notebook continuam como estavam
const BIG_SCREEN_PX = 1700;
const bigScreen = () => typeof window !== 'undefined' && window.innerWidth >= BIG_SCREEN_PX;
const cardWidthFor = (mapW: number) => Math.min(212, Math.max(176, mapW * 0.6)) * (bigScreen() ? 1.2 : 1);
const cardFontFor = (mapW: number) => Math.min(9, Math.max(8, mapW / 37)) * (bigScreen() ? 1.2 : 1);
const LEGEND_H = 16;
const CARD_MIN_H_CHUVA = 760; // na aba de chuva, em mapa mais baixo (notebook) o card sai: os dados já estão na tela central
const PLAYER_RESERVE = 140; // altura reservada no rodapé da aba de chuva (opções + barra de tempo)
const CARD_GAP = 34; // folga entre a legenda e o card
const CARD_TOP_RATIO = 0.82; // o card começa a ~82% da altura (mais baixo que no mapa antigo, que usava 68%, porque o card ficou menor)
const cardBottomMin = () => (bigScreen() ? 28 : 10); // nunca mais perto que isso da base: 10 px no notebook (como era), 28 px em tela grande (folga acima dos direitos reservados)
const LEGEND_ITEMS = [
  { k: 'atencao', label: 'Atenção' },
  { k: 'alerta', label: 'Alerta' },
  { k: 'inundacao', label: 'Inundação' }
] as const;

// Cores do rio por situação (normal = azul; a água corre em tom mais claro por cima)
const RIVER_COLORS: Record<string, string> = { normal: '#2F9BE8', atencao: '#F2C94C', alerta: '#F2994A', inundacao: '#EB5757' };
/** Alcance (km, rio acima e rio abaixo) da cor de uma estação em atenção/alerta/inundação sobre o rio */
const REACH_KM = 10;
const RIVER_FLOW: Record<string, string> = { normal: '#BFE6FF', atencao: '#FFF1B8', alerta: '#FFD9B0', inundacao: '#FFC4C4' };
// Sequência de traços que, trocada ~15 vezes por segundo, faz a "água" correr no sentido do rio
const DASH_SEQ: number[][] = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]
];

// Ordem de prioridade dos nomes no mapa: quando dois nomes se encostam, aparece o de maior prioridade (o da cidade selecionada vem sempre primeiro)
const LABEL_PRIORITY = [
  'lajeado', 'forqueta', 'barradofao', 'encantado', 'mucum', 'santatereza', 'passocarreiro', 'linhajosejulio', 'passotainhas',
  'taquari', 'portomariante', 'bomretirodosul', 'estrela', 'rocasales', 'cruzeirodosul', 'linhacolombo',
  'portoalegre', 'saoleopoldo', 'gravatai', 'montenegro', 'feliz', 'saosebastiaodocai', 'taquara', 'riopardo', 'cachoeiradosul', 'donafrancisca'
];
const labelPrio = (slug: string) => {
  const i = LABEL_PRIORITY.indexOf(slug);
  return i === -1 ? 100 : i;
};

const hasCoords = (c: City) => typeof c.latitude === 'number' && typeof c.longitude === 'number' && !isNaN(c.latitude) && !isNaN(c.longitude);
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

const jsonCache = new Map<string, Promise<any>>();
const loadJson = (url: string) => {
  let p = jsonCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
    p.catch(() => jsonCache.delete(url));
    jsonCache.set(url, p);
  }
  return p;
};

// Modelo de zoom do mapa (para testar): 1 = abre enquadrando as estações; 2 = abre e troca de cidade com zoom de perto nela.
// 0 = comportamento antigo (bacia inteira). Para testar sem editar o código: abrir o site com ?mapa=1 ou ?mapa=2
const MODO_ZOOM: number = (() => {
  try { const v = new URLSearchParams(window.location.search).get('mapa'); if (v === '0' || v === '1' || v === '2') return Number(v); } catch { /* sem URL */ }
  return 1;
})();
const ZOOM_CIDADE = 12;
const ZOOM_ABERTURA = 9;
function zoomCidade(map: maplibregl.Map, c: City, padding: maplibregl.PaddingOptions, duration: number, zoom = ZOOM_CIDADE) {
  if (!hasCoords(c)) return;
  map.easeTo({ center: [c.longitude, c.latitude], zoom, padding, duration, essential: true });
}

export const BasinMapGL: React.FC<Props> = ({ cities, selectedCity, onSelectCity, basin, onChangeBasin, infoCard, selectedDamName, onSelectDamName }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<Map<string, { marker: maplibregl.Marker; el: HTMLDivElement }>>(new Map());
  const riosRef = useRef<any>(null); // rios da bacia atual (com a situação de cada trecho)
  const [outlineCoords, setOutlineCoords] = useState<number[][][][] | null>(null); // contorno da bacia atual (para a média de chuva prevista)
  const [ready, setReady] = useState(false);
  const [menuBacia, setMenuBacia] = useState(false);
  const [desk, setDesk] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setDesk(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    if (!menuBacia) return;
    const fora = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuBacia(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuBacia(false); };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc); };
  }, [menuBacia]);
  const [riosTick, setRiosTick] = useState(0);
  const declutterRef = useRef<(() => void) | null>(null);
  const refreshTick = useRefreshTick();
  const [damFlow, setDamFlow] = useState<DamFlow[]>([]);
  const [headwaterRain, setHeadwaterRain] = useState<HeadwaterRainSummary[]>([]);
  const citiesRef = useRef<City[]>(cities);
  citiesRef.current = cities;
  const onSelectDamRef = useRef(onSelectDamName);
  onSelectDamRef.current = onSelectDamName;
  useEffect(() => {
    if (basin !== 'barragens') return;
    let alive = true;
    fetchDamFlow().then((d) => alive && d.length > 0 && setDamFlow(d));
    return () => { alive = false; };
  }, [basin, refreshTick]);
  useEffect(() => {
    if (basin !== 'cabeceiras') return;
    let alive = true;
    fetchHeadwaterRain().then((d) => alive && d.length > 0 && setHeadwaterRain(d));
    return () => { alive = false; };
  }, [basin, refreshTick]);
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cardH, setCardH] = useState(126);
  const sizeRef = useRef({ w: 0, h: 0, cardH: 126 });
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const update = () => setCardH((prev) => Math.max(prev, el.offsetHeight)); // maior altura já vista: trocar de cidade não move o mapa
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [infoCard, size.w, basin, selectedDamName, selectedCity.id]);
  sizeRef.current = { w: size.w, h: size.h, cardH };
  // Posição da legenda e do card (como no mapa antigo): ~70% da altura, sem passar de 36 px da base
  const cardWidth = cardWidthFor(size.w);
  // Na aba de chuva o rodapé tem as opções e a barra de tempo: o card sobe para dar lugar a eles
  const rodapeExtra = basin === 'cabeceiras' ? PLAYER_RESERVE : 0;
  const showCard = basin !== 'cabeceiras' || size.h >= CARD_MIN_H_CHUVA;
  const cardTop = Math.min(size.h * CARD_TOP_RATIO, size.h - cardBottomMin() - rodapeExtra - cardH);
    // Mapa largo (computador grande): zoom e troca de fundo ficam no canto do topo, ao lado das abas. Mapa estreito (notebook): as abas
  // chegariam até eles, então descem para logo abaixo das abas.
  const wideMap = size.w >= 380;
  const ctrlTop = wideMap ? 0 : 84;
  const [base, setBase] = useState<BaseKey>('satelite');
  const selectedRef = useRef(selectedCity);
  selectedRef.current = selectedCity;
  const paddingRef = useRef<maplibregl.PaddingOptions>({ top: 100, bottom: 120, left: 24, right: 56 });
  const onSelectRef = useRef(onSelectCity);
  onSelectRef.current = onSelectCity;
  const gl: 'taquari' | 'guaiba' = basin === 'guaiba' ? 'guaiba' : 'taquari';

  // Cria o mapa uma vez
  useEffect(() => {
    if (!boxRef.current) return;
    const map = new maplibregl.Map({
      container: boxRef.current,
      style: {
        version: 8,
        sources: {
          base: { type: 'raster', tiles: [BASES.satelite.tiles], tileSize: 256, maxzoom: BASES.satelite.maxzoom, attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' }
        },
        layers: [
          { id: 'fundo', type: 'background', paint: { 'background-color': '#0B1118' } },
          { id: 'base', type: 'raster', source: 'base' }
        ]
      },
      center: [-51.6, -29.0],
      zoom: 7,
      attributionControl: { compact: true }
    });
    mapRef.current = map;
    if (import.meta.env.DEV) (window as any).__mapGL = map; // só no desenvolvimento, para depurar
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    map.on('load', () => {
      const vazio = { type: 'FeatureCollection', features: [] } as any;
      for (const id of ['mascara', 'bacia', 'municipios', 'municipio-sel', 'rios']) map.addSource(id, { type: 'geojson', data: vazio });

      map.addLayer({ id: 'mascara', type: 'fill', source: 'mascara', paint: { 'fill-color': '#05090F', 'fill-opacity': 0.62 } });
      map.addLayer({ id: 'bacia-brilho', type: 'line', source: 'bacia', paint: { 'line-color': EDGE, 'line-width': 7, 'line-blur': 6, 'line-opacity': 0.22 } });
      map.addLayer({ id: 'municipios-linha', type: 'line', source: 'municipios', paint: { 'line-color': '#FFFFFF', 'line-width': 0.6, 'line-opacity': 0.22 } });
      map.addLayer({ id: 'municipio-sel-fill', type: 'fill', source: 'municipio-sel', paint: { 'fill-color': ['get', 'cor'], 'fill-opacity': 0.35 } });
      map.addLayer({ id: 'municipio-sel-linha', type: 'line', source: 'municipio-sel', paint: { 'line-color': '#FFFFFF', 'line-width': 1.6 } });

      // Rios: largura cresce com o zoom; os principais são mais grossos
      const largura = (m: number): any => ['interpolate', ['linear'], ['zoom'], 6, ['*', ['case', ['==', ['get', 'principal'], 1], 2.8, 1.2], m], 11, ['*', ['case', ['==', ['get', 'principal'], 1], 7, 3.2], m]];
      const cor: any = ['match', ['get', 'st'], 'atencao', RIVER_COLORS.atencao, 'alerta', RIVER_COLORS.alerta, 'inundacao', RIVER_COLORS.inundacao, RIVER_COLORS.normal];
      const corFluxo: any = ['match', ['get', 'st'], 'atencao', RIVER_FLOW.atencao, 'alerta', RIVER_FLOW.alerta, 'inundacao', RIVER_FLOW.inundacao, RIVER_FLOW.normal];
      map.addLayer({ id: 'rios-brilho', type: 'line', source: 'rios', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': cor, 'line-width': largura(2.6), 'line-blur': 5, 'line-opacity': 0.4 } });
      map.addLayer({ id: 'rios-base', type: 'line', source: 'rios', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': cor, 'line-width': largura(1), 'line-opacity': 1 } });
      map.addLayer({ id: 'rios-fluxo', type: 'line', source: 'rios', layout: { 'line-join': 'round' }, paint: { 'line-color': corFluxo, 'line-width': largura(0.55), 'line-opacity': 0.9, 'line-dasharray': DASH_SEQ[0] } });

      map.addLayer({ id: 'bacia-linha', type: 'line', source: 'bacia', paint: { 'line-color': EDGE, 'line-width': 1.4, 'line-opacity': 0.85 } });
      // Crédito das imagens (exigido pelo provedor do satélite): fica recolhido no ícone "i" e abre ao clicar
      const attrib = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
      attrib?.classList.remove('maplibregl-compact-show');
      attrib?.removeAttribute('open');
      setReady(true);
    });

    return () => {
      markersRef.current.forEach(({ marker }) => marker.remove());
      markersRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Carrega a bacia escolhida: contorno, máscara, municípios, rios e enquadramento
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let alive = true;
    const files = BASIN_FILES[gl];
    Promise.all([loadJson(files.outline), loadJson(files.rios)]).then(([fc, rios]) => {
      if (!alive || !mapRef.current) return;
      const outline = fc.features.find((f: any) => f.properties?.isBasinOutline);
      const munis = { type: 'FeatureCollection', features: fc.features.filter((f: any) => !f.properties?.isBasinOutline) };
      const holes: number[][][] = outline.geometry.coordinates.map((poly: number[][][]) => poly[0]);
      setOutlineCoords(outline.geometry.coordinates);
      (map.getSource('mascara') as maplibregl.GeoJSONSource).setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], ...holes] } } as any);
      map.setPaintProperty('mascara', 'fill-opacity', files.mask);
      (map.getSource('bacia') as maplibregl.GeoJSONSource).setData(outline);
      (map.getSource('municipios') as maplibregl.GeoJSONSource).setData(munis as any);
      riosRef.current = JSON.parse(JSON.stringify(rios)); // cópia: a situação é gravada nela
      setRiosTick((n) => n + 1);

      let minX = 180, minY = 90, maxX = -180, maxY = -90;
      const grow = ([x, y]: number[]) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); };
      const cab = citiesRef.current.filter((c) => c.active !== false && c.basin_section === 'cabeceira' && hasCoords(c));
      if (basin === 'barragens') {
        // zoom na área das três barragens, com folga
        for (const d of DAM_LOCATIONS) { grow([d.lon - 0.08, d.lat - 0.08]); grow([d.lon + 0.08, d.lat + 0.08]); }
      } else if (basin === 'cabeceiras' && cab.length > 0) {
        for (const c of cab) { grow([c.longitude - 0.07, c.latitude - 0.07]); grow([c.longitude + 0.07, c.latitude + 0.07]); }
      } else {
        for (const poly of outline.geometry.coordinates) for (const pt of poly[0]) grow(pt);
      }
      const sz = sizeRef.current;
      const desktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
      const chuva = basin === 'cabeceiras';
      const cardOn = !chuva || sz.h >= CARD_MIN_H_CHUVA;
      const reservaBase = chuva && !(desktop && cardOn)
        ? PLAYER_RESERVE + 30 // sem o card: só o rodapé (opções + barra de tempo)
        : sz.h > 0 // celular também: o desenho da bacia termina acima da legenda e do card, menor e mais no alto
        ? Math.max(120, sz.h - (Math.min(sz.h * CARD_TOP_RATIO, sz.h - cardBottomMin() - (chuva ? PLAYER_RESERVE : 0) - sz.cardH) - CARD_GAP - LEGEND_H) + 12)
        : 120;
      const topo = chuva ? 145 : 100; // na aba de chuva as pastilhas passam acima do desenho
      const padding = { top: topo, bottom: reservaBase, left: 24, right: 56 };
      paddingRef.current = padding;
      const estacoes = basin === 'taquari' || basin === 'guaiba';
      if (estacoes && MODO_ZOOM === 2) {
        // Modelo 2: já abre com zoom de perto na cidade selecionada
        zoomCidade(map, selectedRef.current, padding, 0);
      } else if (estacoes && MODO_ZOOM === 1) {
        // Modelo 1: abre com zoom de perto (médio Taquari, de Linha José Júlio a Bom Retiro do Sul), centrado na cidade selecionada
        const c0 = selectedRef.current;
        if (hasCoords(c0)) {
          // a cidade fica à esquerda e um pouco abaixo do meio (como no print aprovado): sobra espaço para o rio subindo à direita
          const w = map.getContainer().clientWidth, h = map.getContainer().clientHeight;
          map.jumpTo({ center: [c0.longitude, c0.latitude], zoom: ZOOM_ABERTURA });
          map.panBy([(0.5 - 0.358) * w, -(0.544 - 0.5) * h], { duration: 0 });
        }
      } else {
        map.fitBounds([[minX, minY], [maxX, maxY]], { padding, duration: 0 });
      }
    }).catch(() => { /* sem os arquivos o mapa segue só com o satélite */ });
    return () => { alive = false; };
  }, [gl, basin, ready, cities.length > 0]);

  // Modelo 2: ao trocar de cidade, o mapa aproxima automaticamente nela
  const primeiraCidade = useRef(true);
  useEffect(() => {
    selectedRef.current = selectedCity;
    const map = mapRef.current;
    if (!map || !ready) return;
    if (primeiraCidade.current) { primeiraCidade.current = false; return; }
    if (MODO_ZOOM !== 2 || (basin !== 'taquari' && basin !== 'guaiba')) return;
    zoomCidade(map, selectedCity, paddingRef.current, 450);
  }, [selectedCity.id, ready]);

  // Troca o fundo (satélite / mapa)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!map.getSource('base')) return;
    map.removeLayer('base');
    map.removeSource('base');
    map.addSource('base', { type: 'raster', tiles: [BASES[base].tiles], tileSize: 256, maxzoom: BASES[base].maxzoom, attribution: 'Imagens © Esri' });
    map.addLayer({ id: 'base', type: 'raster', source: 'base' }, 'mascara');
  }, [base, ready]);

  // Marcadores (HTML) do modo atual: estações de nível (Taquari/Guaíba), barragens ou pastilhas de chuva das cabeceiras
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    type Marker = { key: string; lng: number; lat: number; html: string; z: number; anchor: 'left' | 'bottom'; onClick: () => void; prio?: number };
    const wanted: Marker[] = [];
    const sombra = 'text-shadow:0 0 3px #000,0 0 6px #000,0 1px 2px #000';
    if (basin === 'barragens') {
      for (const dam of DAM_LOCATIONS) {
        const flow = damFlow.find((f) => f.stationCode === dam.stationCode) || null;
        const color = DAM_STATUS_COLORS[flow?.status ?? 'indisponivel'];
        const on = dam.name === (selectedDamName ?? DAM_LOCATIONS[0].name);
        wanted.push({
          key: `dam-${dam.name}`, lng: dam.lon, lat: dam.lat, z: on ? 5 : 1, anchor: 'left', onClick: () => onSelectDamRef.current?.(dam.name),
          html: `<span style="flex:none;margin-left:-9px;display:inline-flex;width:${on ? 20 : 17}px;height:${on ? 20 : 17}px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${color};border:${on ? 2 : 1.5}px solid #fff;box-shadow:0 0 0 ${on ? 4 : 3}px ${color}44,0 1px 3px #0008"></span>` +
            `<span style="font:800 ${on ? 14 : 12.5}px Figtree,system-ui,sans-serif;color:#fff;${sombra};white-space:nowrap;line-height:1.15">${dam.name}</span>`
        });
      }
    } else if (basin === 'cabeceiras') {
      for (const c of cities.filter((x) => x.active !== false && x.basin_section === 'cabeceira' && hasCoords(x))) {
        const rain = headwaterRain.find((h) => h.cityId === c.id) || null;
        const color = rainColor(rain?.rain24h ?? null);
        const has = typeof rain?.rain24h === 'number';
        const on = c.id === selectedCity.id || c.slug === selectedCity.slug;
        wanted.push({
          key: `cab-${c.id}`, lng: c.longitude, lat: c.latitude, z: on ? 5 : 1, anchor: 'bottom', onClick: () => onSelectRef.current(c),
          html: `<span style="display:flex;flex-direction:column;align-items:center;cursor:pointer">` +
            `<span style="padding:${on ? '3px 11px' : '2px 9px'};border-radius:999px;background:rgba(27,34,43,.92);border:${on ? 3 : 2}px solid ${color};font:800 ${on ? 12 : 10.5}px Figtree,system-ui,sans-serif;color:#fff;white-space:nowrap">${has ? rainFmt(rain!.rain24h) + ' mm' : 'N/D'}</span>` +
            `<span style="width:2px;height:${on ? 14 : 11}px;background:#fff"></span>` +
            `<span style="width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-top:6px solid #fff"></span></span>`
        });
      }
    } else {
      const slugs = BASIN_STATIONS[gl];
      for (const c of cities.filter((x) => x.active !== false && slugs.includes(x.slug) && hasCoords(x))) {
        const on = c.id === selectedCity.id || c.slug === selectedCity.slug;
        const color = c.status_level ? STATUS_COLORS[c.status_level] : '#8A9199';
        // Enchente (inundação): ondas saindo do ponto, como um sinal sonoro (3 anéis defasados, repetindo)
        const ondas = c.status_level === 'inundacao'
          ? [0, 1.8, 3.6].map((d) => `<span class="gl-onda" style="position:absolute;left:0;top:50%;width:${on ? 13 : 10}px;height:${on ? 13 : 10}px;border-radius:50%;border:2px solid ${color};pointer-events:none;animation:gl-onda 5.4s ease-out ${d}s infinite"></span>`).join('')
          : '';
        wanted.push({
          key: `st-${c.id}`, lng: c.longitude, lat: c.latitude, z: on ? 5 : 1, anchor: 'left', onClick: () => onSelectRef.current(c), prio: on ? -1 : labelPrio(c.slug),
          html: ondas + `<span style="position:relative;z-index:1;flex:none;margin-left:${on ? -6 : -5}px;width:${on ? 13 : 10}px;height:${on ? 13 : 10}px;border-radius:50%;background:${color};border:${on ? 1.5 : 1}px solid #fff;box-shadow:0 0 0 ${on ? 3 : 2}px ${color}44,0 1px 3px #0008"></span>` +
            `<span class="gl-lbl" style="font:800 ${on ? 12.5 : 11}px Figtree,system-ui,sans-serif;color:#fff;${sombra};white-space:nowrap;line-height:1.1">${c.name}</span>`
        });
      }
    }
    const seen = new Set<string>();
    for (const w of wanted) {
      seen.add(w.key);
      let entry = markersRef.current.get(w.key);
      if (!entry) {
        const el = document.createElement('div');
        el.style.cssText = 'display:flex;align-items:center;gap:6px;cursor:pointer';
        const marker = new maplibregl.Marker({ element: el, anchor: w.anchor }).setLngLat([w.lng, w.lat]).addTo(map);
        entry = { marker, el };
        markersRef.current.set(w.key, entry);
      }
      // o clique usa sempre a versão mais recente do item
      entry.el.onclick = (e) => { e.stopPropagation(); w.onClick(); };
      entry.el.style.zIndex = String(w.z);
      entry.el.innerHTML = w.html;
      (entry.el as any).__prio = w.prio;
    }
    markersRef.current.forEach((entry, key) => {
      if (!seen.has(key)) { entry.marker.remove(); markersRef.current.delete(key); }
    });
    declutterRef.current?.();
  }, [cities, selectedCity, ready, gl, basin, damFlow, headwaterRain, selectedDamName]);

  // Nomes sem sobreposição: em ordem de prioridade, um nome só aparece se não encostar em outro já mostrado nem em outra bolinha.
  // Recalcula a cada zoom/arraste: aproximando o mapa, mais nomes cabem e vão aparecendo.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const run = () => {
      const itens: { el: HTMLElement; lbl: HTMLElement; x: number; y: number; prio: number }[] = [];
      markersRef.current.forEach(({ marker, el }) => {
        const lbl = el.querySelector('.gl-lbl') as HTMLElement | null;
        if (!lbl) return;
        const pt = map.project(marker.getLngLat());
        itens.push({ el, lbl, x: pt.x, y: pt.y, prio: (el as any).__prio ?? 100 });
      });
      itens.sort((a, b) => a.prio - b.prio);
      type Box = { l: number; t: number; r: number; b: number };
      const mostrados: Box[] = []; // só os nomes já mostrados contam como obstáculo (um nome pode passar por cima da bolinha vizinha)
      const bate = (a: Box, b: Box) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
      // O botão "Selecione a bacia" (só no computador) também é obstáculo: nome que ficaria por baixo dele some
      const btn = menuRef.current?.querySelector('button') as HTMLElement | null;
      const cx = boxRef.current?.getBoundingClientRect();
      if (btn && cx) {
        const r = btn.getBoundingClientRect();
        if (r.width > 0) mostrados.push({ l: r.left - cx.left - 6, t: r.top - cx.top - 4, r: r.right - cx.left + 6, b: r.bottom - cx.top + 8 });
      }
      for (const it of itens) {
        const w = (it.lbl.textContent || '').length * 6.2 + 2;
        const box: Box = { l: it.x + 8, t: it.y - 7, r: it.x + 8 + w, b: it.y + 7 };
        const mostrar = !mostrados.some((o) => bate(box, o));
        it.lbl.style.display = mostrar ? '' : 'none';
        if (mostrar) mostrados.push(box);
      }
    };
    declutterRef.current = run;
    map.on('zoomend', run);
    map.on('moveend', run);
    run();
    return () => { map.off('zoomend', run); map.off('moveend', run); declutterRef.current = null; };
  }, [ready]);

  // Município da estação selecionada, na cor do status
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const sel = map.getSource('municipio-sel') as maplibregl.GeoJSONSource | undefined;
    if (!sel) return;
    const key = norm(selectedCity.municipality || selectedCity.name || '');
    const color = selectedCity.status_level ? STATUS_COLORS[selectedCity.status_level] : '#8A9199';
    loadJson(BASIN_FILES[gl].outline).then((fc) => {
      const f = fc.features.filter((x: any) => !x.properties?.isBasinOutline && norm(x.properties.nome) === key).map((x: any) => ({ ...x, properties: { ...x.properties, cor: color } }));
      sel.setData({ type: 'FeatureCollection', features: f } as any);
    }).catch(() => {});
  }, [selectedCity, ready, gl]);

  // Situação de cada trecho: o rio fica na cor "normal" (azul) e SÓ o trecho próximo de uma estação em atenção/alerta/inundação
  // (a estação está ligada ao trecho mais próximo, até ~6 km) muda de cor, por REACH_KM rio acima e rio abaixo dela.
  // A situação de uma estação NÃO se espalha por toda a bacia a montante.
  useEffect(() => {
    const map = mapRef.current;
    const rios = riosRef.current;
    if (!map || !ready || !rios) return;
    const src = map.getSource('rios') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const slugs = BASIN_STATIONS[gl];
    const sts = cities.filter((c) => c.active !== false && slugs.includes(c.slug) && hasCoords(c));
    const feats = rios.features as any[];
    const stationAt = new Map<number, City[]>();
    for (const c of sts) {
      let best = -1, bd = 0.055;
      for (const f of feats) {
        for (const [x, y] of f.geometry.coordinates) {
          const dd = Math.hypot((c.longitude - x) * 0.88, c.latitude - y);
          if (dd < bd) { bd = dd; best = f.properties.id; }
        }
      }
      if (best >= 0) stationAt.set(best, [...(stationAt.get(best) || []), c]);
    }
    const rank: Record<string, number> = { normal: 0, atencao: 1, alerta: 2, inundacao: 3 };
    const kmOf = (f: any): number => {
      let km = 0;
      const co = f.geometry.coordinates;
      for (let i = 1; i < co.length; i++) {
        const lat = (co[i][1] + co[i - 1][1]) / 2;
        km += Math.hypot((co[i][0] - co[i - 1][0]) * Math.cos((lat * Math.PI) / 180) * 111.32, (co[i][1] - co[i - 1][1]) * 110.57);
      }
      return km;
    };
    const up = new Map<number, number[]>();
    for (const f of feats) {
      const d = f.properties.down;
      if (typeof d === 'number' && d >= 0) up.set(d, [...(up.get(d) || []), f.properties.id]);
      f.properties.st = 'normal';
    }
    const paint = (id: number, st: string) => { const f = feats[id]; if (f && (rank[st] ?? 0) > (rank[f.properties.st] ?? 0)) f.properties.st = st; };
    for (const [segId, list] of stationAt) {
      let st = 'normal';
      for (const c of list) { const s2 = c.status_level || 'normal'; if ((rank[s2] ?? 0) > (rank[st] ?? 0)) st = s2; }
      if (st === 'normal') continue;
      paint(segId, st);
      // rio abaixo
      let rem = REACH_KM, cur = feats[segId]?.properties.down, n = 0;
      while (typeof cur === 'number' && cur >= 0 && rem > 0 && n++ < 500) { paint(cur, st); rem -= kmOf(feats[cur]); cur = feats[cur]?.properties.down; }
      // rio acima (todas as ramificações, até REACH_KM)
      const stack: [number, number][] = [[segId, REACH_KM]];
      let guard = 0;
      while (stack.length && guard++ < 2000) {
        const [id, r] = stack.pop()!;
        for (const u of up.get(id) || []) { paint(u, st); const r2 = r - kmOf(feats[u]); if (r2 > 0) stack.push([u, r2]); }
      }
    }
    src.setData(rios);
  }, [cities, ready, gl, riosTick]);

  // Animação da água correndo (troca o padrão de traços ~15x por segundo)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let raf = 0, last = 0, step = 0;
    const tick = (t: number) => {
      if (t - last > 65) {
        last = t;
        step = (step + 1) % DASH_SEQ.length;
        if (map.getLayer('rios-fluxo')) map.setPaintProperty('rios-fluxo', 'line-dasharray', DASH_SEQ[step]);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready]);

  const tab = (active: boolean) => `px-4 py-1.5 rounded-[6px] text-[13px] font-bold whitespace-nowrap cursor-pointer transition-colors ${active ? 'bg-white text-[#2B333D]' : 'text-white/80 hover:bg-white/10'}`;
  // Card de dados: da estação (Taquari/Guaíba), da barragem selecionada ou da cabeceira selecionada
  const damSel = DAM_LOCATIONS.find((d) => d.name === (selectedDamName ?? DAM_LOCATIONS[0].name)) || DAM_LOCATIONS[0];
  const cabSel = basin === 'cabeceiras' && selectedCity.basin_section === 'cabeceira' ? selectedCity : null;
  const legenda = (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[10px] text-[var(--map-muted)]">
      {LEGEND_ITEMS.map(({ k, label }) => (
        <span key={k} className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[k] }} />
          {label}
        </span>
      ))}
    </div>
  );
  const cardContent: React.ReactNode =
    basin === 'barragens'
      ? <DamInfoCard dam={damSel} flow={damFlow.find((f) => f.stationCode === damSel.stationCode) || null} />
      : basin === 'cabeceiras'
      ? cabSel ? <HeadwaterInfoCard city={cabSel} rain={headwaterRain.find((h) => h.cityId === cabSel.id) || null} /> : null
      : React.isValidElement(infoCard) ? React.cloneElement(infoCard as React.ReactElement<any>, { footer: legenda }) : infoCard;
  const grupo = 'flex items-center gap-1 p-0.5 rounded-[7px] bg-[#1B222B]/85 border border-white/10 backdrop-blur-sm shadow-sm';
  const SatIcon = base === 'satelite' ? MapIcon : Satellite; // mostra o ícone do modo para onde vai trocar

  return (
    <div ref={rootRef} style={{ ['--ctrl-top' as any]: `${ctrlTop}px` }} className={`gl-mapa relative w-full h-full min-h-[420px] overflow-hidden bg-[#0B1118] text-white [&_.maplibregl-ctrl-top-right]:!top-[var(--ctrl-top)] ${HOME_FONT}`}>
      {/* Ícone de crédito das imagens: menor e mais discreto */}
      <style>{`
        @keyframes gl-onda { 0% { transform: translate(-50%, -50%) scale(0.6); opacity: 0.85; } 100% { transform: translate(-50%, -50%) scale(6.5); opacity: 0; } }
        @media (prefers-reduced-motion: reduce) { .gl-onda { animation: none !important; opacity: 0.35; transform: translate(-50%, -50%) scale(2); } }
        .gl-mapa .maplibregl-ctrl-bottom-right .maplibregl-ctrl { margin: 0 6px 6px 0; }
        .gl-mapa .maplibregl-ctrl-attrib.maplibregl-compact { min-height: 16px; min-width: 16px; border-radius: 8px; padding: 0; }
        .gl-mapa .maplibregl-ctrl-attrib.maplibregl-compact .maplibregl-ctrl-attrib-button { width: 16px; height: 16px; background-size: 11px; opacity: .75; }
      `}</style>
      <div className="absolute inset-0"><div ref={boxRef} style={{ width: '100%', height: '100%' }} /></div>

      {/* Seletor de bacia. Computador: um botão no topo que abre um menu com as opções. Celular: abas como no mapa antigo */}
      <div ref={menuRef} className="hidden lg:block absolute top-0 left-1/2 -translate-x-1/2 z-20 w-[280px]">
        <button type="button" onClick={() => setMenuBacia((o) => !o)} aria-haspopup="listbox" aria-expanded={menuBacia}
          className="w-fit mx-auto flex items-center justify-center gap-2 px-4 h-9 rounded-b-xl bg-[#1B222B] border border-t-0 border-white/10 shadow-sm cursor-pointer hover:bg-[#222B36] transition-colors">
          <span className="text-[13px] font-bold uppercase tracking-[0.08em] text-white">Selecione a bacia</span>
          <span className="w-[22px] h-[22px] rounded-[6px] bg-[#4FC3D6] text-[#1B222B] flex items-center justify-center shrink-0">
            <ChevronDown className={`w-[14px] h-[14px] transition-transform duration-200 ${menuBacia ? 'rotate-180' : ''}`} strokeWidth={3} />
          </span>
        </button>
        <div role="listbox" aria-label="Bacia exibida" className={`grid transition-all duration-200 ease-out ${menuBacia ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 pointer-events-none'}`}>
          <div className="overflow-hidden mt-1 rounded-xl bg-[#1B222B]/95 backdrop-blur-md border border-white/10 shadow-[0_10px_24px_rgba(0,0,0,0.35)]">
            {([
              ['taquari', Waves, 'Estações do Rio Taquari'],
              ['guaiba', Droplets, 'Nível do Lago Guaíba'],
              ['barragens', Landmark, 'Reservatórios e vazões'],
              ...(CABECEIRAS_ENABLED ? [['cabeceiras', CloudRain, 'Radar e previsão de chuva']] : []),
            ] as [BasinKey, React.ElementType, string][]).map(([k, Icon, sub]) => (
              <button key={k} type="button" role="option" aria-selected={basin === k} tabIndex={menuBacia ? 0 : -1}
                onClick={() => { onChangeBasin(k); setMenuBacia(false); }}
                className={`group w-full flex items-center gap-3 px-3 py-2.5 text-left cursor-pointer border-t border-white/5 first:border-t-0 transition-colors ${basin === k ? 'bg-white' : 'hover:bg-[#4FC3D6]'}`}>
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${basin === k ? 'bg-[#2B333D] text-white' : 'bg-white/10 text-[#7FD6E6] group-hover:bg-[#1B222B] group-hover:text-white'}`}><Icon className="w-[17px] h-[17px]" strokeWidth={2.2} /></span>
                <span className="flex flex-col min-w-0 flex-1">
                  <span className={`text-[13px] font-bold leading-tight ${basin === k ? 'text-[#2B333D]' : 'text-white group-hover:text-[#1B222B]'}`}>{BASIN_LABELS[k]}</span>
                  <span className={`text-[11px] leading-tight ${basin === k ? 'text-[#5B6570]' : 'text-[#B4B9BF] group-hover:text-[#1B222B]/75'}`}>{sub}</span>
                </span>
                {basin === k && <Check className="w-4 h-4 text-[#2B333D] shrink-0" strokeWidth={3} />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="lg:hidden absolute top-2 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-1" role="tablist" aria-label="Bacia exibida">
        <div className={grupo}>
          {(['taquari', 'guaiba'] as BasinKey[]).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={basin === k} onClick={() => onChangeBasin(k)} className={tab(basin === k)}>{BASIN_LABELS[k]}</button>
          ))}
        </div>
        <div className={grupo}>
          {((CABECEIRAS_ENABLED ? ['barragens', 'cabeceiras'] : ['barragens']) as BasinKey[]).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={basin === k} onClick={() => onChangeBasin(k)} className={tab(basin === k)}>{BASIN_LABELS[k]}</button>
          ))}
        </div>
      </div>

      {/* Zoom (+/-) e Satélite/Mapa ficam abaixo das abas de bacia (top 84 px), para as abas nunca cobrirem os botões */}
      <button
        type="button"
        onClick={() => setBase((b) => (b === 'satelite' ? 'ruas' : 'satelite'))}
        style={{ top: wideMap ? 78 : 162 }}
        aria-label={base === 'satelite' ? 'Trocar para mapa de ruas' : 'Trocar para satélite'}
        title={base === 'satelite' ? 'Mapa de ruas' : 'Satélite'}
        className="absolute right-[10px] z-10 w-[29px] h-[29px] flex items-center justify-center rounded-[4px] bg-white text-[#333] shadow-[0_0_0_2px_rgba(0,0,0,0.1)] hover:bg-[#f2f2f2] cursor-pointer"
      >
        <SatIcon className="w-[17px] h-[17px]" strokeWidth={2} />
      </button>

      {/* Legenda de cores: no computador fica dentro do card de dados; no celular (sem card) fica no rodapé do mapa */}
      {(basin === 'taquari' || basin === 'guaiba') && (
      <div className="absolute left-3 right-3 bottom-7 lg:hidden z-10 pointer-events-none">{legenda}</div>
      )}

      {/* Aba "Chuva na bacia": radar (agora) e previsão sobre a bacia */}
      <RainLayers map={mapRef.current} ready={ready} active={basin === 'cabeceiras'} beforeLayer="mascara" outline={outlineCoords} />

      {cardContent && showCard && (
        <div ref={cardRef} className="hidden lg:block absolute left-1/2 -translate-x-1/2 z-10" style={{ top: cardTop, width: cardWidth, fontSize: cardFontFor(size.w) }}>
          {cardContent}
        </div>
      )}

      {/* Direitos reservados, na base do card do mapa (o mesmo texto do mapa antigo) */}
      <div className="absolute inset-x-0 bottom-1 z-10 text-center text-[10px] leading-none text-[var(--map-faint)] pointer-events-none">© {new Date().getFullYear()} Nível Taquari. Todos os direitos reservados.</div>
    </div>
  );
};
