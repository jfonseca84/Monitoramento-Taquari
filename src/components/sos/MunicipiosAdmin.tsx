import React, { useCallback, useEffect, useState } from 'react';
import { Building2, ChevronDown, ChevronUp, Copy, Loader2, Plus, Power } from 'lucide-react';
import { sosFetch } from '../../lib/sosApi';
import { listarNomesMunicipios } from '../../lib/municipios';
import { MembrosGestao } from './MembrosGestao';

// Área "Municípios SOS" do painel administrativo (somente administrador Nível Taquari): cadastra e habilita municípios, define o administrador
// responsável, suspende acessos, consulta usuários e o histórico. A lista de municípios é configurável: qualquer município dos polígonos do site.

interface Municipio { id: string; nome: string; nome_geo: string; ativo: boolean; motivo_suspensao: string | null; criado_em: string; total_membros: number; membros_ativos: number }
interface Evento { id: string; user_email: string; action: string; message: string; created_at: string }

const inp = 'rounded-lg border border-[var(--hm-line)] bg-[var(--hm-b)] px-3 py-2 text-[13px] text-[var(--hm-text)] placeholder:text-[var(--hm-muted)]';
const fdt = (s: string) => new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

const Historico: React.FC<{ municipioId: string }> = ({ municipioId }) => {
  const [eventos, setEventos] = useState<Evento[] | null>(null);
  useEffect(() => { sosFetch(`/api/sos/auditoria?municipio_id=${encodeURIComponent(municipioId)}`).then((r) => setEventos(r.ok ? r.body.eventos : [])); }, [municipioId]);
  if (!eventos) return <div className="p-2 text-sm text-[var(--hm-muted)]"><Loader2 className="inline h-4 w-4 animate-spin" /> Carregando histórico…</div>;
  if (!eventos.length) return <div className="text-[12.5px] text-[var(--hm-muted)]">Sem registros ainda.</div>;
  return (
    <ul className="m-0 flex max-h-56 list-none flex-col gap-1 overflow-y-auto p-0">
      {eventos.map((e) => (
        <li key={e.id} className="rounded border border-[var(--hm-line)] bg-[var(--hm-a)] px-2.5 py-1.5 text-[12px]">
          <b>{e.message}</b><div className="text-[11px] text-[var(--hm-muted)]">{fdt(e.created_at)} · {e.user_email}</div>
        </li>
      ))}
    </ul>
  );
};

export const MunicipiosAdmin: React.FC = () => {
  const [lista, setLista] = useState<Municipio[]>([]);
  const [nomes, setNomes] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [nomeGeo, setNomeGeo] = useState('');
  const [adminNome, setAdminNome] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [novo, setNovo] = useState<{ municipio: string; email: string; senha: string } | null>(null);
  const [copiado, setCopiado] = useState(false);

  const carregar = useCallback(async () => {
    const r = await sosFetch('/api/sos/municipios');
    if (r.ok) { setLista(r.body.municipios || []); setMsg(null); }
    else setMsg(r.status === 401 ? 'Sessão de administrador não reconhecida. Entre de novo.' : r.body?.error || 'Não foi possível carregar os municípios.');
  }, []);
  useEffect(() => { carregar(); listarNomesMunicipios().then(setNomes).catch(() => setNomes([])); }, [carregar]);

  const disponiveis = nomes.filter((n) => !lista.some((m) => m.nome_geo.toLowerCase() === n.toLowerCase()));

  const cadastrar = async (e: React.FormEvent) => {
    e.preventDefault();
    setOcupado(true); setMsg(null);
    const r = await sosFetch('/api/sos/municipios', { nome_geo: nomeGeo, admin: { nome: adminNome, email: adminEmail } });
    setOcupado(false);
    if (!r.ok) { setMsg(r.body?.error || 'Não foi possível cadastrar.'); return; }
    if (r.body.senha_temporaria) setNovo({ municipio: r.body.municipio.nome, email: r.body.admin.email, senha: r.body.senha_temporaria });
    else setMsg(r.body.aviso || 'Município cadastrado.');
    setNomeGeo(''); setAdminNome(''); setAdminEmail(''); setCopiado(false);
    carregar();
  };
  const alternar = async (m: Municipio) => {
    if (m.ativo) {
      const motivo = window.prompt(`Suspender o módulo SOS de ${m.nome}? Todos os usuários do município perdem o acesso na hora.\n\nInforme o motivo:`);
      if (!motivo) return;
      const r = await sosFetch('/api/sos/municipios/atualizar', { id: m.id, ativo: false, motivo });
      if (!r.ok) setMsg(r.body?.error || 'Não foi possível suspender.');
    } else {
      const r = await sosFetch('/api/sos/municipios/atualizar', { id: m.id, ativo: true });
      if (!r.ok) setMsg(r.body?.error || 'Não foi possível reativar.');
    }
    carregar();
  };

  return (
    <div className="nrt-central-dark mx-auto w-full max-w-4xl text-[var(--hm-text)]">
      <div className="mb-3">
        <h2 className="m-0 flex items-center gap-2 text-lg font-extrabold"><Building2 className="h-5 w-5" />Municípios SOS</h2>
        <p className="m-0 mt-0.5 text-xs text-[var(--hm-muted)]">Cada município participante tem a própria central, com usuários e chamados isolados. Aqui você cadastra, habilita e suspende municípios e define o administrador responsável.</p>
      </div>

      <form onSubmit={cadastrar} className="mb-3 grid gap-2 rounded-xl border border-[var(--hm-line)] bg-[var(--hm-b)] p-3 sm:grid-cols-2">
        <div className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#7CC3E6] sm:col-span-2">Cadastrar município</div>
        <select className={`${inp} sm:col-span-2`} value={nomeGeo} onChange={(e) => setNomeGeo(e.target.value)} required aria-label="Município">
          <option value="">Escolha o município…</option>
          {disponiveis.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <input className={inp} value={adminNome} onChange={(e) => setAdminNome(e.target.value)} placeholder="Administrador responsável (nome)" maxLength={120} required />
        <input className={inp} type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="E-mail do administrador (login)" maxLength={254} required />
        <button type="submit" disabled={ocupado || !nomeGeo || adminNome.trim().length < 2 || !adminEmail.includes('@')} className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#1F6F95] px-3 py-2 text-[13px] font-bold text-white disabled:opacity-50 sm:col-span-2">
          {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Cadastrar município e administrador
        </button>
      </form>

      {novo && (
        <div className="mb-3 rounded-xl border-2 border-[#3FA46A] bg-[var(--hm-a)] p-3">
          <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#3FA46A]">{novo.municipio} cadastrado: envie o acesso ao administrador</div>
          <div className="mt-1 text-[12px] text-[var(--hm-muted)]">Endereço: <b className="text-[var(--hm-text)]">{window.location.origin}/?sos</b> · Login: <b className="text-[var(--hm-text)]">{novo.email}</b></div>
          <div className="mt-1 rounded bg-[var(--hm-b)] p-2 text-center text-[22px] font-black tracking-[0.18em]">{novo.senha}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(novo.senha); setCopiado(true); } catch { /* a senha está na tela */ } }} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#2C7A4E] px-3 py-1.5 text-xs font-bold text-white"><Copy className="h-3.5 w-3.5" />{copiado ? 'Copiada!' : 'Copiar senha'}</button>
            <button type="button" onClick={() => setNovo(null)} className="cursor-pointer rounded-lg border border-[var(--hm-line)] px-3 py-1.5 text-xs font-bold">Fechar</button>
          </div>
          <p className="m-0 mt-2 text-[11px] leading-snug text-[var(--hm-muted)]">Senha temporária: a pessoa troca no primeiro acesso. Ela não aparece de novo.</p>
        </div>
      )}

      {msg && <div className="mb-2 rounded-lg border border-[#D9483B]/50 bg-[#D9483B]/10 p-2 text-[12px] font-semibold text-[#D9483B]">{msg}</div>}

      <div className="flex flex-col gap-2">
        {lista.map((m) => (
          <section key={m.id} className="rounded-xl border border-[var(--hm-line)] bg-[var(--hm-b)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2"><span className="text-[16px] font-black">{m.nome}</span>
                  <span className="rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white" style={{ background: m.ativo ? '#3FA46A' : '#D9483B' }}>{m.ativo ? 'SOS ativo' : 'Suspenso'}</span></div>
                <div className="text-[12px] text-[var(--hm-muted)]">{m.membros_ativos} usuário{m.membros_ativos === 1 ? '' : 's'} ativo{m.membros_ativos === 1 ? '' : 's'} de {m.total_membros} · cadastrado em {fdt(m.criado_em)}{!m.ativo && m.motivo_suspensao ? ` · motivo: ${m.motivo_suspensao}` : ''}</div>
              </div>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => alternar(m)} className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--hm-line)] bg-[var(--hm-a)] px-2.5 py-1.5 text-[12px] font-bold" style={{ color: m.ativo ? '#D9483B' : '#3FA46A' }}><Power className="h-3.5 w-3.5" />{m.ativo ? 'Suspender' : 'Reativar'}</button>
                <button type="button" onClick={() => setAberto(aberto === m.id ? null : m.id)} className="inline-flex cursor-pointer items-center gap-1 rounded bg-[#1F6F95] px-2.5 py-1.5 text-[12px] font-bold text-white">{aberto === m.id ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}Usuários e histórico</button>
              </div>
            </div>
            {aberto === m.id && (
              <div className="mt-3 grid gap-3 border-t border-[var(--hm-line)] pt-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <div><div className="mb-1.5 text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#7CC3E6]">Usuários do município</div>
                  <MembrosGestao municipioId={m.id} papeisCriaveis={['admin_municipal', 'coordenador', 'operador', 'integrante']} podeGerenciar /></div>
                <div><div className="mb-1.5 text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#7CC3E6]">Histórico operacional</div><Historico municipioId={m.id} /></div>
              </div>
            )}
          </section>
        ))}
        {lista.length === 0 && !msg && <div className="rounded-xl border border-[var(--hm-line)] bg-[var(--hm-b)] p-6 text-center text-sm text-[var(--hm-muted)]">Nenhum município cadastrado ainda.</div>}
      </div>
    </div>
  );
};
