import { LoggerService } from '../logs/logger.service.js';

/**
 * Peças de cache do servidor:
 *  - BoundedCache: mapa com teto de entradas e de memória (descarta o menos usado primeiro).
 *  - SingleFlight: acessos simultâneos à mesma chave compartilham UMA execução.
 * Variáveis de ambiente (opcionais): CACHE_MEMORY_SCALE multiplica os tetos (ex.: 0.1 em testes).
 */
const MB = 1024 * 1024;

function memoryScale(): number {
  const v = Number(process.env.CACHE_MEMORY_SCALE);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

/** Estimativa do tamanho em memória: o JSON do dado vale ~3x em objetos do V8. Só para aplicar o teto. */
export function approxBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return (json ? json.length : 0) * 3;
  } catch {
    return 0;
  }
}

export interface CacheStoreStats {
  name: string;
  entries: number;
  approxMB: number;
  maxEntries: number;
  maxMB: number;
  evictions: number;
}

const registry = new Set<BoundedCache<any>>();

export class BoundedCache<V> {
  private map = new Map<string, { value: V; bytes: number }>();
  private total = 0;
  private evictions = 0;
  readonly maxEntries: number;
  readonly maxBytes: number;

  constructor(readonly name: string, maxEntries: number, maxMB: number) {
    const scale = memoryScale();
    this.maxEntries = Math.max(2, Math.floor(maxEntries * scale));
    this.maxBytes = Math.max(1024, Math.floor(maxMB * MB * scale));
    registry.add(this);
  }

  get(key: string): V | undefined {
    const slot = this.map.get(key);
    if (!slot) return undefined;
    // marca como usado recentemente (vai para o fim da ordem de remoção)
    this.map.delete(key);
    this.map.set(key, slot);
    return slot.value;
  }

  set(key: string, value: V, bytes: number): void {
    const old = this.map.get(key);
    if (old) {
      this.total -= old.bytes;
      this.map.delete(key);
    }
    this.map.set(key, { value, bytes });
    this.total += bytes;
    while ((this.map.size > this.maxEntries || this.total > this.maxBytes) && this.map.size > 1) {
      const oldest = this.map.keys().next().value as string;
      const slot = this.map.get(oldest)!;
      this.total -= slot.bytes;
      this.map.delete(oldest);
      this.evictions++;
    }
  }

  delete(key: string): void {
    const slot = this.map.get(key);
    if (slot) {
      this.total -= slot.bytes;
      this.map.delete(key);
    }
  }

  clear(): void {
    this.map.clear();
    this.total = 0;
  }

  get size(): number {
    return this.map.size;
  }

  stats(): CacheStoreStats {
    return {
      name: this.name,
      entries: this.map.size,
      approxMB: Number((this.total / MB).toFixed(2)),
      maxEntries: this.maxEntries,
      maxMB: Number((this.maxBytes / MB).toFixed(1)),
      evictions: this.evictions
    };
  }
}

export function allCacheStats(): CacheStoreStats[] {
  return Array.from(registry).map((c) => c.stats());
}

export class SingleFlight {
  private running = new Map<string, Promise<any>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.running.get(key);
    if (existing) return existing;
    const job = (async () => fn())().finally(() => this.running.delete(key));
    this.running.set(key, job);
    return job;
  }

  get pending(): number {
    return this.running.size;
  }
}

export function envMs(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 && process.env[name] !== undefined && process.env[name] !== '' ? v : fallback;
}

export function logKeptLastGood(prefix: string, what: string, err: any): void {
  LoggerService.warn(prefix, `${what} | falha ao renovar, mantendo o último dado válido | ${err?.message || err}`);
}
