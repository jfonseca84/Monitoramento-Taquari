import { BoundedCache, SingleFlight } from './cache-kit.js';
import { getDataEpoch } from './data-epoch.js';
import { LoggerService } from '../logs/logger.service.js';

/**
 * Cache do Centro de Análises (só leitura; não mexe em coleta nenhuma).
 *
 * O Centro mostra só o que já foi guardado no banco, então o visitante NUNCA espera o banco:
 *  - tem dado em cache (mesmo vencido): devolve na hora; se venceu, o servidor renova em segundo plano;
 *  - o servidor mantém renovado o que as pessoas estão usando (renovador abaixo): quando a "época dos dados" muda
 *    (chegou leitura nova, a mesma que avisa a página inicial) ou passa o teto de segurança, ele recarrega as telas usadas
 *    nos últimos 30 min, sem ninguém pedir. Tela que ninguém usa há 30 min esfria e deixa de consultar o banco;
 *  - NADA é pré-carregado ao subir o servidor: só o PRIMEIRO pedido de uma tela (por quem abriu o Centro) espera a consulta, e
 *    vários pedidos juntos compartilham uma consulta só;
 *  - se renovar falhar, fica o último dado bom.
 */
interface Slot { value: any; at: number; lastUse: number; epoch: string }
const store = new BoundedCache<Slot>('analysis-swr', 500, 64);
const flights = new SingleFlight();
const loaders = new Map<string, { ttlMs: number; load: () => Promise<any> }>();

/** Quanto tempo uma tela fica "quente" depois do último acesso (o servidor continua renovando ela) */
const HOT_MS = 30 * 60 * 1000;
/** Mesmo sem leitura nova, renova ao menos a cada tanto (rede de segurança) */
const SAFETY_MS = 10 * 60 * 1000;

function size(v: unknown): number {
  try { return JSON.stringify(v).length * 3; } catch { return 0; }
}

function refresh(key: string): Promise<any> {
  const reg = loaders.get(key);
  if (!reg) return Promise.resolve(undefined);
  return flights.run(`swr:${key}`, async () => {
    const prev = store.get(key);
    try {
      const value = await reg.load();
      store.set(key, { value, at: Date.now(), lastUse: prev?.lastUse ?? Date.now(), epoch: getDataEpoch() }, size(value));
      return value;
    } catch (err: any) {
      if (prev) {
        LoggerService.warn('AnalysisCache', `${key}: falha ao renovar, mantendo o último dado bom | ${err?.message || err}`);
        store.set(key, { ...prev, at: Date.now() - Math.max(0, reg.ttlMs - 15_000) }, size(prev.value)); // tenta de novo em ~15 s
        return prev.value;
      }
      throw err;
    }
  });
}

export async function swrCached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  loaders.set(key, { ttlMs, load });
  const hit = store.get(key);
  if (hit) {
    hit.lastUse = Date.now();
    if (Date.now() - hit.at >= ttlMs) void refresh(key).catch(() => undefined); // venceu: devolve o atual e renova ao fundo
    return hit.value as T;
  }
  return (await refresh(key)) as T;
}

let timer: NodeJS.Timeout | null = null;
let running = false;

/** Renova, em segundo plano, as telas usadas há pouco quando chegou dado novo (ou pelo teto de segurança). Uma de cada vez. */
async function pass(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const epoch = getDataEpoch();
    const now = Date.now();
    for (const [key, reg] of loaders) {
      const slot = store.get(key);
      if (!slot) { loaders.delete(key); continue; } // foi expulsa por falta de espaço
      if (now - slot.lastUse > HOT_MS) continue; // ninguém usa há muito: deixa esfriar
      const age = now - slot.at;
      if (age < reg.ttlMs) continue;
      if (slot.epoch === epoch && age < SAFETY_MS) continue; // sem leitura nova e ainda dentro do teto
      await refresh(key).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 150)); // espaça as consultas ao banco
    }
  } finally {
    running = false;
  }
}

export function startAnalysisRefresher(intervalMs = 30_000): void {
  if (timer) return;
  timer = setInterval(() => { void pass(); }, intervalMs);
  timer.unref?.();
}

