// Portão de acesso às fontes externas (ANA, Nível Guaíba, Nível dos Rios).
//
// Por que existe: a ANA ficou lenta (7 a 27 s por consulta) e passou a devolver HTTP 429. O coletor de nível, o de vazão,
// o de chuva e o cálculo dos eventos de cheia consultavam a ANA ao mesmo tempo, cada um com suas retentativas, e se
// atrapalhavam. Aqui TODAS as consultas a uma fonte passam por um único portão, que garante:
//  - limite de consultas simultâneas por fonte, com fila (por prioridade) e sem furar a vez;
//  - deduplicação: duas consultas iguais ao mesmo tempo viram uma só;
//  - tempo máximo por consulta (a espera na fila não conta) e UMA tentativa por chamada (quem decide tentar outra fonte
//    é a cadeia de contingência, não uma retentativa cega);
//  - 429, timeout, erro de rede e HTTP 5xx abrem um disjuntor com espera crescente (backoff exponencial com sorteio) e
//    respeito ao Retry-After; com o disjuntor aberto nenhuma consulta sai (falha na hora) e, passada a espera, UMA
//    consulta de teste verifica se a fonte voltou;
//  - uma estação lenta ocupa uma vaga, não bloqueia as demais.
// Nada aqui lê ou grava no banco, e nada aqui registra cabeçalhos, chaves ou o corpo das respostas.

export type FailKind = 'timeout' | 'rate_limited' | 'http' | 'network' | 'circuit_open' | 'invalid';

export class SourceError extends Error {
  constructor(
    public readonly kind: FailKind,
    message: string,
    public readonly status?: number,
    public readonly retryAfterMs?: number
  ) {
    super(message);
    this.name = 'SourceError';
  }
}

export type BreakerState = 'closed' | 'open' | 'half-open';

export interface GateEvent {
  source: string;
  event: 'request' | 'circuit_open' | 'circuit_half_open' | 'circuit_closed' | 'circuit_skip';
  station?: string;
  durationMs?: number;
  status?: number;
  result?: 'ok' | FailKind;
  backoffMs?: number;
  consecutiveFailures?: number;
}

export interface GateOptions {
  id: string;
  /** Consultas simultâneas permitidas */
  maxConcurrent: number;
  /** Tempo máximo de cada consulta, contado a partir do momento em que ela sai da fila */
  timeoutMs: number;
  /** Falhas seguidas (timeout, rede, 5xx) que abrem o disjuntor. 429 abre na hora. */
  failThreshold?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /** Teto do Retry-After informado pela fonte (padrão 15 min): um valor absurdo nunca bloqueia a fonte por horas ou dias */
  retryAfterMaxMs?: number;
  now?: () => number;
  random?: () => number;
  onEvent?: (e: GateEvent) => void;
}

export interface RunOptions {
  /** Consultas com a mesma chave que estiverem em andamento compartilham o resultado */
  key?: string;
  /** Menor número sai primeiro da fila (nível = 0, vazão = 1, chuva e demais = 2) */
  priority?: number;
  /** Só para o registro: nome da estação */
  station?: string;
}

interface Waiter {
  priority: number;
  seq: number;
  start: () => void;
}

/** Retry-After pode vir em segundos ou como data HTTP */
export function parseRetryAfter(value: string | null | undefined, nowMs: number): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const when = Date.parse(value);
  if (!Number.isNaN(when)) return Math.max(0, when - nowMs);
  return undefined;
}

export class SourceGate {
  readonly id: string;
  private readonly maxConcurrent: number;
  private readonly timeoutMs: number;
  private readonly failThreshold: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly retryAfterMaxMs: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly onEvent?: (e: GateEvent) => void;

  private active = 0;
  private seq = 0;
  private queue: Waiter[] = [];
  private inflight = new Map<string, Promise<any>>();

  private state: BreakerState = 'closed';
  private consecutiveFailures = 0;
  private openLevel = 0;
  private openUntil = 0;
  private probing = false;
  private lastError: string | null = null;
  private totals = { ok: 0, fail: 0, skipped: 0 };

  constructor(o: GateOptions) {
    this.id = o.id;
    this.maxConcurrent = Math.max(1, o.maxConcurrent);
    this.timeoutMs = o.timeoutMs;
    this.failThreshold = o.failThreshold ?? 3;
    this.backoffBaseMs = o.backoffBaseMs ?? 30_000;
    this.backoffMaxMs = o.backoffMaxMs ?? 15 * 60_000;
    this.retryAfterMaxMs = o.retryAfterMaxMs ?? 15 * 60_000;
    this.now = o.now ?? Date.now;
    this.random = o.random ?? Math.random;
    this.onEvent = o.onEvent;
  }

  /** Situação atual (para o /health e para os testes) */
  public snapshot() {
    return {
      source: this.id,
      state: this.currentState(),
      consecutiveFailures: this.consecutiveFailures,
      openUntil: this.state === 'closed' ? null : new Date(this.openUntil).toISOString(),
      active: this.active,
      queued: this.queue.length,
      ok: this.totals.ok,
      failed: this.totals.fail,
      skippedByBreaker: this.totals.skipped,
      lastError: this.lastError
    };
  }

  /** Só para os testes: volta ao estado inicial (disjuntor fechado, sem fila e sem contadores) */
  public resetForTests(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.openLevel = 0;
    this.openUntil = 0;
    this.probing = false;
    this.lastError = null;
    this.totals = { ok: 0, fail: 0, skipped: 0 };
    this.inflight.clear();
  }

  /** O disjuntor está aberto agora (a fonte está em espera de recuperação)? */
  public isOpen(): boolean {
    return this.currentState() === 'open';
  }

  private currentState(): BreakerState {
    if (this.state === 'open' && this.now() >= this.openUntil) return 'half-open';
    return this.state;
  }

  /** Executa `task` sob as regras do portão. `task` recebe o sinal de cancelamento (timeout). */
  public run<T>(task: (signal: AbortSignal) => Promise<T>, opts: RunOptions = {}): Promise<T> {
    const key = opts.key;
    if (key !== undefined) {
      const existing = this.inflight.get(key);
      if (existing) return existing as Promise<T>;
    }
    const p = this.execute(task, opts);
    if (key !== undefined) {
      this.inflight.set(key, p);
      const clear = () => { if (this.inflight.get(key) === p) this.inflight.delete(key); };
      p.then(clear, clear);
    }
    return p;
  }

  /** GET que devolve o texto da resposta. Erros viram SourceError. */
  public fetchText(url: string, init: RequestInit = {}, opts: RunOptions = {}): Promise<string> {
    return this.run(async (signal) => {
      let res: Response;
      try {
        res = await fetch(url, { ...init, signal });
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal.aborted) throw new SourceError('timeout', `tempo esgotado (${this.timeoutMs} ms)`);
        throw new SourceError('network', `falha de rede (${err?.cause?.code || err?.code || err?.name || 'erro'})`);
      }
      if (res.status === 429) {
        const ra = parseRetryAfter(res.headers.get('retry-after'), this.now());
        throw new SourceError('rate_limited', 'HTTP 429', 429, ra === undefined ? undefined : Math.min(ra, this.retryAfterMaxMs));
      }
      if (!res.ok) throw new SourceError('http', `HTTP ${res.status}`, res.status);
      try {
        return await res.text();
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal.aborted) throw new SourceError('timeout', `tempo esgotado lendo a resposta (${this.timeoutMs} ms)`);
        throw new SourceError('network', 'resposta interrompida');
      }
    }, { key: opts.key ?? `GET ${url}`, ...opts });
  }

  // ------------------------------------------------------------------------------------------------

  private async execute<T>(task: (signal: AbortSignal) => Promise<T>, opts: RunOptions): Promise<T> {
    // Admissão: com o disjuntor "meio aberto" só UMA consulta de teste sai; as demais ESPERAM o resultado dela (se a fonte voltou,
    // todas seguem na mesma rodada; se não, falham na hora)
    let isProbe = false;
    for (;;) {
      let adm = this.admitOrThrow(opts, false);
      if (adm === 'wait') { await this.waitProbe(); continue; }
      isProbe = adm === true;
      await this.acquire(opts.priority ?? 2);
      // A vaga chegou: o disjuntor pode ter aberto enquanto esperava na fila
      try {
        adm = this.admitOrThrow(opts, isProbe);
      } catch (err) {
        if (isProbe) this.endProbe();
        this.release();
        throw err;
      }
      if (adm === 'wait') { this.release(); await this.waitProbe(); continue; }
      break;
    }
    const started = this.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const result = await task(controller.signal);
      this.onSuccess(opts, this.now() - started, isProbe);
      return result;
    } catch (err: any) {
      const e = err instanceof SourceError ? err : (err?.name === 'AbortError' || controller.signal.aborted
        ? new SourceError('timeout', `tempo esgotado (${this.timeoutMs} ms)`)
        : new SourceError('invalid', String(err?.message || err)));
      this.onFailure(e, opts, this.now() - started, isProbe);
      throw e;
    } finally {
      clearTimeout(timer);
      this.release();
    }
  }

  /** Disjuntor: aberto = falha na hora; meio aberto = só UMA consulta de teste por vez */
  private admitOrThrow(opts: RunOptions, alreadyProbe: boolean): boolean | 'wait' {
    const st = this.currentState();
    if (st === 'closed') return false;
    if (st === 'open') {
      this.totals.skipped++;
      this.emit({ event: 'circuit_skip', station: opts.station, result: 'circuit_open' });
      throw new SourceError('circuit_open', `fonte em espera de recuperação até ${new Date(this.openUntil).toISOString()}`);
    }
    // meio aberto: só UMA consulta de teste por vez
    if (alreadyProbe) return true;
    if (this.probing) return 'wait';
    if (this.state === 'open') this.emit({ event: 'circuit_half_open' });
    this.state = 'half-open';
    this.probing = true;
    return true;
  }

  private probeWaiters: Array<() => void> = [];
  private waitProbe(): Promise<void> {
    return new Promise<void>((res) => this.probeWaiters.push(res));
  }
  private endProbe(): void {
    this.probing = false;
    const ws = this.probeWaiters.splice(0);
    for (const w of ws) w();
  }

  private onSuccess(opts: RunOptions, ms: number, isProbe: boolean): void {
    this.totals.ok++;
    this.emit({ event: 'request', station: opts.station, durationMs: ms, result: 'ok' });
    // Só a consulta de TESTE fecha o disjuntor. Um sucesso de chamada que já estava em andamento quando ele abriu (iniciada antes do
    // 429/falha) não prova que a fonte voltou e não pode encerrar o período de bloqueio nem ignorar o Retry-After.
    if (this.state !== 'closed' && !isProbe) return;
    if (this.state !== 'closed') {
      this.emit({ event: 'circuit_closed' });
    }
    this.state = 'closed';
    if (isProbe) this.endProbe();
    this.consecutiveFailures = 0;
    this.openLevel = 0;
    this.lastError = null;
  }

  private onFailure(e: SourceError, opts: RunOptions, ms: number, isProbe: boolean): void {
    try {
      this.onFailureInner(e, opts, ms, isProbe);
    } finally {
      // a consulta de teste terminou (com ssucesso ou não): libera quem estava esperando o resultado dela
      if (isProbe) this.endProbe();
    }
  }

  private onFailureInner(e: SourceError, opts: RunOptions, ms: number, isProbe: boolean): void {
    this.emit({ event: 'request', station: opts.station, durationMs: ms, status: e.status, result: e.kind });
    this.lastError = `${e.kind}${e.status ? ` ${e.status}` : ''}`;
    const wasProbe = isProbe;
    // Falha de dado (404, 400, conteúdo inválido) não diz nada sobre a saúde da fonte: não mexe no disjuntor
    const counts = e.kind === 'timeout' || e.kind === 'network' || e.kind === 'rate_limited' || (e.kind === 'http' && (e.status ?? 0) >= 500);
    if (!counts) {
      if (wasProbe && this.state !== 'closed') {
        // a consulta de teste respondeu (a fonte está de pé): fecha
        this.state = 'closed';
        this.consecutiveFailures = 0;
        this.openLevel = 0;
        this.emit({ event: 'circuit_closed' });
      }
      return;
    }
    this.totals.fail++;
    this.consecutiveFailures++;
    // Consulta que já estava em andamento quando o disjuntor abriu: não escalona a espera de novo (uma abertura por episódio),
    // só respeita um Retry-After maior
    if (this.state === 'open' && !wasProbe) {
      if (e.retryAfterMs) this.openUntil = Math.max(this.openUntil, this.now() + e.retryAfterMs);
      return;
    }
    if (wasProbe || e.kind === 'rate_limited' || this.consecutiveFailures >= this.failThreshold) {
      this.openLevel++;
      const exp = Math.min(this.backoffMaxMs, this.backoffBaseMs * 2 ** (this.openLevel - 1));
      const jitter = 0.85 + this.random() * 0.3;
      const wait = Math.max(e.retryAfterMs ?? 0, Math.round(exp * jitter));
      this.state = 'open';
      this.openUntil = this.now() + wait;
      this.emit({ event: 'circuit_open', backoffMs: wait, consecutiveFailures: this.consecutiveFailures, result: e.kind, status: e.status });
    }
  }

  // ---- fila com prioridade -------------------------------------------------------------------------

  private acquire(priority: number): Promise<void> {
    if (this.active < this.maxConcurrent && this.queue.length === 0) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.queue.push({ priority, seq: this.seq++, start: () => { this.active++; resolve(); } });
      this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next.start();
  }

  private emit(e: Omit<GateEvent, 'source'>): void {
    try {
      this.onEvent?.({ source: this.id, ...e });
    } catch {
      /* registro nunca derruba a consulta */
    }
  }
}
