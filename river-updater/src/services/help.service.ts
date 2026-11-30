import crypto from 'crypto';
import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';
import { PushService } from './push.service.js';

/**
 * Pedidos de ajuda ("Pedir ajuda" no site). A pessoa informa nome, WhatsApp, uma frase e (opcional) a localização; a equipe é avisada
 * por notificação no celular dos administradores e atende pelo WhatsApp ou repassa à Defesa Civil.
 * O site NÃO substitui os números oficiais (199, 193, 190): a tela deixa isso claro.
 * Proteções: validação de tudo que chega, no máximo 3 pedidos por hora e 8 por dia por aparelho/rede (IP guardado só como resumo),
 * 3 por hora para o mesmo WhatsApp e um teto geral por hora.
 */
const PREFIX = 'AJUDA';
export const HELP_STATUSES = ['novo', 'em_contato', 'encaminhado', 'resolvido', 'descartado'] as const;
export type HelpStatus = (typeof HELP_STATUSES)[number];

const PER_IP_HOUR = 3;
const PER_IP_DAY = 8;
const PER_PHONE_HOUR = 3;
const GLOBAL_HOUR = 300;

const salt = () => process.env.HELP_HASH_SALT || process.env.VAPID_PRIVATE_KEY || 'nivel-taquari-ajuda';
export const hashIp = (ip: string): string => crypto.createHash('sha256').update(`${salt()}|${ip}`).digest('hex').slice(0, 32);

/** Normaliza para só dígitos com 55 na frente. Aceita (51) 99999-9999, 51999999999, +55 51 99999-9999. Devolve null se não parecer um telefone do Brasil. */
export function normalizeWhatsapp(raw: unknown): string | null {
  const d = String(raw ?? '').replace(/\D+/g, '');
  const n = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d;
  if (n.length < 10 || n.length > 11) return null;
  if (!/^[1-9][1-9]/.test(n)) return null; // DDD válido (11 a 99)
  if (n.length === 11 && n[2] !== '9') return null; // celular começa com 9 depois do DDD
  return '55' + n;
}

const clean = (v: unknown, max: number): string => String(v ?? '').replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v: unknown): number | null => { const n = Number(v); return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : null; };

export interface HelpInput { name?: unknown; whatsapp?: unknown; message?: unknown; latitude?: unknown; longitude?: unknown; accuracy?: unknown; address?: unknown; city?: unknown; consent?: unknown; website?: unknown }
export type ValidHelp = { name: string; whatsapp: string; message: string | null; latitude: number | null; longitude: number | null; accuracy_m: number | null; address_text: string | null; city_slug: string | null };

/** Valida e limpa o que a pessoa enviou. Devolve o pedido limpo ou o motivo da recusa. */
export function validateHelp(input: HelpInput): { ok: true; value: ValidHelp } | { ok: false; error: string } {
  if (clean(input?.website, 50)) return { ok: false, error: 'Pedido inválido' }; // campo-isca: só robôs preenchem
  if (input?.consent !== true) return { ok: false, error: 'É preciso concordar com o uso dos dados para enviar o pedido' };
  const name = clean(input?.name, 80);
  if (name.length < 2) return { ok: false, error: 'Informe seu nome' };
  const whatsapp = normalizeWhatsapp(input?.whatsapp);
  if (!whatsapp) return { ok: false, error: 'Informe um WhatsApp válido, com DDD' };
  const lat = num(input?.latitude), lon = num(input?.longitude);
  const hasPos = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const message = clean(input?.message, 500) || null;
  const address = clean(input?.address, 200) || null;
  if (!hasPos && !address) return { ok: false, error: 'Compartilhe sua localização ou escreva a rua e o bairro' };
  const acc = num(input?.accuracy);
  const city = clean(input?.city, 60).toLowerCase();
  return {
    ok: true,
    value: {
      name, whatsapp, message,
      latitude: hasPos ? lat : null, longitude: hasPos ? lon : null,
      accuracy_m: hasPos && acc !== null && acc >= 0 && acc < 1e6 ? acc : null,
      address_text: address,
      city_slug: /^[a-z0-9-]{1,60}$/.test(city) ? city : null
    }
  };
}

const protocol = (): string => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem letras e números parecidos (I, O, 0, 1)
  const bytes = crypto.randomBytes(6);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
};

const sinceIso = (ms: number) => new Date(Date.now() - ms).toISOString();
const UNAVAILABLE = 'Não foi possível enviar agora. Se for urgente, ligue 199 (Defesa Civil) ou 193 (Bombeiros).';

export class HelpService {
  /** Registra o pedido (já com ip/agent). Devolve o protocolo ou o erro e o código HTTP sugerido. */
  static async create(input: HelpInput, ip: string, userAgent: string): Promise<{ ok: true; protocol: string } | { ok: false; status: number; error: string }> {
    const v = validateHelp(input);
    if ('error' in v) return { ok: false, status: 400, error: v.error };
    const client = SupabaseService.getClient();
    const ipHash = hashIp(ip);
    try {
      const hourAgo = sinceIso(3600_000), dayAgo = sinceIso(24 * 3600_000);
      const count = (q: any) => q.select('id', { count: 'exact', head: true });
      const [h, d, p, g] = await Promise.all([
        count(client.from('help_requests')).eq('ip_hash', ipHash).gte('created_at', hourAgo),
        count(client.from('help_requests')).eq('ip_hash', ipHash).gte('created_at', dayAgo),
        count(client.from('help_requests')).eq('whatsapp', v.value.whatsapp).gte('created_at', hourAgo),
        count(client.from('help_requests')).gte('created_at', hourAgo)
      ]);
      if ((h.count ?? 0) >= PER_IP_HOUR || (d.count ?? 0) >= PER_IP_DAY || (p.count ?? 0) >= PER_PHONE_HOUR) {
        return { ok: false, status: 429, error: 'Você já enviou pedidos recentemente. Se for urgente, ligue 199 (Defesa Civil) ou 193 (Bombeiros).' };
      }
      if ((g.count ?? 0) >= GLOBAL_HOUR) return { ok: false, status: 503, error: 'Estamos recebendo muitos pedidos agora. Se for urgente, ligue 199 ou 193.' };
    } catch (e: any) {
      LoggerService.warn(PREFIX, `Conferência de limites falhou: ${e?.message || e}`);
    }
    let code = protocol();
    for (let attempt = 0; attempt < 3; attempt++) {
      const { error } = await client.from('help_requests').insert({
        protocol: code, ...v.value, consent_at: new Date().toISOString(), ip_hash: ipHash, user_agent: userAgent.slice(0, 200) || null
      });
      if (!error) {
        LoggerService.info(PREFIX, `Pedido de ajuda ${code} recebido`);
        void this.notifyAdmins(code, v.value);
        return { ok: true, protocol: code };
      }
      if (/duplicate|unique/i.test(error.message)) { code = protocol(); continue; }
      LoggerService.error(PREFIX, `Pedido não gravado: ${error.message}`);
      return { ok: false, status: 500, error: UNAVAILABLE };
    }
    return { ok: false, status: 500, error: UNAVAILABLE };
  }

  private static async notifyAdmins(code: string, v: ValidHelp): Promise<void> {
    try {
      const first = v.name.split(' ')[0];
      await PushService.notifyAdmins({
        title: `🆘 Pedido de ajuda: ${first}`,
        body: `${v.message ? v.message.slice(0, 90) : 'Sem mensagem.'} · Protocolo ${code}`,
        url: `/?ajuda=${code}`,
        tag: `ajuda-${code}`
      });
    } catch (e: any) {
      LoggerService.warn(PREFIX, `Aviso aos administradores falhou: ${e?.message || e}`);
    }
  }

  /** Lista para o painel (só administradores): os abertos primeiro, depois por data (mais novos antes). */
  static async list(status?: string): Promise<any[]> {
    let q = SupabaseService.getClient().from('help_requests')
      .select('id, protocol, name, whatsapp, message, latitude, longitude, accuracy_m, address_text, city_slug, status, notes, created_at, updated_at, contacted_at, resolved_at, encerrado_at, user_agent')
      .order('created_at', { ascending: false }).limit(300);
    if (status && (HELP_STATUSES as readonly string[]).includes(status)) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const rank = (s: string) => (s === 'novo' ? 0 : s === 'em_contato' ? 1 : s === 'encaminhado' ? 2 : 3);
    // Quantos pedidos esta lista tem do mesmo WhatsApp (pessoa que pediu mais de uma vez)
    const porTel = new Map<string, number>();
    (data || []).forEach((r: any) => porTel.set(r.whatsapp, (porTel.get(r.whatsapp) || 0) + 1));
    (data || []).forEach((r: any) => { r.mesmo_telefone = porTel.get(r.whatsapp) || 1; });
    return (data || []).sort((a: any, b: any) => rank(a.status) - rank(b.status) || (a.created_at < b.created_at ? 1 : -1));
  }

  static async update(id: unknown, patch: { status?: unknown; notes?: unknown; encerrar?: unknown; reabrir?: unknown }): Promise<boolean> {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return false;
    const client = SupabaseService.getClient();
    const upd: Record<string, any> = { updated_at: new Date().toISOString() };
    if (typeof patch.status === 'string') {
      if (!(HELP_STATUSES as readonly string[]).includes(patch.status)) return false;
      upd.status = patch.status;
      if (patch.status === 'em_contato') upd.contacted_at = new Date().toISOString();
      if (patch.status === 'resolvido' || patch.status === 'descartado') upd.resolved_at = new Date().toISOString();
    }
    if (typeof patch.notes === 'string') upd.notes = clean(patch.notes, 1000) || null;
    // Encerrar chamado: sai da lista e do mapa e vai para o histórico. Se já tinha sido encaminhado, continua como "encaminhado" (aparece em Encaminhados);
    // senão fica como "resolvido" (aparece em Atendidos). Reabrir desfaz.
    if (patch.encerrar === true || patch.reabrir === true) {
      const { data: cur } = await client.from('help_requests').select('status, contacted_at').eq('id', id).maybeSingle();
      if (!cur) return false;
      if (patch.encerrar === true) {
        const agora = new Date().toISOString();
        upd.encerrado_at = agora;
        upd.resolved_at = agora;
        if (cur.status !== 'encaminhado') upd.status = 'resolvido';
        if (!cur.contacted_at) upd.contacted_at = agora;
      } else {
        upd.encerrado_at = null;
        upd.resolved_at = null;
        if (cur.status === 'resolvido' || cur.status === 'descartado') upd.status = 'em_contato';
      }
    }
    const { error } = await client.from('help_requests').update(upd).eq('id', id);
    return !error;
  }

  /** Apaga pedidos encerrados há mais de 90 dias (privacidade). */
  static async purgeOld(): Promise<number> {
    const { data, error } = await SupabaseService.getClient().from('help_requests').delete().in('status', ['resolvido', 'descartado']).lt('resolved_at', sinceIso(90 * 24 * 3600_000)).select('id');
    if (error) { LoggerService.warn(PREFIX, `Limpeza falhou: ${error.message}`); return 0; }
    // Chamados encerrados (histórico) também seguem a retenção de 90 dias
    const enc = await SupabaseService.getClient().from('help_requests').delete().lt('encerrado_at', sinceIso(90 * 24 * 3600_000)).select('id');
    return (data?.length ?? 0) + (enc.data?.length ?? 0);
  }
}
