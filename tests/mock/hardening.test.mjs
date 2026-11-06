// Endurecimento: corpo máximo do assistente, métodos não permitidos, teto diário do assistente, cabeçalhos de cache da Cloudflare.
import http from 'node:http';
import { startMock, startWorker, killAll, killTree, request } from './lib.mjs';
const checks = [];
const check = (n, ok, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const mock = await startMock();
const w = await startWorker({ RL_COSTLY_DAILY: '4', RL_COSTLY_PER_MIN: '1000', RL_COSTLY_GLOBAL_PER_MIN: '1000' });
const send = (method, p, body, ip = '10.8.0.1') => new Promise((res) => {
  const r = http.request({ host: '127.0.0.1', port: w.port, path: p, method, headers: { 'x-forwarded-for': `${ip}, 46.151.194.130`, 'x-real-ip': ip, ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}) } }, (x) => { x.resume(); x.on('end', () => res(x.statusCode)); });
  r.on('error', () => res(0)); r.end(body);
});
try {
  console.log('\n=== Corpo e métodos');
  const big = JSON.stringify({ question: 'x'.repeat(100_000) });
  const s413 = await send('POST', '/api/chat', big, '10.8.0.2');
  check('pergunta de 100 KB ao assistente: 413 (limite 32 KB)', s413 === 413 || s413 === 0, `status ${s413}`);
  check('pergunta pequena é aceita (não é 413/405)', ![413, 405].includes(await send('POST', '/api/chat', JSON.stringify({ question: 'oi' }), '10.8.0.3')));
  for (const m of ['PUT', 'DELETE', 'PATCH']) check(`${m} em rota pública: 405`, (await send(m, '/api/telemetry', '{}', '10.8.0.4')) === 405);
  check('POST no site (arquivo estático): 405', (await send('POST', '/', '{}', '10.8.0.5')) === 405);
  check('POST em rota pública de dados: 405', (await send('POST', '/api/cities', '{}', '10.8.0.6')) === 405);
  console.log('\n=== Teto diário do assistente (custo máximo)');
  const st = []; for (let i = 0; i < 7; i++) st.push(await send('POST', '/api/chat', JSON.stringify({ question: 'oi' }), `10.8.1.${i}`));
  // 2 chamadas ao assistente já foram contadas acima (a de 100 KB e a pequena): restam 2 das 4 do dia
  check('com teto diário de 4 (2 já usadas): a 3ª em diante recebe 429, de IPs diferentes', st.slice(2).every((s) => s === 429) && st.slice(0, 2).every((s) => s !== 429), st.join(','));
  const h = await (await fetch(`http://127.0.0.1:${w.port}/health`)).json();
  check('/health mostra o consumo diário', h.http.rateLimit.costlyDailyMax === 4 && h.http.rateLimit.costlyToday >= 5);
  console.log('\n=== Cabeçalhos de cache para a Cloudflare');
  const r = await request(w.port, '/api/telemetry', { ip: '10.8.2.1' });
  const cc = r.headers['cache-control'] || '';
  check('telemetria: max-age=30 + stale-if-error=21600 e SEM s-maxage (que anularia o stale-if-error na Cloudflare)', /max-age=30,/.test(cc) && /stale-if-error=21600/.test(cc) && !/s-maxage|proxy-revalidate|must-revalidate/.test(cc), cc);
  for (const p of ['/api/cities', '/api/news', '/api/alerts']) {
    const c = (await request(w.port, p, { ip: '10.8.2.2' })).headers['cache-control'] || '';
    check(`${p}: cacheável na borda sem s-maxage`, /max-age=\d+/.test(c) && /stale-if-error=21600/.test(c) && !/s-maxage/.test(c), c);
  }
  const sc = (await request(w.port, '/api/site-config', { ip: '10.8.2.4' })).headers['cache-control'] || '';
  check('/api/site-config fora do cache compartilhado (private, só o navegador)', /^private, max-age=60$/.test(sc), sc);
  const c404 = (await request(w.port, '/api/history/series?cityId=inventada&timeframe=24h', { ip: '10.8.2.3' })).headers['cache-control'] || '';
  check('erros não são cacheados (404 no-store)', /no-store/.test(c404), c404);
} finally { w.stop(); killTree(mock); killAll(); }
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
