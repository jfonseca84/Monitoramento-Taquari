import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';

/**
 * Contagem do aplicativo instalado e resumo para o administrador.
 * Só entram aparelhos que ABREM O SITE PELO ÍCONE DO APLICATIVO (ou que o navegador avisou que instalaram), com um código aleatório guardado
 * no próprio aparelho. Não há nome, telefone, localização nem IP. Visitantes comuns do site não são registrados.
 */
const PREFIX = 'APP';
export type Platform = 'android' | 'ios' | 'desktop' | 'outro';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isDeviceId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** A plataforma vem do navegador que fez o pedido (o cliente não escolhe) */
export function platformOf(userAgent: string): Platform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  if (/Android/i.test(userAgent)) return 'android';
  if (/Windows|Macintosh|Linux|CrOS/i.test(userAgent)) return 'desktop';
  return 'outro';
}

const lastPing = new Map<string, number>(); // evita gravar o mesmo aparelho mais de uma vez a cada 10 min
const PING_EVERY_MS = 10 * 60_000;

export class AppStatsService {
  /** Registra abertura pelo ícone ('open') ou instalação ('installed'). Devolve false se o pedido foi recusado. */
  static async ping(input: any, userAgent: string, now: number = Date.now()): Promise<boolean> {
    const id = input?.deviceId;
    const event = input?.event === 'installed' ? 'installed' : 'open';
    if (!isDeviceId(id)) return false;
    const last = lastPing.get(id) ?? 0;
    if (event === 'open' && now - last < PING_EVERY_MS) return true; // já registrado há pouco
    if (lastPing.size > 50_000) lastPing.clear();
    lastPing.set(id, now);
    const client = SupabaseService.getClient();
    const iso = new Date(now).toISOString();
    const { data: cur } = await client.from('app_devices').select('opens, installed_at, first_app_open').eq('device_id', id.toLowerCase()).maybeSingle();
    const row: Record<string, any> = {
      device_id: id.toLowerCase(), platform: platformOf(userAgent), updated_at: iso,
      installed_at: cur?.installed_at ?? (event === 'installed' ? iso : null),
      first_app_open: cur?.first_app_open ?? (event === 'open' ? iso : null),
      opens: (cur?.opens ?? 0) + (event === 'open' ? 1 : 0)
    };
    if (event === 'open') row.last_app_open = iso;
    const { error } = await client.from('app_devices').upsert(row, { onConflict: 'device_id' });
    if (error) { LoggerService.warn(PREFIX, `Registro do aparelho falhou: ${error.message}`); return false; }
    return true;
  }

  /** Números para a aba Alertas do administrador */
  static async summary(now: number = Date.now()) {
    const client = SupabaseService.getClient();
    const since = (days: number) => new Date(now - days * 86_400_000).toISOString();
    const n = async (q: PromiseLike<{ count: number | null; error: any }>): Promise<number> => { const r = await q; return r.error ? 0 : r.count ?? 0; };
    const dev = () => client.from('app_devices').select('device_id', { count: 'exact', head: true });
    const sub = () => client.from('push_subscriptions').select('id', { count: 'exact', head: true });
    const help = () => client.from('help_requests').select('id', { count: 'exact', head: true });
    const [total, a7, a30, android, ios, desktop, installedEvt, subs, subsRio, subsChuva, adminDevices, hTotal, hNovo, hContato, hEncam, hResolvido, h24] = await Promise.all([
      n(dev()), n(dev().gte('last_app_open', since(7))), n(dev().gte('last_app_open', since(30))),
      n(dev().eq('platform', 'android')), n(dev().eq('platform', 'ios')), n(dev().eq('platform', 'desktop')),
      n(dev().not('installed_at', 'is', null)),
      n(sub().eq('active', true)), n(sub().eq('active', true).contains('topics', ['rio'])), n(sub().eq('active', true).contains('topics', ['chuva'])), n(sub().contains('topics', ['ajuda'])),
      n(help()), n(help().eq('status', 'novo')), n(help().eq('status', 'em_contato')), n(help().eq('status', 'encaminhado')), n(help().eq('status', 'resolvido')), n(help().gte('created_at', since(1)))
    ]);
    return {
      app: { total, active7: a7, active30: a30, android, ios, desktop, installedEvent: installedEvt },
      push: { active: subs, rio: subsRio, chuva: subsChuva, adminDevices },
      help: { total: hTotal, novo: hNovo, emContato: hContato, encaminhado: hEncam, resolvido: hResolvido, last24h: h24 }
    };
  }
}
