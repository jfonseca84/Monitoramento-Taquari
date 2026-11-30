import crypto from 'crypto';
import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';

/**
 * Painel de chamados só para visualização (Bombeiros, prefeitura...). O administrador cria um link privado; quem tem o link vê os
 * chamados EM ABERTO num mapa, sem poder mudar nada e sem acesso ao painel administrativo. O código do link é longo e aleatório;
 * no banco fica só o resumo (SHA-256). O link pode ser desativado a qualquer momento e pode ter data de validade.
 */
const PREFIX = 'PAINEL';
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const ABERTOS = ['novo', 'em_contato', 'encaminhado'];

export class PainelService {
  static async createLink(input: { label?: unknown; showPhone?: unknown; showMessage?: unknown; days?: unknown }): Promise<{ id: string; token: string } | { error: string }> {
    const label = String(input?.label ?? '').trim().slice(0, 80);
    if (label.length < 2) return { error: 'Informe quem vai usar o link (ex.: Corpo de Bombeiros).' };
    const days = Number(input?.days);
    const expires_at = Number.isFinite(days) && days > 0 && days <= 365 ? new Date(Date.now() + days * 86400_000).toISOString() : null;
    const token = crypto.randomBytes(24).toString('base64url');
    const { data, error } = await SupabaseService.getClient().from('help_viewer_links')
      .insert({ label, token_hash: sha(token), show_phone: input?.showPhone === true, show_message: input?.showMessage !== false, expires_at })
      .select('id').single();
    if (error || !data) { LoggerService.error(PREFIX, `Link não criado: ${error?.message}`); return { error: 'Não foi possível criar o link agora.' }; }
    LoggerService.info(PREFIX, `Link de visualização criado: ${label}`);
    return { id: data.id, token };
  }

  static async listLinks(): Promise<any[]> {
    const { data, error } = await SupabaseService.getClient().from('help_viewer_links')
      .select('id, label, show_phone, show_message, created_at, expires_at, revoked_at, last_used_at').order('created_at', { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return data || [];
  }

  static async revoke(id: unknown): Promise<boolean> {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return false;
    const { error } = await SupabaseService.getClient().from('help_viewer_links').update({ revoked_at: new Date().toISOString() }).eq('id', id);
    return !error;
  }

  /** Dados para a tela de visualização. Devolve null se o código não vale (inexistente, desativado ou vencido). */
  static async view(token: string): Promise<{ label: string; requests: any[] } | null> {
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
    const client = SupabaseService.getClient();
    const { data: link } = await client.from('help_viewer_links').select('id, label, show_phone, show_message, expires_at, revoked_at').eq('token_hash', sha(token)).maybeSingle();
    if (!link || link.revoked_at || (link.expires_at && new Date(link.expires_at).getTime() < Date.now())) return null;
    void client.from('help_viewer_links').update({ last_used_at: new Date().toISOString() }).eq('id', link.id).then(() => undefined, () => undefined);
    const { data, error } = await client.from('help_requests')
      .select('id, protocol, name, whatsapp, message, latitude, longitude, accuracy_m, address_text, city_slug, status, created_at')
      .in('status', ABERTOS).order('created_at', { ascending: false }).limit(300);
    if (error) throw new Error(error.message);
    const requests = (data || []).map((r: any) => ({
      id: r.id, protocol: r.protocol, name: r.name, latitude: r.latitude, longitude: r.longitude, accuracy_m: r.accuracy_m,
      address_text: r.address_text, city_slug: r.city_slug, status: r.status, created_at: r.created_at,
      message: link.show_message ? r.message : null,
      whatsapp: link.show_phone ? r.whatsapp : ''
    }));
    return { label: link.label, requests };
  }
}
