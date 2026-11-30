/**
 * SOS municipal, Fase 1: regras de permissão e de isolamento entre municípios (puras, sem banco, fáceis de testar).
 * Toda decisão de acesso do servidor passa por aqui. O navegador NUNCA decide município ou papel: eles vêm do cadastro, a partir do login
 * validado (Supabase Auth). Um valor de município enviado na requisição só é aceito se for o do próprio usuário (ou se for o administrador global).
 */

export const PAPEIS = ['admin_municipal', 'coordenador', 'operador', 'integrante'] as const;
export type Papel = (typeof PAPEIS)[number];

export interface Municipio {
  id: string; nome: string; nome_geo: string; uf: string; ativo: boolean;
  motivo_suspensao: string | null; suspenso_em: string | null; criado_em: string; criado_por: string | null; atualizado_em: string;
}
export interface Membro {
  id: string; municipio_id: string; user_id: string; nome: string; email: string; telefone: string | null; papel: Papel;
  ativo: boolean; deve_trocar_senha: boolean; criado_em: string; criado_por: string | null; desativado_em: string | null; ultimo_acesso: string | null;
}

export type Actor =
  | { tipo: 'global'; userId: string; email: string }
  | { tipo: 'membro'; userId: string; email: string; membro: Membro; municipio: Municipio };

export const ehGlobal = (a: Actor): a is Extract<Actor, { tipo: 'global' }> => a.tipo === 'global';
export const ehAdminMunicipal = (a: Actor): boolean => a.tipo === 'membro' && a.membro.papel === 'admin_municipal';

/**
 * Regra central do isolamento: o ator pode acessar dados deste município?
 * Administrador global: todos. Usuário municipal: SOMENTE o município a que está vinculado (e que esteja ativo).
 * Toda consulta de chamados das próximas fases deve passar por esta função (ou por `municipioDoAtor`) antes de tocar no banco.
 */
export const podeAcessarMunicipio = (a: Actor, municipioId: string | null | undefined): boolean => {
  if (ehGlobal(a)) return true;
  return !!municipioId && a.municipio.id === municipioId && a.municipio.ativo;
};

/** Município que filtra as consultas do ator: o do próprio usuário. null = administrador global (sem filtro). */
export const municipioDoAtor = (a: Actor): string | null => (ehGlobal(a) ? null : a.municipio.id);

/** Quem pode listar e gerenciar usuários: administrador Nível Taquari (qualquer município) e administrador municipal (só o seu). */
export const podeGerenciarMembros = (a: Actor): boolean => ehGlobal(a) || ehAdminMunicipal(a);

/** Papéis que o ator pode CRIAR. O administrador municipal não cria outro administrador municipal (evita escalada de privilégio). */
export const papeisCriaveis = (a: Actor): Papel[] => {
  if (ehGlobal(a)) return [...PAPEIS];
  if (ehAdminMunicipal(a)) return ['coordenador', 'operador', 'integrante'];
  return [];
};

/** Qual município a operação atinge. Usuário municipal: SEMPRE o próprio (o valor enviado é ignorado se igual, e RECUSADO se for outro). */
export const resolverMunicipioAlvo = (a: Actor, enviado?: string | null): { ok: true; id: string } | { ok: false; status: number; erro: string } => {
  if (ehGlobal(a)) {
    if (!enviado) return { ok: false, status: 400, erro: 'Informe o município.' };
    return { ok: true, id: enviado };
  }
  if (!podeGerenciarMembros(a)) return { ok: false, status: 403, erro: 'Você não tem permissão para esta operação.' };
  if (enviado && enviado !== a.municipio.id) return { ok: false, status: 403, erro: 'Você não tem permissão para acessar outro município.' };
  return { ok: true, id: a.municipio.id };
};

/** Pode o ator agir (editar, ativar, desativar, redefinir senha) sobre este membro? De outro município: tratado como inexistente (não revela que existe). */
export const podeAgirSobreMembro = (a: Actor, alvo: Membro): { ok: true } | { ok: false; status: number; erro: string } => {
  if (ehGlobal(a)) return { ok: true };
  if (!ehAdminMunicipal(a)) return { ok: false, status: 403, erro: 'Você não tem permissão para esta operação.' };
  if (alvo.municipio_id !== a.municipio.id) return { ok: false, status: 404, erro: 'Usuário não encontrado.' };
  if (alvo.user_id === a.userId) return { ok: false, status: 403, erro: 'Você não pode alterar o seu próprio acesso. Peça a outro administrador.' };
  if (alvo.papel === 'admin_municipal') return { ok: false, status: 403, erro: 'Somente o administrador Nível Taquari altera um administrador municipal.' };
  return { ok: true };
};

/** O papel novo é permitido para o ator? */
export const podeDefinirPapel = (a: Actor, papel: Papel): boolean => papeisCriaveis(a).includes(papel);

/** Acesso liberado só se o usuário E o município estiverem ativos. */
export const acessoLiberado = (m: Pick<Membro, 'ativo'>, mun: Pick<Municipio, 'ativo'>): boolean => m.ativo && mun.ativo;

/** Distingue o resultado de falha dos resultados `{ ok: ... }` acima (o compilador do projeto não estreita `!r.ok` sozinho). */
export const ehFalha = <T extends { ok: boolean }>(r: T): r is Extract<T, { ok: false }> => r.ok === false;
