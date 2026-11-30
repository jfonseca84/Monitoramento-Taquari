import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { ExternalLink, Loader2, MessageCircle, Phone } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { City, LevelStatus } from '../types';
import { STATUS_COLORS, STATUS_LABELS } from './homeTheme';

// Página (nova guia) com o local de um pedido de ajuda: mapa com ruas, dados da pessoa e a situação do rio na região.
// Abre por /?pedido=<id>. Só funciona com o administrador logado (a lista vem de /api/admin/help).

interface HelpRow {
  id: string; protocol: string; name: string; whatsapp: string; message: string | null;
  latitude: number | null; longitude: number | null; accuracy_m: number | null; address_text: string | null;
  city_slug: string | null; status: string; notes: string | null; created_at: string;
}

const STATUS_PEDIDO: Record<string, string> = {
  novo: 'Novo', em_contato: 'Em contato', encaminhado: 'Encaminhado', resolvido: 'Resolvido', descartado: 'Descartado'
};

const km = (a: [number, number], b: [number, number]): number => {
  const r = Math.PI / 180;
  const dLat = (b[0] - a[0]) * r;
  const dLon = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};
const fmtPhone = (w: string): string => {
  const d = w.replace(/^55/, '');
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : w;
};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const m2 = (v: number | null): string => (v === null ? '—' : `${v.toFixed(2).replace('.', ',')} m`);

export const HelpRequestMapPage: React.FC<{ id: string; cities: City[] }> = ({ id, cities }) => {
  const [row, setRow] = useState<HelpRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [elev, setElev] = useState<number | null>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    document.title = 'Pedido de ajuda · Nível Taquari';
    let off = false;
    (async () => {
      try {
        const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
        const res = await fetch('/api/admin/help', { headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}` }, cache: 'no-store' });
        if (res.status === 401) { if (!off) setError('Sessão de administrador não reconhecida. Entre pelo painel administrativo neste navegador e abra o pedido de novo.'); return; }
        if (!res.ok) { if (!off) setError('Não foi possível carregar o pedido agora.'); return; }
        const j = await res.json();
        const found = (j.requests as HelpRow[]).find((r) => r.id === id) ?? null;
        if (!off) { setRow(found); if (!found) setError('Pedido não encontrado (pode ter sido apagado).'); }
      } catch {
        if (!off) setError('Sem conexão com o servidor.');
      } finally {
        if (!off) setLoading(false);
      }
    })();
    return () => { off = true; };
  }, [id]);

  const pos: [number, number] | null = row && row.latitude !== null && row.longitude !== null ? [row.latitude, row.longitude] : null;

  // Estações mais próximas, com leitura de nível
  const near = useMemo(() => {
    if (!pos) return [];
    return cities
      .filter((c) => Number.isFinite(c.latitude) && Number.isFinite(c.longitude))
      .map((c) => ({ c, d: km(pos, [c.latitude, c.longitude]) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 4);
  }, [pos?.[0], pos?.[1], cities]);

  // Altitude do terreno (modelo digital de elevação, ~90 m de resolução): serviço gratuito Open-Meteo
  useEffect(() => {
    if (!pos) return;
    let off = false;
    fetch(`https://api.open-meteo.com/v1/elevation?latitude=${pos[0]}&longitude=${pos[1]}`)
      .then((r) => r.json())
      .then((j) => { if (!off) setElev(num(j?.elevation?.[0])); })
      .catch(() => {});
    return () => { off = true; };
  }, [pos?.[0], pos?.[1]]);

  // Mapa
  useEffect(() => {
    if (!pos || !mapEl.current) return;
    const map = L.map(mapEl.current, { zoomControl: true }).setView(pos, 16);
    mapRef.current = map;
    const ruas = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Esri' });
    ruas.addTo(map);
    L.control.layers({ 'Ruas': ruas, 'Satélite': sat }).addTo(map);
    if (row?.accuracy_m) L.circle(pos, { radius: row.accuracy_m, color: '#2563eb', weight: 1, fillOpacity: 0.12 }).addTo(map);
    L.marker(pos, {
      icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: '<div style="width:26px;height:26px;border-radius:50%;background:#dc2626;border:3px solid #fff;box-shadow:0 0 0 3px rgba(220,38,38,.45)"></div>' })
    }).addTo(map).bindTooltip(row?.name ?? 'Pedido', { permanent: true, direction: 'top', offset: [0, -14] });
    return () => { map.remove(); mapRef.current = null; };
  }, [pos?.[0], pos?.[1], row?.accuracy_m]);

  // Estações no mapa
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pos) return;
    const layer = L.layerGroup().addTo(map);
    const bounds = L.latLngBounds([pos]);
    near.forEach(({ c }) => {
      const st: LevelStatus = c.status_level ?? 'normal';
      const p: [number, number] = [c.latitude, c.longitude];
      bounds.extend(p);
      L.circleMarker(p, { radius: 9, color: '#fff', weight: 2, fillColor: STATUS_COLORS[st], fillOpacity: 1 })
        .addTo(layer)
        .bindTooltip(`${c.name}: ${c.current_level !== undefined ? m2(c.current_level) : 'sem leitura'}`, { direction: 'top' });
    });
    if (near.length) map.fitBounds(bounds.pad(0.25), { maxZoom: 16 });
    return () => { layer.remove(); };
  }, [near, pos?.[0], pos?.[1]]);

  if (loading) return <div className="flex min-h-screen items-center justify-center bg-[#0B132B] text-slate-300"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Carregando pedido…</div>;
  if (error || !row) return <div className="flex min-h-screen items-center justify-center bg-[#0B132B] p-6 text-center text-slate-200">{error ?? 'Pedido não encontrado.'}</div>;

  const first = near[0]?.c;
  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold';
  const gm = pos ? `https://www.google.com/maps?q=${pos[0]},${pos[1]}` : null;

  return (
    <div className="flex min-h-screen flex-col bg-[#0B132B] text-slate-100 lg:h-screen lg:flex-row">
      <aside className="w-full shrink-0 overflow-y-auto p-4 lg:w-[400px] lg:border-r lg:border-slate-800">
        <div className="mb-1 flex items-center gap-2">
          <span className="rounded-md bg-red-600 px-2 py-0.5 text-[11px] font-extrabold uppercase">{STATUS_PEDIDO[row.status] ?? row.status}</span>
          <span className="text-xs font-bold tracking-wider text-slate-300">#{row.protocol}</span>
        </div>
        <h1 className="m-0 text-xl font-black">{row.name}</h1>
        <div className="mt-0.5 text-sm text-slate-300">{fmtPhone(row.whatsapp)}</div>
        <div className="text-xs text-slate-400">Pedido feito em {new Date(row.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>

        <div className="mt-3 flex flex-wrap gap-2">
          <a href={`tel:+${row.whatsapp}`} className={`${btn} border border-slate-600 bg-slate-800`}><Phone className="h-3.5 w-3.5" />Ligar</a>
          <a href={`https://wa.me/${row.whatsapp}`} target="_blank" rel="noreferrer" className={`${btn} bg-emerald-500 text-slate-950`}><MessageCircle className="h-3.5 w-3.5" />WhatsApp</a>
          {gm && <a href={gm} target="_blank" rel="noreferrer" className={`${btn} border border-slate-600 bg-slate-800`}>Google Maps<ExternalLink className="h-3 w-3 opacity-70" /></a>}
        </div>

        {row.message && <p className="m-0 mt-3 rounded-lg bg-slate-900/70 p-2.5 text-sm leading-relaxed">{row.message}</p>}
        {row.notes && <p className="m-0 mt-2 rounded-lg border border-slate-700 p-2.5 text-xs text-slate-300"><b>Anotações:</b> {row.notes}</p>}

        <h2 className="mb-1.5 mt-5 text-xs font-extrabold uppercase tracking-wide text-cyan-300">Local</h2>
        {pos ? (
          <dl className="m-0 grid grid-cols-[110px_1fr] gap-y-1 text-sm">
            {row.address_text && <><dt className="text-slate-400">Endereço informado</dt><dd className="m-0 font-semibold">{row.address_text}</dd></>}
            <dt className="text-slate-400">Coordenadas</dt><dd className="m-0 tabular-nums">{pos[0].toFixed(5)}, {pos[1].toFixed(5)}</dd>
            <dt className="text-slate-400">Precisão do GPS</dt><dd className="m-0">{row.accuracy_m ? `cerca de ${Math.round(row.accuracy_m)} m` : '—'}</dd>
            <dt className="text-slate-400">Altitude do terreno</dt><dd className="m-0 font-semibold">{elev !== null ? `${Math.round(elev)} m acima do nível do mar` : 'consultando…'}</dd>
            <dt className="text-slate-400">Cidade</dt><dd className="m-0">{first ? `${first.name}${row.city_slug ? '' : ' (estação mais próxima)'}` : row.city_slug ?? '—'}</dd>
          </dl>
        ) : <p className="m-0 text-sm text-amber-300">A pessoa não enviou a localização{row.address_text ? `; endereço informado: ${row.address_text}` : ''}.</p>}
        <p className="m-0 mt-1.5 text-[11px] leading-snug text-slate-500">A altitude vem de um modelo de terreno (precisão de dezenas de metros na vertical) e serve só de referência.</p>

        <h2 className="mb-1.5 mt-5 text-xs font-extrabold uppercase tracking-wide text-cyan-300">Rio na região</h2>
        {near.length === 0 && <p className="m-0 text-sm text-slate-400">Sem estações para comparar.</p>}
        <div className="flex flex-col gap-2">
          {near.map(({ c, d }, i) => {
            const st: LevelStatus = c.status_level ?? 'normal';
            const lvl = num(c.current_level);
            const flood = num(c.flood_level);
            const falta = lvl !== null && flood !== null ? flood - lvl : null;
            return (
              <div key={c.id} className={`rounded-xl border p-3 ${i === 0 ? 'border-cyan-700 bg-[#0F1D33]' : 'border-slate-800 bg-[#0B132B]'}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 text-sm font-bold">{c.name}{c.river ? <span className="font-normal text-slate-400"> · {c.river}</span> : null}</div>
                  <span className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-extrabold" style={{ background: STATUS_COLORS[st], color: st === 'atencao' || st === 'alerta' ? '#2E1A06' : '#fff' }}>{STATUS_LABELS[st]}</span>
                </div>
                <div className="mt-1 text-xs text-slate-400">a {d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1).replace('.', ',')} km`} do pedido{i === 0 ? ' (mais próxima)' : ''}</div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <div><div className="text-lg font-black tabular-nums">{m2(lvl)}</div><div className="text-[10px] uppercase text-slate-400">nível agora</div></div>
                  <div><div className="text-lg font-black tabular-nums">{m2(flood)}</div><div className="text-[10px] uppercase text-slate-400">cota inund.</div></div>
                  <div><div className={`text-lg font-black tabular-nums ${falta !== null && falta <= 0 ? 'text-red-400' : ''}`}>{falta === null ? '—' : falta <= 0 ? `+${m2(-falta)}` : m2(falta)}</div><div className="text-[10px] uppercase text-slate-400">{falta !== null && falta <= 0 ? 'acima da cota' : 'até a cota'}</div></div>
                </div>
                <div className="mt-1.5 text-[11px] text-slate-400">
                  {c.trend === 'subindo' ? '↑ subindo' : c.trend === 'descendo' ? '↓ descendo' : '→ estável'}
                  {num(c.rate_of_change) !== null ? ` (${(c.rate_of_change as number).toFixed(2).replace('.', ',')} m/h)` : ''}
                  {c.measured_at ? ` · medido às ${new Date(c.measured_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}
                </div>
              </div>
            );
          })}
        </div>
        <p className="m-0 mt-2 text-[11px] leading-snug text-slate-500">As cotas acima são medidas na régua da estação (não são altitude). Não temos a altitude do zero da régua, por isso o site ainda não compara o terreno da pessoa com o nível do rio.</p>
      </aside>

      <div className="relative min-h-[60vh] flex-1">
        {pos ? <div ref={mapEl} className="absolute inset-0" /> : <div className="flex h-full items-center justify-center p-6 text-slate-400">Sem localização para mostrar no mapa.</div>}
      </div>
    </div>
  );
};
