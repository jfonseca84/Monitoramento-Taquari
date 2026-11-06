// Avaliação do rate limit quando o cliente forja X-Forwarded-For. O atacante tem UM IP real (198.51.100.200) e escreve um valor
// diferente à esquerda a cada pedido (como se o edge acrescentasse em vez de sobrescrever). Com clientip.service ativo o valor forjado não é lido.
// Usa o Supabase falso e o servidor local. node tests/mock/spoof-eval.mjs
import http from 'node:http';
import { startMock, startWorker, killAll, killTree, request, mockStats, mockReset } from './lib.mjs';

const mock = await startMock();
const cities = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
const LAJ = cities.find((c) => c.slug === 'lajeado').id;
const w = await startWorker({});
const dbGets = async () => Object.entries((await mockStats()).service.bySig).filter(([k]) => k.startsWith('GET ')).reduce((a, [, n]) => a + n, 0);
const fakeIp = (i) => `${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}.${1 + (i % 250)}`;
const lines = [];
const say = (s) => { lines.push(s); console.log(s); };

async function many(n, mk, batch = 50) {
  const c = {};
  for (let i = 0; i < n; i += batch) {
    const rs = await Promise.all(Array.from({ length: Math.min(batch, n - i) }, (_, k) => mk(i + k)));
    for (const s of rs) c[s] = (c[s] || 0) + 1;
  }
  return c;
}
const get = (p) => (i) => request(w.port, p(i), { ip: fakeIp(i + 1000) + ', 198.51.100.200' }).then((r) => r.status);
const post = (p) => (i) => new Promise((res) => { const r = http.request({ host: '127.0.0.1', port: w.port, path: p, method: 'POST', headers: { 'x-forwarded-for': fakeIp(i + 5000) + ', 198.51.100.200, 46.151.194.130', 'x-real-ip': '198.51.100.200' } }, (x) => { x.resume(); x.on('end', () => res(x.statusCode)); }); r.on('error', () => res(0)); r.end('{}'); });

say('\n=== Com X-Forwarded-For diferente a cada pedido (atacante que forja o cabeçalho)');
let c = await many(1000, get(() => `/api/history/series?cityId=${LAJ}&timeframe=24h`));
say(`  rota com parâmetro (limite 300/min por IP), 1000 pedidos com IP forjado: ${JSON.stringify(c)}  → ${Object.keys(c).length && (c[200] || 0) < 0.9 * Object.values(c).reduce((a, b) => a + b, 0) ? 'limite por IP APLICADO' : 'limite por IP contornado'}`);
c = await many(300, get((i) => `/api/history/readings?cityId=${LAJ}&from=2026-10-01&to=2026-11-0${1 + (i % 5)}`));
say(`  histórico por datas (limite 60/min por IP), 300 pedidos: ${JSON.stringify(c)}  → ${Object.keys(c).length && (c[200] || 0) < 0.9 * Object.values(c).reduce((a, b) => a + b, 0) ? 'limite por IP APLICADO' : 'limite por IP contornado'}`);
c = await many(300, post('/api/chat'));
say(`  assistente de IA (10/min por IP), 300 POSTs com IP forjado: ${JSON.stringify(c)}  → o teto GLOBAL (120/min) segurou: ${c[429] || 0} recusados`);
c = await many(300, get(() => '/api/news/collect'));
say(`  coleta administrativa (10/min por IP), 300 pedidos com IP forjado: ${JSON.stringify(c)}  → teto global de 30/min: só ${c[401] || 0} tentativas chegaram à validação do token`);

say('\n=== Carga no banco com IP forjado (pedidos que NÃO acertam o cache)');
await mockReset();
let before = await dbGets();
await many(300, get((i) => `/api/history/series?cityId=cidade-inexistente-${i}&timeframe=24h`));
say(`  300 pedidos com cityId diferente (nome inventado): ${(await dbGets()) - before} consultas ao banco (pedidos com id inexistente são recusados antes do banco)`);
before = await dbGets();
await many(200, get((i) => `/api/history/readings?cityId=${LAJ}&from=2026-0${1 + (i % 9)}-01&to=2026-0${1 + (i % 9)}-2${i % 9}`));
say(`  200 pedidos de histórico com datas diferentes: ${(await dbGets()) - before} consultas ao banco`);

w.stop(); killTree(mock); killAll();
process.exit(0);
