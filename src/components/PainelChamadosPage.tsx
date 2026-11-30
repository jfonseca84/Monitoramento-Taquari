import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Loader2, Phone, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { City } from '../types';
import { HelpRow, aparelho } from './HelpRequestsAdmin';
import { ChamadosMapa } from './ChamadosMapa';
import { avaliarRisco, estacaoMaisProxima } from '../lib/pedidoRisco';

// Painel de chamados em tempo real, em tela cheia: mapa com os chamados em aberto piscando e botões por cidade.
// Dois jeitos de abrir, nunca pelo público:
//  - link de visualização (#painel=<código>): só vê (Bombeiros, prefeitura...), sem mudar nada e sem o painel administrativo;
//  - administrador logado (/?painel): vê os mesmos chamados (com mais detalhes) e pode abrir o pedido completo.

const ABERTO = (s: string) => s === 'novo' || s === 'em_contato' || s === 'encaminhado';
const STATUS_TXT: Record<string, string> = { novo: 'Novo', em_contato: 'Em contato', encaminhado: 'Encaminhado' };
const fmtPhone = (w: string): string => {
  const d = w.replace(/^55/, '');
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : w;
};
const ago = (iso: string): string => {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return h < 48 ? `há ${h} h ${min % 60} min` : `há ${Math.floor(h / 24)} dias`;
};

export const lerTokenPainel = (): string | null => {
  if (typeof window === 'undefined') return null;
  const m = /(?:^|[#&])painel=([A-Za-z0-9_-]{20,80})/.exec(window.location.hash);
  return m ? m[1] : null;
};

export const PainelChamadosPage: React.FC<{ token: string | null; cities: City[] }> = ({ token, cities }) => {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [rows, setRows] = useState<HelpRow[]>([]);
  const [label, setLabel] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [cidade, setCidade] = useState<string>(params.get('cidade') || 'todas');
  const [selectedId, setSelectedId] = useState<string | null>(params.get('pedido'));
  const [, setTick] = useState(0);
  const admin = !token;

  const load = useCallback(async () => {
    try {
      let res: Response;
      if (token) res = await fetch('/api/painel', { headers: { 'X-Painel-Token': token }, cache: 'no-store' });
      else {
        const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
        res = await fetch('/api/admin/help', { headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}` }, cache: 'no-store' });
      }
      // Só no servidor de desenvolvimento (npm run dev): chamados de exemplo em várias cidades para conferir o visual. Nunca vale no site publicado.
      if (import.meta.env.DEV && !res.ok) {
        const t = Date.now();
        const ex = (i: number, name: string, lat: number, lon: number, status: string, message: string | null, min: number) => ({ id: `ex${i}`, protocol: `EX${i}`, name: `${name} (exemplo)`, whatsapp: token ? '' : '5551999990000', message, latitude: lat, longitude: lon, accuracy_m: 25, address_text: i % 2 ? 'Rua das Flores, 120' : null, city_slug: null, status, created_at: new Date(t - min * 60000).toISOString() });
        setRows([
          ex(1, 'Maria Souza', -29.4669, -51.9614, 'novo', 'Água entrando na casa', 12), ex(2, 'João Lima', -29.4712, -51.9531, 'novo', 'Idoso acamado, precisa de barco', 35),
          ex(3, 'Ana Costa', -29.4588, -51.9702, 'em_contato', null, 95), ex(4, 'Pedro Alves', -29.4655, -51.9449, 'novo', 'Família no telhado', 8),
          ex(5, 'Lúcia Reis', -28.9512, -51.8688, 'novo', 'Rua alagada, carro preso', 22), ex(6, 'Carlos Melo', -28.9441, -51.8742, 'encaminhado', null, 180),
          ex(7, 'Rita Faria', -29.1655, -51.8707, 'novo', 'Sem energia e água subindo', 50)
        ] as unknown as HelpRow[]);
        setLabel(token ? 'Corpo de Bombeiros (exemplo)' : '');
        setUpdated(new Date());
        setError(null);
        return;
      }
      if (res.status === 401) { setError(token ? 'Este link é inválido, foi desativado ou venceu. Peça um novo link ao administrador.' : 'Sessão de administrador não reconhecida. Entre pelo painel administrativo neste navegador e abra de novo.'); return; }
      if (!res.ok) { setError('Não foi possível atualizar agora. Tentando de novo…'); return; }
      const j = await res.json();
      const list = ((j.requests ?? []) as any[]).map((r) => ({ notes: null, updated_at: r.created_at, ...r })) as HelpRow[];
      setRows(list.filter((r) => ABERTO(r.status)));
      setLabel(j.label ?? '');
      setUpdated(new Date());
      setError(null);
    } catch {
      setError('Sem conexão. Tentando de novo…');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    document.title = 'Painel de chamados · Nível Taquari';
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    load();
    const t = window.setInterval(load, 15_000);
    const tk = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => { window.clearInterval(t); window.clearInterval(tk); meta.remove(); };
  }, [load]);

  // Cidade de cada chamado: a da estação de rio mais próxima (quando há GPS); senão, a cidade informada no pedido
  const cidadeDe = useCallback((r: HelpRow): { id: string; nome: string } | null => {
    const near = estacaoMaisProxima(cities, r.latitude, r.longitude, r.city_slug);
    if (near) return { id: near.c.id, nome: near.c.name };
    const c = cities.find((x) => x.slug === r.city_slug);
    return c ? { id: c.id, nome: c.name } : r.city_slug ? { id: r.city_slug, nome: r.city_slug } : null;
  }, [cities]);

  const info = useMemo(() => rows.map((r) => ({ r, cid: cidadeDe(r), risco: avaliarRisco(cities, r.latitude, r.longitude, r.city_slug) })), [rows, cities, cidadeDe]);
  const grupos = useMemo(() => {
    const m = new Map<string, { id: string; nome: string; n: number; crit: number }>();
    info.forEach(({ cid, risco }) => {
      const k = cid?.id ?? 'sem';
      const g = m.get(k) ?? { id: k, nome: cid?.nome ?? 'Sem cidade', n: 0, crit: 0 };
      g.n += 1; if (risco.nivel === 'critico') g.crit += 1;
      m.set(k, g);
    });
    return [...m.values()].sort((a, b) => b.crit - a.crit || b.n - a.n || a.nome.localeCompare(b.nome));
  }, [info]);

  const visiveis = useMemo(() => info
    .filter((x) => cidade === 'todas' || (x.cid?.id ?? 'sem') === cidade)
    .sort((a, b) => (b.risco.nivel === 'critico' ? 1 : 0) - (a.risco.nivel === 'critico' ? 1 : 0) || +new Date(b.r.created_at) - +new Date(a.r.created_at)), [info, cidade]);
  const criticosTotal = info.filter((x) => x.risco.nivel === 'critico').length;
  const mapaRows = useMemo(() => visiveis.map((x) => x.r), [visiveis]);

  if (loading) return <div className="flex min-h-screen items-center justify-center bg-white text-[#5A6B80]"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Carregando painel…</div>;
  if (error && rows.length === 0 && !updated) return <div className="flex min-h-screen items-center justify-center bg-white p-6 text-center text-lg text-[#0B2545]">{error}</div>;

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#0B2545] lg:h-screen">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D3DBE5] bg-[#F1F4F7] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide"><i className="inline-block h-2 w-2 animate-pulse rounded-full bg-white" />Ao vivo</span>
          <div className="min-w-0">
            <h1 className="m-0 truncate text-lg font-black leading-tight">Painel de chamados{label ? ` · ${label}` : admin ? ' · administrador' : ''}</h1>
            <div className="text-[11.5px] text-[#5A6B80]">{updated ? `Atualizado às ${updated.toLocaleTimeString('pt-BR')}` : ''} · atualiza sozinho a cada 15 s{admin ? '' : ' · somente visualização'}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="rounded-lg bg-white border border-[#D3DBE5] px-3 py-1.5 text-center"><div className="text-xl font-black leading-none tabular-nums">{info.length}</div><div className="text-[10px] font-bold uppercase text-[#5A6B80]">em aberto</div></div>
          <div className={`rounded-lg px-3 py-1.5 text-center ${criticosTotal ? "bg-red-600 text-white" : "border border-[#D3DBE5] bg-white"}`}><div className="text-xl font-black leading-none tabular-nums">{criticosTotal}</div><div className="text-[10px] font-bold uppercase opacity-80">pontos críticos</div></div>
          <button type="button" onClick={load} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#D3DBE5] bg-white border border-[#D3DBE5] px-3 py-2 text-xs font-bold"><RefreshCw className="h-3.5 w-3.5" />Atualizar</button>
        </div>
      </header>

      {error && <div className="bg-amber-500/15 px-4 py-1.5 text-center text-xs font-semibold text-amber-200">{error}</div>}

      <div className="flex flex-wrap gap-2 border-b border-[#D3DBE5] px-4 py-2.5" role="tablist" aria-label="Cidades com chamados">
        <button type="button" role="tab" aria-selected={cidade === 'todas'} onClick={() => setCidade('todas')}
          className={`cursor-pointer rounded-xl px-5 py-3 text-left text-[15px] font-black ${cidade === 'todas' ? 'bg-[#1F6F95] text-white' : 'bg-[#EEF2F6] text-[#0B2545] hover:bg-[#E3EDF8]'}`}>
          Todas as cidades <span className="ml-1.5 rounded-full bg-black/25 px-2 py-0.5 text-[13px] tabular-nums">{info.length}</span>
        </button>
        {grupos.map((g) => (
          <button key={g.id} type="button" role="tab" aria-selected={cidade === g.id} onClick={() => setCidade(g.id)}
            className={`cursor-pointer rounded-xl px-5 py-3 text-left text-[15px] font-black ${cidade === g.id ? 'bg-[#1F6F95] text-white' : 'bg-[#EEF2F6] text-[#0B2545] hover:bg-[#E3EDF8]'}`}>
            {g.nome}
            <span className={`ml-1.5 rounded-full px-2 py-0.5 text-[13px] tabular-nums text-white ${g.crit ? 'bg-red-600' : 'bg-emerald-600'}`}>{g.n}</span>
            {g.crit > 0 && <span className="ml-1 text-[11px] font-extrabold text-red-500">{cidade === g.id ? <span className="text-red-800">{g.crit} crítico{g.crit > 1 ? 's' : ''}</span> : `${g.crit} crítico${g.crit > 1 ? 's' : ''}`}</span>}
          </button>
        ))}
        {grupos.length === 0 && <div className="px-1 py-3 text-sm text-[#5A6B80]">Nenhum chamado em aberto no momento.</div>}
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative h-[46vh] shrink-0 lg:h-auto lg:flex-1 lg:order-2">
          <ChamadosMapa rows={mapaRows} cities={cities} fitKey={cidade} selectedId={selectedId} onSelect={setSelectedId} className="absolute inset-0" />
        </div>
        <aside className="min-h-0 w-full overflow-y-auto border-[#D3DBE5] p-3 lg:order-1 lg:w-[400px] lg:border-r">
          {visiveis.length === 0 && <div className="rounded-xl border border-[#D3DBE5] p-6 text-center text-sm text-[#5A6B80]">Nenhum chamado em aberto{cidade !== 'todas' ? ' nesta cidade' : ''}.</div>}
          <div className="flex flex-col gap-2.5">
            {visiveis.map(({ r, cid, risco }) => {
              const crit = risco.nivel === 'critico';
              const sel = selectedId === r.id;
              return (
                <article key={r.id} onClick={() => setSelectedId(r.id)}
                  className={`cursor-pointer overflow-hidden rounded-xl border bg-white ${sel ? 'border-[#7CC3E6] ring-2 ring-[#7CC3E6]/50' : crit ? 'border-red-700' : 'border-[#D3DBE5]'}`}>
                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-white" style={{ background: crit ? 'linear-gradient(100deg,#E8665A,#D9483B 40%,#9E2D22)' : 'linear-gradient(100deg,#4DB57B,#3FA46A 40%,#2C7A4E)' }}>
                    <span className="text-[12px] font-black uppercase tracking-wide">{crit ? 'Ponto crítico' : 'Com tempo'}</span>
                    <span className="text-[11px] font-bold opacity-95">{cid?.nome ?? ''}</span>
                  </div>
                  <div className="p-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="text-lg font-black leading-tight">{r.name}</div>
                      <span className="shrink-0 rounded bg-[#E3EDF8] text-[#0B2545] px-1.5 py-0.5 text-[10px] font-extrabold uppercase">{STATUS_TXT[r.status] ?? r.status}</span>
                    </div>
                    <div className="mt-1 text-[15px] font-black text-[#B45309]">{ago(r.created_at)} <span className="text-[12px] font-bold text-[#5A6B80]">· {new Date(r.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às')}</span></div>
                    {r.message && <p className="m-0 mt-2 rounded-lg border-l-4 border-orange-500 bg-[#F1F4F7] p-2 text-sm font-semibold leading-snug">{r.message}</p>}
                    {r.address_text && <div className="mt-2 text-sm"><span className="text-[10px] font-extrabold uppercase tracking-wide text-[#5A6B80]">Endereço informado</span><div className="font-bold">{r.address_text}</div></div>}
                    {r.whatsapp && <a href={`tel:+${r.whatsapp}`} onClick={(e) => e.stopPropagation()} className="mt-2 inline-flex items-center gap-1.5 text-[16px] font-extrabold tabular-nums text-[#1F6F95] no-underline"><Phone className="h-4 w-4" />{fmtPhone(r.whatsapp)}</a>}
                    <div className="mt-2 text-[11.5px] leading-snug text-[#5A6B80]">{risco.detalhe}{r.accuracy_m ? ` · GPS ±${Math.round(r.accuracy_m)} m` : ''}{admin && r.user_agent ? ` · ${aparelho(r.user_agent)}` : ''}</div>
                    {admin && <a href={`/?pedido=${r.id}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-[#1F6F95] no-underline">Pedido completo<ExternalLink className="h-3 w-3" /></a>}
                  </div>
                </article>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
};
