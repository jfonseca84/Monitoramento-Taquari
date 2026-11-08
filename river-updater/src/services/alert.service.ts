import { LoggerService } from '../logs/logger.service.js';

/**
 * Alertas de falha e recuperação por e-mail, com deduplicação e proteção contra excesso.
 *
 * Configuração (todas OPCIONAIS; sem as três primeiras o worker só REGISTRA os alertas no log e em /health, não envia nada):
 *   ALERT_EMAIL_TO       destinatário(s), separados por vírgula
 *   ALERT_EMAIL_FROM     remetente (precisa ser um endereço/domínio verificado no provedor)
 *   ALERT_EMAIL_API_KEY  chave do provedor de e-mail (Resend, https://resend.com). NUNCA é registrada nem exposta
 *   ALERT_EMAIL_PROVIDER 'resend' (padrão; único suportado por enquanto)
 *   ALERT_REPEAT_MIN     lembrete se o problema continuar (padrão 360 = 6 h); antes disso o mesmo alerta não é reenviado
 *   ALERT_MAX_PER_HOUR   teto de e-mails por hora (padrão 6); o excedente vira um resumo no horário seguinte
 *
 * Regras: uma fonte que oscila (cai e volta em poucos minutos) NÃO gera e-mail: a falha só é anunciada se persistir (ALERT_SOURCE_PERSIST_MIN, padrão 10 min);
 * um alerta de FALHA por chave (fonte/componente); nada de repetição enquanto o problema continuar (só o lembrete);
 * um e-mail de RECUPERAÇÃO quando a mesma chave volta ao normal, e só se a falha tinha sido anunciada.
 * A queda do PRÓPRIO worker não pode ser avisada por ele: ver .github/workflows/monitor-site.yml (monitoramento externo independente).
 */
const PREFIX = 'ALERTA';
const REQ_TIMEOUT_MS = 10_000;

interface OpenAlert { title: string; since: number; lastSentAt: number; suppressed: number }
interface Pending { subject: string; text: string }

const num = (name: string, def: number): number => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : def; };

export class AlertService {
  private static open = new Map<string, OpenAlert>();
  /** falhas ainda em observação: só viram alerta se persistirem (afterMs) sem uma recuperação no meio */
  private static pending = new Map<string, number>();
  private static sentTimes: number[] = [];
  /** histórico de incidentes (os últimos 50; some ao reiniciar o worker) */
  private static history: { at: string; tipo: 'falha' | 'lembrete' | 'recuperacao'; key: string; title: string; enviado: boolean }[] = [];
  private static backlog: Pending[] = [];
  private static stats = { sent: 0, failed: 0, suppressed: 0, queued: 0, recoveries: 0, lastError: '', lastSentAt: '' };

  static config() {
    const to = (process.env.ALERT_EMAIL_TO || '').split(',').map((x) => x.trim()).filter(Boolean);
    const from = (process.env.ALERT_EMAIL_FROM || '').trim();
    const key = process.env.ALERT_EMAIL_API_KEY || '';
    const provider = (process.env.ALERT_EMAIL_PROVIDER || 'resend').toLowerCase();
    const missing = [!to.length && 'ALERT_EMAIL_TO', !from && 'ALERT_EMAIL_FROM', !key && 'ALERT_EMAIL_API_KEY'].filter(Boolean) as string[];
    return { to, from, key, provider, missing, enabled: missing.length === 0 && provider === 'resend' };
  }

  /** Falha detectada. Reenvia só como lembrete (ALERT_REPEAT_MIN). */
  static down(key: string, title: string, detail: string, now: number = Date.now(), opts: { afterMs?: number } = {}): void {
    const repeatMs = num('ALERT_REPEAT_MIN', 360) * 60_000;
    const cur = this.open.get(key);
    if (opts.afterMs && !cur) {
      const first = this.pending.get(key);
      if (first === undefined) { this.pending.set(key, now); return; }
      if (now - first < opts.afterMs) return;
      this.pending.delete(key);
    }
    if (cur && now - cur.lastSentAt < repeatMs) { cur.suppressed++; this.stats.suppressed++; return; }
    this.open.set(key, { title, since: cur?.since ?? now, lastSentAt: now, suppressed: 0 });
    LoggerService.warn(PREFIX, `FALHA ${key}: ${title}`);
    this.record(now, cur ? 'lembrete' : 'falha', key, title);
    void this.deliver({ subject: `[Nível Rio Taquari] FALHA: ${title}`, text: `${title}\n\n${detail}\n\nChave: ${key}\nDesde: ${new Date(cur?.since ?? now).toISOString()}\n${cur ? `Lembrete (alertas repetidos suprimidos: ${cur.suppressed}).\n` : ''}\nEste aviso é técnico e automático. O sistema não é um serviço oficial de alerta.` }, now);
  }

  /** Normalizou. Só avisa se a falha tinha sido anunciada. */
  static up(key: string, title: string, detail = '', now: number = Date.now()): void {
    this.pending.delete(key);
    const cur = this.open.get(key);
    if (!cur) return;
    this.open.delete(key);
    this.stats.recoveries++;
    LoggerService.info(PREFIX, `RECUPERADO ${key}: ${title}`);
    this.record(now, 'recuperacao', key, title);
    void this.deliver({ subject: `[Nível Rio Taquari] RECUPERADO: ${title}`, text: `${title}\n\n${detail}\n\nChave: ${key}\nFalha desde: ${new Date(cur.since).toISOString()}\nRecuperado em: ${new Date(now).toISOString()}\n` }, now);
  }

  /** Há um incidente ANUNCIADO e ainda aberto para esta chave? */
  static isOpen(key: string): boolean { return this.open.has(key); }

  /** A condição deixou de existir antes de virar alerta: descarta a observação em andamento (a persistência recomeça do zero). */
  static clearPending(key: string): void { this.pending.delete(key); }

  private static record(now: number, tipo: 'falha' | 'lembrete' | 'recuperacao', key: string, title: string): void {
    this.history.push({ at: new Date(now).toISOString(), tipo, key, title, enviado: this.config().enabled });
    if (this.history.length > 50) this.history.shift();
  }

  private static async deliver(p: Pending, now: number): Promise<void> {
    // teto por hora: o excedente espera e sai num único resumo
    this.sentTimes = this.sentTimes.filter((t) => now - t < 3600_000);
    const cfg = this.config();
    if (this.sentTimes.length >= num('ALERT_MAX_PER_HOUR', 6)) { this.backlog.push(p); this.stats.queued++; return; }
    this.sentTimes.push(now);
    if (!cfg.enabled) return; // sem configuração: fica só no log e em /health (informado em getStats().missing)
    await this.send(cfg, p);
  }

  /** Envia o resumo do que ficou na fila (chamado pelo monitor, no máximo uma vez por hora). */
  static async flushBacklog(now: number = Date.now()): Promise<void> {
    if (!this.backlog.length) return;
    this.sentTimes = this.sentTimes.filter((t) => now - t < 3600_000);
    if (this.sentTimes.length >= num('ALERT_MAX_PER_HOUR', 6)) return;
    const items = this.backlog.splice(0);
    this.sentTimes.push(now);
    const cfg = this.config();
    if (!cfg.enabled) return;
    await this.send(cfg, { subject: `[Nível Rio Taquari] Resumo de ${items.length} aviso(s)`, text: items.map((i) => `• ${i.subject}\n${i.text}`).join('\n\n---\n\n') });
  }

  private static async send(cfg: ReturnType<typeof AlertService.config>, p: Pending): Promise<void> {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), REQ_TIMEOUT_MS);
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', signal: c.signal,
        headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: cfg.from, to: cfg.to, subject: p.subject, text: p.text })
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.stats.sent++; this.stats.lastSentAt = new Date().toISOString(); this.stats.lastError = '';
    } catch (err: any) {
      this.stats.failed++;
      this.stats.lastError = err?.name === 'AbortError' ? 'timeout' : String(err?.message || err).slice(0, 80); // nunca inclui a chave
      LoggerService.warn(PREFIX, `Envio do e-mail falhou: ${this.stats.lastError}`);
    } finally { clearTimeout(t); }
  }

  private static lastTestAt = 0;

  /** Envio de TESTE (um e-mail identificado como teste, direto ao provedor). Não abre alerta, não entra na deduplicação nem no teto por hora. No máximo 1 a cada 5 min. */
  static async sendTest(now: number = Date.now()): Promise<{ ok: boolean; reason?: string }> {
    const cfg = this.config();
    if (!cfg.enabled) return { ok: false, reason: `não configurado (faltam: ${cfg.missing.join(', ') || 'provedor inválido'})` };
    if (now - this.lastTestAt < 5 * 60_000) return { ok: false, reason: 'teste recente; aguarde 5 minutos' };
    this.lastTestAt = now;
    const failedBefore = this.stats.failed;
    await this.send(cfg, { subject: '[Nível Rio Taquari] TESTE do envio de alertas', text: `Este é um e-mail de TESTE do envio de alertas (${new Date(now).toISOString()}).\n\nNenhuma falha real foi detectada. Se você recebeu esta mensagem, o envio por e-mail está funcionando.\n\nEste aviso é técnico e automático. O sistema não é um serviço oficial de alerta.` });
    return this.stats.failed > failedBefore ? { ok: false, reason: this.stats.lastError || 'falha no envio' } : { ok: true };
  }

  static getStats() {
    const cfg = this.config();
    return {
      enabled: cfg.enabled, missing: cfg.missing, to: cfg.to.length, ...this.stats,
      open: Array.from(this.open.entries()).map(([key, a]) => ({ key, title: a.title, since: new Date(a.since).toISOString(), suppressed: a.suppressed })),
      queuedNow: this.backlog.length,
      history: this.history.slice(-20).reverse()
    };
  }

  /** Só para testes */
  static _reset(): void { this.open.clear(); this.pending.clear(); this.history = []; this.sentTimes = []; this.backlog = []; this.stats = { sent: 0, failed: 0, suppressed: 0, queued: 0, recoveries: 0, lastError: '', lastSentAt: '' }; }
}
