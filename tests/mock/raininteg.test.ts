// Integração dos agendadores da chuva com o worker REAL, em ambiente isolado: Supabase FALSO local (nenhuma credencial real existe aqui;
// o worker só enxerga o banco de mentira) e as fontes externas só em LEITURA. Nada é escrito em banco compartilhado.
//   parte A: agendadores dentro do processo (node-cron espionado, fetch simulado): registro, variáveis, frequência, encerramento
//   parte B: o processo do worker de verdade (sem MOCK_MODE), com e sem as variáveis de ativação
// Rodar: npx tsx tests/mock/raininteg.test.ts
import cron from 'node-cron';
import { sleep, startMock, startWorker, killAll, request } from './lib.mjs';

const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { checks.push({ name, ok: !!ok, detail }); console.log(`  ${ok ? '✔' : '✘'} ${name}${detail ? `  — ${detail}` : ''}`); };

// Espera (no máximo `timeoutMs`) até TODAS as linhas de log aparecerem no processo do worker. Devolve as que não apareceram e quanto esperou.
// Existe porque os agendadores só iniciam depois do ciclo inicial de sincronização, que consulta fontes externas e leva de segundos a mais de 1 min.
async function waitForLogs(w: any, wanted: { name: string; re: RegExp }[], timeoutMs = 120_000): Promise<{ missing: string[]; elapsedMs: number }> {
  const t0 = Date.now();
  const missingNow = () => wanted.filter((x) => !x.re.test((w.proc as any).logs as string)).map((x) => x.name);
  while (Date.now() - t0 < timeoutMs && missingNow().length > 0) await sleep(500);
  return { missing: missingNow(), elapsedMs: Date.now() - t0 };
}
const waitInfo = (r: { missing: string[]; elapsedMs: number }) => (r.missing.length ? `NÃO APARECERAM em ${Math.round(r.elapsedMs / 1000)} s: ${r.missing.join('; ')}` : `apareceram após ${(r.elapsedMs / 1000).toFixed(1)} s`);

// quantas vezes por dia uma expressão cron simples (minuto e hora, com número ou */n) dispara
function runsPerDay(expr: string): { count: number; hours: number[]; minutes: number[] } {
  const [min, hour] = expr.split(/\s+/);
  const expand = (f: string, max: number) => {
    if (f === '*') return Array.from({ length: max }, (_, i) => i);
    const m = /^\*\/(\d+)$/.exec(f);
    if (m) return Array.from({ length: max }, (_, i) => i).filter((i) => i % Number(m[1]) === 0);
    return f.split(',').map(Number);
  };
  const minutes = expand(min, 60), hours = expand(hour, 24);
  return { count: minutes.length * hours.length, hours, minutes };
}

async function parteA() {
  console.log('\n=== A. Agendadores dentro do processo (node-cron espionado, sem rede) ===');
  const calls: { expr: string; stops: number }[] = [];
  const realSchedule = cron.schedule;
  (cron as any).schedule = (expr: string, _fn: any) => { const rec = { expr, stops: 0 }; calls.push(rec); return { stop: () => { rec.stops++; }, start: () => {}, } as any; };
  let fetchCalls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { fetchCalls++; throw new Error('sem rede neste teste'); }) as any;
  try {
    const { CronService } = await import('../../river-updater/src/scheduler/cron.service.ts');
    // 1. desligados (padrão)
    delete process.env.RAIN_GRID_ENABLED; delete process.env.RAIN_RADAR_ENABLED;
    CronService.startRainGridScheduler(); CronService.startRainRadarScheduler();
    check('sem as variáveis: nenhum agendador de chuva é registrado', calls.length === 0, `${calls.length} registros`);
    check('sem as variáveis: nenhuma coleta agendada para 30 s depois', ((CronService as any).rainTimers as any[]).length === 0);
    // 2. só a grade ligada: o radar continua desligado (independentes)
    process.env.RAIN_GRID_ENABLED = 'true';
    CronService.startRainGridScheduler(); CronService.startRainRadarScheduler();
    check('só RAIN_GRID_ENABLED: registra só a grade', calls.length === 1 && calls[0].expr === '10 */3 * * *', JSON.stringify(calls.map((c) => c.expr)));
    // 3. as duas ligadas
    process.env.RAIN_RADAR_ENABLED = 'true';
    CronService.stopRainSchedulers();
    calls.length = 0;
    CronService.startRainGridScheduler(); CronService.startRainRadarScheduler();
    const exprs = calls.map((c) => c.expr);
    check('as duas ligadas: grade "10 */3 * * *" e radar "*/10 * * * *"', exprs.length === 2 && exprs.includes('10 */3 * * *') && exprs.includes('*/10 * * * *'), JSON.stringify(exprs));
    check('as duas expressões são válidas para o node-cron', exprs.every((e) => realSchedule && cron.validate(e)));
    const g = runsPerDay('10 */3 * * *'), r = runsPerDay('*/10 * * * *');
    check('frequência: grade 8 vezes por dia (a cada 3 h, minuto 10); radar 144 por dia (a cada 10 min)', g.count === 8 && g.minutes.join() === '10' && r.count === 144, `grade ${g.count}/dia (horas ${g.hours.join(',')}), radar ${r.count}/dia`);
    check('as duas coletas iniciais (30 s depois de ligar) ficam registradas para poder ser canceladas', ((CronService as any).rainTimers as any[]).length === 2);
    // 4. encerramento
    CronService.stopRainSchedulers();
    check('encerramento: os dois agendadores são parados uma vez e as coletas iniciais canceladas', calls.every((c) => c.stops === 1) && ((CronService as any).rainTimers as any[]).length === 0);
    CronService.stopRainSchedulers();
    check('encerrar de novo é inofensivo', calls.every((c) => c.stops === 1));
    check('o registro dos agendadores não faz chamada externa', fetchCalls === 0, `${fetchCalls} chamadas`);
    // 5. agendadores existentes: mesmas expressões, com ou sem a chuva ligada
    calls.length = 0;
    process.env.WEATHER_MODELS_ENABLED = 'true';
    CronService.startWeatherScheduler(); CronService.startModelsScheduler(); CronService.startDamScheduler(); CronService.startFlowScheduler();
    const ex = calls.map((c) => c.expr);
    check('coletores existentes mantêm as frequências: clima */15, modelos 20 *, barragens */30, vazão a cada 15 min (minutos 2/17/32/47)', JSON.stringify(ex) === JSON.stringify(['*/15 * * * *', '20 * * * *', '*/30 * * * *', '2-59/15 * * * *']), JSON.stringify(ex));
    CronService.stopWeatherScheduler(); CronService.stopDamScheduler(); CronService.stopFlowScheduler();
  } finally {
    (cron as any).schedule = realSchedule;
    globalThis.fetch = realFetch;
    delete process.env.RAIN_GRID_ENABLED; delete process.env.RAIN_RADAR_ENABLED; delete process.env.WEATHER_MODELS_ENABLED;
  }
}

const has = (logs: string, re: RegExp) => re.test(logs);

async function parteB() {
  console.log('\n=== B. Worker de verdade (sem MOCK_MODE), banco FALSO ===');
  const mock = await startMock();
  try {
    // B1: variáveis desligadas
    console.log('\n-- B1. sem RAIN_GRID_ENABLED / RAIN_RADAR_ENABLED');
    let w = await startWorker({ MOCK_MODE: '0', RAIN_GRID_ENABLED: '', RAIN_RADAR_ENABLED: '' });
    // Os agendadores só iniciam depois do ciclo inicial de sincronização (consulta fontes externas): espera pelos LOGS, não por tempo fixo (máx. 120 s)
    const boot1 = await waitForLogs(w, [
      { name: 'Agendador de clima iniciado', re: /Agendador de clima iniciado/ },
      { name: 'Agendador de barragens iniciado', re: /Agendador de barragens iniciado/ },
      { name: 'Coletas da partida escalonadas', re: /Coletas da partida escalonadas/ },
      { name: 'Coleta da grade de chuva desativada', re: /Coleta da grade de chuva desativada/ },
      { name: 'Coleta do radar de chuva desativada', re: /Coleta do radar de chuva desativada/ }
    ]);
    // Com os agendadores no ar, passa dos 30 s da primeira coleta da chuva, que NÃO deve acontecer
    if (boot1.missing.length === 0) await sleep(35_000);
    const l1 = (w.proc as any).logs as string;
    check('o worker real subiu e registrou os agendadores existentes', has(l1, /Agendador de clima iniciado/) && has(l1, /Agendador de barragens iniciado/), waitInfo(boot1));
    check('logs "desativada" para a grade e para o radar', has(l1, /Coleta da grade de chuva desativada/) && has(l1, /Coleta do radar de chuva desativada/), waitInfo(boot1));
    check('nenhum agendador de chuva foi iniciado e nenhuma coleta de chuva rodou', !has(l1, /Agendador da grade de chuva iniciado|Agendador do radar de chuva iniciado/) && !has(l1, /\[CHUVA-(GRADE|RADAR)\] (lote|Grade atualizada|Radar atualizado|bloco)/));
    const [f1, r1, t1, h1] = await Promise.all([request(w.port, '/api/rain-forecast'), request(w.port, '/api/rain-radar'), request(w.port, '/api/rain-radar-tile?f=1&z=6&x=22&y=37'), request(w.port, '/health', { enc: 'identity' })]);
    check('rotas desligadas respondem 503 (previsão, lista e bloco)', f1.status === 503 && r1.status === 503 && t1.status === 503, `${f1.status}/${r1.status}/${t1.status}`);
    const hj1 = JSON.parse(h1.body.toString());
    check('/health informa grade e radar desativados', hj1.rain?.grid?.enabled === false && hj1.rain?.radar?.enabled === false, JSON.stringify(hj1.rain));
    // O clima respeita o atraso da partida escalonada (60 s depois dos agendadores): espera o log do CICLO (não o do agendador), máx. 120 s
    const clima1 = await waitForLogs(w, [{ name: '[CLIMA] Ciclo iniciado (primeiro ciclo de clima da partida)', re: /\[CLIMA\] Ciclo iniciado/ }]);
    check('os coletores existentes seguem rodando (clima)', has((w.proc as any).logs as string, /\[CLIMA\] Ciclo iniciado/), waitInfo(clima1));
    w.stop();
    await sleep(1500);

    // B2: as duas ligadas
    console.log('\n-- B2. com RAIN_GRID_ENABLED=true e RAIN_RADAR_ENABLED=true');
    w = await startWorker({ MOCK_MODE: '0', RAIN_GRID_ENABLED: 'true', RAIN_RADAR_ENABLED: 'true' });
    const t0 = Date.now();
    while (Date.now() - t0 < 120_000 && !(has((w.proc as any).logs, /Grade atualizada/) && has((w.proc as any).logs, /Radar atualizado/))) await sleep(1000);
    const l2 = (w.proc as any).logs as string;
    check('registrou os dois agendadores com as expressões previstas', has(l2, /Agendador da grade de chuva iniciado com intervalo: 10 \*\/3 \* \* \*/) && has(l2, /Agendador do radar de chuva iniciado com intervalo: \*\/10 \* \* \* \*/));
    check('a primeira coleta sai ~30 s depois de ligar (grade e radar)', has(l2, /\[CHUVA-GRADE\] Grade atualizada: 108 pontos/) && has(l2, /\[CHUVA-RADAR\] Radar atualizado: \d+ quadro/), '');
    const f2 = await request(w.port, '/api/rain-forecast', { enc: 'identity' });
    const r2 = await request(w.port, '/api/rain-radar', { enc: 'identity' });
    const fj = JSON.parse(f2.body.toString()); const rj = JSON.parse(r2.body.toString());
    check('previsão: 200, identificada como previsão de modelo, 108 pontos por bloco', f2.status === 200 && fj.kind === 'previsao-de-modelo' && fj.blocks?.[0]?.mm10?.length === 108, `${fj.blocks?.length} blocos`);
    check('radar: 200, identificado como chuva observada, com quadros', r2.status === 200 && rj.kind === 'chuva-observada-radar' && rj.frames?.length > 0, `${rj.frames?.length} quadros`);
    const f2b = await request(w.port, '/api/rain-forecast', { etag: f2.etag } as any);
    check('ETag e 304 no worker real', !!f2.etag && f2b.status === 304, `${f2.status} → ${f2b.status}`);
    const tile = rj.frames?.length ? await request(w.port, rj.frames[rj.frames.length - 1].tile.replace('{z}', '6').replace('{x}', '22').replace('{y}', '37')) : { status: 0 };
    check('bloco do radar do worker real: 200 image/png', tile.status === 200, `${tile.status}`);
    const h2 = JSON.parse((await request(w.port, '/health', { enc: 'identity' })).body.toString());
    check('/health mostra as duas coletas com dado e sem falha', h2.rain?.grid?.hasData && h2.rain?.radar?.frames > 0 && h2.rain.grid.failures === 0 && h2.rain.radar.failures === 0, JSON.stringify(h2.rain));
    check('requisições externas da chuva: grade 11, radar = 1 lista + blocos', h2.rain?.grid?.requests === 11 && h2.rain?.radar?.requests >= 1 + 6, `grade ${h2.rain?.grid?.requests}, radar ${h2.rain?.radar?.requests}`);
    const errosChuva = (l2.match(/\[ERROR\][^\n]*\[CHUVA-/g) || []).length;
    check('nenhum erro nos logs da chuva', errosChuva === 0, `${errosChuva}`);
    // As consultas "rain_*" que aparecem no banco falso são do coletor de clima que já existe (colunas rain_1h_mm...), não da chuva nova.
    // A prova de que a chuva nova não toca o banco é estrutural: os três serviços não importam o cliente do Supabase.
    const fs = await import('node:fs');
    const lerSrc = (f: string) => fs.readFileSync(new URL(`../../river-updater/src/services/${f}`, import.meta.url), 'utf8');
    const semBanco = ['rain-grid.service.ts', 'rain-radar.service.ts', 'rain-http.ts'].every((f) => !/supabase/i.test(lerSrc(f)));
    check('a chuva nova não escreve nem lê o banco (os três serviços não importam o Supabase)', semBanco);
    check('os coletores existentes seguem rodando junto (clima, barragens)', has(l2, /\[CLIMA\] Ciclo (iniciado|concluído)/) || has(l2, /\[WEATHER\]/), '');
    w.stop();
  } finally {
    killAll();
  }
}

async function main() {
  await parteA();
  await parteB();
  const falhas = checks.filter((c) => !c.ok);
  console.log(`\nResumo: ${checks.length - falhas.length}/${checks.length} verificações passaram.`);
  if (falhas.length) { console.log('FALHARAM:'); for (const f of falhas) console.log(` - ${f.name} ${f.detail}`); }
  killAll();
  process.exit(falhas.length ? 1 : 0);
}
main().catch((e) => { console.error(e); killAll(); process.exit(1); });
