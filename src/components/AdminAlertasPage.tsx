import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, LifeBuoy, Loader2, RefreshCw, Smartphone } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { HelpRequestsAdmin } from './HelpRequestsAdmin';
import { SECTION_PAD } from './homeTheme';

// Aba "Alertas" do menu de cima: só aparece para o administrador logado. Resumo do aplicativo e dos avisos, mais a lista de pedidos de ajuda.

interface Stats {
  app: { total: number; active7: number; active30: number; android: number; ios: number; desktop: number; installedEvent: number };
  push: { active: number; rio: number; chuva: number; adminDevices: number };
  help: { total: number; novo: number; emContato: number; encaminhado: number; resolvido: number; last24h: number };
}

const Card: React.FC<{ title: string; icon: React.ReactNode; children: React.ReactNode }> = ({ title, icon, children }) => (
  <section className="rounded-2xl border border-slate-800 bg-[#0F172A] p-4 text-slate-100">
    <h3 className="m-0 mb-3 flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-cyan-300">{icon}{title}</h3>
    <div className="grid grid-cols-2 gap-3">{children}</div>
  </section>
);
const Num: React.FC<{ label: string; value: number | string; hot?: boolean }> = ({ label, value, hot }) => (
  <div>
    <div className={`text-[26px] font-black leading-none tabular-nums ${hot ? 'text-red-400' : 'text-white'}`}>{value}</div>
    <div className="mt-1 text-[11.5px] font-semibold leading-tight text-slate-400">{label}</div>
  </div>
);

export const AdminAlertasPage: React.FC = () => {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
      const token = data.session?.access_token ?? '';
      const res = await fetch('/api/admin/stats', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (res.status === 401) { setError('Sessão de administrador não reconhecida. Entre de novo pelo painel administrativo.'); return; }
      if (!res.ok) { setError('Não foi possível carregar o resumo agora.'); return; }
      setStats(await res.json());
      setError(null);
    } catch {
      setError('Sem conexão com o servidor.');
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
    <main className={`${SECTION_PAD} mx-auto w-full max-w-5xl pb-24 pt-6`} aria-label="Alertas (administrador)">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="m-0 text-[22px] font-black leading-tight text-[var(--hm-text)]">Alertas</h1>
          <p className="m-0 text-[13px] text-[var(--hm-muted)]">Área do administrador: aplicativo, avisos e pedidos de ajuda.</p>
        </div>
        <button type="button" onClick={load} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--hm-line)] bg-[var(--hm-b)] px-3 py-2 text-xs font-bold text-[var(--hm-text)]">
          <RefreshCw className="h-3.5 w-3.5" />Atualizar
        </button>
      </div>

      {error && <div className="mb-3 rounded-lg border border-red-800 bg-red-950/60 p-3 text-xs text-red-200">{error}</div>}
      {loading && !stats && <div className="flex items-center gap-2 p-4 text-sm text-[var(--hm-muted)]"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>}

      {stats && (
        <div className="mb-6 grid gap-3 md:grid-cols-3">
          <Card title="Aplicativo" icon={<Smartphone className="h-4 w-4" />}>
            <Num label="aparelhos com o app" value={stats.app.total} />
            <Num label="abriram nos últimos 7 dias" value={stats.app.active7} />
            <Num label="abriram nos últimos 30 dias" value={stats.app.active30} />
            <Num label="Android · iPhone · computador" value={`${stats.app.android} · ${stats.app.ios} · ${stats.app.desktop}`} />
          </Card>
          <Card title="Avisos no celular" icon={<BellRing className="h-4 w-4" />}>
            <Num label="aparelhos com avisos ativos" value={stats.push.active} />
            <Num label="avisos de rio" value={stats.push.rio} />
            <Num label="avisos de chuva" value={stats.push.chuva} />
            <Num label="aparelhos de admin (pedidos)" value={stats.push.adminDevices} />
          </Card>
          <Card title="Pedidos de ajuda" icon={<LifeBuoy className="h-4 w-4" />}>
            <Num label="novos" value={stats.help.novo} hot={stats.help.novo > 0} />
            <Num label="em contato" value={stats.help.emContato} />
            <Num label="encaminhados" value={stats.help.encaminhado} />
            <Num label="total · últimas 24 h" value={`${stats.help.total} · ${stats.help.last24h}`} />
          </Card>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-[#0B132B] p-3 sm:p-4">
        <HelpRequestsAdmin />
      </div>
    </main>
  );
};
