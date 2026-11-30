import crypto from 'crypto';
import {
  Actor, Membro, Municipio, Papel, PAPEIS, acessoLiberado, ehFalha, ehGlobal, papeisCriaveis, podeAgirSobreMembro, podeDefinirPapel,
  podeGerenciarMembros, resolverMunicipioAlvo
} from './sos.authz.js';

/**
 * SOS municipal, Fase 1: cadastro de municípios participantes, usuários individuais e login. A lógica fica aqui, separada do banco e do HTTP
 * (que entram por `SosRepo`, `AuthAdmin`, `Auditoria` e `GeoMunicipios`), para poder ser testada sem banco. Regras principais:
 *  - cada pessoa tem o próprio login (Supabase Auth); o município e o papel vêm do cadastro, nunca do navegador;
 *  - o administrador municipal gerencia SÓ os usuários do próprio município; o administrador Nível Taquari gerencia todos;
 *  - toda ação administrativa é gravada na auditoria, com quem fez, município e horário.
 */

export interface SosRepo {
  ehAdminGlobal(userId: string, email: string): Promise<boolean>;
  membroPorUserId(userId: string): Promise<Membro | null>;
  membro(id: string): Promise<Membro | null>;
  municipio(id: string): Promise<Municipio | null>;
  listarMunicipios(): Promise<(Municipio & { total_membros: number; membros_ativos: number })[]>;
  inserirMunicipio(d: { nome: string; nome_geo: string; uf: string; criado_por: string }): Promise<Municipio | 'duplicado'>;
  atualizarMunicipio(id: string, patch: Partial<Municipio>): Promise<Municipio | null>;
  listarMembros(municipioId: string): Promise<Membro[]>;
  inserirMembro(d: Omit<Membro, 'id' | 'criado_em' | 'desativado_em' | 'ultimo_acesso'>): Promise<Membro | 'duplicado'>;
  atualizarMembro(id: string, patch: Partial<Membro>): Promise<Membro | null>;
  registrarAcesso(membroId: string): Promise<void>;
}
export interface AuthAdmin {
  usuarioDoToken(token: string): Promise<{ id: string; email: string } | null>;
  criarUsuario(email: string, senha: string, nome: string): Promise<{ id: string } | 'existe' | 'falha'>;
  trocarSenha(userId: string, senha: string): Promise<boolean>;
  bloquear(userId: string, bloqueado: boolean): Promise<boolean>;
  removerUsuario(userId: string): Promise<void>;
}
export interface Auditoria {
  registrar(e: { actor: Actor; acao: string; entidade: 'sos_municipio' | 'sos_membro'; mensagem: string; municipioId: string | null; detalhes?: Record<string, unknown> }): Promise<void>;
  listar(municipioId: string | null, limite: number): Promise<any[]>;
}
/** Nomes dos municípios que existem nos polígonos do site (a mesma base usada para ligar o chamado ao município). */
export interface GeoMunicipios {
  nomeCanonico(nome: string): Promise<string | null>;
}

export type Resp = { status: number; body: any };
const ok = (body: any, status = 200): Resp => ({ status, body });
const erro = (status: number, mensagem: string): Resp => ({ status, body: { error: mensagem } });

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const limpar = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Senha temporária legível (sem I, O, 0, 1), mostrada UMA vez; a pessoa troca no primeiro acesso. */
export const senhaTemporaria = (): string => {
  const b = crypto.randomBytes(12);
  const s = Array.from(b, (x) => ALFABETO[x % ALFABETO.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
};
const senhaForte = (s: string): boolean => s.length >= 8 && s.length <= 72 && /[A-Za-z]/.test(s) && /[0-9]/.test(s);

const publico = (m: Membro) => ({
  id: m.id, municipio_id: m.municipio_id, nome: m.nome, email: m.email, telefone: m.telefone, papel: m.papel, ativo: m.ativo,
  deve_trocar_senha: m.deve_trocar_senha, criado_em: m.criado_em, desativado_em: m.desativado_em, ultimo_acesso: m.ultimo_acesso
});

export class SosService {
  constructor(private repo: SosRepo, private auth: AuthAdmin, private audit: Auditoria, private geo: GeoMunicipios) {}

  /** Identifica quem fez o pedido a partir do token de login. Devolve null se não houver acesso liberado. */
  async resolverAtor(token: string): Promise<Actor | null> {
    if (!token) return null;
    const u = await this.auth.usuarioDoToken(token);
    if (!u) return null;
    const email = (u.email || '').toLowerCase().trim();
    if (await this.repo.ehAdminGlobal(u.id, email)) return { tipo: 'global', userId: u.id, email };
    const membro = await this.repo.membroPorUserId(u.id);
    if (!membro) return null;
    const municipio = await this.repo.municipio(membro.municipio_id);
    if (!municipio || !acessoLiberado(membro, municipio)) return null;
    const visto = membro.ultimo_acesso ? new Date(membro.ultimo_acesso).getTime() : 0;
    if (Date.now() - visto > 5 * 60_000) void this.repo.registrarAcesso(membro.id).catch(() => undefined);
    return { tipo: 'membro', userId: u.id, email, membro, municipio };
  }

  me(a: Actor): Resp {
    if (ehGlobal(a)) return ok({ tipo: 'global', email: a.email });
    return ok({
      tipo: 'membro', email: a.email,
      membro: { id: a.membro.id, nome: a.membro.nome, papel: a.membro.papel, deve_trocar_senha: a.membro.deve_trocar_senha },
      municipio: { id: a.municipio.id, nome: a.municipio.nome, nome_geo: a.municipio.nome_geo, uf: a.municipio.uf },
      pode_gerenciar_membros: podeGerenciarMembros(a), papeis_criaveis: papeisCriaveis(a)
    });
  }

  // ---------- municípios (administrador Nível Taquari) ----------
  async listarMunicipios(a: Actor): Promise<Resp> {
    if (!ehGlobal(a)) return erro(403, 'Somente o administrador Nível Taquari acessa a lista de municípios.');
    return ok({ municipios: await this.repo.listarMunicipios() });
  }

  async criarMunicipio(a: Actor, i: any): Promise<Resp> {
    if (!ehGlobal(a)) return erro(403, 'Somente o administrador Nível Taquari cadastra municípios.');
    const entrada = limpar(i?.nome_geo, 80);
    const adminNome = limpar(i?.admin?.nome, 120);
    const adminEmail = limpar(i?.admin?.email, 254).toLowerCase();
    if (!entrada) return erro(400, 'Escolha o município.');
    if (adminNome.length < 2 || !EMAIL.test(adminEmail)) return erro(400, 'Informe o nome e um e-mail válido do administrador responsável.');
    const nome_geo = await this.geo.nomeCanonico(entrada);
    if (!nome_geo) return erro(400, 'Município não encontrado na base geográfica do Nível Taquari.');
    const mun = await this.repo.inserirMunicipio({ nome: limpar(i?.nome, 120) || nome_geo, nome_geo, uf: 'RS', criado_por: a.userId });
    if (mun === 'duplicado') return erro(409, 'Este município já está cadastrado.');
    await this.audit.registrar({ actor: a, acao: 'MUN_CRIAR', entidade: 'sos_municipio', municipioId: mun.id, mensagem: `Município cadastrado: ${mun.nome}`, detalhes: { nome_geo } });
    const r = await this.criarUsuarioMembro(a, mun.id, { nome: adminNome, email: adminEmail, papel: 'admin_municipal', telefone: null });
    if (r.status !== 200) return ok({ municipio: mun, admin: null, aviso: `Município cadastrado, mas o administrador não foi criado: ${r.body.error}` }, 201);
    return ok({ municipio: mun, admin: r.body.membro, senha_temporaria: r.body.senha_temporaria }, 201);
  }

  async atualizarMunicipio(a: Actor, i: any): Promise<Resp> {
    if (!ehGlobal(a)) return erro(403, 'Somente o administrador Nível Taquari altera municípios.');
    const atual = typeof i?.id === 'string' ? await this.repo.municipio(i.id) : null;
    if (!atual) return erro(404, 'Município não encontrado.');
    const patch: Partial<Municipio> = { atualizado_em: new Date().toISOString() };
    if (i.nome !== undefined) { const n = limpar(i.nome, 120); if (n.length < 2) return erro(400, 'Nome inválido.'); patch.nome = n; }
    if (i.ativo !== undefined) {
      if (typeof i.ativo !== 'boolean') return erro(400, 'Valor inválido para ativo.');
      patch.ativo = i.ativo;
      if (!i.ativo) {
        const motivo = limpar(i.motivo, 300);
        if (motivo.length < 3) return erro(400, 'Informe o motivo da suspensão.');
        patch.motivo_suspensao = motivo; patch.suspenso_em = new Date().toISOString();
      } else { patch.motivo_suspensao = null; patch.suspenso_em = null; }
    }
    const novo = await this.repo.atualizarMunicipio(atual.id, patch);
    if (!novo) return erro(404, 'Município não encontrado.');
    const acao = i.ativo === false ? 'MUN_SUSPENDER' : i.ativo === true && !atual.ativo ? 'MUN_REATIVAR' : 'MUN_EDITAR';
    await this.audit.registrar({ actor: a, acao, entidade: 'sos_municipio', municipioId: atual.id, mensagem: `${acao === 'MUN_SUSPENDER' ? 'Módulo SOS suspenso' : acao === 'MUN_REATIVAR' ? 'Módulo SOS reativado' : 'Dados alterados'}: ${novo.nome}`, detalhes: { antes: { nome: atual.nome, ativo: atual.ativo }, motivo: patch.motivo_suspensao ?? null } });
    return ok({ municipio: novo });
  }

  // ---------- usuários do município ----------
  async listarMembros(a: Actor, municipioId?: string | null): Promise<Resp> {
    const alvo = resolverMunicipioAlvo(a, municipioId);
    if (ehFalha(alvo)) return erro(alvo.status, alvo.erro);
    const mun = await this.repo.municipio(alvo.id);
    if (!mun) return erro(404, 'Município não encontrado.');
    return ok({ municipio: { id: mun.id, nome: mun.nome, ativo: mun.ativo }, membros: (await this.repo.listarMembros(alvo.id)).map(publico) });
  }

  async criarMembro(a: Actor, i: any): Promise<Resp> {
    const alvo = resolverMunicipioAlvo(a, i?.municipio_id);
    if (ehFalha(alvo)) return erro(alvo.status, alvo.erro);
    const mun = await this.repo.municipio(alvo.id);
    if (!mun) return erro(404, 'Município não encontrado.');
    const papel = i?.papel as Papel;
    if (!PAPEIS.includes(papel) || !podeDefinirPapel(a, papel)) return erro(403, 'Você não pode criar usuários com este perfil.');
    const nome = limpar(i?.nome, 120);
    const email = limpar(i?.email, 254).toLowerCase();
    const telefone = limpar(i?.telefone, 30) || null;
    if (nome.length < 2) return erro(400, 'Informe o nome da pessoa.');
    if (!EMAIL.test(email)) return erro(400, 'Informe um e-mail válido.');
    return this.criarUsuarioMembro(a, mun.id, { nome, email, papel, telefone });
  }

  private async criarUsuarioMembro(a: Actor, municipioId: string, d: { nome: string; email: string; papel: Papel; telefone: string | null }): Promise<Resp> {
    const senha = senhaTemporaria();
    const u = await this.auth.criarUsuario(d.email, senha, d.nome);
    if (u === 'existe') return erro(409, 'Já existe um usuário com este e-mail.');
    if (u === 'falha') return erro(502, 'Não foi possível criar o login agora. Tente de novo.');
    const m = await this.repo.inserirMembro({ municipio_id: municipioId, user_id: u.id, nome: d.nome, email: d.email, telefone: d.telefone, papel: d.papel, ativo: true, deve_trocar_senha: true, criado_por: a.userId });
    if (m === 'duplicado') { await this.auth.removerUsuario(u.id).catch(() => undefined); return erro(409, 'Já existe um usuário com este e-mail.'); }
    await this.audit.registrar({ actor: a, acao: 'MEMBRO_CRIAR', entidade: 'sos_membro', municipioId, mensagem: `Usuário cadastrado: ${d.nome} (${d.papel})`, detalhes: { membro_id: m.id, papel: d.papel, email: d.email } });
    return ok({ membro: publico(m), senha_temporaria: senha }, 200);
  }

  private async carregarAlvo(a: Actor, id: unknown): Promise<{ ok: true; m: Membro } | { ok: false; r: Resp }> {
    if (!podeGerenciarMembros(a)) return { ok: false, r: erro(403, 'Você não tem permissão para esta operação.') };
    const m = typeof id === 'string' ? await this.repo.membro(id) : null;
    if (!m) return { ok: false, r: erro(404, 'Usuário não encontrado.') };
    const p = podeAgirSobreMembro(a, m);
    if (ehFalha(p)) return { ok: false, r: erro(p.status, p.erro) };
    return { ok: true, m };
  }

  async atualizarMembro(a: Actor, i: any): Promise<Resp> {
    const t = await this.carregarAlvo(a, i?.id);
    if (ehFalha(t)) return t.r;
    const m = t.m;
    const patch: Partial<Membro> = {};
    if (i.nome !== undefined) { const n = limpar(i.nome, 120); if (n.length < 2) return erro(400, 'Nome inválido.'); patch.nome = n; }
    if (i.telefone !== undefined) patch.telefone = limpar(i.telefone, 30) || null;
    if (i.papel !== undefined) {
      if (!PAPEIS.includes(i.papel) || !podeDefinirPapel(a, i.papel)) return erro(403, 'Você não pode definir este perfil.');
      patch.papel = i.papel;
    }
    let mudouAtivo = false;
    if (i.ativo !== undefined) {
      if (typeof i.ativo !== 'boolean') return erro(400, 'Valor inválido para ativo.');
      if (i.ativo !== m.ativo) { patch.ativo = i.ativo; patch.desativado_em = i.ativo ? null : new Date().toISOString(); mudouAtivo = true; }
    }
    if (Object.keys(patch).length === 0) return ok({ membro: publico(m) });
    // Bloqueia/libera o login no Supabase também (a verificação do servidor já barra; isto impede até a entrada)
    if (mudouAtivo && !(await this.auth.bloquear(m.user_id, !patch.ativo))) return erro(502, 'Não foi possível alterar o acesso agora. Tente de novo.');
    const novo = await this.repo.atualizarMembro(m.id, patch);
    if (!novo) return erro(404, 'Usuário não encontrado.');
    const acao = mudouAtivo ? (patch.ativo ? 'MEMBRO_ATIVAR' : 'MEMBRO_DESATIVAR') : 'MEMBRO_EDITAR';
    await this.audit.registrar({ actor: a, acao, entidade: 'sos_membro', municipioId: m.municipio_id, mensagem: `${acao === 'MEMBRO_ATIVAR' ? 'Usuário ativado' : acao === 'MEMBRO_DESATIVAR' ? 'Usuário desativado' : 'Usuário alterado'}: ${m.nome}`, detalhes: { membro_id: m.id, antes: { papel: m.papel, ativo: m.ativo }, depois: { papel: novo.papel, ativo: novo.ativo } } });
    return ok({ membro: publico(novo) });
  }

  async redefinirSenha(a: Actor, i: any): Promise<Resp> {
    const t = await this.carregarAlvo(a, i?.id);
    if (ehFalha(t)) return t.r;
    const senha = senhaTemporaria();
    if (!(await this.auth.trocarSenha(t.m.user_id, senha))) return erro(502, 'Não foi possível redefinir a senha agora. Tente de novo.');
    await this.repo.atualizarMembro(t.m.id, { deve_trocar_senha: true });
    await this.audit.registrar({ actor: a, acao: 'MEMBRO_SENHA', entidade: 'sos_membro', municipioId: t.m.municipio_id, mensagem: `Senha redefinida: ${t.m.nome}`, detalhes: { membro_id: t.m.id } });
    return ok({ senha_temporaria: senha });
  }

  /** O próprio usuário troca a senha temporária (ou a atual). Só afeta o próprio login. */
  async trocarMinhaSenha(a: Actor, i: any): Promise<Resp> {
    if (ehGlobal(a)) return erro(403, 'Administradores Nível Taquari trocam a senha pelo painel administrativo.');
    const nova = typeof i?.nova === 'string' ? i.nova : '';
    if (!senhaForte(nova)) return erro(400, 'A senha precisa ter pelo menos 8 caracteres, com letras e números.');
    if (!(await this.auth.trocarSenha(a.userId, nova))) return erro(502, 'Não foi possível trocar a senha agora. Tente de novo.');
    await this.repo.atualizarMembro(a.membro.id, { deve_trocar_senha: false });
    await this.audit.registrar({ actor: a, acao: 'MEMBRO_SENHA_PROPRIA', entidade: 'sos_membro', municipioId: a.municipio.id, mensagem: `Senha trocada pelo próprio usuário: ${a.membro.nome}`, detalhes: { membro_id: a.membro.id } });
    return ok({ ok: true });
  }

  async auditoria(a: Actor, municipioId?: string | null): Promise<Resp> {
    if (ehGlobal(a)) return ok({ eventos: await this.audit.listar(municipioId || null, 100) });
    if (!podeGerenciarMembros(a)) return erro(403, 'Você não tem permissão para esta operação.');
    const alvo = resolverMunicipioAlvo(a, municipioId);
    if (ehFalha(alvo)) return erro(alvo.status, alvo.erro);
    return ok({ eventos: await this.audit.listar(alvo.id, 100) });
  }
}
