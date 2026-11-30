import React, { useCallback, useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2, LockKeyhole, LogOut, ShieldCheck } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { PAPEL_ROTULO, modoDemoSos, sosFetch } from '../../lib/sosApi';
import { MembrosGestao } from './MembrosGestao';

// Portal das Defesas Civis municipais (/?sos): login individual, troca da senha temporária e gestão dos usuários do próprio município.
// Mobile-first. A central de chamados chega na Fase 2; aqui o município já tem acesso autenticado e isolado.

interface Eu {
  tipo: 'global' | 'membro';
  email: string;
  membro?: { id: string; nome: string; papel: string; deve_trocar_senha: boolean };
  municipio?: { id: string; nome: string };
  pode_gerenciar_membros?: boolean;
  papeis_criaveis?: string[];
}

const inp = 'w-full rounded-xl border border-[var(--hm-line)] bg-[var(--hm-b)] px-4 py-3 text-[15px] text-[var(--hm-text)] outline-none focus:border-[#1F6F95]';

const Cartao: React.FC<{ titulo: string; sub?: string; children: React.ReactNode }> = ({ titulo, sub, children }) => (
  <div className="flex min-h-screen items-center justify-center p-4">
    <div className="w-full max-w-sm rounded-2xl border border-[var(--hm-line)] bg-[var(--hm-b)] p-6 shadow-xl">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#1F6F95]/15 text-[#1F6F95]"><LockKeyhole className="h-6 w-6" /></div>
      <h1 className="m-0 text-center text-xl font-black">{titulo}</h1>
      {sub && <p className="m-0 mt-1 text-center text-[13px] leading-snug text-[var(--hm-muted)]">{sub}</p>}
      <div className="mt-4">{children}</div>
    </div>
  </div>
);

export const PortalMunicipal: React.FC = () => {
  const [carregando, setCarregando] = useState(true);
  const [eu, setEu] = useState<Eu | null>(null);
  const [semAcesso, setSemAcesso] = useState(false);
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [ver, setVer] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [nova, setNova] = useState('');
  const [nova2, setNova2] = useState('');

  useEffect(() => { document.title = 'SOS municipal · Nível Taquari'; }, []);

  const carregarEu = useCallback(async () => {
    const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
    if (!data.session && !modoDemoSos()) { setEu(null); setCarregando(false); return; }
    const r = await sosFetch<Eu>('/api/sos/me');
    if (r.ok) { setEu(r.body); setSemAcesso(false); }
    else { setEu(null); setSemAcesso(true); }
    setCarregando(false);
  }, []);
  useEffect(() => { carregarEu(); }, [carregarEu]);

  const entrar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) { setErro('Login indisponível neste ambiente.'); return; }
    setOcupado(true); setErro(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha });
    setOcupado(false);
    if (error) { setErro('E-mail ou senha incorretos.'); return; }
    setSenha('');
    setCarregando(true);
    await carregarEu();
  };
  const sair = async () => { await supabase?.auth.signOut(); setEu(null); setSemAcesso(false); setEmail(''); };

  const trocar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nova !== nova2) { setErro('As senhas não conferem.'); return; }
    setOcupado(true); setErro(null);
    const r = await sosFetch('/api/sos/me/senha', { nova });
    setOcupado(false);
    if (!r.ok) { setErro(r.body?.error || 'Não foi possível trocar a senha.'); return; }
    setNova(''); setNova2('');
    // a sessão continua válida; recarrega o perfil já sem a exigência de troca
    await carregarEu();
  };

  const base = 'nrt-central min-h-screen';

  if (carregando) return <div className={`${base} flex items-center justify-center`}><Loader2 className="h-6 w-6 animate-spin" /></div>;

  if (!eu) {
    return (
      <div className={base}>
        <Cartao titulo="SOS municipal" sub={semAcesso ? undefined : 'Acesso restrito às Defesas Civis e equipes autorizadas. Entre com o seu login individual.'}>
          {semAcesso && (
            <div role="alert" className="mb-3 rounded-lg border border-[#D9483B]/50 bg-[#D9483B]/10 p-3 text-[13px] font-semibold text-[#D9483B]">
              Seu login é válido, mas não está liberado para nenhum município ativo. Fale com o administrador do seu município.
              <button type="button" onClick={sair} className="ml-1 cursor-pointer underline">Sair</button>
            </div>
          )}
          <form onSubmit={entrar} className="flex flex-col gap-2.5">
            <input className={inp} type="email" autoComplete="username" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <div className="relative">
              <input className={`${inp} pr-11`} type={ver ? 'text' : 'password'} autoComplete="current-password" placeholder="Senha" value={senha} onChange={(e) => setSenha(e.target.value)} required />
              <button type="button" onClick={() => setVer((v) => !v)} aria-label={ver ? 'Ocultar senha' : 'Mostrar senha'} className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer p-1.5 text-[var(--hm-muted)]">{ver ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}</button>
            </div>
            {erro && <div role="alert" className="text-[13px] font-semibold text-[#D9483B]">{erro}</div>}
            <button type="submit" disabled={ocupado || !email || !senha} className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#1F6F95] px-4 py-3 text-[15px] font-extrabold text-white disabled:opacity-50">
              {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}Entrar
            </button>
          </form>
        </Cartao>
      </div>
    );
  }

  if (eu.tipo === 'global') {
    return (
      <div className={base}>
        <Cartao titulo="Administrador Nível Taquari" sub="O cadastro de municípios fica no painel administrativo (aba Municípios SOS).">
          <a href="/" className="block text-center text-[14px] font-bold text-[#1F6F95]">Voltar ao site</a>
          <button type="button" onClick={sair} className="mt-3 w-full cursor-pointer rounded-xl border border-[var(--hm-line)] px-4 py-2.5 text-[14px] font-bold">Sair</button>
        </Cartao>
      </div>
    );
  }

  // Senha temporária: a pessoa só consegue trocar a senha
  if (eu.membro?.deve_trocar_senha) {
    return (
      <div className={base}>
        <Cartao titulo="Crie a sua senha" sub={`Olá, ${eu.membro.nome.split(' ')[0]}. Esta é a sua primeira entrada: troque a senha temporária por uma só sua (mínimo de 8 caracteres, com letras e números).`}>
          <form onSubmit={trocar} className="flex flex-col gap-2.5">
            <input className={inp} type="password" autoComplete="new-password" placeholder="Nova senha" value={nova} onChange={(e) => setNova(e.target.value)} required />
            <input className={inp} type="password" autoComplete="new-password" placeholder="Repita a nova senha" value={nova2} onChange={(e) => setNova2(e.target.value)} required />
            {erro && <div role="alert" className="text-[13px] font-semibold text-[#D9483B]">{erro}</div>}
            <button type="submit" disabled={ocupado || nova.length < 8} className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#1F6F95] px-4 py-3 text-[15px] font-extrabold text-white disabled:opacity-50">{ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Salvar e entrar</button>
            <button type="button" onClick={sair} className="cursor-pointer text-[13px] font-semibold text-[var(--hm-muted)] underline">Sair</button>
          </form>
        </Cartao>
      </div>
    );
  }

  return (
    <div className={base}>
      <header className="flex items-center justify-between gap-3 border-b border-[var(--hm-line)] bg-[var(--hm-b)] px-4 py-3">
        <div className="min-w-0">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-[#1F6F95]">SOS municipal</div>
          <div className="truncate text-[17px] font-black leading-tight">Defesa Civil de {eu.municipio?.nome}</div>
          <div className="truncate text-[12px] text-[var(--hm-muted)]">{eu.membro?.nome} · {PAPEL_ROTULO[eu.membro?.papel ?? ''] ?? eu.membro?.papel}</div>
        </div>
        <button type="button" onClick={sair} className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--hm-line)] px-3 py-2 text-[13px] font-bold"><LogOut className="h-4 w-4" />Sair</button>
      </header>
      <main className="mx-auto w-full max-w-3xl p-4">
        <section className="mb-4 rounded-2xl border border-[var(--hm-line)] bg-[var(--hm-b)] p-4">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#1F6F95]">Central de chamados</div>
          <p className="m-0 mt-1 text-[14px] leading-snug text-[var(--hm-muted)]">O acesso do município está ativo e protegido. A central com os chamados de {eu.municipio?.nome} (lista, mapa e indicadores) será liberada na próxima fase da implantação.</p>
        </section>
        {eu.pode_gerenciar_membros && (
          <section className="rounded-2xl border border-[var(--hm-line)] bg-[var(--hm-b)] p-4">
            <div className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#1F6F95]">Usuários da Defesa Civil de {eu.municipio?.nome}</div>
            <MembrosGestao papeisCriaveis={eu.papeis_criaveis ?? []} podeGerenciar />
          </section>
        )}
      </main>
    </div>
  );
};
