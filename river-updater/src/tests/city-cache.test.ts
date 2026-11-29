import assert from 'node:assert/strict';
import { CacheService } from '../services/cache.service.js';
import { BoundedCache } from '../services/cache-kit.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const C = CacheService as any;

async function main() {
  const store = new BoundedCache<any>('teste-city', 10, 1);
  let n = 0;
  const load = async () => { n++; await wait(80); return [n]; };
  const opts = { ttlMs: 0, versioned: true, fallback: [] as number[], label: 'teste' };

  C.dataVersion = 'v1';
  assert.deepEqual(await C.cachedLoad(store, 'k', opts, load), [1], 'primeira carga');

  // chegou leitura nova: quem pede recebe a cópia na hora e a renovação corre ao fundo
  C.dataVersion = 'v2';
  const t0 = Date.now();
  const got = await C.cachedLoad(store, 'k', opts, load);
  assert.ok(Date.now() - t0 < 40, 'não esperou o banco');
  assert.deepEqual(got, [1], 'recebeu a cópia anterior');
  await wait(150);
  assert.deepEqual(await C.cachedLoad(store, 'k', opts, load), [2], 'a renovação ao fundo já entrou');
  assert.equal(n, 2, 'uma consulta por versão');

  // o aquecimento renova sem ninguém pedir e espera terminar
  C.dataVersion = 'v3';
  C.getCityHistory = (id: string, tf: string) => C.cachedLoad(store, `${id}_${tf}`, opts, load);
  const before = n;
  await C.warmCityCaches(['a'], 0).catch(() => undefined);
  assert.ok(n > before, 'o aquecimento fez consultas por conta própria');

  console.log('OK: histórico das cidades (serve a cópia ao chegar leitura nova, renova ao fundo, aquecimento sozinho)');
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
