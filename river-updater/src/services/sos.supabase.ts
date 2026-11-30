import fs from 'fs';
import path from 'path';
import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';
import { Membro, Municipio } from './sos.authz.js';
import { AuthAdmin, Auditoria, GeoMunicipios, SosRepo } from './sos.service.js';

/** Implementações reais (Supabase com a chave de serviço: o navegador nunca acessa estas tabelas diretamente). */
const PREFIX = 'SOS';
const db = () => SupabaseService.getClient();
const duplicado = (e: any) => /duplicate|unique/i.test(String(e?.message || ''));

export const repoSupabase: SosRepo = {
  async ehAdminGlobal(userId, email) {
    const { data: porUid } = await db().from('admin_users').select('id').eq('user_id', userId).maybeSingle();
    if (porUid) return true;
    if (!email) return false;
    // ILIKE trata % e _ como curingas: escapa para a comparação ser exata (sem diferença entre maiúsculas e minúsculas)
    const exato = email.replace(/[\\%_]/g, (c) => `\\${c}`);
    const { data: porEmail } = await db().from('admin_users').select('id').ilike('email', exato).maybeSingle();
    return !!porEmail;
  },
  async membroPorUserId(userId) {
    const { data } = await db().from('sos_membros').select('*').eq('user_id', userId).maybeSingle();
    return (data as Membro) ?? null;
  },
  async membro(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data } = await db().from('sos_membros').select('*').eq('id', id).maybeSingle();
    return (data as Membro) ?? null;
  },
  async municipio(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data } = await db().from('sos_municipios').select('*').eq('id', id).maybeSingle();
    return (data as Municipio) ?? null;
  },
  async listarMunicipios() {
    const { data: muns, error } = await db().from('sos_municipios').select('*').order('nome', { ascending: true });
    if (error) throw new Error(error.message);
    const { data: membros } = await db().from('sos_membros').select('municipio_id, ativo');
    const cont = new Map<string, { t: number; a: number }>();
    (membros || []).forEach((m: any) => { const c = cont.get(m.municipio_id) ?? { t: 0, a: 0 }; c.t += 1; if (m.ativo) c.a += 1; cont.set(m.municipio_id, c); });
    return (muns || []).map((m: any) => ({ ...m, total_membros: cont.get(m.id)?.t ?? 0, membros_ativos: cont.get(m.id)?.a ?? 0 }));
  },
  async inserirMunicipio(d) {
    const { data, error } = await db().from('sos_municipios').insert(d).select('*').single();
    if (error) { if (duplicado(error)) return 'duplicado'; throw new Error(error.message); }
    return data as Municipio;
  },
  async atualizarMunicipio(id, patch) {
    const { data, error } = await db().from('sos_municipios').update(patch).eq('id', id).select('*').maybeSingle();
    if (error) throw new Error(error.message);
    return (data as Municipio) ?? null;
  },
  async listarMembros(municipioId) {
    const { data, error } = await db().from('sos_membros').select('*').eq('municipio_id', municipioId).order('criado_em', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []) as Membro[];
  },
  async inserirMembro(d) {
    const { data, error } = await db().from('sos_membros').insert(d).select('*').single();
    if (error) { if (duplicado(error)) return 'duplicado'; throw new Error(error.message); }
    return data as Membro;
  },
  async atualizarMembro(id, patch) {
    const { data, error } = await db().from('sos_membros').update(patch).eq('id', id).select('*').maybeSingle();
    if (error) throw new Error(error.message);
    return (data as Membro) ?? null;
  },
  async registrarAcesso(membroId) {
    await db().from('sos_membros').update({ ultimo_acesso: new Date().toISOString() }).eq('id', membroId);
  }
};

export const authSupabase: AuthAdmin = {
  async usuarioDoToken(token) {
    try {
      const { data, error } = await db().auth.getUser(token);
      if (error || !data?.user) return null;
      return { id: data.user.id, email: data.user.email || '' };
    } catch { return null; }
  },
  async criarUsuario(email, senha, nome) {
    const { data, error } = await db().auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { nome } });
    if (error || !data?.user) {
      if (/already|registered|exists/i.test(String(error?.message || ''))) return 'existe';
      LoggerService.warn(PREFIX, `Login não criado: ${error?.message}`);
      return 'falha';
    }
    return { id: data.user.id };
  },
  async trocarSenha(userId, senha) {
    const { error } = await db().auth.admin.updateUserById(userId, { password: senha });
    if (error) LoggerService.warn(PREFIX, `Senha não alterada: ${error.message}`);
    return !error;
  },
  async bloquear(userId, bloqueado) {
    const { error } = await db().auth.admin.updateUserById(userId, { ban_duration: bloqueado ? '876000h' : 'none' });
    if (error) LoggerService.warn(PREFIX, `Bloqueio não aplicado: ${error.message}`);
    return !error;
  },
  async removerUsuario(userId) {
    await db().auth.admin.deleteUser(userId);
  }
};

/** Auditoria na tabela audit_logs já existente (quem, o quê, município e horário). */
export const auditoriaSupabase: Auditoria = {
  async registrar({ actor, acao, entidade, mensagem, municipioId, detalhes }) {
    const { error } = await db().from('audit_logs').insert({
      user_id: actor.userId, user_email: actor.email, action: acao, entity: entidade, message: mensagem,
      details: { ...(detalhes || {}), municipio_id: municipioId, ator_tipo: actor.tipo, ator_municipio_id: actor.tipo === 'membro' ? actor.municipio.id : null }
    });
    if (error) LoggerService.warn(PREFIX, `Auditoria não gravada: ${error.message}`);
  },
  async listar(municipioId, limite) {
    let q = db().from('audit_logs').select('id, user_email, action, entity, message, details, created_at').in('entity', ['sos_municipio', 'sos_membro']).order('created_at', { ascending: false }).limit(limite);
    if (municipioId) q = q.eq('details->>municipio_id', municipioId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data || [];
  }
};

/** Nomes dos municípios nos polígonos do site (public/geo/bacia-guaiba-regiao.json, o mesmo arquivo da identificação municipal). */
let nomes: Map<string, string> | null = null;
const carregarNomes = (): Map<string, string> | null => {
  if (nomes) return nomes;
  for (const base of ['dist', 'public']) {
    const arq = path.resolve(process.cwd(), base, 'geo', 'bacia-guaiba-regiao.json');
    try {
      const j = JSON.parse(fs.readFileSync(arq, 'utf8'));
      const m = new Map<string, string>();
      for (const f of j.features || []) if (!f.properties?.isBasinOutline && f.properties?.nome) m.set(String(f.properties.nome).toLowerCase(), String(f.properties.nome));
      if (m.size) { nomes = m; return m; }
    } catch { /* tenta o próximo */ }
  }
  LoggerService.warn(PREFIX, 'Arquivo de municípios não encontrado: nomes não serão conferidos');
  return null;
};
export const geoSupabase: GeoMunicipios = {
  async nomeCanonico(nome) {
    const m = carregarNomes();
    if (!m) return nome; // sem o arquivo (ambiente incomum) não bloqueia o cadastro
    return m.get(nome.trim().toLowerCase()) ?? null;
  }
};
