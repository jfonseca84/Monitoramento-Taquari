import * as webpush from 'web-push';
import { SupabaseService } from './supabase.service.js';
import { LoggerService } from '../logs/logger.service.js';
import { CacheService } from './cache.service.js';
import { WeatherCacheService } from './weather-cache.service.js';
import { BASIN_SLUGS, basinRainSummary, analogLevel, type BasinRain } from './basin-rain.js';

/**
 * Avisos no celular (Web Push), SEM cadastro: a pessoa ativa no site, escolhe a cidade e os tipos de aviso.
 *  - 'rio'   : o nível da cidade passou da cota de atenção, de alerta ou de inundação (e, nos casos graves, quando volta a baixar).
 *  - 'chuva' : chuva forte (laranja = atenção, vermelho = alerta) na MÉDIA de todas as estações da bacia Taquari-Antas a montante de Lajeado.
 * Só avisa quando o estado MUDA; na primeira execução apenas memoriza o estado atual (nunca dispara uma enxurrada de avisos ao ligar).
 *
 * Configuração (Railway): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY e, opcional, VAPID_SUBJECT (padrão: o endereço do site).
 * Sem as chaves, o recurso fica desligado (as rotas respondem 503 e nada é enviado). A chave privada NUNCA é registrada nem exposta.
 * Tabelas: push_subscriptions e push_state (migração 20261127000200).
 */
const PREFIX = 'PUSH';
export const PUSH_TOPICS = ['rio', 'chuva'] as const;
type Topic = (typeof PUSH_TOPICS)[number] | 'ajuda'; // 'ajuda' = pedidos de ajuda, SÓ para aparelhos de administradores (o cadastro público nunca aceita esse tipo)

// ---------- configuração ----------
const cfg = () => {
  const pub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'https://nivelriotaquari.com.br').trim();
  return { pub, priv, subject, enabled: !!pub && !!priv };
};

// Só aceitamos inscrições de serviços de push conhecidos (o servidor faz um pedido HTTPS para esse endereço: sem lista, seria uma porta aberta para atacar a rede interna)
const ALLOWED_PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
  /(^|\.)push\.apple\.com$/,
];
export const isAllowedEndpoint = (endpoint: string): boolean => {
  if (typeof endpoint !== 'string' || endpoint.length > 1200) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && ALLOWED_PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
};
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

// ---------- regras de aviso (puras, testáveis) ----------
export type RioStatus = 'normal' | 'atencao' | 'alerta' | 'inundacao';
const RANK: Record<RioStatus, number> = { normal: 0, atencao: 1, alerta: 2, inundacao: 3 };
const STATUS_LABEL: Record<RioStatus, string> = { normal: 'Normal', atencao: 'Atenção', alerta: 'Alerta', inundacao: 'Inundação' };
const THRESHOLD_KEY: Record<'atencao' | 'alerta' | 'inundacao', string> = { atencao: 'attention_level', alerta: 'alert_level', inundacao: 'flood_level' };
const fmt = (v: number) => v.toFixed(2).replace('.', ',');

/** Limites de chuva forte (mesmos do cartão de chuva do site; referência: avisos de chuva intensa do INMET). [atenção, alerta] */
export const RAIN_ALERT = { hour: [20, 40], day: [50, 100], d72: [100, 200] } as const;
const rainLevel = (mm: number | null | undefined, kind: keyof typeof RAIN_ALERT): 0 | 1 | 2 => {
  if (typeof mm !== 'number' || !isFinite(mm)) return 0;
  const [a, b] = RAIN_ALERT[kind];
  return mm >= b ? 2 : mm >= a ? 1 : 0;
};

/** icon: arquivo colorido em /push/ (cada situação tem a sua cor e o seu símbolo). O título leva a bolinha colorida e a seta, que aparecem em qualquer aparelho (inclusive iPhone, que não mostra o ícone). */
export interface PushMessage { topic: Topic; citySlug?: string; title: string; body: string; url: string; tag: string; icon: string; urgent?: boolean }
const ICON = { atencao: '/push/push-atencao.png', alerta: '/push/push-alerta.png', inundacao: '/push/push-inundacao.png', baixou: '/push/push-baixou.png', chuva: '/push/push-chuva.png' } as const;
const DOT: Record<'atencao' | 'alerta' | 'inundacao', string> = { atencao: '🟡', alerta: '🟠', inundacao: '🔴' };

/** Avisos do rio: muda de situação. state = estado anterior por chave ('rio:<slug>' -> situação). */
export function planRioMessages(cities: any[], state: Map<string, string>): { messages: PushMessage[]; newState: Map<string, string> } {
  const messages: PushMessage[] = [];
  const newState = new Map<string, string>();
  for (const c of cities) {
    const now = String(c?.status_level || '') as RioStatus;
    if (!(now in RANK) || !c.slug) continue;
    const key = `rio:${c.slug}`;
    const before = state.get(key) as RioStatus | undefined;
    newState.set(key, now);
    if (!before || !(before in RANK) || before === now) continue; // primeira vez ou sem mudança
    const level = Number(c.current_level);
    const lvl = Number.isFinite(level) ? `${fmt(level)} m` : '';
    if (RANK[now] > RANK[before] && now !== 'normal') {
      const th = Number(c[THRESHOLD_KEY[now as 'atencao' | 'alerta' | 'inundacao']]);
      const st = now as 'atencao' | 'alerta' | 'inundacao';
      messages.push({
        topic: 'rio', citySlug: c.slug, url: `/${c.slug}`, tag: `rio-${c.slug}`, icon: ICON[st],
        title: `${DOT[st]} ${c.name}: ${STATUS_LABEL[now]} ↑`,
        body: `O rio subiu${lvl ? ` para ${lvl}` : ''} e passou da cota de ${STATUS_LABEL[now].toLowerCase()}${Number.isFinite(th) && th > 0 ? ` (${fmt(th)} m)` : ''}.`
      });
    } else if (RANK[now] < RANK[before] && RANK[before] >= RANK.alerta) {
      // Só avisa a descida de situações graves (alerta ou inundação), para não incomodar com idas e vindas leves
      messages.push({
        topic: 'rio', citySlug: c.slug, url: `/${c.slug}`, tag: `rio-${c.slug}`, icon: ICON.baixou,
        title: `🟢 ${c.name}: o rio baixou ↓`,
        body: `${lvl ? `Nível em ${lvl}, baixando. ` : 'Baixando. '}Situação: ${STATUS_LABEL[now]}.`
      });
    }
  }
  return { messages, newState };
}

const RAIN_REPEAT_MS = 6 * 3600_000; // o mesmo ponto não é avisado de novo antes disso, a menos que a chuva piore de atenção para alerta

/**
 * Avisos de chuva forte nas cabeceiras. state 'chuva:<slug>' -> "nível atual|hora do último aviso|nível do último aviso".
 * Avisa quando o nível SOBE (0→atenção, 0→alerta, atenção→alerta); idas e vindas em torno do limite respeitam o intervalo de 6 h.
 */
export function planRainMessages(stations: any[], state: Map<string, string>, now: number): { messages: PushMessage[]; newState: Map<string, string> } {
  const newState = new Map<string, string>();
  const hits: { name: string; level: 1 | 2; detail: string }[] = [];
  for (const s of stations) {
    if (!s?.slug) continue;
    const l1 = rainLevel(s.rain1h, 'hour'), l24 = rainLevel(s.rain24h, 'day'), l72 = rainLevel(s.forecast72h, 'd72');
    const level = Math.max(l1, l24, l72) as 0 | 1 | 2;
    const key = `chuva:${s.slug}`;
    const prev = state.get(key);
    let sentAt = 0, sentLevel = 0;
    if (prev !== undefined) {
      const [pl, pt, psl] = prev.split('|');
      const prevLevel = Number(pl) || 0;
      sentAt = Number(pt) || 0;
      sentLevel = Number(psl) || 0;
      if (level > prevLevel && level >= 1 && (now - sentAt >= RAIN_REPEAT_MS || level > sentLevel)) {
        const detail = l24 >= l1 && l24 >= l72 && l24 > 0 ? `${Math.round(s.rain24h)} mm em 24 h`
          : l1 >= l72 && l1 > 0 ? `${Math.round(s.rain1h)} mm na última hora`
          : `${Math.round(s.forecast72h)} mm previstos em 72 h`;
        hits.push({ name: s.name, level: level as 1 | 2, detail });
        sentAt = now;
        sentLevel = level;
      }
    }
    newState.set(key, `${level}|${sentAt}|${sentLevel}`);
  }
  const messages: PushMessage[] = [];
  if (hits.length) {
    const severe = hits.some((h) => h.level === 2);
    const word = `${severe ? '🔴' : '🟠'} ${severe ? 'Chuva muito forte' : 'Chuva forte'}`;
    if (hits.length === 1) {
      messages.push({ topic: 'chuva', url: '/', tag: 'chuva', icon: ICON.chuva, title: `${word} nas cabeceiras`, body: `${hits[0].name}: ${hits[0].detail}.` });
    } else {
      const names = hits.slice(0, 2).map((h) => h.name.split(' / ')[0]).join(', ');
      messages.push({ topic: 'chuva', url: '/', tag: 'chuva', icon: ICON.chuva, title: `${word} em ${hits.length} pontos das cabeceiras`, body: `${names}${hits.length > 2 ? ` e mais ${hits.length - 2}` : ''}. Veja os detalhes no site.` });
    }
  }
  return { messages, newState };
}

/**
 * Aviso de chuva forte pela MÉDIA da bacia (todas as estações a montante de Lajeado). state 'chuva:bacia' -> "nível|hora do último aviso|nível do último aviso".
 * Mesmas regras de repetição do aviso por estação: avisa quando o nível sobe, no máximo a cada 6 h, a menos que passe de atenção para alerta.
 */
export function planBasinRainMessage(b: BasinRain, state: Map<string, string>, now0: number): { messages: PushMessage[]; newState: Map<string, string> } {
  const key = 'chuva:bacia';
  const level = b.level;
  const prev = state.get(key);
  let sentAt = 0, sentLevel = 0;
  const messages: PushMessage[] = [];
  if (prev !== undefined) {
    const [pl, pt, psl] = prev.split('|');
    const prevLevel = Number(pl) || 0;
    sentAt = Number(pt) || 0;
    sentLevel = Number(psl) || 0;
    if (level > prevLevel && level >= 1 && (now0 - sentAt >= RAIN_REPEAT_MS || level > sentLevel)) {
      const severe = level === 2;
      const an = b.analog;
      const anLvl = analogLevel(an);
      if (an && anLvl > 0 && anLvl >= Math.max(b.level1h, b.level24h, b.level72h, b.level72hObs)) {
        const d = new Date(`${an.date}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const pct = Math.round(an.ratio * 100);
        const nowMm = b.avg72h;
        messages.push({
          topic: 'chuva', url: '/', tag: 'chuva', icon: ICON.chuva,
          title: `${severe ? '🔴' : '🟠'} Chuva ${an.ratio >= 1 ? 'igual ou maior que' : 'perto de'} a da enchente de ${d}`,
          body: `Média da bacia: ${Math.round(nowMm ?? 0)} mm em 72 h (${pct}% dos ${Math.round(an.reference)} mm medidos por nós naquele nível de chuva${an.peakLajeado ? `, quando o Lajeado chegou a ${an.peakLajeado.toFixed(2).replace('.', ',')} m` : ''}).`
        });
        sentAt = now0;
        sentLevel = level;
        return { messages, newState: new Map([[key, `${level}|${sentAt}|${sentLevel}`]]) };
      }
      const top = Math.max(b.level1h, b.level24h, b.level72h, b.level72hObs);
      const detail = b.level24h === top ? `média de ${Math.round(b.avg24h ?? 0)} mm em 24 h (${b.n50} de ${b.stations} estações acima de 50 mm)`
        : b.level72hObs === top ? `média de ${Math.round(b.avg72h ?? 0)} mm nas últimas 72 h`
        : b.level1h === top ? `média de ${Math.round(b.avg1h ?? 0)} mm na última hora`
        : `média de ${Math.round(b.avgForecast72h ?? 0)} mm previstos em 72 h`;
      messages.push({
        topic: 'chuva', url: '/', tag: 'chuva', icon: ICON.chuva,
        title: `${severe ? '🔴 Chuva muito forte' : '🟠 Chuva forte'} na bacia do Taquari-Antas`,
        body: `${detail.charAt(0).toUpperCase()}${detail.slice(1)}. A água chega ao Lajeado em cerca de 1 a 2 dias.`
      });
      sentAt = now0;
      sentLevel = level;
    }
  }
  return { messages, newState: new Map([[key, `${level}|${sentAt}|${sentLevel}`]]) };
}

// ---------- serviço ----------
export class PushService {
  private static running = false;
  private static configured = false;
  /** Só para testes: troca o envio real */
  static _sender: ((sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<void>) | null = null;

  static isEnabled(): boolean { return cfg().enabled; }
  static publicKey(): string | null { const c = cfg(); return c.enabled ? c.pub : null; }

  private static ensureConfigured(): boolean {
    const c = cfg();
    if (!c.enabled) return false;
    if (!this.configured) {
      webpush.setVapidDetails(c.subject, c.pub, c.priv);
      this.configured = true;
    }
    return true;
  }

  /** Cria ou atualiza a inscrição deste aparelho. Devolve null se válida, ou o motivo da recusa. */
  static async subscribe(input: any, admin = false): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    if (!cfg().enabled) return { ok: false, status: 503, error: 'Avisos ainda não estão ativados no servidor' };
    const sub = input?.subscription;
    const endpoint = sub?.endpoint;
    const p256dh = sub?.keys?.p256dh;
    const auth = sub?.keys?.auth;
    if (!isAllowedEndpoint(endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100 || !B64URL.test(p256dh) || !B64URL.test(auth)) {
      return { ok: false, status: 400, error: 'Inscrição inválida' };
    }
    const ua = String(input?.userAgent || '').slice(0, 200);
    const client = SupabaseService.getClient();
    const { data: existing } = await client.from('push_subscriptions').select('topics, city_slug').eq('endpoint', endpoint).maybeSingle();
    const hadHelp = Array.isArray(existing?.topics) && existing!.topics.includes('ajuda');
    let topics: Topic[];
    let slug: string;
    if (admin) {
      // Aparelho de administrador (rota protegida por login): recebe os pedidos de ajuda, sem perder os avisos públicos que já tinha
      const keep = (Array.isArray(existing?.topics) ? existing!.topics : []).filter((t: string) => t !== 'ajuda') as Topic[];
      topics = [...keep, 'ajuda'];
      slug = existing?.city_slug || 'admin';
    } else {
      topics = Array.isArray(input?.topics) ? Array.from(new Set(input.topics.filter((t: any) => (PUSH_TOPICS as readonly string[]).includes(t)))) as Topic[] : [];
      if (!topics.length) return { ok: false, status: 400, error: 'Escolha ao menos um tipo de aviso' };
      slug = String(input?.city || '');
      const telemetry = await CacheService.getTelemetryData().catch(() => null);
      const known = (telemetry?.cities || []).some((c: any) => c.slug === slug);
      if (!/^[a-z0-9-]{1,60}$/.test(slug) || !known) return { ok: false, status: 400, error: 'Cidade inválida' };
      if (hadHelp) topics = [...topics, 'ajuda']; // quem já é administrador não perde o aviso de pedidos de ajuda ao mudar os avisos públicos
    }
    const { error } = await client.from('push_subscriptions').upsert(
      { endpoint, p256dh, auth, city_slug: slug, topics, user_agent: ua || null, active: true, fail_count: 0, updated_at: new Date().toISOString() },
      { onConflict: 'endpoint' }
    );
    if (error) { LoggerService.warn(PREFIX, `Inscrição não gravada: ${error.message}`); return { ok: false, status: 500, error: 'Não foi possível salvar agora' }; }
    return { ok: true };
  }

  static async unsubscribe(endpoint: any): Promise<boolean> {
    if (!isAllowedEndpoint(endpoint)) return false;
    const client = SupabaseService.getClient();
    const { data } = await client.from('push_subscriptions').select('topics').eq('endpoint', endpoint).maybeSingle();
    // Aparelho de administrador: cancelar os avisos públicos não tira o aviso de pedidos de ajuda
    if (Array.isArray(data?.topics) && data!.topics.includes('ajuda')) {
      const { error } = await client.from('push_subscriptions').update({ topics: ['ajuda'], updated_at: new Date().toISOString() }).eq('endpoint', endpoint);
      return !error;
    }
    const { error } = await client.from('push_subscriptions').delete().eq('endpoint', endpoint);
    return !error;
  }

  /** Administrador deixa de receber pedidos de ajuda neste aparelho (mantém os avisos públicos, se tinha). */
  static async unsubscribeAdmin(endpoint: any): Promise<boolean> {
    if (!isAllowedEndpoint(endpoint)) return false;
    const client = SupabaseService.getClient();
    const { data } = await client.from('push_subscriptions').select('topics').eq('endpoint', endpoint).maybeSingle();
    if (!data) return true;
    const rest = (Array.isArray(data.topics) ? data.topics : []).filter((t: string) => t !== 'ajuda');
    const { error } = rest.length
      ? await client.from('push_subscriptions').update({ topics: rest, updated_at: new Date().toISOString() }).eq('endpoint', endpoint)
      : await client.from('push_subscriptions').delete().eq('endpoint', endpoint);
    return !error;
  }

  /** Avisa os aparelhos de administradores (som e vibração fortes; o aviso fica na tela até tocarem). */
  static async notifyAdmins(m: { title: string; body: string; url: string; tag: string }): Promise<void> {
    if (!cfg().enabled) return;
    await this.send({ topic: 'ajuda', icon: ICON.inundacao, urgent: true, ...m });
  }

  private static async loadState(): Promise<Map<string, string>> {
    const { data, error } = await SupabaseService.getClient().from('push_state').select('key, value');
    if (error) throw new Error(error.message);
    return new Map((data || []).map((r: any) => [r.key, r.value]));
  }

  private static async saveState(changed: Map<string, string>, before: Map<string, string>): Promise<void> {
    const rows = [...changed].filter(([k, v]) => before.get(k) !== v).map(([key, value]) => ({ key, value, updated_at: new Date().toISOString() }));
    if (!rows.length) return;
    const { error } = await SupabaseService.getClient().from('push_state').upsert(rows, { onConflict: 'key' });
    if (error) throw new Error(error.message);
  }

  /** Chamado depois de cada ciclo da coleta: confere mudanças de situação do rio e chuva forte e avisa quem pediu. Nunca derruba o ciclo. */
  static async checkAndNotify(): Promise<void> {
    if (!cfg().enabled || this.running) return;
    this.running = true;
    try {
      const telemetry = await CacheService.getTelemetryData();
      const cities = telemetry.cities || [];
      const state = await this.loadState();
      const now = Date.now();

      const rio = planRioMessages(cities, state);
      const basinCities = cities.filter((c: any) => (BASIN_SLUGS as readonly string[]).includes(c.slug));
      const summaries = await WeatherCacheService.getHeadwaterSummaries(basinCities);
      const chuva = planBasinRainMessage(basinRainSummary(summaries), state, now);

      const newState = new Map([...rio.newState, ...chuva.newState]);
      // Primeira execução (sem nenhum estado guardado): só memoriza, não avisa ninguém
      const firstRun = state.size === 0;
      await this.saveState(newState, state);
      if (firstRun) { LoggerService.info(PREFIX, 'Estado inicial dos avisos memorizado (nenhum aviso enviado nesta primeira vez)'); return; }

      const all = [...rio.messages, ...chuva.messages];
      for (const m of all) await this.send(m);
    } catch (err: any) {
      LoggerService.warn(PREFIX, `Conferência dos avisos falhou: ${err?.message || err}`);
    } finally {
      this.running = false;
    }
  }

  private static async send(m: PushMessage): Promise<void> {
    let q = SupabaseService.getClient().from('push_subscriptions').select('id, endpoint, p256dh, auth, fail_count').eq('active', true).contains('topics', [m.topic]);
    if (m.citySlug) q = q.eq('city_slug', m.citySlug);
    const { data, error } = await q.limit(20000);
    if (error) throw new Error(error.message);
    const subs = data || [];
    if (!subs.length) return;
    if (!this.ensureConfigured() && !this._sender) return;
    const payload = JSON.stringify({ title: m.title, body: m.body, url: m.url, tag: m.tag, icon: m.icon, urgent: !!m.urgent });
    let ok = 0, gone = 0, failed = 0;
    for (let i = 0; i < subs.length; i += 25) {
      const lote = subs.slice(i, i + 25);
      await Promise.all(lote.map(async (s: any) => {
        const target = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
        try {
          if (this._sender) await this._sender(target, payload);
          else await webpush.sendNotification(target, payload, { TTL: m.urgent ? 24 * 3600 : 3 * 3600, urgency: 'high', topic: m.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'aviso' });
          ok++;
        } catch (e: any) {
          const code = e?.statusCode;
          if (code === 404 || code === 410) {
            gone++;
            await SupabaseService.getClient().from('push_subscriptions').delete().eq('id', s.id);
          } else {
            failed++;
            const n = (s.fail_count || 0) + 1;
            if (n >= 5) await SupabaseService.getClient().from('push_subscriptions').delete().eq('id', s.id);
            else await SupabaseService.getClient().from('push_subscriptions').update({ fail_count: n }).eq('id', s.id);
          }
        }
      }));
    }
    LoggerService.info(PREFIX, `Aviso "${m.title}" → ${ok} enviados, ${gone} aparelhos removidos, ${failed} falhas (de ${subs.length})`);
  }
}
