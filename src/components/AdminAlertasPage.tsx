import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BellRing, Copy, Eye, LifeBuoy, Link2, Loader2, MapPinned, RefreshCw, Ruler, Smartphone, Waves } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { HelpRequestsAdmin, HelpRow, chamadoAtivo } from './HelpRequestsAdmin';
import { SECTION_PAD, STATUS_COLORS, STATUS_LABELS } from './homeTheme';
import { City, LevelStatus } from '../types';
import { avaliarRisco, estacaoMaisProxima } from '../lib/pedidoRisco';
import { ChamadosMapa } from './ChamadosMapa';

// Aba "Alertas" do menu de cima: só aparece para o administrador logado. Central de chamados: pedidos de ajuda (lista), números dos chamados
// por período, aplicativo instalado por sistema, avisos no celular e o nível dos rios agora.

interface Stats {
  app: { total: number; active7: number; active30: number; android: number; ios: number; desktop: number; installedEvent: number };
  push: { active: number; rio: number; chuva: number; adminDevices: number };
  help: { total: number; novo: number; emContato: number; encaminhado: number; resolvido: number; last24h: number };
}

const Panel: React.FC<{ title: string; icon: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }> = ({ title, icon, right, children }) => (
  <section className="rounded-[14px] border border-[var(--hm-line)] bg-[var(--hm-b)] p-4 text-[var(--hm-text)] shadow-sm">
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="m-0 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#1F6F95]">{icon}{title}</h3>
      {right}
    </div>
    {children}
  </section>
);
// Número dentro de um cardzinho com faixa de cor em cima
const Tile: React.FC<{ label: string; value: number | string; c: string }> = ({ label, value, c }) => (
  <div className="rounded-xl border border-[var(--hm-line)] bg-[var(--hm-a)] px-3 pb-2.5 pt-2" style={{ borderTop: `4px solid ${c}` }}>
    <div className="text-[30px] font-black leading-none tabular-nums text-[var(--hm-text)]">{value}</div>
    <div className="mt-1.5 text-[11.5px] font-semibold leading-tight text-[var(--hm-muted)]">{label}</div>
  </div>
);
const Num: React.FC<{ label: string; value: number | string; hot?: boolean; big?: boolean }> = ({ label, value, hot, big }) => (
  <div>
    <div className={`${big ? 'text-[48px]' : 'text-[26px]'} font-black leading-none tabular-nums ${hot ? 'text-[#D9483B]' : 'text-[var(--hm-text)]'}`}>{value}</div>
    <div className="mt-1 text-[11.5px] font-semibold leading-tight text-[var(--hm-muted)]">{label}</div>
  </div>
);

const DAY = 86400000;
const ratio = (c: City): number => (Number.isFinite(c.current_level) && Number.isFinite(c.flood_level) && (c.flood_level as number) > 0 ? (c.current_level as number) / (c.flood_level as number) : -1);
const m2 = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(2).replace('.', ',')} m`);

const ChamadosPanel: React.FC<{ rows: HelpRow[] }> = ({ rows }) => {
  const now = Date.now();
  const since = (ms: number) => rows.filter((r) => now - new Date(r.created_at).getTime() <= ms).length;
  const d = new Date();
  const doMes = rows.filter((r) => { const t = new Date(r.created_at); return t.getMonth() === d.getMonth() && t.getFullYear() === d.getFullYear(); });
  const atendMes = doMes.filter((r) => r.status === 'em_contato' || r.status === 'resolvido' || r.status === 'encaminhado').length;
  const taxa = doMes.length ? Math.round((atendMes / doMes.length) * 100) : 0;
  const days = useMemo(() => {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    return Array.from({ length: 14 }, (_, i) => {
      const t0 = start.getTime() - (13 - i) * DAY;
      return { t0, n: rows.filter((r) => { const t = new Date(r.created_at).getTime(); return t >= t0 && t < t0 + DAY; }).length };
    });
  }, [rows]);
  const max = Math.max(2, ...days.map((x) => x.n));
  const W = 360, H = 76, PX = 8, PT = 12, PB = 6;
  const X = (i: number) => PX + (i / 13) * (W - PX * 2);
  const Y = (n: number) => PT + (1 - n / max) * (H - PT - PB);
  const line = days.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(x.n).toFixed(1)}`).join(' ');
  const area = `${line} L${X(13).toFixed(1)} ${H - PB} L${X(0).toFixed(1)} ${H - PB} Z`;
  const pico = days.reduce((a, b) => (b.n > a.n ? b : a), days[0]);
  const fmt = (t: number) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  const tiles: { l: string; v: number; c: string }[] = [
    { l: 'Últimas 24 h', v: since(DAY), c: '#FFD36B' },
    { l: '7 dias', v: since(7 * DAY), c: '#FFFFFF' },
    { l: '30 dias', v: since(30 * DAY), c: '#C9F1FF' },
    { l: 'Neste mês', v: doMes.length, c: '#B8F5D0' }
  ];
  return (
    <section className="overflow-hidden rounded-[14px] text-white shadow-sm" style={{ background: 'linear-gradient(150deg,#0A5F7A 0%,#1383A8 50%,#1FA39A 100%)' }}>
      <div className="flex items-center justify-between gap-2 px-4 pt-4">
        <h3 className="m-0 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.08em] text-white"><LifeBuoy className="h-4 w-4" />Chamados por período</h3>
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] font-bold">pico: {pico.n ? `${pico.n} em ${fmt(pico.t0)}` : '—'}</span>
      </div>
      <div className="grid grid-cols-4 gap-2 px-4 pt-3">
        {tiles.map((t) => (
          <div key={t.l} className="rounded-lg bg-white/[.07] px-2.5 py-2" style={{ borderTop: `3px solid ${t.c}` }}>
            <div className="text-[28px] font-black leading-none tabular-nums" style={{ color: t.c }}>{t.v}</div>
            <div className="mt-1 text-[10px] font-bold uppercase leading-tight tracking-wide text-white/70">{t.l}</div>
          </div>
        ))}
      </div>
      <div className="px-3 pt-3">
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Chamados por dia nos últimos 14 dias">
          <defs>
            <linearGradient id="nrt-ch-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFFFFF" stopOpacity=".5" /><stop offset="1" stopColor="#FFFFFF" stopOpacity="0" /></linearGradient>
          </defs>
          {[0, 0.5, 1].map((g) => <line key={g} x1={PX} x2={W - PX} y1={PT + g * (H - PT - PB)} y2={PT + g * (H - PT - PB)} stroke="#fff" strokeOpacity=".12" strokeDasharray="3 4" />)}
          <text x={PX} y={PT - 3} fontSize="8.5" fill="#fff" fillOpacity=".55">{max}</text>
          <path d={area} fill="url(#nrt-ch-area)" />
          <path d={line} fill="none" stroke="#FFFFFF" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
          {days.map((x, i) => (
            <circle key={x.t0} cx={X(i)} cy={Y(x.n)} r={i === 13 ? 4 : 2.2} fill={i === 13 ? '#FFD36B' : '#fff'} stroke={i === 13 ? '#fff' : 'none'} strokeWidth="2"><title>{`${fmt(x.t0)}: ${x.n} chamado${x.n === 1 ? '' : 's'}`}</title></circle>
          ))}
        </svg>
        <div className="flex justify-between px-2 pb-1 text-[10px] font-semibold text-white/60"><span>{fmt(days[0].t0)}</span><span>{fmt(days[7].t0)}</span><span>hoje</span></div>
      </div>
      <div className="border-t border-white/10 px-4 py-3">
        <div className="mb-1 flex items-center justify-between text-[11.5px] font-bold"><span className="text-white/75">Atendimento neste mês</span><span className="tabular-nums">{atendMes} de {doMes.length} · {taxa}%</span></div>
        <div className="h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full" style={{ width: `${taxa}%`, background: 'linear-gradient(90deg,#FFD36B,#FFF1B8)' }} /></div>
      </div>
    </section>
  );
};

const AppPanel: React.FC<{ s: Stats['app'] }> = ({ s }) => {
  const total = Math.max(1, s.android + s.ios + s.desktop);
  const os = [
    { k: 'Android', n: s.android, c: '#3FA46A' },
    { k: 'iPhone', n: s.ios, c: '#1F6F95' },
    { k: 'Computador', n: s.desktop, c: '#7A8794' }
  ];
  return (
    <Panel title="Aplicativos instalados" icon={<Smartphone className="h-4 w-4" />}>
      <div className="grid grid-cols-3 gap-2.5">
        <Tile c="#1F6F95" label="aparelhos com o app" value={s.total} />
        <Tile c="#3FA46A" label="abriram em 7 dias" value={s.active7} />
        <Tile c="#E0873A" label="abriram em 30 dias" value={s.active30} />
      </div>
      <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-[var(--hm-line)]" role="img" aria-label="Aparelhos por sistema operacional">
        {os.map((o) => o.n > 0 && <div key={o.k} style={{ width: `${(o.n / total) * 100}%`, background: o.c }} title={`${o.k}: ${o.n}`} />)}
      </div>
      <ul className="m-0 mt-2.5 flex list-none flex-col gap-1 p-0">
        {os.map((o) => (
          <li key={o.k} className="flex items-center justify-between text-[13px]">
            <span className="flex items-center gap-2 font-semibold"><i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: o.c }} />{o.k}</span>
            <span className="tabular-nums text-[var(--hm-muted)]"><b className="text-[var(--hm-text)]">{o.n}</b> · {Math.round((o.n / total) * 100)}%</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 text-[11px] text-[var(--hm-muted)]">{s.installedEvent} instalações registradas pelo navegador</div>
    </Panel>
  );
};

const MapaPanel: React.FC<{ rows: HelpRow[]; cities: City[] }> = ({ rows, cities }) => {
  const abertos = rows.filter((r) => r.latitude !== null && chamadoAtivo(r)).length;
  const abrir = useCallback((id: string) => { window.open(`/?pedido=${id}`, '_blank', 'noopener'); }, []);
  return (
    <Panel title="Mapa dos chamados" icon={<MapPinned className="h-4 w-4" />} right={<span className="text-[10.5px] font-semibold text-[var(--hm-muted)]">{abertos} em aberto · clique na onda para abrir</span>}>
      <ChamadosMapa rows={rows} cities={cities} onSelect={abrir} className="h-[clamp(200px,calc(100vh-650px),300px)] w-full overflow-hidden rounded-[10px]" />
    </Panel>
  );
};

interface Link { id: string; tem_senha?: boolean; label: string; show_phone: boolean; show_message: boolean; created_at: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null }

// Links de visualização do painel de chamados (Bombeiros, prefeitura...): quem tem o link só vê os chamados em aberto, sem mudar nada.
const AcessosPanel: React.FC = () => {
  const [links, setLinks] = useState<Link[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [novo, setNovo] = useState<{ label: string; url: string; senha: string } | null>(null);
  const [label, setLabel] = useState('');
  const [phone, setPhone] = useState(false);
  const [days, setDays] = useState('0');
  const [busy, setBusy] = useState(false);
  const [copiado, setCopiado] = useState<string | null>(null);

  const api = useCallback(async (path: string, body?: unknown) => {
    const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
    return fetch(path, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  }, []);
  const load = useCallback(async () => {
    try {
      const r = await api('/api/admin/painel/links');
      if (!r.ok) { setMsg(import.meta.env.DEV ? 'Indisponível no servidor local (precisa do servidor do site).' : 'Não foi possível carregar os links agora.'); return; }
      setLinks((await r.json()).links || []);
      setMsg(null);
    } catch { setMsg('Sem conexão com o servidor.'); }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const criar = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api('/api/admin/painel/links', { label, showPhone: phone, days: Number(days) });
      const j = await r.json();
      if (!r.ok) { setMsg(j.error || 'Não foi possível criar o link.'); return; }
      setNovo({ label, url: `${window.location.origin}/#painel=${j.token}`, senha: j.senha });
      setLabel(''); setCopiado(null);
      load();
    } catch { setMsg('Sem conexão com o servidor.'); } finally { setBusy(false); }
  };
  const revogar = async (l: Link) => {
    if (!window.confirm(`Desativar o link de "${l.label}"? Quem usa deixa de ver o painel na hora.`)) return;
    await api('/api/admin/painel/links/revoke', { id: l.id });
    load();
  };
  const fdt = (s: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const estado = (l: Link) => (l.revoked_at ? 'Desativado' : l.expires_at && new Date(l.expires_at).getTime() < Date.now() ? 'Vencido' : 'Ativo');
  const inp = 'rounded-lg border border-[var(--hm-line)] bg-[var(--hm-b)] px-3 py-2 text-xs text-[var(--hm-text)]';

  return (
    <Panel title="Acessos de visualização" icon={<Eye className="h-4 w-4" />} right={<a href="/?painel=1" target="_blank" rel="noreferrer" className="text-[11px] font-bold text-[#1F6F95] no-underline">Abrir painel ao vivo ↗</a>}>
      <p className="m-0 mb-3 text-[12px] leading-snug text-[var(--hm-muted)]">Gere um acesso (link + senha) para Bombeiros, prefeitura etc. Quem tem os dois só <b>vê</b> os chamados em aberto no mapa: não muda nada e não entra no painel administrativo. Você desativa quando quiser.</p>
      <div className="flex flex-col gap-2">
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="Quem vai usar (ex.: Corpo de Bombeiros de Lajeado)" className={inp} />
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex cursor-pointer items-center gap-1.5 font-semibold"><input type="checkbox" checked={phone} onChange={(e) => setPhone(e.target.checked)} />Mostrar o telefone da pessoa</label>
          <label className="flex items-center gap-1.5 font-semibold">Validade
            <select value={days} onChange={(e) => setDays(e.target.value)} className={inp}><option value="0">sem validade</option><option value="1">1 dia</option><option value="7">7 dias</option><option value="30">30 dias</option><option value="90">90 dias</option></select>
          </label>
          <button type="button" onClick={criar} disabled={busy || label.trim().length < 2} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#1F6F95] px-3 py-2 text-xs font-bold text-white disabled:opacity-50">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}Criar acesso</button>
        </div>
      </div>
      {msg && <div className="mt-2 text-[11.5px] font-semibold text-[#B45309]">{msg}</div>}
      {novo && (
        <div className="mt-3 rounded-lg border-2 border-[#3FA46A] bg-[var(--hm-a)] p-3">
          <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#2C7A4E]">Acesso de “{novo.label}” criado: copie agora</div>
          <div className="mt-2 text-[10.5px] font-bold uppercase tracking-wide text-[var(--hm-muted)]">Link</div>
          <div className="break-all rounded bg-[var(--hm-b)] p-2 text-[11.5px] font-semibold">{novo.url}</div>
          <div className="mt-2 text-[10.5px] font-bold uppercase tracking-wide text-[var(--hm-muted)]">Senha</div>
          <div className="rounded bg-[var(--hm-b)] p-2 text-center text-[22px] font-black tracking-[0.2em]">{novo.senha}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(novo.url); setCopiado('link'); } catch { /* o link está na tela para copiar à mão */ } }} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#2C7A4E] px-3 py-1.5 text-xs font-bold text-white"><Copy className="h-3.5 w-3.5" />{copiado === 'link' ? 'Link copiado!' : 'Copiar link'}</button>
            <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(novo.senha); setCopiado('senha'); } catch { /* a senha está na tela */ } }} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#1F6F95] px-3 py-1.5 text-xs font-bold text-white"><Copy className="h-3.5 w-3.5" />{copiado === 'senha' ? 'Senha copiada!' : 'Copiar senha'}</button>
          </div>
          <p className="m-0 mt-2 text-[11px] leading-snug text-[var(--hm-muted)]">Envie o link e a senha por <b>canais diferentes</b> (por exemplo, link por e-mail e senha por telefone). Por segurança, eles não aparecem de novo. Se perder, crie outro acesso.</p>
        </div>
      )}
      <ul className="m-0 mt-3 flex list-none flex-col gap-1.5 p-0">
        {links.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--hm-line)] bg-[var(--hm-a)] px-3 py-2">
            <div className="min-w-0 text-[12.5px]">
              <div className="truncate font-bold">{l.label}</div>
              <div className="text-[10.5px] text-[var(--hm-muted)]">criado {fdt(l.created_at)} · último uso {fdt(l.last_used_at)}{l.expires_at ? ` · vale até ${fdt(l.expires_at)}` : ''}{l.show_phone ? ' · mostra telefone' : ''}{l.tem_senha === false ? ' · SEM SENHA (antigo)' : ''}</div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white" style={{ background: estado(l) === 'Ativo' ? '#3FA46A' : '#7A8794' }}>{estado(l)}</span>
              {estado(l) === 'Ativo' && <button type="button" onClick={() => revogar(l)} className="cursor-pointer rounded border border-[var(--hm-line)] bg-[var(--hm-b)] px-2 py-1 text-[11px] font-bold text-[#D9483B]">Desativar</button>}
            </div>
          </li>
        ))}
        {links.length === 0 && !msg && <li className="text-[12px] text-[var(--hm-muted)]">Nenhum link criado ainda.</li>}
      </ul>
    </Panel>
  );
};

// Rios perto das pessoas: as estações mais próximas dos chamados em aberto, as críticas primeiro. Sem chamados, mostra as mais perto da cota.
const RioPanel: React.FC<{ cities: City[]; rows: HelpRow[] }> = ({ cities, rows }) => {
  const lista = useMemo(() => {
    const abertos = rows.filter((r) => chamadoAtivo(r));
    const porEstacao = new Map<string, { c: City; n: number }>();
    abertos.forEach((r) => {
      const near = estacaoMaisProxima(cities, r.latitude, r.longitude, r.city_slug);
      if (!near) return;
      const cur = porEstacao.get(near.c.id);
      porEstacao.set(near.c.id, { c: near.c, n: (cur?.n ?? 0) + 1 });
    });
    const itens = [...porEstacao.values()].map(({ c, n }) => ({ c, n, risco: avaliarRisco(cities, c.latitude, c.longitude, c.slug) }));
    itens.sort((a, b) => (b.risco.nivel === 'critico' ? 1 : 0) - (a.risco.nivel === 'critico' ? 1 : 0) || b.n - a.n || ratio(b.c) - ratio(a.c));
    const resto = cities.filter((c) => ratio(c) >= 0 && !porEstacao.has(c.id)).sort((a, b) => ratio(b) - ratio(a))
      .map((c) => ({ c, n: 0, risco: avaliarRisco(cities, c.latitude, c.longitude, c.slug) }));
    return [...itens, ...resto].slice(0, 6);
  }, [cities, rows]);
  const temChamados = lista.some((x) => x.n > 0);
  return (
    <Panel title="Rios perto das pessoas" icon={<Waves className="h-4 w-4" />} right={<span className="text-[10.5px] font-semibold text-[var(--hm-muted)]">{temChamados ? 'críticos primeiro' : 'sem chamados: mais perto da cota'}</span>}>
      {lista.length === 0 && <div className="text-sm text-[var(--hm-muted)]">Sem leituras no momento.</div>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {lista.map(({ c, n, risco }) => {
          const st: LevelStatus = c.status_level ?? 'normal';
          const pct = Math.max(0, Math.min(100, Math.round(ratio(c) * 100)));
          const critico = risco.nivel === 'critico';
          return (
            <li key={c.id} className="rounded-lg border bg-[var(--hm-a)] px-3 py-2" style={{ borderColor: critico ? '#D9483B' : 'var(--hm-line)', borderLeftWidth: 4, borderLeftColor: critico ? '#D9483B' : n > 0 ? '#3FA46A' : 'var(--hm-line)' }}>
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <span className="flex min-w-0 items-center gap-1.5 font-bold">
                  <Ruler className="h-3.5 w-3.5 shrink-0" style={{ color: STATUS_COLORS[st] }} />
                  <span className="truncate">{c.name}</span>
                  {c.river && <span className="hidden truncate text-[11px] font-normal text-[var(--hm-muted)] sm:inline">· {c.river}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-black tabular-nums">{m2(c.current_level)}</span>
                  <span className="text-[12px] font-black">{c.trend === 'subindo' ? '↑' : c.trend === 'descendo' ? '↓' : '→'}</span>
                  <span className="rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase" style={{ background: STATUS_COLORS[st], color: st === 'atencao' || st === 'alerta' ? '#2E1A06' : '#fff' }}>{STATUS_LABELS[st]}</span>
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--hm-line)]"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: STATUS_COLORS[st] }} /></div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] font-semibold text-[var(--hm-muted)]">
                <span>{pct}% da cota ({m2(c.flood_level)}){critico ? ` · ${risco.detalhe.split(': ').slice(1).join(': ')}` : ''}</span>
                {n > 0 && <span className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-extrabold text-white" style={{ background: critico ? '#D9483B' : '#3FA46A' }}>{n} chamado{n > 1 ? 's' : ''} perto</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
};

export const AdminAlertasPage: React.FC<{ cities: City[] }> = ({ cities }) => {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
      const token = data.session?.access_token ?? '';
      const res = await fetch('/api/admin/stats', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (res.status === 401) { setError('Sessão de administrador não reconhecida. Entre de novo pelo painel administrativo.'); return; }
      if (!res.ok) throw new Error('http');
      setStats(await res.json());
      setError(null);
    } catch {
      // Só no servidor de desenvolvimento (npm run dev): números de exemplo para conferir o visual. Nunca vale no site publicado.
      if (import.meta.env.DEV) {
        setStats({ app: { total: 214, active7: 131, active30: 187, android: 148, ios: 52, desktop: 14, installedEvent: 96 }, push: { active: 163, rio: 120, chuva: 98, adminDevices: 3 }, help: { total: 4, novo: 1, emContato: 1, encaminhado: 1, resolvido: 1, last24h: 3 } });
        setError(null);
      } else setError('Não foi possível carregar o resumo agora.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  return (
    <div className="nrt-central min-h-[calc(100vh-56px)] w-full">
    <main className={`${SECTION_PAD} mx-auto w-full max-w-[1600px] pb-24 pt-6`} aria-label="Central de chamados (administrador)">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="m-0 text-[22px] font-black leading-tight text-[var(--hm-text)]">Central de chamados</h1>
          <p className="m-0 text-[13px] text-[var(--hm-muted)]">Área do administrador: pedidos de ajuda, aplicativo instalado, avisos e nível dos rios.</p>
        </div>
        <button type="button" onClick={load} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--hm-line)] bg-[var(--hm-b)] px-3 py-2 text-xs font-bold text-[var(--hm-text)]">
          <RefreshCw className="h-3.5 w-3.5" />Atualizar
        </button>
      </div>

      {error && <div className="mb-3 rounded-lg border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-800">{error}</div>}
      {loading && !stats && <div className="flex items-center gap-2 p-4 text-sm text-[var(--hm-muted)]"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>}

      <HelpRequestsAdmin
        cities={cities}
        light
        side={(rows) => (
          <>
            <MapaPanel rows={rows} cities={cities} />
            <ChamadosPanel rows={rows} />
            <RioPanel cities={cities} rows={rows} />
            <AcessosPanel />
          </>
        )}
        below={stats && (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <AppPanel s={stats.app} />
            <Panel title="Avisos no celular" icon={<BellRing className="h-4 w-4" />}>
              <div className="grid grid-cols-2 gap-2.5">
                <Tile c="#1F6F95" label="aparelhos com avisos ativos" value={stats.push.active} />
                <Tile c="#3FA46A" label="avisos de rio" value={stats.push.rio} />
                <Tile c="#7CC3E6" label="avisos de chuva" value={stats.push.chuva} />
                <Tile c="#E0873A" label="aparelhos de admin (pedidos)" value={stats.push.adminDevices} />
              </div>
            </Panel>
          </div>
        )}
      />
    </main>
    </div>
  );
};
