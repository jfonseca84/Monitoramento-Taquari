import React, { useEffect, useMemo, useRef, useState } from 'react';
import type * as MapLibre from 'maplibre-gl';
import { Pause, Play } from 'lucide-react';

// Camadas de chuva sobre o mapa da aba "Chuva na bacia". O navegador só fala com o NOSSO servidor (worker): nunca com Open-Meteo nem RainViewer.
//  - Chuva OBSERVADA (radar): onde está chovendo agora e nas últimas ~2 h (/api/rain-radar + /api/rain-radar-tile).
//  - PREVISÃO de chuva (modelo): onde o modelo prevê chuva nos próximos 5 dias, em blocos de 3 h ou acumulada (/api/rain-forecast).
// Previsão nunca é apresentada como medição. Também não é previsão de nível dos rios: não há modelo hidrológico que sustente isso.
// As camadas ficam abaixo da máscara escura da bacia: a chuva dentro dela aparece com cor cheia e a de fora, apagada.

type Mode = 'radar' | 'prev';

interface Props {
  map: MapLibre.Map | null;
  ready: boolean;
  active: boolean;
  /** antes de qual camada inserir (a máscara da bacia) */
  beforeLayer: string;
  /** contorno da bacia (MultiPolygon do GeoJSON): usado só para calcular a média prevista DENTRO da bacia */
  outline: number[][][][] | null;
}

interface RadarInfo {
  frames: { time: number; tile: string }[]; minzoom: number; maxzoom: number; stale: boolean;
  /** 'chuva-observada-radar' (RainViewer, principal) ou 'estimativa-satelite-pluviometros' (MERGE/INPE, alternativa: NÃO é radar) */
  kind?: string; provider?: string; fallback?: boolean; source?: string;
  typicalDelayMinutes?: number; legend?: { min: number; rgba: [number, number, number, number] }[];
}
interface ForecastBody {
  lons: number[]; lats: number[]; blockHours: number; stale: boolean; blocks: { start: string; mm10: number[] }[];
  /** 'open-meteo' (principal) ou 'ecmwf' (alternativa) */
  provider?: string; fallback?: boolean; source?: string; modelRun?: string;
}

const frameHours = 3;
// A grade cobre esta caixa (a mesma do worker): usada para posicionar a imagem da previsão
const BBOX = { w: -53.0, e: -49.6, s: -30.2, n: -27.7 };

// Rampa de cores (mm em 3 h) — transparente abaixo de 0,2
const RAMP_3H: [number, [number, number, number, number]][] = [
  [0.2, [150, 205, 255, 150]], [1, [80, 160, 245, 190]], [3, [40, 120, 220, 210]], [6, [60, 190, 120, 220]],
  [12, [240, 215, 70, 230]], [20, [245, 140, 50, 235]], [35, [225, 60, 60, 240]], [60, [190, 60, 200, 245]]
];
// Acumulado desde agora (mm): escala maior
const RAMP_ACC: [number, [number, number, number, number]][] = [
  [1, [150, 205, 255, 150]], [5, [80, 160, 245, 190]], [15, [40, 120, 220, 210]], [30, [60, 190, 120, 220]],
  [60, [240, 215, 70, 230]], [100, [245, 140, 50, 235]], [150, [225, 60, 60, 240]], [250, [190, 60, 200, 245]]
];

function colorFor(v: number, ramp: typeof RAMP_3H): [number, number, number, number] {
  if (!(v >= ramp[0][0])) return [0, 0, 0, 0];
  for (let i = ramp.length - 1; i >= 0; i--) if (v >= ramp[i][0]) return ramp[i][1];
  return [0, 0, 0, 0];
}

const fmtDia = (d: Date) =>
  d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }).replace('.', '');
const fmtMm = (v: number) => v.toFixed(1).replace('.', ',');
const fmtHora = (d: Date) => d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit' }).replace(/\D/g, '') + 'h';
const fmtDiaCurto = (d: Date) => d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit' }).replace('.', '');
/** "há ~4 h" / "há ~35 min" */
const fmtAtraso = (ms: number) => (ms >= 90 * 60_000 ? `há ~${Math.round(ms / 3600_000)} h` : `há ~${Math.max(1, Math.round(ms / 60_000))} min`);

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const invMercY = (y: number) => ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI;

function inRing(x: number, y: number, ring: number[][]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const inBasin = (x: number, y: number, outline: number[][][][]) => outline.some((poly) => inRing(x, y, poly[0]));

// Desenha a grade (mm por ponto) numa imagem suavizada por interpolação bilinear
function renderFrame(f: ForecastBody, values: number[][], ramp: typeof RAMP_3H): string {
  const step = f.lons.length > 1 ? f.lons[1] - f.lons[0] : 0.3;
  const W = 300, H = 240;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const yTop = mercY(BBOX.n), yBot = mercY(BBOX.s);
  for (let py = 0; py < H; py++) {
    const lat = invMercY(yTop + ((yBot - yTop) * (py + 0.5)) / H);
    const fy = Math.min(f.lats.length - 1.001, Math.max(0, (lat - f.lats[0]) / step));
    const iy = Math.floor(fy), ty = fy - iy;
    for (let px = 0; px < W; px++) {
      const lon = BBOX.w + ((BBOX.e - BBOX.w) * (px + 0.5)) / W;
      const fx = Math.min(f.lons.length - 1.001, Math.max(0, (lon - f.lons[0]) / step));
      const ix = Math.floor(fx), tx = fx - ix;
      const v = values[iy][ix] * (1 - tx) * (1 - ty) + values[iy][ix + 1] * tx * (1 - ty) + values[iy + 1][ix] * (1 - tx) * ty + values[iy + 1][ix + 1] * tx * ty;
      const [r, g, b, a] = colorFor(v, ramp);
      const o = (py * W + px) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv.toDataURL('image/png');
}

async function getJson<T>(url: string): Promise<{ ok: boolean; body: T | null }> {
  try {
    const r = await fetch(url);
    if (!r.ok) return { ok: false, body: null };
    return { ok: true, body: (await r.json()) as T };
  } catch {
    return { ok: false, body: null };
  }
}

export const RainLayers: React.FC<Props> = ({ map, ready, active, beforeLayer, outline }) => {
  const [mode, setMode] = useState<Mode>('radar');
  const [acc, setAcc] = useState(false);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [radar, setRadar] = useState<RadarInfo | null | 'indisponivel'>(null);
  const [fc, setFc] = useState<ForecastBody | null | 'indisponivel'>(null);
  const radarIdsRef = useRef<string[]>([]);
  const radarSigRef = useRef('');
  const radarFailsRef = useRef(0);
  const fcFailsRef = useRef(0);
  const [radarTick, setRadarTick] = useState(0);
  const [fcTick, setFcTick] = useState(0);

  // Atualização automática: relê as listas do NOSSO servidor (radar a cada 5 min, previsão a cada 15 min) e ao voltar para a aba.
  // Assim a troca de fonte (principal ⇄ alternativa), os quadros novos e o aviso de indisponível aparecem sem recarregar a página.
  useEffect(() => {
    if (!active) return;
    const r = setInterval(() => setRadarTick((t) => t + 1), 5 * 60_000);
    const f = setInterval(() => setFcTick((t) => t + 1), 15 * 60_000);
    const vis = () => { if (document.visibilityState === 'visible') { setRadarTick((t) => t + 1); setFcTick((t) => t + 1); } };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(r); clearInterval(f); document.removeEventListener('visibilitychange', vis); };
  }, [active]);

  // Radar / chuva estimada (do nosso servidor)
  useEffect(() => {
    if (!active || mode !== 'radar') return;
    let alive = true;
    getJson<RadarInfo & { available?: boolean }>('/api/rain-radar').then(({ ok, body }) => {
      if (!alive) return;
      if (ok && body && body.frames?.length) {
        radarFailsRef.current = 0;
        const sig = (b: any) => `${b.provider}|${b.kind}|${b.stale}|${b.frames.map((f: any) => f.tile).join(',')}`;
        setRadar((prev) => (prev && prev !== 'indisponivel' && sig(prev) === sig(body) ? prev : body));
      } else {
        // uma falha isolada mantém o que já está na tela; duas seguidas (10 min) mostram "indisponível"
        radarFailsRef.current++;
        setRadar((prev) => (prev && prev !== 'indisponivel' && radarFailsRef.current < 2 ? prev : 'indisponivel'));
      }
    });
    return () => { alive = false; };
  }, [active, mode, radarTick]);

  // Previsão em grade (do nosso servidor)
  useEffect(() => {
    if (!active || mode !== 'prev') return;
    let alive = true;
    getJson<ForecastBody>('/api/rain-forecast').then(({ ok, body }) => {
      if (!alive) return;
      if (ok && body && body.blocks?.length) {
        fcFailsRef.current = 0;
        const sig = (b: any) => `${b.provider}|${b.stale}|${(b as any).updatedAt}|${b.blocks.length}`;
        setFc((prev) => (prev && prev !== 'indisponivel' && sig(prev) === sig(body) ? prev : body));
      } else {
        fcFailsRef.current++;
        setFc((prev) => (prev && prev !== 'indisponivel' && fcFailsRef.current < 2 ? prev : 'indisponivel'));
      }
    });
    return () => { alive = false; };
  }, [active, mode, fcTick]);

  const radarOk = radar && radar !== 'indisponivel' ? radar : null;
  const fcOk = fc && fc !== 'indisponivel' ? fc : null;
  // Fonte alternativa da chuva observada: ESTIMATIVA por satélite + pluviômetros (MERGE/INPE). Não é radar e tem atraso: a tela diz isso.
  const isEstimate = radarOk?.kind === 'estimativa-satelite-pluviometros';

  // Blocos de previsão que ainda não terminaram
  const prevFrames = useMemo(() => {
    if (!fcOk) return [] as { i: number; start: number; label: string }[];
    const now = Date.now();
    const out: { i: number; start: number; label: string }[] = [];
    fcOk.blocks.forEach((b, i) => {
      const t = new Date(b.start).getTime();
      if (isNaN(t) || t + frameHours * 3600_000 <= now) return;
      out.push({ i, start: t, label: fmtDia(new Date(t)) });
    });
    return out;
  }, [fcOk, fcTick]);

  const total = mode === 'radar' ? radarOk?.frames.length ?? 0 : prevFrames.length;

  // Radar começa no quadro mais recente ("agora"); previsão, no primeiro bloco
  useEffect(() => {
    if (!active) return;
    setIdx(mode === 'radar' ? Math.max(0, (radarOk?.frames.length ?? 1) - 1) : 0);
    setPlaying(true);
  }, [mode, active, radarOk?.frames.length, prevFrames.length]);

  useEffect(() => {
    if (!active || !playing || total < 2) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % total), mode === 'radar' ? 700 : 600);
    return () => clearInterval(t);
  }, [active, playing, total, mode]);

  // Camadas do radar: uma por quadro, só a atual fica visível
  useEffect(() => {
    if (!map || !ready) return;
    const limpar = () => {
      for (const id of radarIdsRef.current) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
      }
      radarIdsRef.current = [];
    };
    if (!active || mode !== 'radar' || !radarOk) { limpar(); radarSigRef.current = ''; return; }
    // lista nova (quadros novos ou troca de fonte): refaz as camadas
    const sig = radarOk.frames.map((f) => f.tile).join('|');
    if (radarSigRef.current !== sig) { limpar(); radarSigRef.current = sig; }
    if (radarIdsRef.current.length === 0) {
      radarOk.frames.forEach((f, i) => {
        const id = `rv-${i}`;
        map.addSource(id, {
          type: 'raster', tiles: [`${window.location.origin}${f.tile}`], tileSize: 256,
          minzoom: radarOk.minzoom, maxzoom: radarOk.maxzoom, attribution: isEstimate ? 'Chuva estimada © CPTEC/INPE (MERGE)' : 'Radar © RainViewer'
        });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 } }, beforeLayer);
        radarIdsRef.current.push(id);
      });
    }
    radarIdsRef.current.forEach((id, i) => map.getLayer(id) && map.setPaintProperty(id, 'raster-opacity', i === idx ? 0.8 : 0));
  }, [map, ready, active, mode, radarOk, idx, beforeLayer, isEstimate]);

  // Camada da previsão: uma imagem suavizada, trocada a cada bloco
  useEffect(() => {
    if (!map || !ready) return;
    const sid = 'pv-src', lid = 'pv-layer';
    const limpar = () => { if (map.getLayer(lid)) map.removeLayer(lid); if (map.getSource(sid)) map.removeSource(sid); };
    if (!active || mode !== 'prev' || !fcOk || prevFrames.length === 0) { limpar(); return; }
    const cur = prevFrames[Math.min(idx, prevFrames.length - 1)];
    const first = prevFrames[0];
    const nx = fcOk.lons.length;
    const values = fcOk.lats.map((_, iy) => fcOk.lons.map((__, ix) => {
      const p = iy * nx + ix;
      let s = 0;
      for (let b = acc ? first.i : cur.i; b <= cur.i; b++) s += (fcOk.blocks[b]?.mm10[p] ?? 0) / 10;
      return s;
    }));
    const url = renderFrame(fcOk, values, acc ? RAMP_ACC : RAMP_3H);
    const coords: [[number, number], [number, number], [number, number], [number, number]] = [[BBOX.w, BBOX.n], [BBOX.e, BBOX.n], [BBOX.e, BBOX.s], [BBOX.w, BBOX.s]];
    const src = map.getSource(sid) as MapLibre.ImageSource | undefined;
    if (src) src.updateImage({ url, coordinates: coords });
    else {
      // (a fonte de imagem do MapLibre não aceita `attribution`: a procedência da previsão aparece no rótulo e no aviso abaixo do mapa)
      map.addSource(sid, { type: 'image', url, coordinates: coords });
      map.addLayer({ id: lid, type: 'raster', source: sid, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, beforeLayer);
    }
  }, [map, ready, active, mode, fcOk, prevFrames, idx, acc, beforeLayer]);

  // Ao sair da aba, remove tudo
  useEffect(() => {
    if (active || !map) return;
    for (const id of radarIdsRef.current) { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); }
    radarIdsRef.current = [];
    if (map.getLayer('pv-layer')) map.removeLayer('pv-layer');
    if (map.getSource('pv-src')) map.removeSource('pv-src');
  }, [active, map]);

  // Previsão de chuva sobre a BACIA (média dos pontos da grade dentro do contorno, e o maior ponto), por horizonte
  const bacia = useMemo(() => {
    if (!fcOk || !outline || prevFrames.length === 0) return null;
    const nx = fcOk.lons.length;
    const pts: number[] = [];
    fcOk.lats.forEach((la, iy) => fcOk.lons.forEach((lo, ix) => { if (inBasin(lo, la, outline)) pts.push(iy * nx + ix); }));
    if (pts.length === 0) return null;
    const horizon = (hours: number) => {
      const n = Math.min(prevFrames.length, Math.round(hours / frameHours));
      let sum = 0, max = 0;
      for (const p of pts) {
        let s = 0;
        for (let k = 0; k < n; k++) s += (fcOk.blocks[prevFrames[k].i]?.mm10[p] ?? 0) / 10;
        sum += s; if (s > max) max = s;
      }
      return { avg: sum / pts.length, max, complete: prevFrames.length * frameHours >= hours };
    };
    return { h24: horizon(24), h48: horizon(48), h72: horizon(72) };
  }, [fcOk, outline, prevFrames]);

  if (!active) return null;

  const indisponivel = (mode === 'radar' && radar === 'indisponivel') || (mode === 'prev' && fc === 'indisponivel');
  const carregando = (mode === 'radar' && !radar) || (mode === 'prev' && !fc);
  const label = indisponivel
    ? mode === 'radar' ? 'Radar indisponível no momento' : 'Previsão indisponível no momento'
    : carregando
    ? 'Carregando…'
    : mode === 'radar'
    ? radarOk?.frames[idx]
      ? isEstimate
        // MERGE: o quadro é o acumulado da hora que TERMINA em `time`; mostra a hora de Brasília e há quanto tempo ela terminou
        ? `Estimativa · ${fmtDiaCurto(new Date((radarOk.frames[idx].time - 3600) * 1000))} ${fmtHora(new Date((radarOk.frames[idx].time - 3600) * 1000))}–${fmtHora(new Date(radarOk.frames[idx].time * 1000))} · ${fmtAtraso(Date.now() - radarOk.frames[idx].time * 1000)}`
        : `${idx === radarOk.frames.length - 1 ? 'Agora' : 'Observado'} · ${fmtDia(new Date(radarOk.frames[idx].time * 1000))}`
      : ''
    : prevFrames[idx] ? `${acc ? 'Acumulado até ' : ''}${prevFrames[idx].label}${acc ? '' : ' (3 h)'}${fcOk?.fallback ? ' · ECMWF' : ''}` : '';
  const aviso =
    mode === 'radar'
      ? isEstimate
        ? `Chuva ESTIMADA por satélite + pluviômetros (MERGE, CPTEC/INPE), NÃO é radar. Acumulado em 1 hora, com atraso de ~${Math.round((radarOk?.typicalDelayMinutes ?? 240) / 60)} h. O radar está indisponível no momento.${radarOk?.stale ? ' Dado desatualizado.' : ''}`
        : `Chuva OBSERVADA pelo radar: mostra onde chove, não a quantidade exata em mm.${radarOk?.stale ? ' Imagem desatualizada.' : ''}`
      : indisponivel || !bacia
      ? fcOk?.fallback
        ? 'PREVISÃO ALTERNATIVA (modelo ECMWF; a fonte principal está indisponível), não é chuva medida. Não é previsão de nível dos rios.'
        : 'PREVISÃO de modelo, não é chuva medida. Não é previsão de nível dos rios.'
      : `${fcOk?.fallback ? 'PREVISÃO ALTERNATIVA (modelo ECMWF; a fonte principal está indisponível), não é medição.' : 'PREVISÃO de modelo (não é medição).'} Média na bacia: 24 h ${fmtMm(bacia.h24.avg)} mm · 48 h ${fmtMm(bacia.h48.avg)} mm · 72 h ${fmtMm(bacia.h72.avg)} mm. Não é previsão de nível dos rios.${fcOk?.stale ? ' Dado desatualizado.' : ''}`;
  const chip = (on: boolean) => `px-2.5 py-1 rounded-[5px] text-[11px] font-bold cursor-pointer transition-colors ${on ? 'bg-white text-[#2B333D]' : 'text-white/80 hover:bg-white/10'}`;
  const ramp = mode === 'prev' && acc ? RAMP_ACC : RAMP_3H;

  return (
    <>
      {/* Rodapé do mapa: as opções (Observada/Previsão, 3 h/Acumulado) ficam logo acima da barra de tempo */}
      <div className="absolute left-3 right-3 bottom-7 z-10 flex flex-col items-center gap-1.5">
        <div className="flex flex-wrap items-center justify-center gap-1">
          <div className="flex items-center gap-0.5 p-0.5 rounded-[7px] bg-[#1B222B]/85 border border-white/10 backdrop-blur-sm">
            <button type="button" className={chip(mode === 'radar')} onClick={() => setMode('radar')}>{isEstimate ? 'Chuva estimada' : 'Chuva observada'}</button>
            <button type="button" className={chip(mode === 'prev')} onClick={() => setMode('prev')}>Previsão</button>
          </div>
          {mode === 'prev' && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-[7px] bg-[#1B222B]/85 border border-white/10 backdrop-blur-sm">
              <button type="button" className={chip(!acc)} onClick={() => setAcc(false)}>A cada 3 h</button>
              <button type="button" className={chip(acc)} onClick={() => setAcc(true)}>Acumulado</button>
            </div>
          )}
        </div>

        <div className="w-full flex flex-col gap-1 rounded-lg bg-[#1B222B]/80 border border-white/10 px-2.5 py-1.5 backdrop-blur-sm">
          <div className="flex items-center gap-2">
            <button type="button" disabled={total < 2} aria-label={playing ? 'Pausar' : 'Reproduzir'} onClick={() => setPlaying((p) => !p)} className="shrink-0 w-6 h-6 rounded-full bg-white text-[#2B333D] flex items-center justify-center cursor-pointer disabled:opacity-40">
              {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 ml-px" />}
            </button>
            <input
              type="range" min={0} max={Math.max(0, total - 1)} value={Math.min(idx, Math.max(0, total - 1))} disabled={total < 2}
              onChange={(e) => { setPlaying(false); setIdx(Number(e.target.value)); }}
              className="flex-1 min-w-0 accent-white" aria-label="Tempo"
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[10px] text-white/85">
            <span className="font-bold truncate">{label}</span>
            {indisponivel ? null : mode === 'prev' ? (
              <span className="flex items-center gap-px shrink-0" aria-label="Legenda em milímetros">
                {ramp.map(([v, c]) => <span key={v} title={`${v}+ mm`} className="inline-block w-3 h-2" style={{ background: `rgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})` }} />)}
                <span className="ml-1">mm</span>
              </span>
            ) : isEstimate && radarOk?.legend ? (
              <span className="flex items-center gap-px shrink-0" aria-label="Legenda em milímetros por hora">
                {radarOk.legend.map((c) => <span key={c.min} title={`${c.min}+ mm/h`} className="inline-block w-3 h-2" style={{ background: `rgba(${c.rgba[0]},${c.rgba[1]},${c.rgba[2]},${c.rgba[3] / 255})` }} />)}
                <span className="ml-1">mm/h</span>
              </span>
            ) : (
              <span className="flex items-center gap-1 shrink-0">fraca <span className="inline-block w-12 h-2 rounded-sm" style={{ background: 'linear-gradient(90deg,#9cd0ff,#2f78dc,#3cbe78,#f0d746,#f58c32,#e13c3c,#be3cc8)' }} /> forte</span>
            )}
          </div>
          <p className="text-[9.5px] leading-snug text-white/70">{aviso}</p>
        </div>
      </div>
    </>
  );
};
