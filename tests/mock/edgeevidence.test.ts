// Três evidências (LOCAIS, com borda simulada — não é a Cloudflare real):
//  1. o cache da borda reduz os pedidos que chegam ao Railway;
//  2. numa indisponibilidade a última resposta é entregue, mas a tela mostra que a leitura é velha;
//  3. a volta do Railway atualiza os dados normalmente.
// npx tsx tests/mock/edgeevidence.test.ts   (~3 min)
// @ts-ignore
import { startMock, startWorker, killAll, killTree, mockStats } from './lib.mjs';
// @ts-ignore
import { startEdge, get } from './edge-sim.mjs';
import { getReadingLabel } from '../../src/lib/dateUtils.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const fakeIp = (i: number) => `${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}.${1 + (i % 250)}`;
const healthTotal = async (port: number) => (await (await fetch(`http://127.0.0.1:${port}/health`)).json()).http.total as number;

// ================================================================ 1. redução de pedidos ao Railway
let mock = await startMock();
try {
  const cities: any[] = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
  const LAJ = cities.find((c) => c.slug === 'lajeado').id;
  const routes = ['/api/telemetry', '/api/cities', '/api/alerts', `/api/history/series?cityId=${LAJ}&timeframe=24h`];
  const VISITORS = 1500;

  async function load(label: string, port: number, w: { port: number }) {
    const before = await healthTotal(w.port);
    const t0 = Date.now();
    let errs = 0;
    const failKinds: Record<string, number> = {};
    await Promise.all(Array.from({ length: VISITORS }, (_, i) => new Promise<void>((res) => setTimeout(async () => {
      const ip = fakeIp(i + 1);
      for (let round = 0; round < 2; round++) {
        const rs = await Promise.all(routes.map((p) => get(port, p, { ip })));
        for (const r of rs as any[]) if (r.status !== 200) { errs++; const k = `${r.status}${r.error ? ':' + r.error : ''}`; failKinds[k] = (failKinds[k] || 0) + 1; }
        if (round === 0) await sleep(31000); // próximo ciclo de atualização depois que o frescor de 30 s venceu
      }
      res();
    }, Math.random() * 40000))));
    const total = (await healthTotal(w.port)) - before - 1; // -1: a própria consulta ao /health
    console.log(`     ${label}: ${VISITORS * routes.length * 2} pedidos de visitantes → ${total} chegaram ao Railway (${errs} erros) em ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    if (errs) console.log(`     falhas por tipo: ${JSON.stringify(failKinds)}`);
    return { total, errs, failKinds };
  }

  console.log('\n=== 1. Pedidos que chegam ao Railway: sem borda (hoje) x com borda de cache');
  const w = await startWorker({});
  const direto = await load('SEM cache na borda (situação atual: cf-cache-status DYNAMIC)', w.port, w);
  const edge = await startEdge(() => w.port);
  const comBorda = await load('COM cache na borda (max-age=30 + stale-if-error)', edge.port, w);
  const sent = VISITORS * routes.length * 2;
  check('sem borda, todos os pedidos chegam ao Railway', direto.total >= sent - 5 && direto.errs === 0, `${direto.total} de ${sent}`);
  check('com borda, a imensa maioria é atendida pelo cache', comBorda.total < sent * 0.02 && comBorda.errs === 0, `${comBorda.total} de ${sent} (${((1 - comBorda.total / sent) * 100).toFixed(1)}% atendidos pela borda); HIT=${edge.counters.hit} MISS=${edge.counters.miss} EXPIRED=${edge.counters.expired}`);
  console.log('     (a Cloudflare real tem um cache por data center; o Tiered Cache reduz a multiplicação. Número real só depois da publicação.)');
  w.stop(); edge.close();
} finally { killTree(mock); await sleep(1000); }

// ================================================================ 2 e 3. queda e volta do Railway com dados de 3 h atrás
process.env.MOCK_NOW = String(Date.now() - 3 * 3600 * 1000);
mock = await startMock();
try {
  const cities: any[] = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
  const LAJ = cities.find((c) => c.slug === 'lajeado').id;
  const w1 = await startWorker({ TELEMETRY_TTL_MS: '1500', VERSION_POLL_MS: '500' });
  let origin = w1.port;
  const edge = await startEdge(() => origin);
  const labelOf = (body: string) => { const c = JSON.parse(body).cities.find((x: any) => x.id === LAJ); return { label: getReadingLabel(c.last_updated), measured: c.last_updated }; };

  console.log('\n=== 2. Indisponibilidade: a última resposta é entregue sem aparentar ser recente (dados de Lajeado com ~3 h)');
  const first = await get(edge.port, '/api/telemetry');
  const l1 = labelOf(first.body);
  check('antes da queda (MISS): a tela já mostra a leitura como desatualizada, com a hora real da medição', first.cf === 'MISS' && /^Desatualizado: última leitura .* \(há (2|3) h\)$/.test(l1.label), `"${l1.label}" (medição ${l1.measured})`);
  console.log('     aguardando o frescor de 30 s vencer…');
  await sleep(32000);
  w1.stop(); await sleep(1500);
  const down = await get(edge.port, '/api/telemetry');
  const l2 = labelOf(down.body);
  check('Railway fora do ar: a borda entrega a última cópia (STALE, status 200), idêntica à anterior', down.status === 200 && down.cf === 'STALE' && down.body === first.body, `${down.status} ${down.cf}`);
  check('a hora da medição NÃO foi renovada pela cópia velha e o aviso continua', l2.measured === l1.measured && /^Desatualizado: última leitura/.test(l2.label), `"${l2.label}"`);
  check('a tela não mostra "Atualizado às" (não aparenta ser medição recente)', !/^Atualizado às/.test(l2.label));

  console.log('\n=== 3. Recuperação: Railway volta e chega leitura nova');
  const w2 = await startWorker({ TELEMETRY_TTL_MS: '1500', VERSION_POLL_MS: '500' });
  origin = w2.port;
  await fetch('http://127.0.0.1:54321/__tick?n=1', { method: 'POST' });
  await sleep(2500);
  const back = await get(edge.port, '/api/telemetry');
  const l3 = labelOf(back.body);
  check('origem de volta: a borda busca de novo (EXPIRED) e entrega conteúdo NOVO', back.status === 200 && back.cf === 'EXPIRED' && back.body !== first.body, `${back.cf}`);
  check('a leitura nova aparece como atual ("Atualizado às"), com a hora real da nova medição', /^Atualizado às \d\d:\d\d$/.test(l3.label) && l3.measured !== l1.measured, `"${l3.label}" (medição ${l3.measured})`);
  const again = await get(edge.port, '/api/telemetry');
  check('e a resposta nova volta a ser servida do cache (HIT)', again.cf === 'HIT' && again.body === back.body);
  w2.stop(); edge.close();
} finally { killTree(mock); killAll(); }
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram (borda SIMULADA, não a Cloudflare real).`);
process.exit(bad ? 1 : 0);
