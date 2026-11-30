import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellOff, ExternalLink, Loader2, MapPin, MessageCircle, Phone, RefreshCw, Send } from 'lucide-react';
import { supabase } from '../lib/supabase';

// Painel do administrador: pedidos de ajuda recebidos pelo botão "Pedir ajuda" do site.
// Aqui a equipe chama a pessoa pelo WhatsApp, liga, vê o local no mapa, encaminha à Defesa Civil e muda a situação do pedido.

interface HelpRow {
  id: string; protocol: string; name: string; whatsapp: string; message: string | null;
  latitude: number | null; longitude: number | null; accuracy_m: number | null; address_text: string | null;
  city_slug: string | null; status: Status; notes: string | null; created_at: string; updated_at: string;
}
type Status = 'novo' | 'em_contato' | 'encaminhado' | 'resolvido' | 'descartado';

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
const fmtPhone = (w: string): string => {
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

export const HelpRequestsAdmin: React.FC = () => {
  const [rows, setRows] = useState<HelpRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'abertos' | 'todos'>('abertos');
  const [pushOn, setPushOn] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const highlight = useRef(new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '').get('ajuda'));

  const load = useCallback(async () => {
    try {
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

  const update = async (r: HelpRow, patch: { status?: Status; notes?: string }) => {
    setRows((cur) => cur.map((x) => (x.id === r.id ? { ...x, ...patch } : x)));
    try { await api('/api/admin/help/update', { method: 'POST', body: { id: r.id, ...patch } }); } catch { /* o próximo carregamento corrige */ }
    load();
  };

  const forward = async (r: HelpRow) => {
    const text = forwardText(r);
    try {
      if (navigator.share) await navigator.share({ title: `Pedido de ajuda ${r.protocol}`, text });
      else { await navigator.clipboard.writeText(text); setCopied(r.id); window.setTimeout(() => setCopied(null), 2500); }
    } catch { /* a pessoa cancelou o compartilhamento */ }
    if (r.status === 'novo' || r.status === 'em_contato') update(r, { status: 'encaminhado' });
  };

  const shown = filter === 'abertos' ? rows.filter((r) => r.status === 'novo' || r.status === 'em_contato' || r.status === 'encaminhado') : rows;
  const novos = rows.filter((r) => r.status === 'novo').length;
  const btn = 'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold no-underline';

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
              <div className="text-sm text-slate-300">{fmtPhone(r.whatsapp)}{r.city_slug ? ` · ${r.city_slug}` : ''}</div>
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
