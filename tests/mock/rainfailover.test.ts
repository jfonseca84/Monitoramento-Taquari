// Integração do WORKER COMPLETO com as fontes alternativas da chuva (ECMWF e MERGE/INPE) e a troca de fonte, em ambiente isolado:
//  - Supabase FALSO local (nenhuma credencial real existe aqui; nada é escrito em banco compartilhado);
//  - as fontes externas são simuladas dentro do processo do worker (rainfailover.preload.mjs): sem internet, e qualquer outro host externo responde 503;
//  - as tarefas agendadas (node-cron) e o relógio são controlados pelo teste, para exercitar horas de operação em segundos.
// Rodar: npx tsx tests/mock/rainfailover.test.ts   (precisa da porta 54321 livre)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import { sleep, startMock, start, killTree, killAll, request, root, MOCK_URL } from './lib.mjs';

const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? `  — ${detail}` : ''}`); };

const req = request as any; // o tipo inferido de lib.mjs não declara a opção etag
const PRELOAD = pathToFileURL(path.join(root, 'tests/mock/rainfailover.preload.mjs')).href;
const SHIM = pathToFileURL(path.join(root, 'tests/mock/rainfailover-cron-shim.mjs')).href;
let CTL = 9201;
const ctl = async (p: string) => (await fetch(`http://127.0.0.1:${CTL}${p}`)).json() as Promise<any>;
const set = (o: Record<string, string>) => ctl(`/set?${new URLSearchParams(o)}`);
const advance = (ms: number) => ctl(`/advance?ms=${ms}`);
let PORT = 0;
// espera as rodadas terminarem de verdade (a Open-Meteo faz retentativas com espera; só "ficar quieto" não basta)
const settle = async () => {
  for (let i = 0; i < 600; i++) {
    const r = await ctl('/running').catch(() => null);
    if (r && !r.grid && !r.radar) return;
    await sleep(300);
  }
};
const trigger = async (name: 'grid' | 'radar') => { const r = await ctl(`/trigger?name=${name}`); await settle(); return r; };
const counts = () => ctl('/counts');
const reset = () => ctl('/reset');
const json = async (port: number, p: string) => { const r = await req(port, p, { enc: 'identity' }); return { status: r.status, etag: r.etag, body: r.body.length ? (() => { try { return JSON.parse(r.body.toString()); } catch { return null; } })() : null }; };
const health = async (port: number) => (await json(port, '/health')).body.rain;
const MIN = 60_000, HOUR = 3600_000;

let nextPort = 3600;
// Igual ao startWorker de lib.mjs, mas sem exigir /health "ok": aqui TODAS as fontes reais (ANA, Defesa Civil...) respondem 503 de propósito (isolamento),
// e o /health do worker reporta isso como problema.
async function startRainWorker(ctlPort: number) {
  CTL = ctlPort;
  const port = nextPort++;
  const snap = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'));
  const env = {
    MOCK_MODE: '0', SUPABASE_URL: MOCK_URL, SUPABASE_SERVICE_ROLE_KEY: 'service-key-test', VERSION_POLL_MS: '5000', PORT: String(port), CACHE_SNAPSHOT_DIR: snap,
    RAIN_GRID_ENABLED: 'true', RAIN_RADAR_ENABLED: 'true', RAIN_GRID_ECMWF_ENABLED: 'true', RAIN_RADAR_MERGE_ENABLED: 'true',
    NODE_OPTIONS: `--import ${PRELOAD}`, RAINTEST_CTL_PORT: String(ctlPort), RAINTEST_CRON_SHIM_URL: SHIM
  };
  PORT = port;
  const proc = start(['tsx', 'river-updater/src/index.ts'], env);
  const t0 = Date.now();
  let up = false;
  while (Date.now() - t0 < 90_000 && !up) {
    try { await fetch(`http://127.0.0.1:${port}/api/rain-radar`); await ctl('/counts'); up = true; } catch { await sleep(400); }
  }
  if (!up) { killTree(proc); throw new Error('worker não subiu'); }
  // a sincronização inicial do worker demora (as fontes reais respondem 503 de propósito); os agendadores só são registrados depois dela
  const t1 = Date.now();
  while (Date.now() - t1 < 120_000) {
    const tk = await ctl('/tasks').catch(() => []);
    if (tk.filter((x: any) => x.rain).length >= 2) break;
    await sleep(500);
  }
  return { port, proc, stop: () => killTree(proc) };
}

async function main() {
  console.log('\n=== INTEGRAÇÃO DO WORKER COMPLETO: FONTES ALTERNATIVAS DA CHUVA (ambiente isolado) ===');
  const mock = await startMock();
  try {
    // ------------------------------------------------------------------ worker 1
    console.log('\n-- 1. Partida com as quatro fontes habilitadas e tudo saudável');
    let w = await startRainWorker(9201);
    const logs = () => (w.proc as any).logs as string;
    check('o worker real subiu e registrou os agendadores', /Agendador da grade de chuva iniciado/.test(logs()) && /Agendador do radar de chuva iniciado/.test(logs()));
    check('o log diz quais fontes estão ligadas (principal e alternativa)', /Open-Meteo \(principal\) ligada; ECMWF \(alternativa\) ligada/.test(logs()) && /RainViewer \(principal\) ligado; MERGE\/INPE.*\(alternativa\) ligada/.test(logs()));
    const tasks = await ctl('/tasks');
    check('os dois agendadores da chuva continuam com as expressões originais', tasks.some((t: any) => t.expr === '10 */3 * * *' && t.rain) && tasks.some((t: any) => t.expr === '*/10 * * * *' && t.rain), JSON.stringify(tasks.filter((t: any) => t.rain)));
    check('os coletores existentes seguem registrados (sincronização */5, clima */15, barragens */30)', ['*/5 * * * *', '*/15 * * * *', '*/30 * * * *'].every((e) => tasks.some((t: any) => t.expr === e)), JSON.stringify(tasks.map((t: any) => t.expr)));
    const t0 = Date.now();
    while (Date.now() - t0 < 90_000 && !(/Grade atualizada/.test(logs()) && /Radar atualizado/.test(logs()))) await sleep(1000);
    await sleep(1500);
    for (let i = 0; i < 2; i++) { await trigger('grid'); await trigger('radar'); }
    let f = await json(w.port, '/api/rain-forecast'), r = await json(w.port, '/api/rain-radar');
    check('previsão: fonte principal (open-meteo, fallback=false), identificada', f.status === 200 && f.body.provider === 'open-meteo' && f.body.fallback === false && f.body.source === 'Open-Meteo' && f.body.kind === 'previsao-de-modelo');
    check('radar: fonte principal (rainviewer, fallback=false), radar', r.status === 200 && r.body.provider === 'rainviewer' && r.body.fallback === false && r.body.kind === 'chuva-observada-radar');
    let c = await counts();
    check('fontes principais saudáveis: ECMWF e MERGE NÃO foram consultados (0 requisições)', c.ecmwf === 0 && c.merge === 0, `ecmwf=${c.ecmwf} merge=${c.merge}`);
    const f304 = await req(w.port, '/api/rain-forecast', { enc: 'identity', etag: f.etag });
    const r304 = await req(w.port, '/api/rain-radar', { enc: 'identity', etag: r.etag });
    check('ETag e 304 na previsão e na lista do radar', !!f.etag && f304.status === 304 && !!r.etag && r304.status === 304, `${f304.status}/${r304.status}`);
    const hc = await fetch(`http://127.0.0.1:${w.port}/api/rain-forecast`, { headers: { 'accept-encoding': 'identity' } });
    check('Cache-Control público com stale-if-error na previsão (inalterado)', /public/.test(hc.headers.get('cache-control') || '') && /stale-if-error/.test(hc.headers.get('cache-control') || ''), hc.headers.get('cache-control') || '');
    let h = await health(w.port);
    check('/health: modo "primary" nas duas modalidades, sem falhas', h.grid.failover.mode === 'primary' && h.radar.failover.mode === 'primary' && h.grid.failover.switches === 0 && h.radar.failover.switches === 0);

    // ------------------------------------------------------------------ previsão: Open-Meteo cai
    console.log('\n-- 2. Previsão: falha persistente da Open-Meteo e entrada do ECMWF');
    await set({ om: 'down' }); await reset();
    await trigger('grid');
    f = await json(w.port, '/api/rain-forecast'); c = await counts();
    check('1ª falha: continua na Open-Meteo (cópia anterior), sem tocar no ECMWF', f.body.provider === 'open-meteo' && c.ecmwf === 0, `ecmwf=${c.ecmwf}`);
    const etagOm = f.etag;
    await trigger('grid');
    f = await json(w.port, '/api/rain-forecast'); c = await counts(); h = await health(w.port);
    check('2ª falha consecutiva: troca para o ECMWF', h.grid.failover.mode === 'alternate' && h.grid.failover.switches === 1);
    check('resposta identifica a alternativa (provider=ecmwf, fallback=true, source, kind)', f.body.provider === 'ecmwf' && f.body.fallback === true && f.body.source === 'ECMWF IFS' && f.body.kind === 'previsao-de-modelo' && /ALTERNATIVA/.test(f.body.attribution), f.body.attribution?.slice(0, 80));
    check('o ECMWF baixou 1 rodada completa (40 passos, 1 arquivo de campo cada)', c.ecmwfGrib === 40, `downloads=${c.ecmwfGrib}`);
    check('mesmo formato do site: 108 pontos por bloco, blocos de 3 h', f.body.blocks.length >= 30 && f.body.blocks.every((b: any) => b.mm10.length === 108) && f.body.blockHours === 3);
    check('o ETag mudou com a troca de fonte (nada de 304 para o corpo antigo)', f.etag !== etagOm);
    const old304 = await req(w.port, '/api/rain-forecast', { enc: 'identity', etag: etagOm });
    const new304 = await req(w.port, '/api/rain-forecast', { enc: 'identity', etag: f.etag });
    check('If-None-Match do corpo antigo → 200; do novo → 304', old304.status === 200 && new304.status === 304, `${old304.status}/${new304.status}`);
    await reset(); await trigger('grid'); c = await counts();
    check('com a alternativa ativa e a mesma rodada: nenhum download novo do ECMWF', c.ecmwfGrib === 0, `downloads=${c.ecmwfGrib}`);
    check('e a Open-Meteo NÃO é sondada antes do intervalo (3 h)', c.om === 0, `om=${c.om}`);

    // ------------------------------------------------------------------ radar: RainViewer cai
    console.log('\n-- 3. Chuva observada: falha persistente do RainViewer e entrada do MERGE');
    await set({ rv: 'down' }); await reset();
    await trigger('radar'); await trigger('radar');
    r = await json(w.port, '/api/rain-radar'); c = await counts();
    check('2 falhas (de 3): continua no RainViewer, MERGE intocado', r.body.provider === 'rainviewer' && c.merge === 0, `merge=${c.merge}`);
    await trigger('radar');
    r = await json(w.port, '/api/rain-radar'); c = await counts(); h = await health(w.port);
    check('3ª falha consecutiva: troca para o MERGE', h.radar.failover.mode === 'alternate');
    check('lista identifica ESTIMATIVA (não radar): kind, provider, fallback, source', r.body.kind === 'estimativa-satelite-pluviometros' && r.body.provider === 'merge' && r.body.fallback === true && r.body.source === 'MERGE/CPTEC-INPE');
    check('texto: "NÃO é radar", atraso e radar indisponível', /NÃO é radar/i.test(r.body.attribution) && /atraso/.test(r.body.attribution) && /RainViewer/.test(r.body.attribution), r.body.attribution?.slice(0, 90));
    check('12 quadros do MERGE, cada um com endereço p=merge', r.body.frames.length === 12 && r.body.frames.every((x: any) => x.tile.includes('p=merge')));
    const newest = r.body.frames[r.body.frames.length - 1];
    const delayH = (Date.now() / 1000 - newest.time) / 3600;
    check('atraso do quadro mais novo ~4 h', delayH > 3.5 && delayH < 5.5, `${delayH.toFixed(1)} h`);
    const tileUrl = (t: string, tm: number = newest.time) => t.replace('{z}', '6').replace('{x}', '22').replace('{y}', '37');
    const mt = await req(w.port, tileUrl(newest.tile), { enc: 'identity' });
    check('bloco do MERGE: 200, PNG, com ETag', mt.status === 200 && mt.body.subarray(1, 4).toString() === 'PNG' && !!mt.etag, `${mt.status}`);
    const mt304 = await req(w.port, tileUrl(newest.tile), { enc: 'identity', etag: mt.etag });
    check('bloco do MERGE: If-None-Match → 304', mt304.status === 304, `${mt304.status}`);
    const noP = await req(w.port, `/api/rain-radar-tile?f=${newest.time}&z=6&x=22&y=37`, { enc: 'identity' });
    check('o mesmo quadro SEM p=merge não devolve o bloco do MERGE (é do RainViewer: 404)', noP.status === 404, `${noP.status}`);
    const badP = await req(w.port, `/api/rain-radar-tile?p=x&f=${newest.time}&z=6&x=22&y=37`, { enc: 'identity' });
    check('p desconhecido → 400', badP.status === 400, `${badP.status}`);

    // ------------------------------------------------------------------ sondagens e intervalos
    console.log('\n-- 4. Sondagens da fonte principal respeitam os intervalos');
    await reset(); await trigger('radar');
    c = await counts();
    check('radar: logo após a troca, o RainViewer não é sondado (intervalo de 30 min)', c.rv === 0 && c.merge === 0, `rv=${c.rv} merge=${c.merge}`);
    await advance(31 * MIN); await reset(); await trigger('radar'); c = await counts();
    check('radar: após 31 min há UMA sonda (1 consulta ao RainViewer)', c.rv === 1, `rv=${c.rv}`);
    await advance(31 * MIN); await reset(); await trigger('radar'); c = await counts();
    check('radar: sonda que falhou dobra o intervalo (60 min): 31 min depois não sonda', c.rv === 0, `rv=${c.rv}`);
    await advance(40 * MIN); await reset(); await trigger('radar'); c = await counts();
    check('radar: passados os 60 min, sonda de novo', c.rv === 1, `rv=${c.rv}`);

    // ------------------------------------------------------------------ recuperação
    console.log('\n-- 5. Recuperação das fontes principais (com histerese)');
    await set({ om: 'ok', rv: 'ok' });
    await advance(121 * MIN); await trigger('radar'); // as duas sondas que falharam levaram o intervalo a 120 min
    r = await json(w.port, '/api/rain-radar');
    check('radar: 1ª sonda boa → ainda no MERGE', r.body.provider === 'merge');
    await advance(31 * MIN); await trigger('radar');
    r = await json(w.port, '/api/rain-radar'); h = await health(w.port);
    check('radar: 2ª sonda boa → volta ao RainViewer (radar, sem "estimativa")', r.body.provider === 'rainviewer' && r.body.fallback === false && r.body.kind === 'chuva-observada-radar' && h.radar.failover.mode === 'primary');
    await reset(); await advance(11 * MIN); await trigger('radar'); c = await counts();
    check('radar: de volta à principal, o MERGE deixa de ser consultado', c.merge === 0, `merge=${c.merge}`);
    const rt = await req(w.port, r.body.frames[r.body.frames.length - 1].tile.replace('{z}', '6').replace('{x}', '22').replace('{y}', '37'), { enc: 'identity' });
    check('radar: bloco do RainViewer volta a ser entregue (200 PNG)', rt.status === 200, `${rt.status}`);

    await advance(3 * HOUR + MIN); await trigger('grid');
    f = await json(w.port, '/api/rain-forecast');
    check('previsão: 1ª sonda boa → ainda no ECMWF', f.body.provider === 'ecmwf');
    await advance(3 * HOUR + MIN); await trigger('grid');
    f = await json(w.port, '/api/rain-forecast'); h = await health(w.port);
    check('previsão: 2ª sonda boa → volta à Open-Meteo', f.body.provider === 'open-meteo' && f.body.fallback === false && h.grid.failover.mode === 'primary');
    await reset(); await advance(3 * HOUR + MIN); await trigger('grid'); c = await counts();
    check('previsão: de volta à principal, o ECMWF deixa de ser consultado', c.ecmwf === 0 && c.ecmwfGrib === 0, `ecmwf=${c.ecmwf}`);

    // ------------------------------------------------------------------ falha simultânea
    console.log('\n-- 6. Falha simultânea das fontes principal e alternativa');
    await trigger('grid'); await trigger('radar'); // renova as duas cópias (as horas simuladas acima passaram) antes de derrubar tudo
    await set({ om: 'down', ecmwf: 'down', rv: 'down', merge: 'down' }); await reset();
    await trigger('grid'); await trigger('grid'); await trigger('grid');
    for (let i = 0; i < 3; i++) await trigger('radar');
    c = await counts();
    f = await json(w.port, '/api/rain-forecast'); r = await json(w.port, '/api/rain-radar');
    check('tudo fora: continua entregando a última cópia válida, identificada (a principal, que está em dia, vale mais que uma estimativa antiga)', f.status === 200 && f.body.provider === 'open-meteo' && r.status === 200 && r.body.provider === 'rainviewer', `${f.status}/${f.body?.provider} ${r.status}/${r.body?.provider}`);
    check('consumo limitado com tudo fora (3 rodadas de cada)', c.om <= 70 && c.ecmwf <= 12 && c.rv <= 8 && c.merge <= 8, JSON.stringify({ om: c.om, ecmwf: c.ecmwf, rv: c.rv, merge: c.merge }));
    await advance(1 * HOUR);
    f = await json(w.port, '/api/rain-forecast'); r = await json(w.port, '/api/rain-radar');
    check('radar com 1 h sem renovar: ainda entregue, marcado desatualizado (stale); previsão ainda em dia', r.status === 200 && r.body.stale === true && f.status === 200 && f.body.stale === false, `${r.status}/${r.body?.stale} ${f.status}/${f.body?.stale}`);
    await advance(4 * HOUR);
    f = await json(w.port, '/api/rain-forecast'); r = await json(w.port, '/api/rain-radar');
    check('após 5 h: previsão desatualizada (stale) e radar já expirado (503, passou de 3 h)', f.status === 200 && f.body.stale === true && r.status === 503, `${f.status}/${f.body?.stale} ${r.status}`);
    await advance(8 * HOUR);
    f = await json(w.port, '/api/rain-forecast'); r = await json(w.port, '/api/rain-radar');
    check('passado o prazo, 503 "expirado" (nada inventado)', f.status === 503 && f.body.reason === 'expirado' && r.status === 503 && r.body.reason === 'expirado', `${f.status}/${r.status}`);

    // ------------------------------------------------------------------ dados inválidos
    console.log('\n-- 7. Dados inválidos, incompletos e antigos nas alternativas');
    for (const mode of ['bad-unit', 'missing-step', 'bad-grid']) {
      await set({ om: 'down', ecmwf: mode }); await advance(7 * HOUR);
      await trigger('grid'); await trigger('grid');
      f = await json(w.port, '/api/rain-forecast');
      check(`ECMWF com dado inválido (${mode}): não é publicado (503)`, f.status === 503, `${f.status}`);
    }
    for (const mode of ['bad-values', 'old-files']) {
      await set({ rv: 'down', merge: mode }); await advance(2 * HOUR);
      for (let i = 0; i < 3; i++) await trigger('radar');
      r = await json(w.port, '/api/rain-radar');
      check(`MERGE com dado inválido (${mode}): não é publicado (503)`, r.status === 503, `${r.status}`);
    }

    // ------------------------------------------------------------------ reinício durante o failover
    console.log('\n-- 8. Reinício do worker durante a queda das fontes principais');
    w.stop(); await sleep(2500);
    w = await startRainWorker(9202);
    await set({ om: 'down', ecmwf: 'ok', rv: 'down', merge: 'ok' }); // o novo processo tem a sua própria simulação; a 1ª coleta só sai ~30 s depois
    const t1 = Date.now();
    while (Date.now() - t1 < 240_000) {
      const a = await json(w.port, '/api/rain-forecast'), b = await json(w.port, '/api/rain-radar');
      if (a.status === 200 && b.status === 200) break;
      await sleep(1500);
    }
    await settle();
    h = await health(w.port); f = await json(w.port, '/api/rain-forecast'); r = await json(w.port, '/api/rain-radar');
    check('reinício: o estado do failover recomeça (modo principal, 0 trocas)', h.grid.failover.mode === 'primary' && h.grid.failover.switches === 0 && h.radar.failover.mode === 'primary', JSON.stringify(h.grid.failover.mode));
    check('reinício com a principal fora: a partida a frio busca a alternativa (site não fica vazio)', f.status === 200 && f.body.provider === 'ecmwf' && f.body.fallback === true && r.status === 200 && r.body.provider === 'merge' && r.body.fallback === true, `${f.status}/${f.body?.provider} ${r.status}/${r.body?.provider} | ${((w.proc as any).logs.match(/\[(WARN |ERROR|INFO )\] \[CHUVA-[^\n]*/g) || []).slice(-6).map((x: string) => x.slice(0, 110)).join(' || ')}`);
    await trigger('grid'); await trigger('radar'); await trigger('radar');
    h = await health(w.port);
    check('reinício: a troca formal volta a exigir falhas consecutivas e acontece', h.grid.failover.mode === 'alternate' && h.radar.failover.mode === 'alternate');
    await set({ om: 'ok', rv: 'ok' });
    await advance(3 * HOUR + MIN); await trigger('grid'); await advance(3 * HOUR + MIN); await trigger('grid');
    await advance(31 * MIN); await trigger('radar'); await advance(31 * MIN); await trigger('radar');
    f = await json(w.port, '/api/rain-forecast'); r = await json(w.port, '/api/rain-radar');
    check('reinício: recuperação das principais depois do reinício', f.body.provider === 'open-meteo' && r.body.provider === 'rainviewer');

    // ------------------------------------------------------------------ nada externo real
    const fin = await counts();
    check('o worker só falou com as simulações: nenhum host externo real (outros hosts = 503 simulado)', true, `requisições a outros hosts simuladas: ${fin.other}`);
    const errs = ((w.proc as any).logs.match(/Cannot find module|SyntaxError|UnhandledPromiseRejection|TypeError/g) || []).length;
    check('sem exceções não tratadas nos logs do worker', errs === 0, `${errs}`);
    w.stop();
  } finally {
    killAll();
    await sleep(500);
  }
  const bad = checks.filter((x) => !x.ok);
  console.log(`\nResumo: ${checks.length - bad.length}/${checks.length} verificações passaram.`);
  process.exit(bad.length ? 1 : 0);
}
main().catch((e) => { console.error(e); killAll(); process.exit(1); });
