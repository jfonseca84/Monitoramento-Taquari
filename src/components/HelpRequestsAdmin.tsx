import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellOff, CheckCircle2, RotateCcw, ExternalLink, Loader2, MapPin, MessageCircle, Phone, RefreshCw, Send } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { City } from '../types';
import { avaliarRisco, Risco } from '../lib/pedidoRisco';
import { useMunicipios } from '../lib/municipios';

// Painel do administrador: pedidos de ajuda recebidos pelo botão "Pedir ajuda" do site.
// Aqui a equipe chama a pessoa pelo WhatsApp, liga, vê o local no mapa, encaminha à Defesa Civil e muda a situação do pedido.

export interface HelpRow {
  id: string; protocol: string; name: string; whatsapp: string; message: string | null;
  latitude: number | null; longitude: number | null; accuracy_m: number | null; address_text: string | null;
  city_slug: string | null; status: Status; notes: string | null; created_at: string; updated_at: string;
  user_agent?: string | null; contacted_at?: string | null; mesmo_telefone?: number; encerrado_at?: string | null;
}
type Status = 'novo' | 'em_contato' | 'encaminhado' | 'resolvido' | 'descartado';

/** Chamado em andamento: aparece na lista, no mapa e no painel. Encerrado vai para o histórico (Atendidos / Encaminhados). */
export const chamadoAtivo = (r: { status: string; encerrado_at?: string | null }): boolean => !r.encerrado_at && (r.status === 'novo' || r.status === 'em_contato' || r.status === 'encaminhado');

const STATUS: Record<Status, { label: string; cls: string }> = {
  novo: { label: 'Novo', cls: 'bg-red-600 text-white' },
  em_contato: { label: 'Em contato', cls: 'bg-amber-500 text-slate-950' },
  encaminhado: { label: 'Encaminhado', cls: 'bg-cyan-600 text-white' },
  resolvido: { label: 'Resolvido', cls: 'bg-emerald-600 text-white' },
  descartado: { label: 'Descartado', cls: 'bg-slate-600 text-white' }
};

const token = async (): Promise<string> => {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  return data.session?.access_token ?? '';
};
const api = async (path: string, init?: { method?: string; body?: unknown }) => {
  const t = await token();
  return fetch(path, {
    method: init?.method ?? 'GET',
    headers: { Authorization: `Bearer ${t}`, ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store'
  });
};

const ago = (iso: string): string => {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `há ${h} h`;
  return new Date(iso).toLocaleDateString('pt-BR');
};
/** Aparelho e navegador, em palavras simples, a partir do user agent gravado no pedido */
export const aparelho = (ua?: string | null): string => {
  if (!ua) return 'não informado';
  const so = /android/i.test(ua) ? 'Android' : /iphone|ipad|ios/i.test(ua) ? 'iPhone' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'outro';
  const nav = /edg\//i.test(ua) ? 'Edge' : /firefox|fxios/i.test(ua) ? 'Firefox' : /samsungbrowser/i.test(ua) ? 'Samsung Internet' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : '';
  return nav ? `${so} · ${nav}` : so;
};
const fmtPhone =(w: string): string => {
  const d = w.replace(/^55/, '');
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : w;
};
const mapUrl = (r: HelpRow): string | null => (r.latitude !== null && r.longitude !== null ? `https://www.google.com/maps?q=${r.latitude},${r.longitude}` : null);

const waLink = (r: HelpRow): string =>
  `https://wa.me/${r.whatsapp}?text=${encodeURIComponent(`Olá, ${r.name.split(' ')[0]}, aqui é da equipe do Nível Taquari. Recebemos o seu pedido de ajuda (protocolo ${r.protocol}). Você está bem? Pode nos contar o que está acontecendo?`)}`;

// Texto pronto para repassar à Defesa Civil (ou a outro canal oficial)
const forwardText = (r: HelpRow): string => {
  const m = mapUrl(r);
  return [
    `PEDIDO DE AJUDA (Nível Taquari, protocolo ${r.protocol})`,
    `Nome: ${r.name}`,
    `WhatsApp: ${fmtPhone(r.whatsapp)} (${r.whatsapp})`,
    r.message ? `Relato: ${r.message}` : null,
    m ? `Localização: ${m}${r.accuracy_m ? ` (precisão de cerca de ${Math.round(r.accuracy_m)} m)` : ''}` : null,
    r.address_text ? `Endereço informado: ${r.address_text}` : null,
    `Recebido em: ${new Date(r.created_at).toLocaleString('pt-BR')}`
  ].filter(Boolean).join('\n');
};

const urlBase64ToUint8Array = (b64: string): Uint8Array => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

export const HelpRequestsAdmin: React.FC<{ cities?: City[]; light?: boolean; side?: (rows: HelpRow[]) => React.ReactNode; below?: React.ReactNode }> = ({ cities = [], light = false, side, below }) => {
  const [rows, setRows] = useState<HelpRow[]>([]);
  const municipios = useMunicipios(rows);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'abertos' | 'todos'>('abertos');
  const mock = useRef(false);
  const [mostrarEnc, setMostrarEnc] = useState(false);
  const [fk, setFk] = useState<'todos' | 'criticos' | 'abertos' | 'atendidos' | 'encaminhados'>('todos');
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const highlight = useRef(new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '').get('ajuda'));

  const load = useCallback(async () => {
    try {
      // Só no servidor de desenvolvimento (npm run dev): sem a API do servidor, mostra pedidos de exemplo para conferir o visual. Nunca vale no site publicado.
      if (import.meta.env.DEV && mock.current) return;
      if (import.meta.env.DEV && !(await api('/api/admin/help').then((r) => r.ok).catch(() => false))) {
        mock.current = true;
        const t = Date.now();
        const ex = (i: number, name: string, lat: number | null, lon: number | null, status: Status, message: string | null): HelpRow => ({ id: `ex${i}`, protocol: `EX${i}`, name, whatsapp: '5551999990000', message, latitude: lat, longitude: lon, accuracy_m: 30, address_text: null, city_slug: 'lajeado', status, notes: null, created_at: new Date(t - i * 3600e3).toISOString(), updated_at: new Date(t).toISOString() });
        setRows([ex(1, 'Maria Souza (exemplo)', -29.4669, -51.9614, 'novo', 'Água entrando na rua'), ex(2, 'João Lima (exemplo)', -28.95, -51.87, 'em_contato', null), ex(3, 'Ana (exemplo)', -29.4, -51.9, 'encaminhado', null), ex(4, 'Pedro (exemplo)', null, null, 'resolvido', null)]);
        setError(null);
        return;
      }
      const res = await api('/api/admin/help');
      if (res.status === 401) { setError('Sessão de administrador não reconhecida. Entre de novo.'); return; }
      if (!res.ok) { setError('Não foi possível carregar os pedidos agora.'); return; }
      const data = await res.json();
      setRows(data.requests || []);
      setError(null);
    } catch {
      setError('Sem conexão com o servidor.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = window.setInterval(load, 20_000);
    return () => window.clearInterval(t);
  }, [load]);

  // Este aparelho já recebe os pedidos de ajuda?
  useEffect(() => {
    (async () => {
      try {
        if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = await reg?.pushManager.getSubscription();
        setPushOn(!!sub && localStorage.getItem('nrt_admin_help_push') === '1');
      } catch { /* ignora */ }
    })();
  }, []);

  const enablePush = async () => {
    setPushBusy(true);
    setPushMsg(null);
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { setPushMsg('Este navegador não recebe avisos. Use o aplicativo instalado.'); return; }
      const perm = Notification.permission === 'granted' ? 'granted' : await Promise.race([Notification.requestPermission(), new Promise<string>((r) => setTimeout(() => r('timeout'), 45_000))]);
      if (perm === 'timeout') { setPushMsg('O navegador não mostrou o pedido de permissão. Clique no ícone de sino ou cadeado na barra da janela e permita as notificações.'); return; }
      if (perm !== 'granted') { setPushMsg('Permissão negada. Libere as notificações deste site nas configurações do celular.'); return; }
      const keyRes = await fetch('/api/push/key', { cache: 'no-store' });
      if (!keyRes.ok) { setPushMsg('Os avisos ainda não estão ativados no servidor.'); return; }
      const { publicKey } = await keyRes.json();
      await navigator.serviceWorker.register('/sw.js').catch(() => undefined);
      const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 12_000))]);
      if (!reg) { setPushMsg('O serviço de avisos ainda não iniciou. Feche e abra o aplicativo de novo.'); return; }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        try {
          sub = await Promise.race([
            reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource }),
            new Promise<null>((r) => setTimeout(() => r(null), 25_000))
          ]);
        } catch { sub = null; }
        if (!sub) { setPushMsg('Este navegador não conseguiu se conectar ao serviço de notificações. Tente no Chrome comum.'); return; }
      }
      const res = await api('/api/admin/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON(), userAgent: navigator.userAgent } });
      if (!res.ok) { setPushMsg('Não foi possível ativar agora.'); return; }
      localStorage.setItem('nrt_admin_help_push', '1');
      setPushOn(true);
    } catch {
      setPushMsg('Não foi possível ativar agora.');
    } finally {
      setPushBusy(false);
    }
  };

  const disablePush = async () => {
    setPushBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) await api('/api/admin/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
      localStorage.removeItem('nrt_admin_help_push');
      setPushOn(false);
    } catch { /* ignora */ }
    setPushBusy(false);
  };

  const update = async (r: HelpRow, patch: { status?: Status; notes?: string; encerrar?: boolean; reabrir?: boolean }) => {
    // Encerrar: sai da lista e vai para o histórico (continua "encaminhado" se já foi; senão fica "resolvido"). Reabrir desfaz.
    const local: Partial<HelpRow> = { ...(patch as Partial<HelpRow>) };
    if (patch.encerrar) { local.encerrado_at = new Date().toISOString(); if (r.status !== 'encaminhado') local.status = 'resolvido'; }
    if (patch.reabrir) { local.encerrado_at = null; if (r.status === 'resolvido' || r.status === 'descartado') local.status = 'em_contato'; }
    const { encerrar: _e, reabrir: _r, ...resto } = local as Record<string, unknown>;
    setRows((cur) => cur.map((x) => (x.id === r.id ? { ...x, ...(resto as Partial<HelpRow>) } : x)));
    if (import.meta.env.DEV && mock.current) return; // dados de exemplo: só mexe na tela
    try { await api('/api/admin/help/update', { method: 'POST', body: { id: r.id, ...patch } }); } catch { /* o próximo carregamento corrige */ }
    load();
  };
  const encerrar = (r: HelpRow) => {
    if (window.confirm(`Encerrar o chamado de ${r.name}?\n\nEle sai da lista e do mapa e fica guardado no histórico (${r.status === 'encaminhado' ? 'Encaminhados' : 'Atendidos'}). Você pode reabrir depois.`)) update(r, { encerrar: true });
  };

  const forward = async (r: HelpRow) => {
    const text = forwardText(r);
    try {
      if (navigator.share) await navigator.share({ title: `Pedido de ajuda ${r.protocol}`, text });
      else { await navigator.clipboard.writeText(text); setCopied(r.id); window.setTimeout(() => setCopied(null), 2500); }
    } catch { /* a pessoa cancelou o compartilhamento */ }
    if (r.status === 'novo' || r.status === 'em_contato') update(r, { status: 'encaminhado' });
  };

  const shown = filter === 'abertos' ? rows.filter(chamadoAtivo) : rows;
  const novos = rows.filter((r) => r.status === 'novo').length;
  const btn = 'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold no-underline';

  if (light) {
    const abertos = rows.filter((r) => r.status === 'novo').length;
    const atendidos = rows.filter((r) => r.status === 'em_contato' || r.status === 'resolvido').length;
    const encaminhados = rows.filter((r) => r.status === 'encaminhado').length;
    const riscos = new Map<string, Risco>(rows.map((r) => [r.id, avaliarRisco(cities, r.latitude, r.longitude, r.city_slug)] as [string, Risco]));
    const emAberto = chamadoAtivo;
    const criticos = rows.filter((r) => emAberto(r) && riscos.get(r.id)?.nivel === 'critico').length;
    const grad = (c: string, dark = false) => `linear-gradient(100deg, color-mix(in srgb, ${c} 96%, #fff) 0%, ${c} 38%, color-mix(in srgb, ${c} ${dark ? 85 : 70}%, #000) 100%)`;
    const kpis: { key: typeof fk; label: string; value: number; sub: string; c: string; ink: string }[] = [
      { key: 'todos', label: 'Chamadas recebidas', value: rows.length, sub: 'todos os pedidos recebidos', c: '#4C2FB8', ink: '#fff' },
      { key: 'criticos', label: 'Em ponto crítico', value: criticos, sub: 'em aberto, rio perto da cota', c: criticos > 0 ? '#D9483B' : '#3FA46A', ink: '#fff' },
      { key: 'abertos', label: 'Abertos', value: abertos, sub: 'aguardando contato', c: abertos > 0 ? '#E0873A' : '#3FA46A', ink: '#fff' },
      { key: 'atendidos', label: 'Atendidos', value: atendidos, sub: 'em contato ou resolvidos', c: '#3FA46A', ink: '#fff' },
      { key: 'encaminhados', label: 'Encaminhados', value: encaminhados, sub: 'à Defesa Civil', c: '#1F6F95', ink: '#fff' }
    ];
    const lb = 'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold no-underline';
    const doFiltro = (r: HelpRow): boolean =>
      fk === 'todos' ? (mostrarEnc || chamadoAtivo(r))
        : fk === 'criticos' ? emAberto(r) && riscos.get(r.id)?.nivel === 'critico'
        : fk === 'abertos' ? r.status === 'novo'
        : fk === 'atendidos' ? r.status === 'em_contato' || r.status === 'resolvido'
        : r.status === 'encaminhado';
    const ativo = kpis.find((k) => k.key === fk)!;
    const ordenados = rows.filter(doFiltro).sort((a, b) => {
      const ca = emAberto(a) && riscos.get(a.id)?.nivel === 'critico' ? 0 : 1;
      const cb = emAberto(b) && riscos.get(b.id)?.nivel === 'critico' ? 0 : 1;
      return ca - cb;
    });
    return (
      <div className="w-full text-[var(--hm-text)]">
        <div className="mb-4 grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-5">
          {kpis.map((k) => (
            <button key={k.key} type="button" onClick={() => setFk(k.key)} aria-pressed={fk === k.key} title={`Ver: ${k.label}`}
              className={`${k.key === 'todos' ? 'nrt-shimmer ' : ''}cursor-pointer rounded-[14px] px-4 py-3 text-center shadow-sm transition-transform hover:-translate-y-0.5 ${fk === k.key ? 'ring-[3px] ring-[#7CC3E6] ring-offset-2 ring-offset-[var(--hm-a)]' : ''}`}
              style={{ background: k.key === 'todos' ? undefined : grad(k.c), color: k.ink, textShadow: k.ink === '#fff' ? '0 1px 2px rgba(0,0,0,.28)' : 'none' }}>
              <div className="text-[11px] font-extrabold uppercase tracking-[0.08em] opacity-90">{k.label}</div>
              <div className="text-[40px] font-black leading-none tabular-nums">{k.value}</div>
              <div className="mt-1 text-[11px] font-semibold opacity-85">{k.sub}</div>
            </button>
          ))}
        </div>

        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[13px] font-semibold text-[var(--hm-muted)]">Mostrando: <b className="text-[var(--hm-text)]">{ativo.label}</b> ({ordenados.length}) · atualiza sozinho a cada 20 s</div>
          <div className="flex flex-wrap items-center gap-2">
            {fk === 'todos' && rows.some((r) => !chamadoAtivo(r)) && <button type="button" onClick={() => setMostrarEnc((v) => !v)} className={`${lb} !py-1 border border-[var(--hm-line)] bg-[var(--hm-b)] text-[var(--hm-text)]`}>{mostrarEnc ? 'Ocultar encerrados' : `Mostrar encerrados (${rows.filter((r) => !chamadoAtivo(r)).length})`}</button>}
            {fk !== 'todos' && <button type="button" onClick={() => setFk('todos')} className={`${lb} border border-[var(--hm-line)] bg-[var(--hm-b)] text-[var(--hm-text)]`}>Limpar filtro</button>}
            <button type="button" onClick={load} className={`${lb} border border-[var(--hm-line)] bg-[var(--hm-b)] text-[var(--hm-text)]`}><RefreshCw className="h-3.5 w-3.5" />Atualizar</button>
          </div>
        </div>

        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--hm-line)] bg-[var(--hm-b)] px-3 py-2">
          <div className="min-w-0 text-xs text-[var(--hm-muted)]">
            <b className="text-[var(--hm-text)]">Receber pedidos neste aparelho.</b> {pushOn ? 'Ativado: você será avisado na hora, com som e vibração fortes.' : 'Ative para ser avisado na hora, mesmo com a tela bloqueada.'}
            {pushMsg && <span className="ml-1 font-semibold text-[#B45309]">{pushMsg}</span>}
          </div>
          <button type="button" onClick={pushOn ? disablePush : enablePush} disabled={pushBusy} className={`${lb} ${pushOn ? 'border border-[var(--hm-line)] bg-[var(--hm-b)] text-[var(--hm-text)]' : 'bg-[#1F6F95] text-white'} disabled:opacity-60`}>
            {pushBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : pushOn ? <BellOff className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
            {pushOn ? 'Desativar' : 'Ativar avisos'}
          </button>
        </div>

        {error && <div className="mb-3 rounded-lg border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-800">{error}</div>}
        {loading && <div className="flex items-center gap-2 p-6 text-sm text-[var(--hm-muted)]"><Loader2 className="h-4 w-4 animate-spin" />Carregando pedidos…</div>}
        {!loading && !error && ordenados.length === 0 && <div className="rounded-[14px] border border-[var(--hm-line)] bg-[var(--hm-b)] p-8 text-center text-sm text-[var(--hm-muted)]">Nenhum pedido em “{ativo.label}”.</div>}

        <div className="flex flex-col gap-2.5">
          {ordenados.map((r) => {
            const m = mapUrl(r);
            const risco = riscos.get(r.id)!;
            const fechado = !emAberto(r);
            const cor = fechado ? '#7A8794' : risco.nivel === 'critico' ? '#D9483B' : risco.nivel === 'seguro' ? '#3FA46A' : '#7A8794';
            const hl = highlight.current && r.protocol === highlight.current;
            const tiles: [string, string, string][] = [
              ['Pedido feito', new Date(r.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às'), ago(r.created_at)],
              ['Aparelho', aparelho(r.user_agent), r.contacted_at ? `1º contato ${ago(r.contacted_at)}` : 'ainda sem contato'],
              ['Localização', m ? (municipios.get(r.id) ?? 'GPS enviado') : 'Sem GPS', m && r.accuracy_m ? `GPS com precisão de ~${Math.round(r.accuracy_m)} m` : ''],
              ['Endereço informado', r.address_text || '—', '']
            ];
            return (
              <article key={r.id} className={`overflow-hidden rounded-[14px] border bg-[var(--hm-b)] shadow-sm md:grid md:grid-cols-[172px_1fr] ${hl ? 'border-[#D9483B] ring-2 ring-[#D9483B]/40' : 'border-[var(--hm-line)]'}`}>
                <div className="flex flex-col justify-center px-3.5 py-3" style={{ background: grad(cor, true), color: '#fff', textShadow: '0 1px 2px rgba(0,0,0,.3)' }}>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] opacity-90">{r.encerrado_at ? `Encerrado ${ago(r.encerrado_at)}` : fechado ? `Pedido ${STATUS[r.status].label.toLowerCase()}` : 'Situação no local'}</div>
                  <div className="text-[19px] font-black leading-tight">{r.encerrado_at ? 'ENCERRADO' : fechado ? '—' : risco.titulo}</div>
                  <div className="mt-1 text-[11.5px] font-semibold leading-snug opacity-95">{risco.detalhe}</div>
                </div>
                <div className="min-w-0 px-3.5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`rounded px-2 py-0.5 text-[11px] font-extrabold uppercase ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                      <span className="text-xs font-bold tracking-wider text-[var(--hm-muted)]">#{r.protocol}</span>
                      {(r.mesmo_telefone ?? 1) > 1 && <span className="rounded bg-[#FDE8C8] px-1.5 py-0.5 text-[10.5px] font-extrabold text-[#8A4B0B]">{r.mesmo_telefone} pedidos deste telefone</span>}
                    </div>
                    <span className="text-xs text-[var(--hm-muted)]">{ago(r.created_at)} · {new Date(r.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
                    <span className="text-[19px] font-black leading-tight">{r.name}</span>
                    <a href={`tel:+${r.whatsapp}`} className="text-[16px] font-extrabold tabular-nums text-[#1F6F95] no-underline">{fmtPhone(r.whatsapp)}</a>
                  </div>
                  {r.message && <p className="m-0 mt-1.5 line-clamp-2 rounded-lg border-l-4 border-[#E0873A] bg-[var(--hm-a)] px-2.5 py-1.5 text-[14px] font-semibold leading-snug">{r.message}</p>}
                  <div className="mt-2 grid grid-cols-2 gap-2 lg:grid-cols-4">
                    {tiles.map(([t, v, s]) => (
                      <div key={t} className="min-w-0 rounded-lg border border-[var(--hm-line)] bg-[var(--hm-a)] px-2.5 py-1.5" title={s ? `${v} · ${s}` : v}>
                        <div className="text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-[var(--hm-muted)]">{t}</div>
                        <div className="truncate text-[13.5px] font-black leading-tight">{v}</div>
                        {s && <div className="truncate text-[10.5px] font-semibold leading-tight text-[var(--hm-muted)]">{s}</div>}
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <a href={waLink(r)} target="_blank" rel="noreferrer" onClick={() => r.status === 'novo' && update(r, { status: 'em_contato' })} className={`${lb} !py-1.5 bg-[#2C7A4E] text-white`}><MessageCircle className="h-3.5 w-3.5" />Chamar no WhatsApp</a>
                    <a href={`tel:+${r.whatsapp}`} className={`${lb} !py-1.5 border border-[var(--hm-line)] bg-[var(--hm-b)] text-[var(--hm-text)]`}><Phone className="h-3.5 w-3.5" />Ligar</a>
                    {m && <a href={`/?painel=1&pedido=${r.id}${municipios.get(r.id) ? `&cidade=${encodeURIComponent(municipios.get(r.id) as string)}` : ''}`} target="_blank" rel="noreferrer" className={`${lb} !py-1.5 border border-[var(--hm-line)] bg-[var(--hm-b)] text-[var(--hm-text)]`}><MapPin className="h-3.5 w-3.5" />Ver no mapa<ExternalLink className="h-3 w-3 opacity-70" /></a>}
                    <button type="button" onClick={() => forward(r)} className={`${lb} !py-1.5 bg-[#1F6F95] text-white`}><Send className="h-3.5 w-3.5" />{copied === r.id ? 'Copiado!' : 'Encaminhar à Defesa Civil'}</button>
                    {chamadoAtivo(r)
                      ? <button type="button" onClick={() => encerrar(r)} className={`${lb} !py-1.5 border-2 border-[#2C7A4E] bg-[var(--hm-b)] text-[#2C7A4E]`}><CheckCircle2 className="h-3.5 w-3.5" />Encerrar chamado</button>
                      : r.encerrado_at && <button type="button" onClick={() => update(r, { reabrir: true })} className={`${lb} !py-1.5 border border-[var(--hm-line)] bg-[var(--hm-b)] text-[var(--hm-text)]`}><RotateCcw className="h-3.5 w-3.5" />Reabrir</button>}
                    <select value={r.status} onChange={(e) => update(r, { status: e.target.value as Status })} className="cursor-pointer rounded-lg border border-[var(--hm-line)] bg-[var(--hm-b)] px-2.5 py-1.5 text-xs font-semibold text-[var(--hm-text)]">
                      {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
                    </select>
                    <input
                      defaultValue={r.notes ?? ''}
                      onBlur={(e) => { if ((e.target.value || '') !== (r.notes || '')) update(r, { notes: e.target.value }); }}
                      placeholder="Anotações da equipe"
                      maxLength={1000}
                      className="min-w-[140px] flex-1 rounded-lg border border-[var(--hm-line)] bg-[var(--hm-b)] px-3 py-1.5 text-xs text-[var(--hm-text)] placeholder:text-[var(--hm-muted)]"
                    />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        {below && <div className="hidden xl:block">{below}</div>}
        </div>
        <aside className="flex min-w-0 flex-col gap-3 xl:sticky xl:top-3">{side?.(rows)}</aside>
        </div>
        {below && <div className="xl:hidden">{below}</div>}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl p-1 text-slate-100">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="m-0 text-lg font-extrabold">Pedidos de ajuda</h2>
          <p className="m-0 mt-0.5 text-xs text-slate-400">{novos > 0 ? `${novos} novo${novos > 1 ? 's' : ''} aguardando contato` : 'Nenhum pedido novo'} · atualiza sozinho a cada 20 s</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setFilter(filter === 'abertos' ? 'todos' : 'abertos')} className={`${btn} border border-slate-700 bg-slate-800 text-slate-200`}>
            {filter === 'abertos' ? 'Mostrar todos' : 'Mostrar só abertos'}
          </button>
          <button type="button" onClick={load} className={`${btn} border border-slate-700 bg-slate-800 text-slate-200`}><RefreshCw className="h-3.5 w-3.5" />Atualizar</button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-900/60 bg-[#0B132B] p-3">
        <div className="min-w-0 text-xs text-slate-300">
          <b className="text-slate-100">Receber pedidos neste aparelho.</b> {pushOn ? 'Ativado: você será avisado na hora, com som e vibração fortes.' : 'Ative para ser avisado na hora, mesmo com a tela bloqueada. Use no aplicativo instalado.'}
          {pushMsg && <div className="mt-1 text-amber-300">{pushMsg}</div>}
        </div>
        <button type="button" onClick={pushOn ? disablePush : enablePush} disabled={pushBusy} className={`${btn} ${pushOn ? 'border border-slate-600 bg-slate-800 text-slate-200' : 'bg-cyan-500 text-slate-950'} disabled:opacity-60`}>
          {pushBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : pushOn ? <BellOff className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
          {pushOn ? 'Desativar' : 'Ativar avisos'}
        </button>
      </div>

      {error && <div className="mb-3 rounded-lg border border-red-800 bg-red-950/60 p-3 text-xs text-red-200">{error}</div>}
      {loading && <div className="flex items-center gap-2 p-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />Carregando pedidos…</div>}
      {!loading && !error && shown.length === 0 && <div className="rounded-xl border border-slate-800 bg-[#0B132B] p-8 text-center text-sm text-slate-400">Nenhum pedido {filter === 'abertos' ? 'em aberto' : 'ainda'}.</div>}

      <div className="flex flex-col gap-3">
        {shown.map((r) => {
          const m = mapUrl(r);
          const hl = highlight.current && r.protocol === highlight.current;
          return (
            <article key={r.id} className={`rounded-xl border p-4 ${hl ? 'border-red-500 bg-[#1A1020]' : r.status === 'novo' ? 'border-red-800/70 bg-[#150F1C]' : 'border-slate-800 bg-[#0B132B]'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className={`rounded px-2 py-0.5 text-[11px] font-extrabold uppercase ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                  <span className="text-xs font-bold tracking-wider text-slate-300">#{r.protocol}</span>
                </div>
                <span className="text-xs text-slate-400">{ago(r.created_at)} · {new Date(r.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
              </div>
              <div className="mt-2 text-base font-extrabold">{r.name}</div>
              <div className="text-sm text-slate-300">{fmtPhone(r.whatsapp)}{(municipios.get(r.id) || r.city_slug) ? ` · ${municipios.get(r.id) || r.city_slug}` : ""}</div>
              {r.message && <p className="m-0 mt-2 rounded-lg bg-slate-900/70 p-2.5 text-sm leading-relaxed text-slate-200">{r.message}</p>}
              <div className="mt-2 text-xs text-slate-400">
                {m ? <>Localização por GPS{r.accuracy_m ? ` (precisão de cerca de ${Math.round(r.accuracy_m)} m)` : ''}</> : 'Sem GPS'}
                {r.address_text ? <> · Endereço informado: <span className="text-slate-200">{r.address_text}</span></> : null}
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <a href={waLink(r)} target="_blank" rel="noreferrer" onClick={() => r.status === 'novo' && update(r, { status: 'em_contato' })} className={`${btn} bg-emerald-600 text-white`}><MessageCircle className="h-3.5 w-3.5" />Chamar no WhatsApp</a>
                <a href={`tel:+${r.whatsapp}`} className={`${btn} border border-slate-600 bg-slate-800 text-slate-100`}><Phone className="h-3.5 w-3.5" />Ligar</a>
                {m && <a href={`/?pedido=${r.id}`} target="_blank" rel="noreferrer" className={`${btn} border border-slate-600 bg-slate-800 text-slate-100`}><MapPin className="h-3.5 w-3.5" />Ver no mapa<ExternalLink className="h-3 w-3 opacity-70" /></a>}
                <button type="button" onClick={() => forward(r)} className={`${btn} bg-cyan-600 text-white`}><Send className="h-3.5 w-3.5" />{copied === r.id ? 'Copiado! Cole no WhatsApp ou e-mail' : 'Encaminhar à Defesa Civil'}</button>
              </div>

              <div className="mt-3 grid gap-2 sm:grid-cols-[180px_1fr]">
                <select value={r.status} onChange={(e) => update(r, { status: e.target.value as Status })} className="cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs font-semibold text-slate-100">
                  {(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
                </select>
                <input
                  defaultValue={r.notes ?? ''}
                  onBlur={(e) => { if ((e.target.value || '') !== (r.notes || '')) update(r, { notes: e.target.value }); }}
                  placeholder="Anotações da equipe (salvas ao sair do campo)"
                  maxLength={1000}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
                />
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
