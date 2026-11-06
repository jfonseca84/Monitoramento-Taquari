// Resposta rápida a frio quando a fonte externa é lenta ou está fora do ar. npx tsx tests/mock/coldwait.test.ts
process.env.SUPABASE_URL ||= 'http://127.0.0.1:1'; process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'x';
const { CacheService } = await import('../../river-updater/src/services/cache.service.ts');
const C: any = CacheService;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let ok = true;
const check = (n: string, c: boolean, d = '') => { if (!c) ok = false; console.log(`  ${c ? '✔' : '✘'} ${n}${d ? '  — ' + d : ''}`); };
const opts = { ttlMs: 60_000, fallback: [] as any[], label: 'teste', coldWaitMs: 300 };

console.log('\n=== Fonte lenta (1,5 s), cache frio');
let t0 = Date.now();
const r1 = await C.cachedLoad(C.riverFlowCache, 'all', opts, async () => { await sleep(1500); return [{ v: 1 }]; });
check('responde o fallback em ~0,3 s, sem esperar a fonte', r1.length === 0 && Date.now() - t0 < 800, `${Date.now() - t0} ms`);
check('enquanto carrega, o cache não é marcado como "bom" (a Cloudflare não guarda a resposta provisória)', CacheService.hasCached('riverFlow') === false);
await sleep(1500);
t0 = Date.now();
const r2 = await C.cachedLoad(C.riverFlowCache, 'all', opts, async () => { throw new Error('não deveria recarregar'); });
check('terminada a carga, o dado real está em cache e sai na hora', r2.length === 1 && r2[0].v === 1 && Date.now() - t0 < 100 && CacheService.hasCached('riverFlow'), `${Date.now() - t0} ms`);

console.log('\n=== Fonte fora do ar (erro), cache frio');
C.damFlowCache.clear?.();
t0 = Date.now();
const r3 = await C.cachedLoad(C.damFlowCache, 'all', opts, async () => { throw new Error('fonte fora'); });
check('responde o fallback sem erro e sem travar', Array.isArray(r3) && r3.length === 0 && Date.now() - t0 < 500, `${Date.now() - t0} ms`);
check('o fallback provisório não conta como dado em cache', CacheService.hasCached('damFlow') === false);

console.log('\n=== Fonte rápida, cache frio');
const r4 = await C.cachedLoad(C.damFlowCache, 'x', { ...opts }, async () => { await sleep(50); return [{ ok: 1 }]; });
check('quando a fonte responde dentro do prazo, devolve o dado real', r4.length === 1);
console.log(ok ? '\nResumo: OK' : '\nResumo: FALHAS');
process.exit(ok ? 0 : 1);
