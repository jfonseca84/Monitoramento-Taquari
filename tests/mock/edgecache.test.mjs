// POLÍTICA DE CACHE da Cloudflare — teste com uma BORDA SIMULADA (local), não com a Cloudflare real.
// A borda simulada segue o que a documentação da Cloudflare descreve (developers.cloudflare.com/cache/concepts/cache-control):
//  - guarda só GET com 200; não guarda no-store / private / no-cache; sem Cache-Control = não guarda (regra "bypass if not");
//  - frescor = s-maxage, se houver, senão max-age; s-maxage implica proxy-revalidate;
//  - stale-if-error só vale para erro 5xx (500/502/503/504) da origem e é IGNORADO se houver s-maxage, proxy-revalidate,
//    must-revalidate, no-cache ou no-store.
// A validação na Cloudflare de verdade só é possível depois da publicação (comandos no relatório).
import http from 'node:http';
import { sleep, startMock, startWorker, killAll, killTree } from './lib.mjs';

const checks = [];
const check = (n, ok, d = '') => { checks.push(!!ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const parseCC = (cc = '') => Object.fromEntries(cc.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).map((d) => { const [k, v] = d.split('='); return [k, v === undefined ? true : v]; }));
const blocksSIE = (cc) => cc['s-maxage'] !== undefined || cc['proxy-revalidate'] || cc['must-revalidate'] || cc['no-cache'] || cc['no-store'];

// ---------------------------------------------------------------- borda simulada
function startEdge(getOriginPort) {
  const store = new Map();
  const server = http.createServer((req, res) => {
    const key = `${req.method} ${req.url}`;
    const send = (st, h, body, cf) => { res.writeHead(st, { ...h, 'cf-cache-status': cf }); res.end(body); };
    const hit = store.get(key);
    const now = Date.now();
    if (req.method === 'GET' && hit && now - hit.at < hit.freshMs) return send(hit.status, hit.headers, hit.body, 'HIT');
    const staleOk = () => {
      if (!hit) return false;
      const cc = parseCC(hit.headers['cache-control']);
      return !blocksSIE(cc) && Number(cc['stale-if-error']) > 0 && now - hit.at < hit.freshMs + Number(cc['stale-if-error']) * 1000;
    };
    const fwd = http.request({ host: '127.0.0.1', port: getOriginPort(), path: req.url, method: req.method, headers: { ...req.headers } }, (o) => {
      const chunks = [];
      o.on('data', (c) => chunks.push(c));
      o.on('end', () => {
        const body = Buffer.concat(chunks);
        if ([500, 502, 503, 504].includes(o.statusCode) && staleOk()) return send(hit.status, hit.headers, hit.body, 'STALE');
        const cc = parseCC(o.headers['cache-control']);
        const fresh = cc['s-maxage'] !== undefined ? Number(cc['s-maxage']) : Number(cc['max-age']);
        const cacheable = req.method === 'GET' && o.statusCode === 200 && !!o.headers['cache-control'] && !cc['no-store'] && !cc.private && !cc['no-cache'] && fresh > 0;
        if (cacheable) store.set(key, { status: o.statusCode, headers: { ...o.headers }, body, at: now, freshMs: fresh * 1000 });
        send(o.statusCode, o.headers, body, cacheable ? (hit ? 'EXPIRED' : 'MISS') : 'BYPASS');
      });
    });
    fwd.on('error', () => { // origem fora do ar: o edge do Railway responderia 502
      if (staleOk()) return send(hit.status, hit.headers, hit.body, 'STALE');
      send(502, { 'content-type': 'application/json' }, JSON.stringify({ error: 'Application failed to respond' }), 'BYPASS');
    });
    req.pipe(fwd);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ port: server.address().port, close: () => server.close() })));
}
const get = (port, p, method = 'GET', body) => new Promise((res) => {
  const headers = { 'accept-encoding': 'identity', 'x-forwarded-for': '198.51.100.7, 46.151.194.130', 'x-real-ip': '198.51.100.7' };
  if (body) { headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(body); }
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (x) => {
    const c = [];
    x.on('data', (d) => c.push(d));
    x.on('end', () => res({ status: x.statusCode, cf: x.headers['cf-cache-status'], cc: x.headers['cache-control'], body: Buffer.concat(c).toString() }));
  });
  r.on('error', () => res({ status: 0 }));
  r.end(body);
});

const mock = await startMock();
try {
  const w1 = await startWorker({ TELEMETRY_TTL_MS: '1500', VERSION_POLL_MS: '500' });
  let originPort = w1.port;
  const edge = await startEdge(() => originPort);
  const cities = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
  const LAJ = cities.find((c) => c.slug === 'lajeado').id;
  const levelOf = (b) => JSON.parse(b).cities.find((c) => c.id === LAJ).current_level;

  console.log('\n=== Cabeçalhos emitidos pelo servidor (política)');
  const routes = ['/api/telemetry', '/api/cities', '/api/news', '/api/alerts', '/api/site-config', `/api/history/series?cityId=${LAJ}&timeframe=24h`, `/api/history?cityId=${LAJ}&timeframe=24h`, `/api/weather?city=${LAJ}`, '/api/headwater-rain'];
  const bad = [];
  for (const p of routes) {
    const cc = (await get(originPort, p)).cc || '';
    if (!(/max-age=\d+/.test(cc) && /stale-if-error=21600/.test(cc) && !/s-maxage|proxy-revalidate|must-revalidate|no-cache/.test(cc))) bad.push(`${p}: ${cc}`);
  }
  check('rotas públicas: max-age curto + stale-if-error=21600, SEM s-maxage/proxy-revalidate (que anulariam o stale-if-error na Cloudflare)', bad.length === 0, bad.join(' | '));
  const tcc = (await get(originPort, '/api/telemetry')).cc;
  check('telemetria: frescor de apenas 30 s', /max-age=30(,|$)/.test(tcc), tcc);

  console.log('\n=== 1-2. MISS e HIT');
  const a = await get(edge.port, '/api/telemetry');
  const b = await get(edge.port, '/api/telemetry');
  check('1ª requisição: MISS', a.cf === 'MISS', a.cf);
  check('2ª requisição: HIT, mesmo corpo', b.cf === 'HIT' && b.body === a.body, b.cf);
  const level0 = levelOf(a.body);

  console.log('\n=== 3. Leitura nova na origem: durante o frescor a cópia ainda é a antiga; depois de expirar, atualiza');
  await fetch('http://127.0.0.1:54321/__tick?n=1', { method: 'POST' });
  await sleep(2500);
  const fresh = await get(originPort, '/api/telemetry');
  check('a origem já tem a leitura nova', levelOf(fresh.body) !== level0, `${level0} → ${levelOf(fresh.body)}`);
  const during = await get(edge.port, '/api/telemetry');
  check('dentro dos 30 s de frescor a borda ainda entrega a cópia (HIT): atraso máximo de 30 s, não de horas', during.cf === 'HIT' && levelOf(during.body) === level0, during.cf);
  console.log('     aguardando a expiração dos 30 s…');
  await sleep(29000);
  const after = await get(edge.port, '/api/telemetry');
  check('expirado o prazo: EXPIRED e conteúdo NOVO', after.cf === 'EXPIRED' && levelOf(after.body) === levelOf(fresh.body), `${after.cf} nível ${levelOf(after.body)}`);

  console.log('\n=== 4. Railway indisponível: última cópia válida (até 6 h)');
  await sleep(31000); // a cópia fica velha (passou do frescor), mas dentro das 6 h
  w1.stop(); await sleep(1500);
  const down = await get(edge.port, '/api/telemetry');
  check('origem fora do ar: a borda entrega a última cópia válida (STALE), status 200', down.status === 200 && down.cf === 'STALE' && down.body === after.body, `${down.status} ${down.cf}`);
  const downOther = await get(edge.port, '/api/cities');
  check('rota nunca pedida antes e origem fora: 502 (não existe cópia)', downOther.status === 502, `${downOther.status}`);

  console.log('\n=== 5. Recuperação do Railway');
  const w2 = await startWorker({ TELEMETRY_TTL_MS: '1500', VERSION_POLL_MS: '500' });
  originPort = w2.port;
  const back = await get(edge.port, '/api/telemetry');
  check('origem de volta: a borda busca de novo (EXPIRED) e entrega o dado atual', back.cf === 'EXPIRED' && back.status === 200 && levelOf(back.body) === levelOf(fresh.body), `${back.cf}`);
  const back2 = await get(edge.port, '/api/telemetry');
  check('e volta a HIT', back2.cf === 'HIT', back2.cf);

  console.log('\n=== 6. Rotas privadas, de escrita, erros e respostas provisórias NÃO são guardadas');
  const priv = [
    ['POST', '/api/chat', '{"question":"oi"}', 'assistente de IA (POST)'],
    ['GET', '/api/news/collect', undefined, 'coleta administrativa (401 sem token)'],
    ['GET', '/api/history/series?cityId=inventada&timeframe=24h', undefined, 'erro 404'],
    ['GET', '/api/history/series?timeframe=24h', undefined, 'erro 400'],
    ['GET', '/health', undefined, '/health']
  ];
  for (const [m, p, body, label] of priv) {
    const r1 = await get(edge.port, p, m, body);
    const r2 = await get(edge.port, p, m, body);
    check(`${label}: BYPASS nas duas vezes (nunca HIT)`, r1.cf === 'BYPASS' && r2.cf === 'BYPASS', `${r1.status}/${r1.cf}, ${r2.status}/${r2.cf}`);
  }
  const chat1 = await get(originPort, '/api/chat', 'POST', '{"question":"oi"}');
  check('assistente de IA responde Cache-Control: no-store', /no-store/.test(chat1.cc || ''), chat1.cc);
  const rl = [];
  for (let i = 0; i < 12; i++) rl.push(await get(originPort, '/api/chat', 'POST', '{"question":"oi"}'));
  const r429 = rl.find((r) => r.status === 429);
  check('resposta 429 (rate limit) sai com no-store', !!r429 && /no-store/.test(r429.cc || ''), r429?.cc);

  console.log('\n=== 7. Política ANTIGA (s-maxage + stale-if-error) contra a mesma regra documentada, e resposta provisória');
  const stub = http.createServer((req, res) => {
    if (stub.down) { res.writeHead(502); return res.end('x'); }
    res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'public, max-age=1, s-maxage=1, stale-if-error=21600' });
    res.end('dado');
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const edge2 = await startEdge(() => stub.address().port);
  await get(edge2.port, '/x');
  await sleep(1300);
  stub.down = true;
  const old = await get(edge2.port, '/x');
  check('com s-maxage a Cloudflare IGNORA o stale-if-error: o 502 chega ao visitante (por isso a política foi trocada)', old.status === 502, `${old.status} ${old.cf}`);
  const stub2 = http.createServer((req, res) => { res.writeHead(200, { 'cache-control': 'no-store' }); res.end('provisorio'); });
  await new Promise((r) => stub2.listen(0, '127.0.0.1', r));
  const edge3 = await startEdge(() => stub2.address().port);
  const p1 = await get(edge3.port, '/y');
  const p2 = await get(edge3.port, '/y');
  check('resposta provisória com no-store: nunca vira HIT', p1.cf === 'BYPASS' && p2.cf === 'BYPASS', `${p1.cf}/${p2.cf}`);
  w2.stop(); stub.close(); stub2.close(); edge.close(); edge2.close(); edge3.close();
} finally { killTree(mock); killAll(); }
const badCount = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - badCount}/${checks.length} verificações passaram (borda SIMULADA, não a Cloudflare real).`);
process.exit(badCount ? 1 : 0);
