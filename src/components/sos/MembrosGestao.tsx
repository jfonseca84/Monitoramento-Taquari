import React, { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Loader2, Power, UserPlus } from 'lucide-react';
import { PAPEL_ROTULO, sosFetch } from '../../lib/sosApi';

// Gestão dos usuários de UM município: lista, cadastro, ativar/desativar, troca de papel e nova senha temporária.
// O administrador global escolhe o município (municipioId); o administrador municipal sempre gerencia só o seu (o servidor ignora/recusa qualquer outro).

interface Membro { id: string; nome: string; email: string; telefone: string | null; papel: string; ativo: boolean; deve_trocar_senha: boolean; ultimo_acesso: string | null; criado_em: string }

const fdt = (s: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const inp = 'rounded-lg border border-[var(--hm-line)] bg-[var(--hm-b)] px-3 py-2 text-[13px] text-[var(--hm-text)] placeholder:text-[var(--hm-muted)]';

export const MembrosGestao: React.FC<{ municipioId?: string; papeisCriaveis: string[]; podeGerenciar: boolean }> = ({ municipioId, papeisCriaveis, podeGerenciar }) => {
  const [membros, setMembros] = useState<Membro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [telefone, setTelefone] = useState('');
  const [papel, setPapel] = useState(papeisCriaveis.includes('operador') ? 'operador' : papeisCriaveis[0] ?? 'operador');
  const [ocupado, setOcupado] = useState(false);
  const [novaSenha, setNovaSenha] = useState<{ nome: string; email: string; senha: string } | null>(null);
  const [copiado, setCopiado] = useState(false);

  const qs = municipioId ? `?municipio_id=${encodeURIComponent(municipioId)}` : '';
  const carregar = useCallback(async () => {
    setCarregando(true);
    const r = await sosFetch(`/api/sos/membros${qs}`);
    if (r.ok) { setMembros(r.body.membros || []); setMsg(null); } else setMsg(r.body?.error || 'Não foi possível carregar os usuários.');
    setCarregando(false);
  }, [qs]);
  useEffect(() => { carregar(); }, [carregar]);

  const criar = async (e: React.FormEvent) => {
    e.preventDefault();
    setOcupado(true); setMsg(null);
    const r = await sosFetch('/api/sos/membros', { municipio_id: municipioId, nome, email, telefone, papel });
    setOcupado(false);
    if (!r.ok) { setMsg(r.body?.error || 'Não foi possível cadastrar.'); return; }
    setNovaSenha({ nome: r.body.membro.nome, email: r.body.membro.email, senha: r.body.senha_temporaria });
    setCopiado(false); setNome(''); setEmail(''); setTelefone('');
    carregar();
  };
  const alternar = async (m: Membro) => {
    if (m.ativo && !window.confirm(`Desativar ${m.nome}? A pessoa perde o acesso na hora.`)) return;
    const r = await sosFetch('/api/sos/membros/atualizar', { id: m.id, ativo: !m.ativo });
    if (!r.ok) setMsg(r.body?.error || 'Não foi possível alterar.');
    carregar();
  };
  const mudarPapel = async (m: Membro, novo: string) => {
    const r = await sosFetch('/api/sos/membros/atualizar', { id: m.id, papel: novo });
    if (!r.ok) setMsg(r.body?.error || 'Não foi possível alterar o perfil.');
    carregar();
  };
  const redefinir = async (m: Membro) => {
    if (!window.confirm(`Gerar uma nova senha temporária para ${m.nome}? A senha atual deixa de valer.`)) return;
    const r = await sosFetch('/api/sos/membros/redefinir-senha', { id: m.id });
    if (!r.ok) { setMsg(r.body?.error || 'Não foi possível redefinir.'); return; }
    setNovaSenha({ nome: m.nome, email: m.email, senha: r.body.senha_temporaria }); setCopiado(false);
    carregar();
  };

  return (
    <div className="text-[var(--hm-text)]">
      {podeGerenciar && papeisCriaveis.length > 0 && (
        <form onSubmit={criar} className="mb-3 grid gap-2 rounded-xl border border-[var(--hm-line)] bg-[var(--hm-a)] p-3 sm:grid-cols-2">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#1F6F95] sm:col-span-2">Cadastrar usuário (login individual)</div>
          <input className={inp} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome completo" maxLength={120} required />
          <input className={inp} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail (será o login)" maxLength={254} required />
          <input className={inp} value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="Telefone (opcional)" maxLength={30} />
          <select className={inp} value={papel} onChange={(e) => setPapel(e.target.value)}>
            {papeisCriaveis.map((p) => <option key={p} value={p}>{PAPEL_ROTULO[p] ?? p}</option>)}
          </select>
          <button type="submit" disabled={ocupado || nome.trim().length < 2 || !email.includes('@')} className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#1F6F95] px-3 py-2 text-[13px] font-bold text-white disabled:opacity-50 sm:col-span-2">
            {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}Cadastrar e gerar senha temporária
          </button>
        </form>
      )}

      {novaSenha && (
        <div className="mb-3 rounded-xl border-2 border-[#3FA46A] bg-[var(--hm-a)] p-3">
          <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#3FA46A]">Senha temporária de {novaSenha.nome}: copie agora</div>
          <div className="mt-1 text-[12px] text-[var(--hm-muted)]">Login: <b className="text-[var(--hm-text)]">{novaSenha.email}</b></div>
          <div className="mt-1 rounded bg-[var(--hm-b)] p-2 text-center text-[22px] font-black tracking-[0.18em]">{novaSenha.senha}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(novaSenha.senha); setCopiado(true); } catch { /* a senha está na tela */ } }} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#2C7A4E] px-3 py-1.5 text-xs font-bold text-white"><Copy className="h-3.5 w-3.5" />{copiado ? 'Copiada!' : 'Copiar senha'}</button>
            <button type="button" onClick={() => setNovaSenha(null)} className="cursor-pointer rounded-lg border border-[var(--hm-line)] px-3 py-1.5 text-xs font-bold">Fechar</button>
          </div>
          <p className="m-0 mt-2 text-[11px] leading-snug text-[var(--hm-muted)]">A pessoa será obrigada a trocar a senha no primeiro acesso. Por segurança, ela não aparece de novo.</p>
        </div>
      )}

      {msg && <div className="mb-2 rounded-lg border border-[#D9483B]/50 bg-[#D9483B]/10 p-2 text-[12px] font-semibold text-[#D9483B]">{msg}</div>}
      {carregando && <div className="flex items-center gap-2 p-2 text-sm text-[var(--hm-muted)]"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>}
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {membros.map((m) => (
          <li key={m.id} className="rounded-lg border border-[var(--hm-line)] bg-[var(--hm-a)] px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[14px] font-bold">{m.nome}</div>
                <div className="truncate text-[12px] text-[var(--hm-muted)]">{m.email}{m.telefone ? ` · ${m.telefone}` : ''}</div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white" style={{ background: m.ativo ? '#3FA46A' : '#7A8794' }}>{m.ativo ? 'Ativo' : 'Desativado'}</span>
                {m.deve_trocar_senha && m.ativo && <span className="rounded bg-[#FDE8C8] px-1.5 py-0.5 text-[10px] font-extrabold text-[#8A4B0B]">aguarda 1º acesso</span>}
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--hm-muted)]">
              <span>Último acesso: {fdt(m.ultimo_acesso)}</span>
              {podeGerenciar && papeisCriaveis.includes(m.papel) ? (
                <select value={m.papel} onChange={(e) => mudarPapel(m, e.target.value)} className={`${inp} !py-1 !text-[11.5px]`} aria-label={`Perfil de ${m.nome}`}>
                  {papeisCriaveis.map((p) => <option key={p} value={p}>{PAPEL_ROTULO[p] ?? p}</option>)}
                </select>
              ) : <b className="text-[var(--hm-text)]">{PAPEL_ROTULO[m.papel] ?? m.papel}</b>}
              {podeGerenciar && (papeisCriaveis.includes('admin_municipal') || m.papel !== 'admin_municipal') && (
                <span className="ml-auto flex gap-1.5">
                  <button type="button" onClick={() => redefinir(m)} className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--hm-line)] bg-[var(--hm-b)] px-2 py-1 text-[11px] font-bold"><KeyRound className="h-3 w-3" />Nova senha</button>
                  <button type="button" onClick={() => alternar(m)} className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--hm-line)] bg-[var(--hm-b)] px-2 py-1 text-[11px] font-bold" style={{ color: m.ativo ? '#D9483B' : '#3FA46A' }}><Power className="h-3 w-3" />{m.ativo ? 'Desativar' : 'Ativar'}</button>
                </span>
              )}
            </div>
          </li>
        ))}
        {!carregando && membros.length === 0 && !msg && <li className="text-[12.5px] text-[var(--hm-muted)]">Nenhum usuário cadastrado.</li>}
      </ul>
    </div>
  );
};
