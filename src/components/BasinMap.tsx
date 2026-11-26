import React, { useEffect, useMemo, useRef, useState } from 'react';
import { City } from '../types';
import { STATUS_COLORS, BASIN_LABELS, BASIN_STATIONS, BasinKey, formatLevel, HOME_FONT, CABECEIRAS_ENABLED } from './homeTheme';
import { withGeoVersion } from '../data/geoVersion';
import { Anchor, Activity, Database, Droplet, Gauge, RefreshCw } from 'lucide-react';
import { DAM_LOCATIONS, DamLocation, DamFlow, damFlowFmt, damFlowDate, DAM_STATUS_LABELS, fetchDamFlow } from '../data/damsData';
import { HeadwaterRainSummary, fetchHeadwaterRain, rainFmt, rainDate } from '../data/headwaterRainData';
import { useRefreshTick } from '../lib/refreshBus';

// Cores do status de vazão (referência estatística, não limite oficial): mesma paleta do status do rio
export const DAM_STATUS_COLORS: Record<string, string> = {
  normal: STATUS_COLORS.normal,
  elevada: STATUS_COLORS.atencao,
  muito_elevada: STATUS_COLORS.alerta,
  indisponivel: '#8A9199'
};

// Cor do marcador de chuva por faixa de mm em 24h (referência visual, não limite oficial)
export const rainColor = (mm: number | null): string => {
  if (mm === null) return '#8A9199';
  if (mm >= 80) return STATUS_COLORS.alerta;
  if (mm >= 50) return STATUS_COLORS.atencao;
  if (mm >= 20) return '#4F9BD0';
  return STATUS_COLORS.normal;
};

interface BasinMapProps {
  cities: City[];
  selectedCity: City;
  onSelectCity: (city: City) => void;
  basin: BasinKey;
  onChangeBasin: (basin: BasinKey) => void;
  infoCard?: React.ReactNode;
  // Modo "Barragens": barragem selecionada (compartilhada com o menu de cidades)
  selectedDamName?: string;
  onSelectDamName?: (name: string) => void;
}

type Ring = [number, number][];
interface BasinFeature {
  properties: { nome: string; isBasinOutline?: boolean };
  geometry: { type: 'MultiPolygon'; coordinates: Ring[][] };
}
interface River { nome: string; major?: boolean; lbl: [number, number]; pts: [number, number][] }

// Traçado esquemático dos rios principais (lon, lat)
const TAQUARI_RIVERS: River[] = [
  { nome: 'Rio das Antas', major: true, lbl: [-50.75, -28.74], pts: [[-50.05, -28.72], [-50.45, -28.70], [-50.85, -28.80], [-51.15, -28.93], [-51.41, -29.01], [-51.60, -29.08], [-51.73, -29.14], [-51.87, -29.17]] },
  { nome: 'Rio Taquari', major: true, lbl: [-52.16, -29.70], pts: [[-51.87, -29.17], [-51.88, -29.26], [-51.92, -29.35], [-51.97, -29.46], [-51.94, -29.60], [-51.86, -29.80]] },
  { nome: 'Rio Carreiro', lbl: [-51.66, -28.64], pts: [[-51.95, -28.50], [-51.82, -28.74], [-51.72, -28.95], [-51.68, -29.09]] },
  { nome: 'Rio da Prata', lbl: [-51.36, -28.52], pts: [[-51.30, -28.45], [-51.44, -28.70], [-51.55, -28.92], [-51.58, -29.06]] },
  { nome: 'Rio Guaporé', lbl: [-52.22, -28.66], pts: [[-52.10, -28.45], [-51.96, -28.70], [-51.89, -28.88], [-51.87, -29.15]] },
  { nome: 'Rio Forqueta', lbl: [-52.50, -29.08], pts: [[-52.50, -28.92], [-52.28, -29.14], [-52.10, -29.33], [-51.98, -29.42]] },
  { nome: 'Rio Fão', lbl: [-52.52, -29.30], pts: [[-52.55, -29.20], [-52.35, -29.24], [-52.18, -29.30]] },
  { nome: 'Rio Tainhas', lbl: [-50.40, -29.00], pts: [[-50.30, -29.12], [-50.45, -28.95], [-50.58, -28.78]] }
];


const GUAIBA_RIVERS: River[] = [
  { nome: 'Rio Jacuí', major: true, lbl: [-52.62, -29.94], pts: [[-53.36, -29.62], [-53.15, -29.80], [-52.89, -30.04], [-52.60, -30.02], [-52.37, -29.99], [-52.05, -29.93], [-51.76, -29.90], [-51.55, -29.96], [-51.30, -30.00]] },
  { nome: 'Lago Guaíba', major: true, lbl: [-51.50, -30.24], pts: [[-51.26, -30.01], [-51.29, -30.10], [-51.30, -30.22], [-51.22, -30.32], [-51.06, -30.38]] },
  { nome: 'Rio Caí', lbl: [-51.56, -29.50], pts: [[-51.28, -29.40], [-51.31, -29.45], [-51.38, -29.59], [-51.46, -29.69], [-51.40, -29.83], [-51.33, -29.93]] },
  { nome: 'Rio dos Sinos', lbl: [-50.9, -29.76], pts: [[-50.60, -29.63], [-50.78, -29.65], [-51.00, -29.70], [-51.15, -29.76], [-51.20, -29.85], [-51.24, -29.93]] },
  { nome: 'Rio Gravataí', lbl: [-50.98, -30.05], pts: [[-50.80, -29.92], [-50.99, -29.94], [-51.12, -29.96], [-51.23, -29.98]] }
];

// Contornos aproximados (municípios IBGE), servidos estáticos de public/
const BASIN_CONFIG: Record<BasinKey, { url: string; rivers: River[]; aria: string; labelHalo: string }> = {
  taquari: {
    url: withGeoVersion('/geo/bacia-taquari-antas.json'),
    rivers: TAQUARI_RIVERS,
    labelHalo: '#EFF1F3',
    aria: 'Mapa da Bacia Taquari-Antas com as estações de monitoramento'
  },
  guaiba: {
    url: withGeoVersion('/geo/bacia-lago-guaiba.json'),
    rivers: GUAIBA_RIVERS,
    // Rios da região ficam em boa parte fora do contorno da bacia do lago
    labelHalo: '#EFF1F3',
    aria: 'Mapa da Bacia do Lago Guaíba com as estações de monitoramento'
  },
  barragens: {
    // Mesmo contorno da bacia Taquari-Antas: as barragens ficam dentro dela, no rio das Antas
    url: withGeoVersion('/geo/bacia-taquari-antas.json'),
    rivers: TAQUARI_RIVERS,
    labelHalo: '#EFF1F3',
    aria: 'Mapa das barragens do rio das Antas com a vazão liberada'
  },
  cabeceiras: {
    // Mesmo contorno da bacia Taquari-Antas: as cabeceiras ficam na borda nordeste dela
    url: withGeoVersion('/geo/bacia-taquari-antas.json'),
    rivers: TAQUARI_RIVERS,
    labelHalo: '#EFF1F3',
    aria: 'Mapa das estações de chuva nas cabeceiras do Taquari-Antas'
  }
};

const geoCache = new Map<string, BasinFeature[]>();
const geoRequests = new Map<string, Promise<BasinFeature[]>>();

function loadGeo(url: string): Promise<BasinFeature[]> {
  const cached = geoCache.get(url);
  if (cached) return Promise.resolve(cached);
  let req = geoRequests.get(url);
  if (!req) {
    req = fetch(url, { cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((fc) => {
        const features = (fc?.features || []) as BasinFeature[];
        geoCache.set(url, features);
        return features;
      })
      .catch((err) => {
        geoRequests.delete(url);
        throw err;
      });
    geoRequests.set(url, req);
  }
  return req;
}

const C_BASIN = 'var(--map-basin)'; // preenchimento da bacia
const C_EDGE = 'var(--map-edge)'; // contorno bem visível da bacia
const C_RIVER = 'var(--map-river)';
const C_INK = '#2B333D';
const EARTH_RADIUS_KM = 6371;

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

// Projeção de Mercator (radianos)
const mercX = (lon: number) => (lon * Math.PI) / 180;
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

interface Box { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, list: Box[]) =>
  list.some((o) => a.x < o.x + o.w + 2 && a.x + a.w + 2 > o.x && a.y < o.y + o.h && a.y + a.h > o.y);
// Largura aproximada do texto (Figtree), suficiente para evitar sobreposição de rótulos
const textBox = (x: number, y: number, text: string, size: number, anchor: 'start' | 'middle' | 'end', weight = 600): Box => {
  const w = text.length * size * (weight >= 800 ? 0.6 : 0.55);
  const left = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
  return { x: left, y: y - size * 0.8, w, h: size };
};

// Curva suave (Catmull-Rom → Bézier cúbica) pelos pontos do rio
function smoothPath(points: [number, number][]): string {
  if (points.length < 2) return '';
  let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

const hasCoords = (c: City) =>
  typeof c.latitude === 'number' && typeof c.longitude === 'number' && !isNaN(c.latitude) && !isNaN(c.longitude);

// Fluxo dos rios entre as estações (montante → jusante). Esquemático: liga as estações que já existem
// no menu, seguindo o curso dos rios principais de cada bacia.
const FLOW_EDGES: Record<BasinKey, [string, string][]> = {
  taquari: [
    ['passotainhas', 'linhajosejulio'], ['linhajosejulio', 'santatereza'], ['santatereza', 'mucum'],
    ['passocarreiro', 'mucum'], ['mucum', 'encantado'], ['encantado', 'rocasales'], ['linhacolombo', 'rocasales'],
    ['rocasales', 'lajeado'], ['barradofao', 'lajeado'], ['lajeado', 'estrela'], ['estrela', 'cruzeirodosul'],
    ['cruzeirodosul', 'bomretirodosul'], ['bomretirodosul', 'portomariante'], ['portomariante', 'taquari']
  ],
  guaiba: [
    ['donafrancisca', 'cachoeiradosul'], ['cachoeiradosul', 'riopardo'], ['riopardo', 'portoalegre'],
    ['feliz', 'saosebastiaodocai'], ['saosebastiaodocai', 'montenegro'], ['montenegro', 'portoalegre'],
    ['taquara', 'saoleopoldo'], ['saoleopoldo', 'portoalegre'], ['gravatai', 'portoalegre']
  ],
  barragens: [],
  cabeceiras: []
};

// Card de dados da barragem selecionada, no mesmo estilo do StationInfoCard (cidades)
export const DamInfoCard: React.FC<{ dam: DamLocation; flow: DamFlow | null }> = ({ dam, flow }) => {
  const status = flow?.status ?? 'indisponivel';
  const statusColor = DAM_STATUS_COLORS[status];
  const rows: { icon: React.ReactNode; label: string; value: React.ReactNode }[] = [
    { icon: <Anchor className="w-[1.15em] h-[1.15em]" />, label: 'Barragem / Rio', value: <span className="notranslate" translate="no">{dam.name} ({dam.river})</span> },
    { icon: <Gauge className="w-[1.15em] h-[1.15em]" />, label: 'Vazão', value: `${damFlowFmt(flow?.vazaoM3s ?? null)} m³/s` },
    { icon: <Activity className="w-[1.15em] h-[1.15em]" />, label: 'Status', value: <span style={{ color: statusColor }}>{DAM_STATUS_LABELS[status]}</span> },
    { icon: <RefreshCw className="w-[1.15em] h-[1.15em]" />, label: 'Dado de', value: damFlowDate(flow?.recordedAt ?? null) },
    { icon: <Database className="w-[1.15em] h-[1.15em]" />, label: 'Fonte de Dados', value: 'CERAN' }
  ];
  return (
    <div className={`map-card-dark ${HOME_FONT} pointer-events-auto bg-[var(--map-card-bg)] backdrop-blur-md backdrop-saturate-150 text-[var(--map-text)] rounded-[0.9em] border border-[var(--map-card-line)] shadow-[0_6px_20px_rgba(43,51,61,0.12)] px-[0.9em] py-[0.7em]`}>
      <div className="flex items-center justify-between gap-[0.6em] mb-[0.2em]">
        <span className="text-[0.86em] font-extrabold uppercase tracking-[0.05em]">Dados da barragem</span>
        <span className="text-[0.82em] font-mono px-[0.4em] rounded bg-[var(--map-card-tag-bg)] text-[var(--map-card-tag-text)] border border-[var(--map-card-tag-line)] lowercase">ceran</span>
      </div>
      <div className="flex flex-col">
        {rows.map((r, i) => (
          <div key={r.label} className={`flex items-center justify-between gap-[0.6em] py-[0.3em] ${i < rows.length - 1 ? 'border-b border-[var(--map-card-sep)]' : ''}`}>
            <span className="flex items-center gap-[0.4em] text-[var(--map-muted)] shrink-0">
              <span className="text-[var(--map-card-teal)]">{r.icon}</span>
              {r.label}
            </span>
            <span className="font-bold text-right min-w-0">{r.value}</span>
          </div>
        ))}
      </div>
      {!flow?.vazaoM3s && (
        <p className="mt-[0.5em] text-[0.78em] text-[var(--map-muted)] leading-snug">
          A CERAN não publicou uma leitura de vazão recente para esta barragem. Sem dado real, não estimamos um valor.
        </p>
      )}
    </div>
  );
};

export const HeadwaterInfoCard: React.FC<{ city: City; rain: HeadwaterRainSummary | null }> = ({ city, rain }) => {
  const rows: { icon: React.ReactNode; label: string; value: React.ReactNode }[] = [
    { icon: <Anchor className="w-[1.15em] h-[1.15em]" />, label: 'Estação / Rio', value: <span className="notranslate" translate="no">{city.name}{city.river ? ` (${city.river})` : ''}</span> },
    { icon: <Gauge className="w-[1.15em] h-[1.15em]" />, label: 'Chuva 24h', value: `${rainFmt(rain?.rain24h ?? null)} mm` },
    { icon: <Gauge className="w-[1.15em] h-[1.15em]" />, label: 'Chuva 72h', value: `${rainFmt(rain?.rain72h ?? null)} mm` },
    { icon: <Activity className="w-[1.15em] h-[1.15em]" />, label: 'Origem', value: rain?.measured ? 'Pluviômetro medido' : 'Estimativa do modelo' },
    { icon: <RefreshCw className="w-[1.15em] h-[1.15em]" />, label: 'Dado de', value: rainDate(rain?.recordedAt ?? null) }
  ];
  return (
    <div className={`map-card-dark ${HOME_FONT} pointer-events-auto bg-[var(--map-card-bg)] backdrop-blur-md backdrop-saturate-150 text-[var(--map-text)] rounded-[0.9em] border border-[var(--map-card-line)] shadow-[0_6px_20px_rgba(43,51,61,0.12)] px-[0.9em] py-[0.7em]`}>
      <div className="flex items-center justify-between gap-[0.6em] mb-[0.2em]">
        <span className="text-[0.86em] font-extrabold uppercase tracking-[0.05em]">Dados da cabeceira</span>
        <span className="text-[0.82em] font-mono px-[0.4em] rounded bg-[var(--map-card-tag-bg)] text-[var(--map-card-tag-text)] border border-[var(--map-card-tag-line)] lowercase">
          {rain?.measured ? 'medido' : 'estimado'}
        </span>
      </div>
      <div className="flex flex-col">
        {rows.map((r, i) => (
          <div key={r.label} className={`flex items-center justify-between gap-[0.6em] py-[0.3em] ${i < rows.length - 1 ? 'border-b border-[var(--map-card-sep)]' : ''}`}>
            <span className="flex items-center gap-[0.4em] text-[var(--map-muted)] shrink-0">
              <span className="text-[var(--map-card-teal)]">{r.icon}</span>
              {r.label}
            </span>
            <span className="font-bold text-right min-w-0">{r.value}</span>
          </div>
        ))}
      </div>
      {rain?.rain24h === null && (
        <p className="mt-[0.5em] text-[0.78em] text-[var(--map-muted)] leading-snug">
          Sem chuva medida recente para esta estação neste ciclo — o valor exibido é a estimativa do modelo.
        </p>
      )}
    </div>
  );
};

const TREND_UP = '#D9483B';
const TREND_DOWN = '#2F6FA3';
const fmtCota = (v: unknown) => (typeof v === 'number' && isFinite(v) && v > 0 ? v.toFixed(2).replace('.', ',') : null);
const trendOf = (c: City): { glyph: string; color: string } => {
  const r = Number(c.rate_of_change);
  if (!isFinite(r) || Math.abs(r) <= 0.02) return { glyph: '–', color: '#7A838C' };
  return r > 0 ? { glyph: '▲', color: TREND_UP } : { glyph: '▼', color: TREND_DOWN };
};

// Legenda entre o desenho da bacia e o card de dados (computador): altura dos 4 itens empilhados e folga sobre eles
const LEGEND_H = 16;
// Card de dados responsivo: largura e fonte acompanham a largura do mapa
const cardWidthFor = (mapW: number) => Math.min(280, Math.max(222, mapW * 0.79));
const cardFontFor = (mapW: number) => Math.min(11.3, Math.max(9.8, mapW / 30));
const LEGEND_GAP = 24;
const CARD_GAP = 34; // folga entre a legenda e o card de dados

export const BasinMap: React.FC<BasinMapProps> = ({ cities, selectedCity, onSelectCity, basin, onChangeBasin, infoCard, selectedDamName: selectedDamNameProp, onSelectDamName }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const config = BASIN_CONFIG[basin];
  const [shapes, setShapes] = useState<BasinFeature[] | null>(geoCache.get(config.url) || null);
  const [loadError, setLoadError] = useState(false);
  const [cardEl, setCardEl] = useState<HTMLDivElement | null>(null);
  const [cardH, setCardH] = useState(126); // altura real do card (medida), para reservar espaço no mapa
  const [damFlow, setDamFlow] = useState<DamFlow[]>([]);
  const [internalSelectedDamName, setInternalSelectedDamName] = useState<string>(DAM_LOCATIONS[0].name);
  const selectedDamName = selectedDamNameProp ?? internalSelectedDamName;
  const setSelectedDamName = onSelectDamName ?? setInternalSelectedDamName;
  const [headwaterRain, setHeadwaterRain] = useState<HeadwaterRainSummary[]>([]);
  const refreshTick = useRefreshTick();

  // Zoom (roda do mouse/pinça) e arraste (clique e arraste) no desenho do mapa. `zoom`/`pan` são
  // aplicados como transform num <g> que envolve todo o conteúdo do SVG; o valor inicial (1, 0,0)
  // é o enquadramento já calculado por `projection` (ajustado à bacia/estações).
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number; moved: boolean } | null>(null);
  const ZOOM_MIN = 0.5;
  const ZOOM_MAX = 6;

  // Trocar de bacia/modo (ou de estação, no mobile) volta ao enquadramento original
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [basin]);

  // Zoom com a roda do mouse, ancorado no cursor. Precisa de um listener nativo (passive: false)
  // porque o onWheel do React não consegue bloquear o scroll da página de forma confiável.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      setZoom((prevZoom) => {
        const nextZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, prevZoom * (e.deltaY > 0 ? 0.9 : 1.1)));
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => ({ x: mx - (mx - prevPan.x) * ratio, y: my - (my - prevPan.y) * ratio }));
        return nextZoom;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handleMapPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Arrastar sempre disponível (não só depois de aplicar zoom), pra dar pra centralizar
    // uma estação sem precisar aproximar primeiro
    (e.target as Element).setPointerCapture?.(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, panX: pan.x, panY: pan.y, moved: false };
  };
  const handleMapPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;
    if (d.moved) setPan({ x: d.panX + dx, y: d.panY + dy });
  };
  const handleMapPointerUp = () => {
    dragRef.current = null;
  };

  // Vazão das barragens: só busca quando o modo "Barragens" está ativo
  useEffect(() => {
    if (basin !== 'barragens') return;
    let alive = true;
    fetchDamFlow().then((data) => alive && data.length > 0 && setDamFlow(data));
    return () => {
      alive = false;
    };
  }, [basin, refreshTick]);

  // Chuva nas cabeceiras: só busca quando o modo "Cabeceiras" está ativo
  useEffect(() => {
    if (basin !== 'cabeceiras') return;
    let alive = true;
    fetchHeadwaterRain().then((data) => alive && data.length > 0 && setHeadwaterRain(data));
    return () => {
      alive = false;
    };
  }, [basin, refreshTick]);

  useEffect(() => {
    let alive = true;
    setLoadError(false);
    setShapes(geoCache.get(config.url) || null);
    loadGeo(config.url)
      .then((f) => alive && setShapes(f))
      .catch(() => alive && setLoadError(true));
    return () => {
      alive = false;
    };
  }, [config.url]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!cardEl) return;
    // Reserva a MAIOR altura já vista para a largura atual: trocar de cidade (texto que quebra de linha) não move mais o mapa
    setCardH(cardEl.offsetHeight);
    const update = () => setCardH((prev) => Math.max(prev, cardEl.offsetHeight));
    const ro = new ResizeObserver(update);
    ro.observe(cardEl);
    return () => ro.disconnect();
  }, [cardEl, size.w]);

  // Estações da bacia ativa com coordenadas do banco
  const basinCities = useMemo(
    () => cities.filter((c) => c.active !== false && BASIN_STATIONS[basin].includes(c.slug) && hasCoords(c)),
    [cities, basin]
  );

  // Estações de chuva das cabeceiras (modo "Cabeceiras"): não é uma lista fixa de slugs como as
  // outras bacias, é qualquer cidade marcada como cabeceira no banco (inclui as 7 novas da Defesa
  // Civil RS somadas às 5 já existentes do SGB/SACE).
  const cabeceiraCities = useMemo(
    () => cities.filter((c) => c.active !== false && c.basin_section === 'cabeceira' && hasCoords(c)),
    [cities]
  );

  // Projeção ajustada ao contorno da bacia e às estações dentro da área disponível
  const projection = useMemo(() => {
    if (!shapes || shapes.length === 0 || size.w < 50 || size.h < 50) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const add = (lon: number, lat: number) => {
      const x = mercX(lon), y = mercY(lat);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    if (basin === 'barragens') {
      // Zoom na área das barragens com folga maior (mostra mais do contorno ao redor sem
      // espremer os pinos: o vão Monte Claro-Castro Alves e o vão 14 de Julho-Monte Claro
      // ficam ~20% menores que antes, ainda com bastante espaço entre os rótulos)
      const pad = 0.08;
      for (const d of DAM_LOCATIONS) {
        add(d.lon - pad, d.lat - pad);
        add(d.lon + pad, d.lat + pad);
      }
    } else if (basin === 'cabeceiras') {
      // As 12 estações de chuva ficam espalhadas por uma área bem maior que as barragens (da
      // Serra Gaúcha aos Campos de Cima da Serra); os círculos com o valor em mm são maiores que
      // os pontinhos de estação comuns, por isso a folga por ponto também é maior.
      const pad = 0.07;
      for (const c of cabeceiraCities) {
        add(c.longitude - pad, c.latitude - pad);
        add(c.longitude + pad, c.latitude + pad);
      }
    } else {
      for (const f of shapes) for (const poly of f.geometry.coordinates) for (const [lon, lat] of poly[0]) add(lon, lat);
      for (const c of basinCities) add(c.longitude, c.latitude);
    }
    // No computador o card de dados da estação (ou da barragem/cabeceira selecionada) ocupa a base do mapa
    const hasInfoCard = basin === 'barragens' || basin === 'cabeceiras' || !!infoCard;
    const cardReserve = hasInfoCard && typeof window !== 'undefined' && window.innerWidth >= 1024 ? LEGEND_GAP + LEGEND_H + CARD_GAP + cardH - 58 : 0; // espaço para a legenda e o card sob o desenho
    const pad = { l: 18, r: 18, t: 104, b: 82 + cardReserve };
    const availW = size.w - pad.l - pad.r;
    const availH = size.h - pad.t - pad.b;
    const k = Math.min(availW / (maxX - minX), availH / (maxY - minY));
    const offX = pad.l + (availW - (maxX - minX) * k) / 2;
    const offY = pad.t + (availH - (maxY - minY) * k) / 2;
    const project = (lon: number, lat: number): [number, number] => [
      offX + (mercX(lon) - minX) * k,
      offY + (maxY - mercY(lat)) * k
    ];
    // Latitude central para a escala gráfica
    const centerLat = ((2 * Math.atan(Math.exp((minY + maxY) / 2)) - Math.PI / 2) * 180) / Math.PI;
    const kmPerPx = (EARTH_RADIUS_KM * Math.cos((centerLat * Math.PI) / 180)) / k;
    // Base do desenho: o card de dados fica logo abaixo dele (com folga para os nomes das estações do sul)
    const drawingBottom = offY + (maxY - minY) * k;
    return { project, kmPerPx, drawingBottom };
  }, [shapes, basinCities, cabeceiraCities, basin, size.w, size.h, cardH]);

  const basinPaths = useMemo(() => {
    if (!shapes || !projection) return [];
    return shapes.map((f) => {
      const d = f.geometry.coordinates
        .map((poly) =>
          poly
            .map((ring) => ring.map(([lon, lat], i) => {
              const [x, y] = projection.project(lon, lat);
              return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
            }).join('') + 'Z')
            .join('')
        )
        .join('');
      return { nome: f.properties.nome, key: norm(f.properties.nome), d };
    });
  }, [shapes, projection]);

  const isSelected = (c: City) => c.id === selectedCity.id || c.slug === selectedCity.slug;
  const statusColor = (c: City) => (c.status_level ? STATUS_COLORS[c.status_level] : '#8A9199');

  const stations = useMemo(() => {
    if (!projection) return [];
    return basinCities.map((c) => ({ city: c, p: projection.project(c.longitude, c.latitude) }));
  }, [basinCities, projection]);

  // Marcadores das barragens (modo "Barragens"): posição fixa + vazão mais recente (CERAN)
  const damMarkers = useMemo(() => {
    if (!projection || basin !== 'barragens') return [];
    return DAM_LOCATIONS.map((dam) => {
      const flow = damFlow.find((f) => f.stationCode === dam.stationCode);
      return { dam, p: projection.project(dam.lon, dam.lat), flow: flow || null, on: dam.name === selectedDamName };
    });
  }, [projection, basin, damFlow, selectedDamName]);
  const selectedDam = damMarkers.find((d) => d.on) || null;

  // Marcadores das estações de chuva das cabeceiras (modo "Cabeceiras")
  const headwaterMarkers = useMemo(() => {
    if (!projection || basin !== 'cabeceiras') return [];
    return cabeceiraCities.map((city) => {
      const rain = headwaterRain.find((h) => h.cityId === city.id) || null;
      return { city, p: projection.project(city.longitude, city.latitude), rain, on: isSelected(city) };
    });
  }, [projection, basin, cabeceiraCities, headwaterRain, selectedCity]);
  const selectedHeadwater = headwaterMarkers.find((h) => h.on) || null;

  // Município da estação selecionada (preenchido com a cor do status)
  const selectedMunKey = norm(selectedCity.municipality || selectedCity.name || '');
  const selectedFill = statusColor(selectedCity);

  // Fluxo entre estações: linhas curvas de montante para jusante, na cor do status da estação de montante
  const flows = useMemo(() => {
    const bySlug = new Map<string, { city: City; p: [number, number] }>();
    stations.forEach((s) => bySlug.set(s.city.slug, s));
    return FLOW_EDGES[basin].flatMap(([from, to]) => {
      const a = bySlug.get(from);
      const b = bySlug.get(to);
      if (!a || !b) return [];
      const [ax, ay] = a.p;
      const [bx, by] = b.p;
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const cx = (ax + bx) / 2 - ((by - ay) / len) * len * 0.12;
      const cy = (ay + by) / 2 + ((bx - ax) / len) * len * 0.12;
      const t = 0.62;
      const px = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * cx + t * t * bx;
      const py = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * cy + t * t * by;
      const tx = 2 * (1 - t) * (cx - ax) + 2 * t * (bx - cx);
      const ty = 2 * (1 - t) * (cy - ay) + 2 * t * (by - cy);
      const ang = (Math.atan2(ty, tx) * 180) / Math.PI;
      return [{ key: `${from}-${to}`, d: `M${ax.toFixed(1)},${ay.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`, color: statusColor(a.city), flooding: a.city.status_level === 'inundacao', px, py, ang, len }];
    });
  }, [stations, basin]);

  // Rótulos: rios primeiro; depois cada estação (nome + nível + cota) na primeira posição livre ao redor do ponto
  const labels = useMemo(() => {
    type StationLabel = { id: string; anchor: 'start' | 'middle' | 'end'; x: number; y1: number; y2: number | null; name: string; info: string; on: boolean };
    if (!projection) return { rivers: [] as { nome: string; x: number; y: number }[], stations: [] as StationLabel[] };
    const boxes: Box[] = stations.map((s) => ({ x: s.p[0] - 8, y: s.p[1] - 8, w: 16, h: 16 }));
    const rivers: { nome: string; x: number; y: number }[] = [];
    const riverOrder = [...config.rivers].sort((a, b) => Number(!!b.major) - Number(!!a.major));
    for (const r of riverOrder) {
      const [x, y] = projection.project(r.lbl[0], r.lbl[1]);
      const box = textBox(x, y, r.nome, 10, 'middle');
      if (box.x < 2 || box.x + box.w > size.w - 2 || box.y < 50 || overlaps(box, boxes)) continue;
      boxes.push(box);
      rivers.push({ nome: r.nome, x, y });
    }
    const out: StationLabel[] = [];
    // Selecionada primeiro; depois as em atenção/alerta/inundação; depois as demais
    const rank = (c: City) => (isSelected(c) ? 0 : c.status_level && c.status_level !== 'normal' ? 1 : 2);
    const ordered = [...stations].sort((a, b) => rank(a.city) - rank(b.city));
    for (const s of ordered) {
      const on = isSelected(s.city);
      const nameSize = on ? 12 : 10.5;
      const infoSize = 9.5;
      const cota = fmtCota(Number(s.city.flood_level));
      const tr = trendOf(s.city);
      const info = `${tr.glyph} ${formatLevel(s.city.current_level)} m${cota ? ` · cota ${cota}` : ''}`;
      const r = on ? 9 : 7;
      const [px, py] = s.p;
      const nameW = textBox(0, 0, s.city.name, nameSize, 'start', 800).w;
      const w = Math.max(nameW, textBox(0, 0, info, infoSize, 'start').w);
      const tries: { anchor: 'start' | 'middle' | 'end'; x: number; y1: number; y2: number | null; box: Box }[] = [];
      for (const two of [true, false]) {
        const h = two ? nameSize + infoSize + 3 : nameSize + 1;
        const ww = two ? w : nameW;
        const yy = (top: number) => ({ y1: top + nameSize * 0.85, y2: two ? top + nameSize + infoSize * 0.95 + 2 : null });
        tries.push({ anchor: 'start', x: px + r + 3, ...yy(py - h / 2), box: { x: px + r + 3, y: py - h / 2, w: ww, h } });
        tries.push({ anchor: 'end', x: px - r - 3, ...yy(py - h / 2), box: { x: px - r - 3 - ww, y: py - h / 2, w: ww, h } });
        tries.push({ anchor: 'middle', x: px, ...yy(py - r - 3 - h), box: { x: px - ww / 2, y: py - r - 3 - h, w: ww, h } });
        tries.push({ anchor: 'middle', x: px, ...yy(py + r + 3), box: { x: px - ww / 2, y: py + r + 3, w: ww, h } });
      }
      const fits = (b: Box) => b.x >= 3 && b.x + b.w <= size.w - 3 && b.y >= 52 && b.y + b.h <= size.h - 56;
      const pick = tries.find((t) => fits(t.box) && !overlaps(t.box, boxes)) || (on ? tries.find((t) => fits(t.box)) : undefined);
      if (!pick) continue;
      boxes.push(pick.box);
      out.push({ id: s.city.id, anchor: pick.anchor, x: pick.x, y1: pick.y1, y2: pick.y2, name: s.city.name, info, on });
    }
    return { rivers, stations: out };
  }, [stations, projection, config.rivers, selectedCity.id, selectedCity.slug, size.w, size.h]);

  const drawOrder = [...stations].sort((a, b) => Number(isSelected(a.city)) - Number(isSelected(b.city)));

  const tabClass = (active: boolean) =>
    `px-4 py-2 rounded-[6px] text-[13px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
      active ? 'bg-[var(--map-tab-on-bg)] text-[var(--map-tab-on-text)]' : 'text-[var(--map-soft)] hover:bg-[var(--map-tab-hover)]'
    }`;

  const LEGEND = [
    { k: 'normal', label: 'Normal' },
    { k: 'atencao', label: 'Atenção' },
    { k: 'alerta', label: 'Alerta' },
    { k: 'inundacao', label: 'Inundação' }
  ] as const;

  const effectiveInfoCard =
    basin === 'barragens'
      ? selectedDam
        ? <DamInfoCard dam={selectedDam.dam} flow={selectedDam.flow} />
        : null
      : basin === 'cabeceiras'
      ? selectedHeadwater
        ? <HeadwaterInfoCard city={selectedHeadwater.city} rain={selectedHeadwater.rain} />
        : null
      : infoCard;

  const legendTop =
    effectiveInfoCard && projection && typeof window !== 'undefined' && window.innerWidth >= 1024
      ? Math.min(projection.drawingBottom + LEGEND_GAP, size.h - 36 - cardH - LEGEND_H - CARD_GAP)
      : undefined;

  return (
    <div
      ref={containerRef}
      id="mapa-estacoes"
      className={`relative w-full h-full min-h-[420px] bg-[var(--map-bg)] text-[var(--map-text)] overflow-hidden font-[family-name:Figtree,system-ui,sans-serif] ${
        dragRef.current ? 'cursor-grabbing' : 'cursor-grab'
      }`}
      onPointerDown={handleMapPointerDown}
      onPointerMove={handleMapPointerMove}
      onPointerUp={handleMapPointerUp}
      onPointerLeave={handleMapPointerUp}
    >
      {/* SELETOR DE BACIA: bacias lado a lado; "Barragens" numa linha abaixo, à parte */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-1.5" role="tablist" aria-label="Bacia exibida">
        <div className="flex items-center gap-1 p-0.5 rounded-[7px] bg-[var(--map-tab-bg)] border border-[var(--map-tab-line)] shadow-sm">
          {(['taquari', 'guaiba'] as BasinKey[]).map((key) => (
            <button key={key} type="button" role="tab" aria-selected={basin === key} onClick={(e) => { onChangeBasin(key); e.currentTarget.blur(); }} className={tabClass(basin === key)}>
              {BASIN_LABELS[key]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 p-0.5 rounded-[7px] bg-[var(--map-tab-bg)] border border-[var(--map-tab-line)] shadow-sm">
          <button type="button" role="tab" aria-selected={basin === 'barragens'} onClick={(e) => { onChangeBasin('barragens'); e.currentTarget.blur(); }} className={tabClass(basin === 'barragens')}>
            {BASIN_LABELS.barragens}
          </button>
          {CABECEIRAS_ENABLED && (
            <button type="button" role="tab" aria-selected={basin === 'cabeceiras'} onClick={(e) => { onChangeBasin('cabeceiras'); e.currentTarget.blur(); }} className={tabClass(basin === 'cabeceiras')}>
              {BASIN_LABELS.cabeceiras}
            </button>
          )}
        </div>
      </div>

      {effectiveInfoCard && projection && (
        <div ref={setCardEl} className="hidden lg:block absolute left-1/2 -translate-x-1/2 z-10" style={{ top: Math.min(projection.drawingBottom + LEGEND_GAP + LEGEND_H + CARD_GAP, size.h - 36 - cardH), width: cardWidthFor(size.w), fontSize: cardFontFor(size.w) }}>{effectiveInfoCard}</div>
      )}

      {!projection && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-[var(--map-muted)]">
          {loadError ? 'Não foi possível carregar o mapa.' : 'Carregando mapa…'}
        </div>
      )}

      {projection && (
        <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className="block" role="img" aria-label={config.aria}>
          {/* Zoom (roda do mouse) e arraste aplicados aqui: todo o conteúdo do mapa mora dentro
              deste <g>, os elementos fixos da tela (legenda, seletor de bacia) ficam fora do SVG */}
          <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
          {/* Desenho da bacia: contorno claro e bem visível, preenchimento sólido em azul-acinzentado */}
          <g>
            {basinPaths.map((b) => (
              <path key={`o-${b.key}`} d={b.d} fill={C_EDGE} stroke={C_EDGE} strokeWidth={3.4} strokeLinejoin="round" />
            ))}
          </g>
          <g>
            {basinPaths.map((b) => (
              <path key={`f-${b.key}`} d={b.d} fill={C_BASIN} stroke={C_BASIN} strokeWidth={1} />
            ))}
          </g>
          {/* Divisas dos municípios, discretas */}
          <g>
            {basinPaths.map((b) => (
              <path key={`m-${b.key}`} d={b.d} fill="none" stroke="#2F6FA3" strokeOpacity={0.22} strokeWidth={0.6} />
            ))}
          </g>
          {/* Município da estação selecionada: em destaque, cor conforme o status */}
          <g>
            {basinPaths
              .filter((b) => b.key === selectedMunKey)
              .map((b) => (
                <path key={`s-${b.key}`} d={b.d} fill={selectedFill} fillOpacity={0.65} stroke="var(--map-pin-on)" strokeWidth={1.4} strokeLinejoin="round" />
              ))}
          </g>

          {/* Rios principais */}
          <g>
            {config.rivers.map((r) => (
              <path
                key={r.nome}
                d={smoothPath(r.pts.map(([lon, lat]) => projection.project(lon, lat)))}
                fill="none"
                stroke={C_RIVER}
                strokeWidth={r.major ? 2.4 : 1.5}
                strokeLinecap="round"
                opacity={0.85}
              />
            ))}
            {labels.rivers.map((r) => (
              <text key={`l-${r.nome}`} x={r.x} y={r.y} textAnchor="middle" fontSize={10} fontStyle="italic" fontWeight={600} fill={C_RIVER} stroke="var(--map-halo)" strokeWidth={3} paintOrder="stroke" pointerEvents="none">
                {r.nome}
              </text>
            ))}
          </g>

          {/* Fluxo entre estações: linha suave + pontos correndo no sentido do rio + seta */}
          <g pointerEvents="none">
            {flows.map((f) => (
              <g key={f.key}>
                <path d={f.d} fill="none" stroke={f.color} strokeOpacity={0.55} strokeWidth={2.8} strokeLinecap="round" />
                {f.flooding && <path d={f.d} fill="none" stroke={f.color} strokeWidth={2.8} strokeLinecap="round" strokeDasharray="2 9" className="basin-flow-dots" />}
                {f.len > 34 && (
                  <path d="M-4.5,-3.6 L4,0 L-4.5,3.6 Z" fill={f.color} stroke="#FFFFFF" strokeWidth={1} strokeLinejoin="round" transform={`translate(${f.px.toFixed(1)},${f.py.toFixed(1)}) rotate(${f.ang.toFixed(1)})`} />
                )}
              </g>
            ))}
          </g>

          {/* Estações */}
          <g>
            {drawOrder.map(({ city, p }) => {
              const on = isSelected(city);
              const flooding = city.status_level === 'inundacao';
              const baseR = on ? 6.5 : 4.6;
              const color = statusColor(city);
              return (
                <React.Fragment key={city.id}>
                  {flooding && (
                    <>
                      <circle cx={p[0]} cy={p[1]} r={baseR} fill="none" stroke={STATUS_COLORS.inundacao} strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" className="flood-ping-ring" />
                      <circle cx={p[0]} cy={p[1]} r={baseR} fill="none" stroke={STATUS_COLORS.inundacao} strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" className="flood-ping-ring flood-ping-ring--delayed" />
                    </>
                  )}
                                    <circle cx={p[0]} cy={p[1]} r={baseR + 3.5} fill={color} fillOpacity={0.22} pointerEvents="none" />
                  <circle
                    cx={p[0]}
                    cy={p[1]}
                    r={baseR}
                    fill={color}
                    stroke={on ? 'var(--map-pin-on)' : 'var(--map-halo)'}
                    strokeWidth={on ? 2.4 : 1.8}
                    className="cursor-pointer"
                    role="button"
                    tabIndex={0}
                    aria-label={`${city.name}: ${formatLevel(city.current_level)} m`}
                    onClick={() => onSelectCity(city)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectCity(city);
                      }
                    }}
                  >
                    <title>{`${city.name} · ${formatLevel(city.current_level)} m`}</title>
                  </circle>
                </React.Fragment>
              );
            })}
            {labels.stations.map((l) => {
              const city = stations.find((s) => s.city.id === l.id)?.city;
              return (
                <g key={`t-${l.id}`} className="cursor-pointer select-none" onClick={() => city && onSelectCity(city)}>
                  <text x={l.x} y={l.y1} textAnchor={l.anchor} fontSize={l.on ? 12 : 10.5} fontWeight={800} fill="var(--map-text)" stroke="var(--map-halo)" strokeWidth={3.2} paintOrder="stroke" strokeLinejoin="round">
                    {l.name}
                  </text>
                  {l.y2 !== null && (
                    <text x={l.x} y={l.y2} textAnchor={l.anchor} fontSize={9.5} fontWeight={600} fill="var(--map-soft)" stroke="var(--map-halo)" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">
                      {l.info}
                    </text>
                  )}
                </g>
              );
            })}
          </g>

          {/* Barragens (modo "Barragens"): clicáveis, igual às estações — clique mostra o card à esquerda */}
          {damMarkers.length > 0 && (
            <g>
              {damMarkers.map(({ dam, p, flow, on }) => (
                <g
                  key={dam.name}
                  className="cursor-pointer select-none"
                  role="button"
                  tabIndex={0}
                  aria-label={`${dam.name}: vazão ${damFlowFmt(flow?.vazaoM3s ?? null)} m³/s`}
                  onClick={() => setSelectedDamName(dam.name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedDamName(dam.name);
                    }
                  }}
                >
                  <circle cx={p[0]} cy={p[1]} r={on ? 13 : 10} fill={DAM_STATUS_COLORS[flow?.status ?? 'indisponivel']} fillOpacity={0.22} pointerEvents="none" />
                  <g transform={`translate(${p[0] - (on ? 10 : 8)}, ${p[1] - (on ? 10 : 8)})`}>
                    <Droplet
                      width={on ? 20 : 16}
                      height={on ? 20 : 16}
                      fill={DAM_STATUS_COLORS[flow?.status ?? 'indisponivel']}
                      stroke={on ? 'var(--map-pin-on)' : 'var(--map-halo)'}
                      strokeWidth={on ? 2 : 1.6}
                    />
                  </g>
                  <text x={p[0] + 16} y={p[1] - 2} fontSize={on ? 15 : 13} fontWeight={800} fill="var(--map-text)" stroke="var(--map-halo)" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">
                    {dam.name}
                  </text>
                  <text x={p[0] + 16} y={p[1] + 15} fontSize={on ? 13 : 11.5} fontWeight={700} fill="var(--map-soft)" stroke="var(--map-halo)" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round">
                    {`${damFlowFmt(flow?.vazaoM3s ?? null)} m³/s`}
                  </text>
                </g>
              ))}
            </g>
          )}

          {/* Estações de chuva das cabeceiras (modo "Cabeceiras"): pastilha (tag) com um selo colorido
              à esquerda e o mm dentro, ligada ao ponto exato por uma haste + seta — não é um círculo
              nem um pino cheio, é o formato de "etiqueta" já usado em referências de nível de rio,
              mas com a paleta e o selo do próprio site */}
          {headwaterMarkers.length > 0 && (
            <g>
              {headwaterMarkers.map(({ city, p, rain, on }) => {
                const color = rainColor(rain?.rain24h ?? null);
                const hasValue = typeof rain?.rain24h === 'number';
                const text = hasValue ? `${rainFmt(rain!.rain24h)} mm` : 'N/D';
                const fontSize = on ? 12 : 10.5;
                const pillH = on ? 24 : 20;
                const textW = text.length * (on ? 7.3 : 6.4);
                const pillW = textW + 24;
                const poleH = on ? 24 : 20;
                const pillCX = p[0];
                const pillCY = p[1] - poleH - pillH / 2;
                const pillX = pillCX - pillW / 2;
                const pillY = pillCY - pillH / 2;
                return (
                  <g
                    key={city.id}
                    className="cursor-pointer select-none"
                    role="button"
                    tabIndex={0}
                    aria-label={`${city.name}: chuva 24h ${rainFmt(rain?.rain24h ?? null)} mm`}
                    onClick={() => onSelectCity(city)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectCity(city);
                      }
                    }}
                  >
                    {/* Haste + seta até o ponto exato no mapa */}
                    <line x1={pillCX} y1={pillCY + pillH / 2} x2={p[0]} y2={p[1] - 7} stroke="var(--map-text)" strokeWidth={1.6} />
                    <path d={`M ${p[0] - 4},${p[1] - 8} L ${p[0]},${p[1]} L ${p[0] + 4},${p[1] - 8} Z`} fill="var(--map-text)" />
                    {/* Pastilha: a borda colorida já indica a faixa de chuva (sem selo/bolinha à parte) */}
                    <rect
                      x={pillX}
                      y={pillY}
                      width={pillW}
                      height={pillH}
                      rx={pillH / 2}
                      fill="var(--map-card-bg)"
                      stroke={color}
                      strokeWidth={on ? 3 : 2}
                    />
                    <text x={pillCX} y={pillCY + fontSize * 0.36} textAnchor="middle" fontSize={fontSize} fontWeight={800} fill="var(--map-text)">
                      {text}
                    </text>
                    {/* Sem o nome da estação aqui: já aparece na lista lateral; no mapa cheio de
                        pontos, o nome só ia se sobrepor. Fica só a pastilha com o valor. */}
                  </g>
                );
              })}
            </g>
          )}
          </g>
        </svg>
      )}

      {/* Direitos reservados, na base do card do mapa */}
      <div className="absolute inset-x-0 bottom-2 text-center text-[10px] text-[var(--map-faint)] pointer-events-none">© {new Date().getFullYear()} Nível Taquari. Todos os direitos reservados.</div>

      {/* Legenda: itens lado a lado e centralizados; no computador fica entre o desenho da bacia e o card de dados */}
      {projection && basin !== 'barragens' && basin !== 'cabeceiras' && (
        <div
          className={`absolute left-3 right-3 ${legendTop === undefined ? 'bottom-7' : ''} flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[10px] text-[var(--map-muted)] pointer-events-none`}
          style={legendTop === undefined ? undefined : { top: legendTop }}
        >
          {LEGEND.map(({ k, label }) => (
            <span key={k} className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[k] }} />
              {label}
            </span>
          ))}
        </div>
      )}
      {projection && basin === 'barragens' && (
        <div className="absolute left-3 right-3 bottom-7 text-center text-[10px] text-[var(--map-muted)] pointer-events-none">
          Vazão liberada pelo Complexo CERAN, rio das Antas (fonte: ceran.com.br). Leitura horária publicada pela própria operadora das usinas.
        </div>
      )}
      {projection && basin === 'cabeceiras' && (
        <div className="absolute left-3 right-3 bottom-7 text-center text-[10px] text-[var(--map-muted)] pointer-events-none">
          Chuva acumulada em 24h nas cabeceiras do Taquari-Antas. Pluviômetro medido (ANA/Defesa Civil RS) quando disponível; estimativa do modelo Open-Meteo nas demais.
        </div>
      )}
    </div>
  );
};
