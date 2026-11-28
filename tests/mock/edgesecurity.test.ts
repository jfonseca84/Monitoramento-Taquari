// SEGURANÇA DE CACHE com a regra de ALLOWLIST da Cloudflare (borda SIMULADA — não é a Cloudflare real):
// só caminhos exatos da lista, só GET, sem Authorization, sem cookie; nada de Set-Cookie/private/no-store é guardado.
// npx tsx tests/mock/edgesecurity.test.ts   (~2,5 min)
import http from 'node:http';
// @ts-ignore
import { startMock, startWorker, killAll, killTree } from './lib.mjs';
// @ts-ignore
import { startEdge, get } from './edge-sim.mjs';
import { CF_CACHEABLE_PATHS, cloudflareRuleExpression } from '../../river-updater/src/services/cache-policy.ts';
import { getReadingLabel } from '../../src/lib/dateUtils.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const section = (s: string) => console.log(`\n=== ${s}`);

// origem "futura/errada": rotas privadas e personalizadas, e uma rota pública que por engano manda Set-Cookie / private / no-store
const stubHits: Record<string, number> = {};
const stub = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  const cookie = String(req.headers['cookie'] || '');
  const auth = String(req.headers['authorization'] || '');
  const who = auth ? `bearer:${auth.slice(7)}` : cookie ? `cookie:${cookie.split('=')[1]}` : 'anonimo';
  stubHits[url.pathname] = (stubHits[url.pathname] || 0) + 1;
  const body = JSON.stringify({ rota: url.pathname, para: who, n: stubHits[url.pathname] });
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (url.pathname === '/api/conta') h['cache-control'] = 'public, max-age=600'; // rota privada com cabeçalho ERRADO (origem mal configurada)
  else if (url.pathname === '/api/telemetry') {
    const mode = url.searchParams.get('modo');
    if (mode === 'cookie') { h['set-cookie'] = 'sid=abc; HttpOnly'; h['cache-control'] = 'public, max-age=600'; }
    else if (mode === 'private') h['cache-control'] = 'private, max-age=600';
    else if (mode === 'nostore') h['cache-control'] = 'no-store';
    else h['cache-control'] = 'public, max-age=600'; // público e correto, mas PERSONALIZADO por quem pede (caso de risco)
  }
  res.writeHead(200, h); res.end(body);
});
await new Promise<void>((r) => stub.listen(0, '127.0.0.1', () => r()));
const stubPort = (stub.address() as any).port;

const mock = await startMock();
try {
  const cities: any[] = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
  const [A, B] = [cities[0].id, cities[1].id];
  const LAJ = cities.find((c) => c.slug === 'lajeado').id;
  let w = await startWorker({ TELEMETRY_TTL_MS: '1500', VERSION_POLL_MS: '500' });
  let origin = w.port;
  const edge = await startEdge(() => origin, { allowlist: CF_CACHEABLE_PATHS });
  const edgeStub = await startEdge(() => stubPort, { allowlist: CF_CACHEABLE_PATHS });

  section('0. Regra e inventário');
  const expr = cloudflareRuleExpression();
  console.log('     ' + expr.slice(0, 160) + '…');
  check('a expressão da regra não usa starts_with nem libera /api/ inteiro', !/starts_with|\/api\/"\s*\)|contains/.test(expr));
  check('a expressão lista exatamente as rotas da allowlist, exige GET, sem Authorization e sem cookie', CF_CACHEABLE_PATHS.every((p) => expr.includes(`"${p}"`)) && /method eq "GET"/.test(expr) && /"authorization"/.test(expr) && /http\.cookie eq ""/.test(expr));
  check('a allowlist tem exatamente 21 caminhos, sem repetição', CF_CACHEABLE_PATHS.length === 21 && new Set(CF_CACHEABLE_PATHS).size === 21, `${CF_CACHEABLE_PATHS.length}`);
  check('rotas que NÃO podem estar na allowlist (admin, IA, saúde, leituras livres, legado, site-config)', ['/api/site-config', '/api/news/collect', '/api/chat', '/api/gemini/chat', '/health', '/api/history', '/api/history/readings'].every((p) => !CF_CACHEABLE_PATHS.includes(p)));
  // Toda rota que o servidor responde com "public" tem de estar na allowlist, e vice-versa
  const inventory = ['/api/telemetry', '/api/bootstrap', '/api/cities', '/api/news', '/api/alerts', '/api/site-config', '/api/headwater-rain', '/api/basin-rain', '/api/flood-history', '/api/river-flow', '/api/dam-flow',
    `/api/history/series?cityId=${LAJ}&timeframe=24h`, `/api/history?cityId=${LAJ}&timeframe=24h`, `/api/history/readings?cityId=${LAJ}&from=2026-11-01&to=2026-11-02`,
    `/api/weather?city=${LAJ}`, `/api/weather-models?city=${LAJ}`, `/api/weather-series?cityId=${LAJ}`, `/api/weather-history?cityId=${LAJ}`,
    `/api/river-flow-history?cityId=${LAJ}`, '/api/dam-history?stationCode=UHCA', `/api/flood-events?cityId=${LAJ}`, '/health', '/api/news/collect'];
  const publicNow: string[] = []; const wrong: string[] = [];
  for (const p of inventory) {
    const r = await get(origin, p);
    const path = p.split('?')[0];
    const isPublic = /^\s*public\b/i.test(r.cc || '');
    if (isPublic) publicNow.push(path);
    const provisional = ['/api/river-flow', '/api/dam-flow'].includes(path) && /no-store/.test(r.cc || ''); // fonte externa indisponível no teste: resposta provisória (no-store) é o esperado
    if (!provisional && isPublic !== CF_CACHEABLE_PATHS.includes(path) && !(r.status !== 200 && !isPublic)) wrong.push(`${path} status=${r.status} cc=${r.cc}`);
  }
  check('cada rota que a origem declara "public" está na allowlist, e cada rota da allowlist declara "public" (status 200)', wrong.length === 0, wrong.join(' | ') || `${publicNow.length} rotas públicas`);
  const priv = ['/api/history', '/api/history/readings', '/api/news/collect', '/health'];
  const privCC: string[] = [];
  for (const p of priv) { const r = await get(origin, p === '/api/history' ? `/api/history?cityId=${LAJ}&timeframe=24h` : p === '/api/history/readings' ? `/api/history/readings?cityId=${LAJ}&from=2026-11-01&to=2026-11-02` : p); privCC.push(`${p}: ${r.cc}`); }
  check('rotas fora da allowlist não declaram "public" (private/no-store)', privCC.every((x) => !/public/.test(x)), privCC.join(' | '));

  section('1. MISS e depois HIT (rota pública permitida)');
  const a = await get(edge.port, '/api/telemetry');
  const b = await get(edge.port, '/api/telemetry');
  const t1 = Date.now();
  check('1ª chamada MISS, 2ª HIT, mesmo corpo', a.cf === 'MISS' && b.cf === 'HIT' && a.body === b.body, `${a.cf} → ${b.cf}`);

  section('4. Requisição autenticada nunca recebe conteúdo do cache público');
  const authA = await get(edge.port, '/api/telemetry', { headers: { authorization: 'Bearer usuarioA' } });
  const authB = await get(edge.port, '/api/telemetry', { headers: { authorization: 'Bearer usuarioB' } });
  check('com Authorization: BYPASS (não é HIT mesmo havendo cópia pública)', authA.cf === 'BYPASS' && authB.cf === 'BYPASS', `${authA.cf}/${authB.cf}`);
  const authOrigin = await get(origin, '/api/telemetry', { headers: { authorization: 'Bearer usuarioA' } });
  check('a ORIGEM responde "private, no-store" a quem manda Authorization (defesa mesmo se a regra falhar)', authOrigin.cc === 'private, no-store', authOrigin.cc);

  section('5. Requisição com cookie nunca recebe conteúdo do cache público');
  const ck = await get(edge.port, '/api/telemetry', { headers: { cookie: 'sid=sessao1' } });
  check('com cookie: BYPASS', ck.cf === 'BYPASS', ck.cf);
  const ckOrigin = await get(origin, '/api/telemetry', { headers: { cookie: 'sid=sessao1' } });
  check('a ORIGEM responde "private" (sem public nem stale-if-error) a quem manda cookie', /^private, max-age=30$/.test(ckOrigin.cc || ''), ckOrigin.cc);

  section('6 e 10. Administrativas, IA, coleta, /health: nunca HIT');
  for (const [m, p, body, label] of [['GET', '/api/news/collect', undefined, 'coleta (sem token)'], ['GET', '/api/news/collect?sourceId=x', undefined, 'coleta com parâmetro'], ['POST', '/api/chat', '{"question":"oi"}', 'assistente de IA'], ['POST', '/api/gemini/chat', '{"question":"oi"}', 'assistente (alias)'], ['GET', '/health', undefined, '/health']] as any[]) {
    const r1 = await get(edge.port, p, { method: m, body }); const r2 = await get(edge.port, p, { method: m, body });
    check(`${label}: BYPASS nas duas chamadas`, r1.cf === 'BYPASS' && r2.cf === 'BYPASS', `${r1.status}/${r1.cf}, ${r2.status}/${r2.cf}`);
  }
  const coletaAuth = await get(edge.port, '/api/news/collect', { headers: { authorization: 'Bearer usuarioA' } });
  check('coleta com Authorization (admin): BYPASS e nunca guardada', coletaAuth.cf === 'BYPASS');

  section('7. Rotas desconhecidas ou variações de caminho: BYPASS');
  const odd = ['/api/site-config', '/api/qualquer-coisa', '/api/telemetry/', '/API/telemetry', '//api/telemetry', '/api/telemetry.json', '/api/telemetry;x=1', '/api/telemetry%2F', '/api/newsletter', '/api/history', '/api/admin/usuarios', '/api/conta', '/'];
  const notBypass: string[] = [];
  for (const p of odd) { const r1 = await get(edge.port, p); const r2 = await get(edge.port, p); if (r1.cf !== 'BYPASS' || r2.cf !== 'BYPASS') notBypass.push(`${p}:${r1.cf}/${r2.cf}`); }
  check(`${odd.length} caminhos fora da allowlist (inclui barra final, maiúsculas, ;, %2F, legado /api/history)`, notBypass.length === 0, notBypass.join(' | '));
  const rd = await get(edge.port, `/api/history/readings?cityId=${LAJ}&from=2026-11-01&to=2026-11-02`);
  check('/api/history/readings (datas livres): BYPASS', rd.cf === 'BYPASS', rd.cf);

  section('8. Rotas com parâmetros: chave de cache inclui a URL inteira');
  const sA1 = await get(edge.port, `/api/history/series?cityId=${A}&timeframe=24h`); const sA2 = await get(edge.port, `/api/history/series?cityId=${A}&timeframe=24h`);
  const sB1 = await get(edge.port, `/api/history/series?cityId=${B}&timeframe=24h`);
  const sA7 = await get(edge.port, `/api/history/series?cityId=${A}&timeframe=7d`);
  const sAx = await get(edge.port, `/api/history/series?cityId=${A}&timeframe=24h&x=1`);
  check('mesma URL: MISS depois HIT', sA1.cf === 'MISS' && sA2.cf === 'HIT');
  check('outra cidade, outro período, parâmetro extra: cada um MISS próprio (nada é reaproveitado)', sB1.cf === 'MISS' && sA7.cf === 'MISS' && sAx.cf === 'MISS', `${sB1.cf}/${sA7.cf}/${sAx.cf}`);
  check('o conteúdo da cidade B não é o da cidade A, nem o de 7 dias o de 24 h', sB1.body !== sA1.body && sA7.body !== sA1.body);
  const bad = await get(edge.port, '/api/history/series?cityId=inventada&timeframe=24h'); const bad2 = await get(edge.port, '/api/history/series?cityId=inventada&timeframe=24h');
  check('parâmetro inválido: 404 sempre BYPASS (erro nunca é guardado)', bad.status === 404 && bad.cf === 'BYPASS' && bad2.cf === 'BYPASS');

  section('9. Set-Cookie, private e no-store na resposta: nunca guardados, mesmo em rota da allowlist');
  for (const [modo, label] of [['cookie', 'Set-Cookie'], ['private', 'private'], ['nostore', 'no-store']]) {
    const r1 = await get(edgeStub.port, `/api/telemetry?modo=${modo}`); const r2 = await get(edgeStub.port, `/api/telemetry?modo=${modo}`);
    check(`resposta com ${label}: BYPASS nas duas`, r1.cf === 'BYPASS' && r2.cf === 'BYPASS', `${r1.cf}/${r2.cf}`);
  }

  section('Isolamento: dois usuários, duas sessões, origem MAL configurada');
  const uA = await get(edgeStub.port, '/api/conta', { headers: { cookie: 'sid=usuarioA' } });
  const uB = await get(edgeStub.port, '/api/conta', { headers: { cookie: 'sid=usuarioB' } });
  const uA2 = await get(edgeStub.port, '/api/conta', { headers: { cookie: 'sid=usuarioA' } });
  const anon = await get(edgeStub.port, '/api/conta');
  check('rota privada FORA da allowlist, mesmo com "public, max-age=600" por engano: cada usuário só vê o seu', JSON.parse(uA.body).para === 'cookie:usuarioA' && JSON.parse(uB.body).para === 'cookie:usuarioB' && JSON.parse(uA2.body).para === 'cookie:usuarioA' && JSON.parse(anon.body).para === 'anonimo', `${uA.cf},${uB.cf},${uA2.cf},${anon.cf}`);
  check('e todas foram BYPASS', [uA, uB, uA2, anon].every((r) => r.cf === 'BYPASS'));
  // rota da allowlist, personalizada pela origem (pior caso): anônimo popula o cache; usuários com cookie/Authorization não podem receber a cópia
  const pubA = await get(edgeStub.port, '/api/telemetry'); const pubA2 = await get(edgeStub.port, '/api/telemetry');
  const cA = await get(edgeStub.port, '/api/telemetry', { headers: { cookie: 'sid=sessaoA' } });
  const cB = await get(edgeStub.port, '/api/telemetry', { headers: { cookie: 'sid=sessaoB' } });
  const tokA = await get(edgeStub.port, '/api/telemetry', { headers: { authorization: 'Bearer tokenA' } });
  const tokB = await get(edgeStub.port, '/api/telemetry', { headers: { authorization: 'Bearer tokenB' } });
  check('anônimo: MISS e HIT (público)', pubA.cf === 'MISS' && pubA2.cf === 'HIT' && JSON.parse(pubA2.body).para === 'anonimo');
  check('sessão A e sessão B (cookies diferentes): cada uma recebe o seu conteúdo, nunca o do cache anônimo nem o da outra', JSON.parse(cA.body).para === 'cookie:sessaoA' && JSON.parse(cB.body).para === 'cookie:sessaoB' && cA.cf === 'BYPASS' && cB.cf === 'BYPASS');
  check('usuário A e usuário B (tokens diferentes): idem', JSON.parse(tokA.body).para === 'bearer:tokenA' && JSON.parse(tokB.body).para === 'bearer:tokenB' && tokA.cf === 'BYPASS' && tokB.cf === 'BYPASS');
  const anonAfter = await get(edgeStub.port, '/api/telemetry');
  check('depois deles, o anônimo continua recebendo a cópia anônima (nada vazou para o cache)', JSON.parse(anonAfter.body).para === 'anonimo' && anonAfter.cf === 'HIT');

  section('2 e 3. Expiração/renovação e resposta antiga em falha 5xx, sem alterar o horário real da leitura');
  await fetch('http://127.0.0.1:54321/__tick?n=1', { method: 'POST' });
  await sleep(2500);
  const cur = await get(origin, '/api/telemetry');
  const measuredOf = (body: string) => JSON.parse(body).cities.find((c: any) => c.id === LAJ).last_updated as string;
  console.log('     aguardando expirar os 30 s do /api/telemetry…');
  await sleep(Math.max(0, 31500 - (Date.now() - t1)));
  const renewed = await get(edge.port, '/api/telemetry');
  check('expirado: EXPIRED e conteúdo novo (hora da medição nova)', renewed.cf === 'EXPIRED' && renewed.body !== a.body && measuredOf(renewed.body) === measuredOf(cur.body), `${renewed.cf}; medição ${measuredOf(a.body)} → ${measuredOf(renewed.body)}`);
  await sleep(31000);
  w.stop(); await sleep(1500);
  const stale = await get(edge.port, '/api/telemetry');
  check('Railway com 5xx/fora: última cópia (STALE, 200), idêntica à anterior', stale.status === 200 && stale.cf === 'STALE' && stale.body === renewed.body, `${stale.status} ${stale.cf}`);
  check('o horário real da medição NÃO foi alterado pela cópia entregue', measuredOf(stale.body) === measuredOf(renewed.body), measuredOf(stale.body));
  const label = getReadingLabel(measuredOf(stale.body), Date.parse(measuredOf(stale.body)) + 4 * 3600000);
  check('4 h depois, a tela mostraria a leitura como velha, não como recente', /^Desatualizado: última leitura/.test(label), label);
  const cookieDuringOutage = await get(edge.port, '/api/telemetry', { headers: { cookie: 'sid=x' } });
  check('na falha, quem manda cookie NÃO recebe a cópia pública (recebe o erro)', cookieDuringOutage.cf === 'BYPASS' && cookieDuringOutage.status === 502, `${cookieDuringOutage.status} ${cookieDuringOutage.cf}`);
  edge.close(); edgeStub.close();
} finally { stub.close(); killTree(mock); killAll(); }
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram (borda SIMULADA com a regra de allowlist, não a Cloudflare real).`);
process.exit(bad ? 1 : 0);
