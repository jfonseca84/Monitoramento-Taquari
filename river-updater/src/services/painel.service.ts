import crypto from 'crypto';
import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';

/**
 * Painel de chamados só para visualização (Bombeiros, prefeitura...). O administrador cria um link privado COM uma senha; quem tem o
 * link e a senha vê os chamados EM ABERTO num mapa, sem poder mudar nada e sem acesso ao painel administrativo.
 * O código do link é longo e aleatório (no banco fica só o resumo SHA-256); a senha também não é guardada: só o "sal" e o resumo scrypt.
 * O link pode ser desativado a qualquer momento e pode ter data de validade. Erros de senha são limitados (5 em 10 minutos por rede e link).
 */
const PREFIX = 'PAINEL';
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const ABERTOS = ['novo', 'em_contato', 'encaminhado'];

// Letras e números sem parecidos (sem I, O, 0, 1): fácil de ditar por telefone
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const novaSenha = (): string => {
  const b = crypto.randomBytes(8);
  const s = Array.from(b, (x) => ALFABETO[x % ALFABETO.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
};
/** Ignora maiúsculas/minúsculas, espaços e hífens, para a pessoa digitar do jeito que vier no recado */
const normalizar = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const resumoSenha = (senha: string, salt: string): Buffer => crypto.scryptSync(normalizar(senha), salt, 32);

const MAX_ERROS = 5;
const JANELA_MS = 10 * 60_000;
const erros = new Map<string, { n: number; desde: number }>();
const bloqueado = (k: string): boolean => {
  const e = erros.get(k);
  if (!e) return false;
  if (Date.now() - e.desde > JANELA_MS) { erros.delete(k); return false; }
  return e.n >= MAX_ERROS;
};
const registrarErro = (k: string) => {
  const e = erros.get(k);
  if (!e || Date.now() - e.desde > JANELA_MS) erros.set(k, { n: 1, desde: Date.now() });
  else e.n += 1;
  if (erros.size > 5000) for (const [key, v] of erros) if (Date.now() - v.desde > JANELA_MS) erros.delete(key);
};

export type ViewResult =
  | { ok: true; label: string; requests: any[] }
  | { ok: false; erro: 'link' | 'senha' | 'bloqueado' };

export class PainelService {
  static async createLink(input: { label?: unknown; showPhone?: unknown; showMessage?: unknown; days?: unknown }): Promise<{ id: string; token: string; senha: string } | { error: string }> {
    const label = String(input?.label ?? '').trim().slice(0, 80);
    if (label.length < 2) return { error: 'Informe quem vai usar o link (ex.: Corpo de Bombeiros).' };
    const days = Number(input?.days);
    const expires_at = Number.isFinite(days) && days > 0 && days <= 365 ? new Date(Date.now() + days * 86400_000).toISOString() : null;
    const token = crypto.randomBytes(24).toString('base64url');
    const senha = novaSenha();
    const salt = crypto.randomBytes(16).toString('hex');
    const { data, error } = await SupabaseService.getClient().from('help_viewer_links')
      .insert({
        label, token_hash: sha(token), show_phone: input?.showPhone === true, show_message: input?.showMessage !== false, expires_at,
        password_salt: salt, password_hash: resumoSenha(senha, salt).toString('hex')
      })
      .select('id').single();
    if (error || !data) { LoggerService.error(PREFIX, `Link não criado: ${error?.message}`); return { error: 'Não foi possível criar o link agora.' }; }
    LoggerService.info(PREFIX, `Link de visualização criado: ${label}`);
    return { id: data.id, token, senha };
  }

  static async listLinks(): Promise<any[]> {
    const { data, error } = await SupabaseService.getClient().from('help_viewer_links')
      .select('id, label, show_phone, show_message, created_at, expires_at, revoked_at, last_used_at, password_hash').order('created_at', { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    // Nunca devolve o resumo da senha: só se o link tem senha ou não
    return (data || []).map(({ password_hash, ...l }: any) => ({ ...l, tem_senha: !!password_hash }));
  }

  static async revoke(id: unknown): Promise<boolean> {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return false;
    const { error } = await SupabaseService.getClient().from('help_viewer_links').update({ revoked_at: new Date().toISOString() }).eq('id', id);
    return !error;
  }

  /** Dados para a tela de visualização, depois de conferir o link e a senha. `chaveRede` identifica quem está tentando (para limitar erros). */
  static async view(token: string, senha: string, chaveRede: string): Promise<ViewResult> {
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return { ok: false, erro: 'link' };
    const hash = sha(token);
    const chave = `${chaveRede}|${hash.slice(0, 16)}`;
    if (bloqueado(chave)) return { ok: false, erro: 'bloqueado' };
    const client = SupabaseService.getClient();
    const { data: link } = await client.from('help_viewer_links')
      .select('id, label, show_phone, show_message, expires_at, revoked_at, password_salt, password_hash').eq('token_hash', hash).maybeSingle();
    if (!link || link.revoked_at || (link.expires_at && new Date(link.expires_at).getTime() < Date.now())) return { ok: false, erro: 'link' };
    if (link.password_hash && link.password_salt) {
      if (!senha) return { ok: false, erro: 'senha' }; // ainda não digitou: não conta como erro
      const esperado = Buffer.from(link.password_hash, 'hex');
      const dado = resumoSenha(senha.slice(0, 64), link.password_salt);
      if (esperado.length !== dado.length || !crypto.timingSafeEqual(esperado, dado)) { registrarErro(chave); return { ok: false, erro: 'senha' }; }
    }
    erros.delete(chave);
    void client.from('help_viewer_links').update({ last_used_at: new Date().toISOString() }).eq('id', link.id).then(() => undefined, () => undefined);
    const { data, error } = await client.from('help_requests')
      .select('id, protocol, name, whatsapp, message, latitude, longitude, accuracy_m, address_text, city_slug, status, created_at')
      .in('status', ABERTOS).is('encerrado_at', null).order('created_at', { ascending: false }).limit(300);
    if (error) throw new Error(error.message);
    const requests = (data || []).map((r: any) => ({
      id: r.id, protocol: r.protocol, name: r.name, latitude: r.latitude, longitude: r.longitude, accuracy_m: r.accuracy_m,
      address_text: r.address_text, city_slug: r.city_slug, status: r.status, created_at: r.created_at,
      message: link.show_message ? r.message : null,
      whatsapp: link.show_phone ? r.whatsapp : ''
    }));
    return { ok: true, label: link.label, requests };
  }
}
