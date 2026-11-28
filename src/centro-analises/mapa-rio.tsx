import React, { useEffect, useMemo, useState } from 'react';
import { withGeoVersion } from '../data/geoVersion';
import { type Analysis, type GuaibaGeo, type LL, type RFeat } from './rios-grafo';

// Mapa do Resumo da projeção: mesmo modelo do mapa da página inicial (silhueta da bacia, rios em azul, estações com nome), recortado na área das
// estações e com a água descendo pelo rio. O traçado vem dos arquivos reais de hidrografia (public/geo), com todas as curvas; nada é desenhado à mão.
//  - Taquari-Antas (destino Lajeado e vizinhos): a calha Antas → Taquari é montada seguindo a ligação "down" de cada trecho.
//  - Guaíba (destino Porto Alegre): destaca todos os rios que levam água até lá (grafo em rios-grafo.ts).

export interface MapItem { slug: string; label: string; tr: 'up' | 'down' | 'flat' | 'none'; lag: string; lat: number | null; lon: number | null; river?: string; km?: number }
export interface MapDest { label: string; lat: number | null; lon: number | null }
export interface GuaibaMapData { geo: GuaibaGeo; analysis: Analysis }

interface BasinFeat { geometry: { type: string; coordinates: any } }
interface Geo { rivers: RFeat[]; basin: BasinFeat[] }

let geoPromise: Promise<Geo> | null = null;
function loadGeo(): Promise<Geo> {
  if (!geoPromise) {
    geoPromise = Promise.all([
      fetch(withGeoVersion('/geo/rios-taquari.json')).then((r) => r.json()),
      fetch(withGeoVersion('/geo/bacia-taquari-antas.json')).then((r) => r.json()),
    ]).then(([rv, bs]) => ({ rivers: rv.features as RFeat[], basin: bs.features as BasinFeat[] })).catch((e) => { geoPromise = null; throw e; });
  }
  return geoPromise;
}

const d2 = (a: LL, b: LL) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
const mercX = (lon: number) => (lon * Math.PI) / 180;
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/** Calha principal (Rio das Antas → Rio Taquari) seguindo a ligação "down" de cada trecho, do ponto mais a montante até o destino */
export function mainCourse(rivers: RFeat[], start: LL, end: LL): { pts: LL[]; ids: Set<number> } | null {
  const prin = rivers.filter((f) => f.properties.principal === 1 && /^Rio (Taquari|das Antas)$/.test(f.properties.nome ?? ''));
  const byId = new Map(prin.map((f) => [f.properties.id, f]));
  let best: RFeat | null = null, bd = Infinity;
  for (const f of prin) for (const p of f.geometry.coordinates) { const d = d2(p, start); if (d < bd) { bd = d; best = f; } }
  if (!best) return null;
  const segs: RFeat[] = [];
  const ids = new Set<number>();
  for (let cur: RFeat | undefined = best; cur && !ids.has(cur.properties.id); cur = byId.get(cur.properties.down)) { ids.add(cur.properties.id); segs.push(cur); }
  const pts: LL[] = [];
  segs.forEach((f, i) => {
    const c = f.geometry.coordinates.map((p) => [p[0], p[1]] as LL);
    if (i === 0) {
      const nx = segs[1]?.geometry.coordinates;
      if (nx) { const m = (p: LL) => Math.min(d2(p, nx[0]), d2(p, nx[nx.length - 1])); if (m(c[0]) < m(c[c.length - 1])) c.reverse(); }
    } else {
      const last = pts[pts.length - 1];
      if (d2(c[c.length - 1], last) < d2(c[0], last)) c.reverse();
    }
    pts.push(...c);
  });
  const nearest = (t: LL) => pts.reduce((bi, p, i) => (d2(p, t) < d2(pts[bi], t) ? i : bi), 0);
  const si = nearest(start), ei = nearest(end);
  if (ei <= si) return null;
  return { pts: pts.slice(si, ei + 1), ids };
}

const DUR = 3;
const DEF = { w: 250, h: 262 };

export function RiverMap({ items, dest, guaiba }: { items: MapItem[]; dest: MapDest; guaiba?: GuaibaMapData | null }) {
  const [geoT, setGeoT] = useState<Geo | null | undefined>(undefined);
  useEffect(() => {
    if (guaiba !== undefined) return; // destino do Guaíba: os dados vêm de fora
    let alive = true; loadGeo().then((g) => alive && setGeoT(g)).catch(() => alive && setGeoT(null)); return () => { alive = false; };
  }, [guaiba]);

  // O desenho usa o tamanho real do espaço disponível (1 unidade = 1 pixel), assim o mapa ocupa toda a área do card
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const [size, setSize] = useState(DEF);
  useEffect(() => {
    if (!svgEl) return;
    const upd = () => { const r = svgEl.getBoundingClientRect(); if (r.width > 40 && r.height > 40) setSize((o) => (Math.abs(o.w - r.width) < 2 && Math.abs(o.h - r.height) < 2 ? o : { w: Math.round(r.width), h: Math.round(r.height) })); };
    upd();
    const ro = new ResizeObserver(upd); ro.observe(svgEl);
    return () => ro.disconnect();
  }, [svgEl]);
  const W = size.w, H = size.h;

  const built = useMemo(() => {
    if (dest.lat == null || dest.lon == null) return null;
    const isG = guaiba !== undefined;
    if (isG ? !guaiba : !geoT) return null;
    const placed = items.filter((i) => i.lat != null && i.lon != null) as (MapItem & { lat: number; lon: number })[];
    if (!placed.length) return null;
    const destLL: LL = [dest.lon, dest.lat];
    const rivers = isG ? guaiba!.geo.rivers : geoT!.rivers;
    const headItem = placed.find((i) => /Antas|Taquari/.test(i.river ?? '')) ?? placed[0];
    const course = isG ? null : mainCourse(rivers, [headItem.lon, headItem.lat], destLL);

    // Enquadramento: todas as estações + destino (+ calha), com folga para os nomes
    const all: LL[] = [...placed.map((i) => [i.lon, i.lat] as LL), destLL, ...(course ? course.pts : [])];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [lo, la] of all) { const x = mercX(lo), y = mercY(la); minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const padX = 14, padY = 24;
    const k = Math.min((W - 2 * padX) / Math.max(maxX - minX, 1e-6), (H - 2 * padY) / Math.max(maxY - minY, 1e-6));
    const offX = (W - (maxX - minX) * k) / 2, offY = (H - (maxY - minY) * k) / 2;
    const proj = (lon: number, lat: number): [number, number] => [offX + (mercX(lon) - minX) * k, offY + (maxY - mercY(lat)) * k];
    const poly = (pts: LL[]) => pts.map(([lo, la], i) => { const [x, y] = proj(lo, la); return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }).join(' ');

    // Janela visível em graus (para não desenhar o que está fora do quadro)
    const x0 = Math.min(...all.map((p) => p[0])) - 0.3, x1 = Math.max(...all.map((p) => p[0])) + 0.3;
    const y0 = Math.min(...all.map((p) => p[1])) - 0.3, y1 = Math.max(...all.map((p) => p[1])) + 0.3;
    const inWin = (f: RFeat) => f.geometry.coordinates.some(([lo, la]) => lo > x0 && lo < x1 && la > y0 && la < y1);

    const outline = isG ? guaiba!.geo.outline : geoT!.basin;
    const basinD = outline.flatMap((f) => (f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : []) as LL[][][])
      .map((p) => p.map((ring) => poly(ring) + 'Z').join(' ')).join(' ');

    let tribD = '', upD = '', mainD: string | null = null, dimD = '';
    if (isG) {
      const A = guaiba!.analysis;
      const vis = rivers.filter(inWin);
      dimD = vis.filter((f) => !A.upIds.has(f.properties.id) && f.properties.nome).map((f) => poly(f.geometry.coordinates)).join(' ');
      upD = vis.filter((f) => A.upIds.has(f.properties.id) && !A.mainIds.has(f.properties.id) && f.properties.nome).map((f) => poly(f.geometry.coordinates)).join(' ');
      mainD = vis.filter((f) => A.mainIds.has(f.properties.id)).map((f) => poly(f.geometry.coordinates)).join(' ');
    } else {
      tribD = rivers.filter((f) => !course?.ids.has(f.properties.id) && f.properties.nome && inWin(f)).map((f) => poly(f.geometry.coordinates)).join(' ');
      mainD = course ? poly(course.pts) : null;
    }

    // Posição de cada estação ao longo do rio: Taquari = fração da calha; Guaíba = quão longe (km) ela está do destino
    let cum: number[] = [], total = 0;
    if (course) { cum = [0]; for (let i = 1; i < course.pts.length; i++) { total += Math.sqrt(d2(course.pts[i], course.pts[i - 1])); cum.push(total); } }
    const maxKm = Math.max(1, ...placed.map((i) => i.km ?? 0));
    const frac = (it: MapItem & { lat: number; lon: number }) => {
      if (isG) return 1 - (it.km ?? 0) / maxKm;
      if (!course || !total) return 0;
      let bi = 0, bd = Infinity;
      course.pts.forEach((p, i) => { const d = d2(p, [it.lon, it.lat]); if (d < bd) { bd = d; bi = i; } });
      return cum[bi] / total;
    };
    const nodes = [...placed.map((it) => ({ ...it, last: false, u: Math.min(1, Math.max(0, frac(it))), p: proj(it.lon, it.lat) })),
      { slug: '_dest', label: dest.label, tr: 'none' as const, lag: '', lat: dest.lat, lon: dest.lon, last: true, u: 1, p: proj(dest.lon, dest.lat), river: undefined, km: 0 }];

    // Nomes: o destino e as estações mais próximas dele primeiro; cada nome só entra se não cobrir outro
    const order = [...nodes].sort((a, b) => (a.last ? -1 : b.last ? 1 : (a.km ?? 0) - (b.km ?? 0) || b.p[1] - a.p[1]));
    const dots = nodes.map((n) => ({ x0: n.p[0] - 7, x1: n.p[0] + 7, y0: n.p[1] - 7, y1: n.p[1] + 7 }));
    const labelPos = new Map<string, { x: number; y: number; end: boolean }>();
    const placedLabels: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const n of order) {
      const w = n.label.length * 5.4 + 4, h = n.lag ? 22 : 12;
      const idx = nodes.indexOf(n);
      let done = false;
      for (const dy of [0, 10, -10, 20, -20]) {
        for (const end of [false, true]) {
          const x = end ? n.p[0] - 9 : n.p[0] + 9;
          const b = { x0: end ? x - w : x, x1: end ? x : x + w, y0: n.p[1] - 11 + dy, y1: n.p[1] - 11 + dy + h };
          if (b.x0 < 1 || b.x1 > W - 1 || b.y0 < 1 || b.y1 > H - 1) continue;
          const clash = (o: typeof b) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0;
          if (placedLabels.some(clash) || dots.some((o, i) => i !== idx && clash(o))) continue;
          placedLabels.push(b);
          labelPos.set(n.slug, { x, y: n.p[1] - 1 + dy, end });
          done = true;
          break;
        }
        if (done) break;
      }
    }
    return { basinD, tribD, upD, dimD, mainD, nodes, labelPos, isG };
  }, [geoT, guaiba, items, dest, W, H]);

  const loading = guaiba === undefined ? geoT === undefined : guaiba === null;
  const empty = 'absolute inset-0 flex items-center justify-center text-center text-[12px] text-white/60';
  if (loading) return <div className={empty}>Carregando o mapa…</div>;
  if (!built) return <div className={empty}>Mapa indisponível agora.</div>;
  const { basinD, tribD, upD, dimD, mainD, nodes, labelPos, isG } = built;
  const dot = (tr: string) => (tr === 'up' ? '#F87171' : tr === 'down' ? '#4ADE80' : '#FFFFFF');
  return (
    <svg ref={setSvgEl} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="absolute inset-0 h-full w-full" role="img" aria-label={`Mapa do rio até ${dest.label}: estações de montante e o sentido da água`}>
      <defs><clipPath id="ca-map-clip"><rect x="0" y="0" width={W} height={H} rx="8" /></clipPath></defs>
      <g clipPath="url(#ca-map-clip)">
        <path d={basinD} fill="rgba(125,211,232,0.12)" stroke="rgba(125,211,232,0.32)" strokeWidth={0.8} strokeLinejoin="round" />
        {dimD && <path d={dimD} fill="none" stroke="#3B8FE0" strokeOpacity={0.28} strokeWidth={0.8} strokeLinecap="round" strokeLinejoin="round" />}
        {tribD && <path d={tribD} fill="none" stroke="#4FA8F5" strokeOpacity={0.8} strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" />}
        {upD && <path d={upD} fill="none" stroke="#4FB6FF" strokeOpacity={0.95} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />}
        {mainD && <>
          <path d={mainD} fill="none" stroke="#2F9BFF" strokeOpacity={0.22} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
          <path d={mainD} pathLength={isG ? undefined : 1} fill="none" stroke="#38BDF8" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" className={isG ? undefined : 'ca-map-draw'} style={isG ? undefined : { animationDuration: `${DUR}s` }} />
          <path d={mainD} fill="none" stroke="#E0F2FE" strokeOpacity={0.95} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" strokeDasharray="2 12" className="ca-map-flow" />
        </>}
        {nodes.map((nd) => {
          const lp = labelPos.get(nd.slug);
          const delay = `${(nd.u * DUR).toFixed(2)}s`;
          return (
            <g key={nd.slug} className="ca-map-node" style={{ animationDelay: delay }}>
              <title>{nd.label}{nd.lag ? ` · ${nd.lag}` : ''}</title>
              {nd.last
                ? <><circle cx={nd.p[0]} cy={nd.p[1]} r={9} fill="#FB923C" opacity={0.35} className="ca-map-pulse" /><circle cx={nd.p[0]} cy={nd.p[1]} r={5} fill="#FB923C" stroke="#fff" strokeWidth={1.8} /></>
                : <><circle cx={nd.p[0]} cy={nd.p[1]} r={nd.tr === 'up' ? 7 : 5} fill={dot(nd.tr)} opacity={0.22} className={nd.tr === 'up' ? 'ca-map-pulse' : undefined} /><circle cx={nd.p[0]} cy={nd.p[1]} r={3.6} fill="#0B1B33" stroke={dot(nd.tr)} strokeWidth={2} /></>}
              {lp && <>
                <text x={lp.x} y={lp.y} textAnchor={lp.end ? 'end' : 'start'} fontSize={nd.last ? 10.5 : 9.5} fontWeight={800} fill="#FFFFFF" stroke="#0B1B33" strokeWidth={2.6} paintOrder="stroke" style={{ fontFamily: 'inherit' }}>{nd.label}</text>
                {nd.lag && <text x={lp.x} y={lp.y + 9.5} textAnchor={lp.end ? 'end' : 'start'} fontSize={8.5} fontWeight={700} fill="#7DD3E8" stroke="#0B1B33" strokeWidth={2.2} paintOrder="stroke" style={{ fontFamily: 'inherit' }}>{nd.lag}</text>}
              </>}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
