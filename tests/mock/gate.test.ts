// Portão de fontes (SourceGate): concorrência, fila, deduplicação, timeout, 429/Retry-After, disjuntor e recuperação.
// Só servidor HTTP local. npx tsx tests/mock/gate.test.ts
import http from 'node:http';
// @ts-ignore
import { SourceGate, SourceError } from '../../river-updater/src/services/source-gate.ts';

const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let hits = 0, concurrent = 0, maxConcurrent = 0;
const mode: { v: string } = { v: 'ok' };
const order: string[] = [];
const server = http.createServer(async (req, res) => {
  hits++; concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
  const u = new URL(req.url || '/', 'http://x');
  order.push(u.searchParams.get('id') || u.pathname);
  const delay = Number(u.searchParams.get('delay') || 0);
  if (delay) await sleep(delay);
  concurrent--;
  const m = u.searchParams.get('mode') || mode.v;
  if (m === '429') { res.writeHead(429, { 'retry-after': u.searchParams.get('ra') || '1' }); return res.end('limite'); }
  if (m === '500') { res.writeHead(500); return res.end('erro'); }
  if (m === '404') { res.writeHead(404); return res.end('nada'); }
  res.writeHead(200); res.end(`ok:${u.searchParams.get('id') || ''}`);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
const events: any[] = [];
const mk = (o: any = {}) => new SourceGate({ id: 'fonte-teste', maxConcurrent: 2, timeoutMs: 400, failThreshold: 3, backoffBaseMs: 300, backoffMaxMs: 5000, random: () => 0.5, onEvent: (e: any) => events.push(e), ...o });
const failKind = async (p: Promise<any>) => { try { await p; return 'ok'; } catch (e: any) { return e instanceof SourceError ? e.kind : `outro:${e?.message}`; } };

try {
  console.log('\n=== 1. Concorrência limitada e fila');
  let g = mk({ maxConcurrent: 2, timeoutMs: 2000 });
  hits = 0; maxConcurrent = 0;
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => g.fetchText(`${base}/a?id=${i}&delay=60`)));
  check('8 consultas, no máximo 2 ao mesmo tempo na fonte', maxConcurrent <= 2 && hits === 8 && rs.every((x, i) => x === `ok:${i}`), `pico=${maxConcurrent}, consultas=${hits}`);

  console.log('\n=== 2. Deduplicação');
  hits = 0;
  const dd = await Promise.all(Array.from({ length: 6 }, () => g.fetchText(`${base}/dup?id=x&delay=80`)));
  check('6 consultas iguais ao mesmo tempo viram 1 só na fonte, todas recebem a resposta', hits === 1 && dd.every((x) => x === 'ok:x'), `consultas=${hits}`);
  hits = 0; await g.fetchText(`${base}/dup?id=x`); await g.fetchText(`${base}/dup?id=x`);
  check('consultas iguais em momentos diferentes não são misturadas (cada uma consulta de novo)', hits === 2);

  console.log('\n=== 3. Timeout e isolamento: uma estação lenta não trava as outras');
  g = mk({ maxConcurrent: 3, timeoutMs: 300 });
  const t0 = Date.now();
  const slow = failKind(g.fetchText(`${base}/slow?id=lenta&delay=2000`));
  const fast = await Promise.all([1, 2, 3, 4].map((i) => g.fetchText(`${base}/f?id=${i}`)));
  const fastMs = Date.now() - t0;
  check('as consultas rápidas terminam enquanto a lenta ainda espera', fast.length === 4 && fastMs < 250, `${fastMs} ms`);
  check('a lenta falha por tempo esgotado (e só ela)', (await slow) === 'timeout');
  check('um único timeout não abre o disjuntor', g.snapshot().state === 'closed', JSON.stringify({ falhas: g.snapshot().consecutiveFailures }));

  console.log('\n=== 4. HTTP 429 com Retry-After: disjuntor abre na hora, sem martelar a fonte');
  g = mk({ maxConcurrent: 2, timeoutMs: 1000 });
  hits = 0; events.length = 0;
  const k1 = await failKind(g.fetchText(`${base}/r?id=1&mode=429`));
  check('a resposta 429 vira falha "rate_limited"', k1 === 'rate_limited');
  check('o disjuntor abriu e a espera respeita o Retry-After (1 s ou mais)', g.snapshot().state === 'open' && events.some((e) => e.event === 'circuit_open' && e.backoffMs >= 1000), JSON.stringify(events.find((e) => e.event === 'circuit_open')));
  const before = hits;
  const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => failKind(g.fetchText(`${base}/r?id=b${i}&mode=ok`))));
  check('10 consultas durante a espera: todas falham na hora e NENHUMA chega à fonte', burst.every((k) => k === 'circuit_open') && hits === before, `chegaram=${hits - before}`);
  await sleep(1100);
  check('passada a espera o estado vira "meio aberto"', g.snapshot().state === 'half-open');
  hits = 0;
  const probeJobs = [failKind(g.fetchText(`${base}/p?id=p1&delay=200`)), failKind(g.fetchText(`${base}/p?id=p2&delay=20`)), failKind(g.fetchText(`${base}/p?id=p3&delay=20`))];
  await sleep(80);
  check('em "meio aberto" só UMA consulta de teste sai enquanto ela não termina; as outras esperam o resultado', hits === 1, `consultas na fonte durante o teste=${hits}`);
  const probes = await Promise.all(probeJobs);
  check('o teste deu certo: as que esperavam seguem na MESMA rodada (a fonte voltou para todas)', probes.every((k) => k === 'ok') && hits === 3, JSON.stringify(probes) + ' consultas=' + hits);
  check('a consulta de teste deu certo: o disjuntor fecha e a ANA reassume sozinha', g.snapshot().state === 'closed' && events.some((e) => e.event === 'circuit_closed'));
  check('depois de recuperar, as consultas voltam ao normal', (await g.fetchText(`${base}/ok?id=z`)) === 'ok:z');

  console.log('\n=== 5. Falhas seguidas (500) abrem o disjuntor; a espera cresce (backoff)');
  g = mk({ maxConcurrent: 1, timeoutMs: 1000, failThreshold: 3, backoffBaseMs: 200 });
  events.length = 0;
  for (let i = 0; i < 3; i++) await failKind(g.fetchText(`${base}/e?id=e${i}&mode=500`));
  const open1 = events.filter((e) => e.event === 'circuit_open');
  check('3 falhas 5xx seguidas abrem o disjuntor', g.snapshot().state === 'open' && open1.length === 1, `abriu ${open1.length}x`);
  await sleep(g.snapshot().openUntil ? Math.max(0, Date.parse(g.snapshot().openUntil!) - Date.now()) + 30 : 300);
  await failKind(g.fetchText(`${base}/e?id=sonda&mode=500`));
  const open2 = events.filter((e) => e.event === 'circuit_open');
  check('a consulta de teste falhou: reabre com espera MAIOR (backoff exponencial)', open2.length === 2 && open2[1].backoffMs > open2[0].backoffMs, `${open2[0]?.backoffMs} ms → ${open2[1]?.backoffMs} ms`);

  console.log('\n=== 5b. Consulta de teste falha: quem esperava falha na hora, sem martelar a fonte');
  g = mk({ maxConcurrent: 3, timeoutMs: 1000, failThreshold: 1, backoffBaseMs: 200 });
  await failKind(g.fetchText(`${base}/z?id=z0&mode=500`));
  await sleep(Math.max(0, Date.parse(g.snapshot().openUntil!) - Date.now()) + 30);
  hits = 0;
  const w = [failKind(g.fetchText(`${base}/z?id=w1&mode=500&delay=100`)), failKind(g.fetchText(`${base}/z?id=w2`)), failKind(g.fetchText(`${base}/z?id=w3`))];
  const wr = await Promise.all(w);
  check('teste falhou: só ela chegou à fonte e as outras duas falharam na hora (circuit_open)', hits === 1 && wr.filter((k) => k === 'circuit_open').length === 2, `${JSON.stringify(wr)} consultas=${hits}`);

  console.log('\n=== 6. Falha de DADO (404) não é falha da fonte');
  g = mk({ maxConcurrent: 2 });
  for (let i = 0; i < 6; i++) await failKind(g.fetchText(`${base}/n?id=n${i}&mode=404`));
  check('6 respostas 404 seguidas não abrem o disjuntor', g.snapshot().state === 'closed', `falhas contadas=${g.snapshot().consecutiveFailures}`);

  console.log('\n=== 7. Prioridade na fila (nível antes de chuva)');
  g = mk({ maxConcurrent: 1, timeoutMs: 2000 }); order.length = 0;
  const hold = g.fetchText(`${base}/hold?id=hold&delay=150`);
  await sleep(20);
  const jobs = [
    g.fetchText(`${base}/q?id=chuva`, {}, { priority: 2 }),
    g.fetchText(`${base}/q?id=vazao`, {}, { priority: 1 }),
    g.fetchText(`${base}/q?id=nivel`, {}, { priority: 0 })
  ];
  await Promise.all([hold, ...jobs]);
  check('a fila atende nível, depois vazão, depois chuva', order.join(',') === 'hold,nivel,vazao,chuva', order.join(','));
  const gq = mk({ maxConcurrent: 1, timeoutMs: 200 });
  const h1 = gq.fetchText(`${base}/h?id=h1&delay=150`);
  const h2 = failKind(gq.fetchText(`${base}/h?id=h2&delay=120`));
  await h1;
  check('a espera na fila não conta como tempo da consulta (fila de 150 ms + consulta de 120 ms com limite de 200 ms: sem timeout)', (await h2) === 'ok');

  console.log('\n=== 9. Retry-After tem teto (M1)');
  g = mk({ maxConcurrent: 1, timeoutMs: 800, backoffBaseMs: 50, backoffMaxMs: 200 });
  await failKind(g.fetchText(`${base}/ra?id=ra1&mode=429&ra=86400`));
  const wait1 = Date.parse(g.snapshot().openUntil!) - Date.now();
  check('Retry-After de 86400 s (24 h) é limitado a 15 min', wait1 <= 15 * 60_000 + 1000 && wait1 >= 15 * 60_000 - 5000, `${Math.round(wait1 / 1000)} s`);
  g = mk({ maxConcurrent: 1, timeoutMs: 800, backoffBaseMs: 50, backoffMaxMs: 200 });
  await failKind(g.fetchText(`${base}/ra?id=ra2&mode=429&ra=2`));
  const wait2 = Date.parse(g.snapshot().openUntil!) - Date.now();
  check('Retry-After de 2 s dentro do limite é respeitado (não é encurtado pelo backoff curto)', wait2 >= 1800 && wait2 <= 2200, `${wait2} ms`);
  g = mk({ maxConcurrent: 1, timeoutMs: 800, backoffBaseMs: 50, backoffMaxMs: 200, retryAfterMaxMs: 3000 });
  await failKind(g.fetchText(`${base}/ra?id=ra3&mode=429&ra=600`));
  const wait3 = Date.parse(g.snapshot().openUntil!) - Date.now();
  check('o teto é configurável (3 s): Retry-After de 600 s vira 3 s', wait3 >= 2700 && wait3 <= 3100, `${wait3} ms`);

  console.log('\n=== 10. Corrida: sucesso de chamada iniciada ANTES da abertura não fecha o disjuntor (M2)');
  g = mk({ maxConcurrent: 3, timeoutMs: 2000, backoffBaseMs: 50 });
  const slowOk = failKind(g.fetchText(`${base}/late?id=a&delay=300`));          // já em andamento; vai dar certo
  await sleep(20);
  await failKind(g.fetchText(`${base}/late?id=b&mode=429&ra=2`));               // 429 com Retry-After de 2 s: abre o disjuntor
  check('o 429 abriu o disjuntor', g.snapshot().state === 'open');
  check('a chamada em andamento terminou com sucesso', (await slowOk) === 'ok');
  check('o sucesso tardio NÃO fecha o disjuntor', g.snapshot().state === 'open', g.snapshot().state);
  hits = 0;
  check('uma nova consulta continua falhando na hora, sem chegar à fonte', (await failKind(g.fetchText(`${base}/late?id=c`))) === 'circuit_open' && hits === 0, `chegaram=${hits}`);
  await sleep(2100);
  check('depois do Retry-After a consulta de teste fecha o disjuntor e a fonte volta', (await failKind(g.fetchText(`${base}/late?id=d`))) === 'ok' && g.snapshot().state === 'closed');

  console.log('\n=== 11. Corrida e recuperação sob carga aleatória (sem fila presa, sem espera eterna, sem rajada)');
  for (let round = 0; round < 3; round++) {
    const gf: any = new SourceGate({ id: 'fuzz', maxConcurrent: 1 + round, timeoutMs: 120, failThreshold: 1 + (round % 2), backoffBaseMs: 40, backoffMaxMs: 300 });
    let peakActive = 0;                                                       // pico de vagas ocupadas, medido DENTRO do portão (o servidor falso ainda processa pedidos já cancelados por timeout)
    const sampler = setInterval(() => { peakActive = Math.max(peakActive, gf.active); }, 2);
    const jobs: Promise<string>[] = [];
    for (let i = 0; i < 400; i++) {
      const r = (i * 7919 + round * 104729) % 100;                           // determinístico: mesma sequência em toda execução
      const mode = r < 60 ? 'ok' : r < 75 ? '500' : r < 85 ? '429' : 'ok';
      const delay = r % 7 === 0 ? 200 : r % 30;
      jobs.push(sleep((i * 13) % 1200).then(() => failKind(gf.fetchText(`${base}/fz?i=${round}-${i}&mode=${mode}&delay=${delay}${mode === '429' ? '&ra=0' : ''}`, {}, { priority: i % 3 }))));
    }
    const done = await Promise.race([Promise.all(jobs).then(() => true), sleep(20000).then(() => false)]);
    clearInterval(sampler);
    const sn = gf.snapshot();
    check(`rodada ${round + 1}: as 400 chamadas terminaram, sem promessa pendente`, done);
    check(`rodada ${round + 1}: sem vaga presa, sem fila, sem consulta de teste presa e sem deduplicação pendente`, sn.active === 0 && sn.queued === 0 && gf.probing === false && gf.probeWaiters.length === 0 && gf.inflight.size === 0, JSON.stringify({ a: sn.active, q: sn.queued }));
    check(`rodada ${round + 1}: nunca passou do limite de concorrência na fonte`, peakActive <= 1 + round && peakActive >= 1, `pico de vagas ocupadas=${peakActive}`);
    await sleep(450);
    check(`rodada ${round + 1}: depois do repouso a fonte volta a responder`, (await failKind(gf.fetchText(`${base}/fz?final=${round}`))) === 'ok');
  }

  console.log('\n=== 8. Registro sem dados sensíveis');
  const txt = JSON.stringify(events);
  check('os eventos registram fonte, resultado e duração, e nunca URL, cabeçalho ou corpo', !/http:\/\/|authorization|cookie|ok:/i.test(txt), txt.slice(0, 120));
} finally { server.close(); }
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
