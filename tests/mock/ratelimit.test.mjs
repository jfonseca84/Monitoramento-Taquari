// Testes da política de limite por IP e de concorrência (river-updater/src/services/ratelimit.service.ts).
// Só Supabase falso + servidor local. Nenhuma conexão externa.   node tests/mock/ratelimit.test.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { root, sleep, startMock, startWorker, killAll, killTree, request } from './lib.mjs';

const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? `  — ${detail}` : ''}`); };
const section = (s) => console.log(`\n=== ${s}`);

const mock = await startMock();
const cities = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
const LAJ = cities.find((c) => c.slug === 'lajeado').id;
const w = await startWorker({});

let ipN = 0;
const newIp = () => `198.51.100.${++ipN}`;
const req = (p, ip, extra) => request(w.port, p, { ip, ...extra });
/** Dispara `n` pedidos GET (em lotes) e devolve quantos foram 200/304 e quantos 429 */
async function burst(p, ip, n, batch = 50) {
  let ok = 0, limited = 0, other = 0, first429 = 0;
  for (let i = 0; i < n; i += batch) {
    const rs = await Promise.all(Array.from({ length: Math.min(batch, n - i) }, () => req(p, ip)));
    for (const r of rs) {
      if (r.status === 200 || r.status === 304) ok++; else if (r.status === 429) { limited++; if (!first429) first429 = ok + limited; } else other++;
    }
  }
  return { ok, limited, other, first429 };
}
const post = (p, ip) => new Promise((resolve) => {
  const r = http.request({ host: '127.0.0.1', port: w.port, path: p, method: 'POST', headers: { 'x-forwarded-for': ip + ', 46.151.194.130', 'x-real-ip': ip, 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  r.on('error', () => resolve(0));
  r.end('{}');
});
/** Abre um POST que nunca termina (corpo incompleto): fica "em andamento" no servidor até o socket ser fechado */
const hang = (p, ip) => new Promise((resolve) => {
  const r = http.request({ host: '127.0.0.1', port: w.port, path: p, method: 'POST', headers: { 'x-forwarded-for': ip + ', 46.151.194.130', 'x-real-ip': ip, 'content-length': '1000' }, agent: false }, (res) => { res.resume(); resolve({ status: res.statusCode, close: () => r.destroy() }); });
  r.on('error', () => resolve({ status: 0, close() {} }));
  r.write('{');
  setTimeout(() => resolve({ status: 'preso', close: () => r.destroy() }), 700);
});

try {
  section('1. Visitantes atrás do MESMO IP (antes: só ~17 abriam a página completa)');
  const page = (ip) => Promise.all([
    req('/api/telemetry', ip), req('/api/site-config', ip), req('/api/headwater-rain', ip),
    req(`/api/history/series?cityId=${LAJ}&timeframe=24h`, ip), req(`/api/history?cityId=${LAJ}&timeframe=12h`, ip),
    req(`/api/history?cityId=${LAJ}&timeframe=6h`, ip), req(`/api/weather?city=${LAJ}&hw=${cities[0].id}`, ip)
  ]);
  const table = [];
  for (const users of [17, 50, 70, 100, 200]) {
    const ip = newIp();
    let pagesOk = 0, limited = 0;
    for (let i = 0; i < users; i++) { const rs = await page(ip); limited += rs.filter((r) => r.status === 429).length; if (rs.every((r) => r.status === 200 || r.status === 304)) pagesOk++; }
    table.push({ users, pagesOk, limited });
    console.log(`     ${String(users).padStart(4)} visitantes no mesmo IP: ${pagesOk} abriram a página completa, ${limited} pedidos recusados`);
  }
  check('50 visitantes por minuto atrás do mesmo IP abrem a página completa (antes ~17)', table.find((t) => t.users === 50).pagesOk === 50);
  check('o limite continua existindo: 200 visitantes no mesmo IP em 1 minuto nem todos passam', table.find((t) => t.users === 200).pagesOk < 200);

  section('2. Rotas públicas em cache: isentas do limite de 120/min, com teto alto contra abuso');
  {
    const ip = newIp();
    const r = await burst('/api/telemetry', ip, 1000);
    check('1.000 GETs de /api/telemetry do mesmo IP: nenhum 429', r.limited === 0 && r.ok === 1000, JSON.stringify(r));
    const ip2 = newIp();
    const r2 = await burst('/api/cities', ip2, 6100, 100);
    check('teto de abuso das rotas públicas (6.000/min por IP): a partir do 6.001º, 429', r2.ok === 6000 && r2.limited === 100, JSON.stringify(r2));
  }

  section('3. Rotas com parâmetro livre: limite próprio (300/min por IP)');
  {
    const ip = newIp();
    const r = await burst(`/api/history/series?cityId=${LAJ}&timeframe=24h`, ip, 320);
    check('301º pedido de uma rota com parâmetro recebe 429', r.ok === 300 && r.limited === 20, JSON.stringify(r));
    const t = await req('/api/telemetry', ip);
    check('o mesmo IP, esgotado numa rota com parâmetro, ainda lê a telemetria (contadores separados)', t.status === 200 || t.status === 304, `status ${t.status}`);
  }

  section('4. Download (intervalo livre de datas): 60/min');
  {
    const ip = newIp();
    const r = await burst(`/api/history/readings?cityId=${LAJ}&from=2026-11-01&to=2026-11-05`, ip, 70);
    check('61º pedido recebe 429', r.ok === 60 && r.limited === 10, JSON.stringify(r));
  }

  section('5. Assistente de IA (serviço pago) e rota administrativa: rigorosos');
  {
    const ip = newIp();
    const st = []; for (let i = 0; i < 13; i++) st.push(await post('/api/chat', ip));
    check('assistente: 10/min por IP — do 11º em diante, 429', st.slice(10).every((s) => s === 429) && st.slice(0, 10).every((s) => s !== 429), st.join(','));
    const ip2 = newIp();
    const r = await burst('/api/news/collect', ip2, 13, 1);
    check('coleta administrativa: 10/min por IP — do 11º em diante, 429 (as demais recebem 401, sem token)', r.limited === 3 && r.other === 10, JSON.stringify(r));
  }

  section('6. Demais rotas /api/* e escritas: limite original de 120/min');
  {
    const ip = newIp();
    const r = await burst('/api/rota-desconhecida', ip, 130);
    check('rota desconhecida: 121º pedido recebe 429', r.limited === 10, JSON.stringify(r));
    const ip2 = newIp();
    const st = []; for (let i = 0; i < 125; i++) st.push(await post('/api/telemetry', ip2));
    check('POST numa rota pública nunca é atendido: 405 em todas as 125 tentativas (antes caía no limite de 120/min)', st.every((s) => s === 405), `405 em ${st.filter((s) => s === 405).length} de 125`);
  }

  section('7. Controle de concorrência');
  {
    // 8 presos de IPs diferentes ocupam o teto global do assistente; o 9º recebe 503
    const held = [];
    for (let i = 0; i < 8; i++) held.push(await hang('/api/chat', newIp()));
    const ninth = await hang('/api/chat', newIp());
    check('teto global de 8 pedidos simultâneos ao assistente: o 9º recebe 503', ninth.status === 503, `status ${ninth.status}`);
    held.forEach((h) => h.close()); ninth.close();
    await sleep(400);
    const after = await post('/api/chat', newIp());
    check('ao encerrar os pedidos, o teto é liberado', after !== 503 && after !== 429, `status ${after}`);
  }
  {
    // teto de simultâneos por IP: segundo servidor com o teto reduzido a 3 (o padrão é 200)
    const wb = await startWorker({ RL_CONCURRENT_PER_IP: '3', RL_COSTLY_PER_MIN: '1000', RL_COSTLY_GLOBAL_PER_MIN: '1000' });
    const hangB = (ip) => new Promise((resolve) => {
      const r = http.request({ host: '127.0.0.1', port: wb.port, path: '/api/chat', method: 'POST', headers: { 'x-forwarded-for': ip + ', 46.151.194.130', 'x-real-ip': ip, 'content-length': '1000' }, agent: false }, (res) => { res.resume(); resolve({ status: res.statusCode, close: () => r.destroy() }); });
      r.on('error', () => resolve({ status: 0, close() {} }));
      r.write('{');
      setTimeout(() => resolve({ status: 'preso', close: () => r.destroy() }), 600);
    });
    const ip = newIp();
    const hs = []; for (let i = 0; i < 4; i++) hs.push(await hangB(ip));
    check('teto de simultâneos por IP: 3 presos passam, o 4º do mesmo IP recebe 429', hs.slice(0, 3).every((x) => x.status === 'preso') && hs[3].status === 429, hs.map((x) => x.status).join(','));
    const other = await hangB(newIp());
    check('outro IP não é afetado', other.status === 'preso', `status ${other.status}`);
    hs.forEach((x) => x.close()); other.close();
    wb.stop();
  }
  {
    const h = await (await fetch(`http://127.0.0.1:${w.port}/health`)).json();
    check('/health expõe a política e as recusas por classe', h.http?.rateLimit?.policy?.['public-cached']?.perIpPerMin === 6000 && Object.keys(h.http.rateLimit.rejected).length > 0, JSON.stringify(h.http?.rateLimit?.rejected));
    check('/health expõe o teto de simultâneos por IP (200)', h.http.rateLimit.maxConcurrentPerIp === 200);
    console.log('     recusas por classe:', JSON.stringify(h.http.rateLimit.rejected));
  }

  section('8. Cache e 304 continuam funcionando nas rotas isentas');
  {
    const ip = newIp();
    const a = await req('/api/telemetry', ip);
    const b = await req('/api/telemetry', ip, { etag: a.etag });
    check('ETag devolvido e 304 em requisição condicional', !!a.etag && b.status === 304, `${a.status} → ${b.status}`);
  }
} finally {
  w.stop(); killTree(mock); killAll();
}

const failed = checks.filter((c) => !c.ok);
fs.mkdirSync(path.join(root, 'tests/mock/results'), { recursive: true });
fs.writeFileSync(path.join(root, 'tests/mock/results/ratelimit-results.json'), JSON.stringify({ geradoEm: new Date().toISOString(), total: checks.length, falhas: failed.length, checks }, null, 1));
console.log(`\nResumo: ${checks.length - failed.length}/${checks.length} verificações passaram.`);
for (const f of failed) console.log(`  ✘ ${f.name} ${f.detail}`);
process.exit(failed.length ? 1 : 0);
