/**
 * Controle de fonte principal × alternativa da camada de chuva (uma instância por modalidade: previsão e chuva observada).
 *
 * Regras (todas em memória; ao reiniciar o worker volta a tentar a principal):
 *  - Fonte principal saudável: só ela é consultada. A alternativa NÃO é tocada (nenhuma requisição).
 *  - `failAfter` rodadas consecutivas com falha da principal → passa para a alternativa (nunca por uma falha isolada).
 *  - Com a alternativa ativa, a principal é "sondada" de tempos em tempos (probeBaseMs; dobra a cada sonda que falha, até probeMaxMs).
 *  - `recoverAfter` sondas consecutivas bem-sucedidas → volta para a principal (histerese: evita vai-e-volta).
 */
export type FailoverMode = 'primary' | 'alternate';

export interface FailoverOpts {
  name: string;
  failAfter: number;
  recoverAfter: number;
  probeBaseMs: number;
  probeMaxMs: number;
  /** chamado a cada troca de fonte (ida e volta): usado para os alertas por e-mail */
  onEvent?: (e: FailoverEvent) => void;
}

export interface Availability { primary: boolean; alternate: boolean }

export interface FailoverEvent { at: string; event: 'to-alternate' | 'to-primary'; reason: string }

export class FailoverController {
  private mode: FailoverMode = 'primary';
  private failures = 0;       // rodadas consecutivas com falha da principal (modo principal)
  private successStreak = 0;  // sondas consecutivas com sucesso (modo alternativa)
  private probeDelayMs: number;
  private nextProbeAt = 0;
  private switchedAt: number | null = null;
  private switches = 0;
  private altFailures = 0;
  private events: FailoverEvent[] = [];
  constructor(private opts: FailoverOpts) { this.probeDelayMs = opts.probeBaseMs; }

  /** Modo efetivo: se só uma das fontes está habilitada, não há o que alternar. */
  effectiveMode(av: Availability): FailoverMode {
    if (!av.primary && av.alternate) return 'alternate';
    if (!av.alternate) return 'primary';
    return this.mode;
  }

  plan(av: Availability, now: number = Date.now()): { mode: FailoverMode; runPrimary: boolean; probe: boolean; runAlternate: boolean } {
    const mode = this.effectiveMode(av);
    if (mode === 'primary') return { mode, runPrimary: av.primary, probe: false, runAlternate: false };
    // alternativa ativa: sonda a principal só quando o intervalo permite (e se ela estiver habilitada)
    return { mode, runPrimary: av.primary && now >= this.nextProbeAt, probe: true, runAlternate: av.alternate };
  }

  reportPrimary(ok: boolean, av: Availability, now: number = Date.now(), reason = ''): void {
    if (this.effectiveMode(av) === 'primary') {
      if (ok) { this.failures = 0; return; }
      this.failures++;
      if (this.failures >= this.opts.failAfter && av.alternate) {
        this.mode = 'alternate'; this.switchedAt = now; this.switches++;
        this.successStreak = 0; this.probeDelayMs = this.opts.probeBaseMs; this.nextProbeAt = now + this.probeDelayMs;
        this.push({ at: new Date(now).toISOString(), event: 'to-alternate', reason: reason || `${this.failures} falhas consecutivas da fonte principal` });
      }
      return;
    }
    // sonda da principal com a alternativa ativa
    if (ok) {
      this.successStreak++;
      this.probeDelayMs = this.opts.probeBaseMs;
      this.nextProbeAt = now + this.probeDelayMs;
      if (this.successStreak >= this.opts.recoverAfter && this.mode === 'alternate') {
        this.mode = 'primary'; this.failures = 0; this.successStreak = 0; this.switchedAt = null;
        this.push({ at: new Date(now).toISOString(), event: 'to-primary', reason: `${this.opts.recoverAfter} sondas consecutivas bem-sucedidas da fonte principal` });
      }
    } else {
      this.successStreak = 0;
      this.probeDelayMs = Math.min(this.probeDelayMs * 2, this.opts.probeMaxMs);
      this.nextProbeAt = now + this.probeDelayMs;
    }
  }

  reportAlternate(ok: boolean): void { this.altFailures = ok ? 0 : this.altFailures + 1; }

  private push(e: FailoverEvent) {
    this.events.push(e); if (this.events.length > 10) this.events.shift();
    try { this.opts.onEvent?.(e); } catch { /* o alerta nunca pode quebrar a troca de fonte */ }
  }

  state(av: Availability) {
    return {
      mode: this.effectiveMode(av), primaryEnabled: av.primary, alternateEnabled: av.alternate,
      consecutiveFailures: this.failures, recoveryStreak: this.successStreak, alternateFailures: this.altFailures,
      switches: this.switches, activeSince: this.switchedAt ? new Date(this.switchedAt).toISOString() : null,
      nextProbeAt: this.mode === 'alternate' && this.nextProbeAt ? new Date(this.nextProbeAt).toISOString() : null,
      failAfter: this.opts.failAfter, recoverAfter: this.opts.recoverAfter, events: this.events.slice()
    };
  }

  /** Só para testes */
  _reset(): void { this.mode = 'primary'; this.failures = 0; this.successStreak = 0; this.probeDelayMs = this.opts.probeBaseMs; this.nextProbeAt = 0; this.switchedAt = null; this.switches = 0; this.altFailures = 0; this.events = []; }
}

export const envInt = (name: string, def: number, min = 1): number => {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v >= min ? v : def;
};
