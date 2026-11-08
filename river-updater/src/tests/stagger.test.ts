import fs from 'node:fs';
import cron from 'node-cron';
import { AlertService } from '../services/alert.service.js';
import { MonitorService, gateIdFromOrigin } from '../services/monitor.service.js';
import { HealthService } from '../services/health.service.js';
import { anaGate } from '../services/source-gates.js';
import { SourceError } from '../services/source-gate.js';
import { WeatherModelsCollector } from '../collectors/weather-models.collector.js';
import { OPEN_METEO_SHARED as OM } from '../collectors/weather.collector.js';
import { CronService, BOOT_DELAYS_MS } from '../scheduler/cron.service.js';
import { SupabaseService } from '../services/supabase.service.js';

/**
 * Testes das correções de coleta e alertas: (1) modelos respeitam a pausa e o bloqueio diário compartilhados do Open-Meteo,
 * (2) alertas de estações (persistência de 20 min, sem alerta secundário com a fonte em incidente, recuperação mantida),
 * (3) coletas da partida escalonadas, (4) vazão defasada do ciclo de nível com a MESMA frequência. Nada chama a internet.
 * Rodar: npm run test:stagger (em river-updater)
 */
let passed = 0, failed = 0;
function check(cond: boolean, name: string, extra = '') {
  if (cond) { console.log(`  [PASS] ${name}`); passed++; } else { console.error(`  [FAIL] ${name} ${extra}`); failed++; }
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------- fetch simulado: Open-Meteo e Resend ----------
const emails: { subject: string; text: string }[] = [];
let omCalls = 0;
let omMode: 'transient429' | 'daily429' = 'transient429';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (u: any, init: any) => {
  const url = String(u);
  if (url.includes('api.resend.com')) {
    const b = JSON.parse(init.body); emails.push({ subject: b.subject, text: b.text });
    return { ok: true, status: 200 } as any;
  }
  if (url.includes('open-meteo.com')) {
    omCalls++;
    if (omMode === 'daily429') {
      return { ok: false, status: 429, headers: { get: () => null }, text: async () => '{"error":true,"reason":"Daily API request limit exceeded. Please try again tomorrow."}' } as any;
    }
    return { ok: false, status: 429, headers: { get: (h: string) => (h.toLowerCase() === 'retry-after' ? '1' : null) }, text: async () => '{"error":true,"reason":"Too many concurrent requests"}' } as any;
  }
  throw new Error('requisição inesperada: ' + url);
}) as any;

// O teste nunca grava nem lê banco: as gravações do coletor de modelos são trocadas por funções vazias
(SupabaseService as any).deleteOldWeatherModelForecasts = async () => true;
(SupabaseService as any).batchUpsertWeatherModelForecasts = async () => true;

// só os e-mails sobre estações (o vigia também checa o ciclo do worker, o que não é o assunto aqui)
const sm = () => emails.filter((e) => /[Ee]staç/.test(e.subject));

const cities = (n: number): any[] => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `Cidade ${i}`, latitude: -29 - i / 100, longitude: -52 - i / 100 }));

async function main() {
  console.log('\n=== TESTES: LIMITADOR OPEN-METEO, ALERTAS, PARTIDA E AGENDAMENTO ===\n');

  console.log('1. Modelos respeitam a pausa após 429 e o bloqueio diário COMPARTILHADOS');
  OM.cooldown.until = 0;
  omMode = 'transient429'; omCalls = 0;
  let t0 = Date.now();
  await WeatherModelsCollector.executeCollection(cities(10)); // 1 lote
  const elapsed = Date.now() - t0;
  check(omCalls === 3, '429 comum: 3 tentativas no lote (não insiste além do limite)', `${omCalls}`);
  check(elapsed >= 1800, 'respeita o Retry-After (1 s) entre as tentativas', `${elapsed} ms`);
  check(OM.cooldown.until > Date.now() - 1500, 'a pausa fica registrada no controle COMPARTILHADO (clima e grade esperam a mesma pausa)');
  // outro consumidor (clima/grade) que chamar agora espera a pausa restante
  OM.cooldown.until = Date.now() + 700;
  t0 = Date.now(); await OM.waitForCooldown();
  check(Date.now() - t0 >= 600, 'quem chama durante a pausa compartilhada espera');
  OM.cooldown.until = 0;

  omMode = 'daily429'; omCalls = 0;
  await WeatherModelsCollector.executeCollection(cities(25)); // 3 lotes
  check(omCalls === 1, 'limite diário: UMA chamada; os outros 2 lotes não saem', `${omCalls}`);
  check(OM.isDailyLimitBlocked(), 'o limite diário marca o bloqueio compartilhado (clima e grade também deixam de chamar até 00:00 UTC)');
  omCalls = 0;
  await WeatherModelsCollector.executeCollection(cities(25));
  check(omCalls === 0, 'com o bloqueio ativo, o ciclo seguinte não faz nenhuma chamada');

  console.log('\n2. Alertas de estações');
  process.env.ALERT_EMAIL_TO = 'a@example.test'; process.env.ALERT_EMAIL_FROM = 'alertas@example.test'; process.env.ALERT_EMAIL_API_KEY = 'chave-de-teste';
  const MIN = 60_000;
  const T0 = Date.now();
  const mk = (total: number, staleN: number, staleSource: string) => {
    const nowMs = Date.now();
    const ps: any[] = [];
    for (let i = 0; i < total; i++) {
      const stale = i < staleN;
      ps.push({ slug: `est${i}`, ts: new Date(nowMs - (stale ? 90 : 5) * MIN).toISOString(), source_origin: stale ? staleSource : 'nivelguaiba.com.br' });
    }
    HealthService.setStationFreshness(ps);
  };
  check(gateIdFromOrigin('telemetria.ana.gov.br') === 'ana' && gateIdFromOrigin('nivelguaiba.com.br') === 'nivelguaiba' && gateIdFromOrigin('niveldosrios.guerreirosdohumaita.com.br') === 'niveldosrios' && gateIdFromOrigin('?') === null, 'a origem da leitura é associada à fonte certa');

  // 2a. persistência de 20 min
  AlertService._reset(); emails.length = 0; anaGate.resetForTests();
  mk(20, 12, 'nivelguaiba.com.br');
  MonitorService.check(T0); await sleep(30);
  check(sm().length === 0, 'estações atrasadas há instantes: nenhum e-mail (começa a contar)');
  MonitorService.check(T0 + 10 * MIN); await sleep(30);
  check(sm().length === 0, 'após 10 min ainda sem e-mail (a janela é de 20 min)');
  MonitorService.check(T0 + 21 * MIN); await sleep(30);
  check(sm().length === 1 && /FALHA/.test(sm()[0].subject) && /Estações sem leitura nova/.test(sm()[0].subject), 'persistindo por 20 min → 1 alerta, com título fixo (sem números variáveis)', JSON.stringify(sm().map((e) => e.subject)));
  MonitorService.check(T0 + 30 * MIN); MonitorService.check(T0 + 60 * MIN); await sleep(30);
  check(sm().length === 1, 'continuando atrasadas: não repete (deduplicação mantida)');
  mk(20, 0, 'nivelguaiba.com.br');
  MonitorService.check(T0 + 70 * MIN); await sleep(30);
  check(sm().length === 2 && /RECUPERADO/.test(sm()[1].subject), 'voltando ao normal → e-mail de RECUPERAÇÃO mantido');

  // 2b. oscilação curta não vira alerta
  AlertService._reset(); emails.length = 0;
  mk(20, 12, 'nivelguaiba.com.br'); MonitorService.check(T0);
  mk(20, 0, 'nivelguaiba.com.br'); MonitorService.check(T0 + 5 * MIN);
  mk(20, 12, 'nivelguaiba.com.br'); MonitorService.check(T0 + 10 * MIN);
  MonitorService.check(T0 + 25 * MIN); await sleep(30);
  check(sm().length === 0, 'cai, volta e cai de novo: a contagem recomeça (15 min < 20 min) e nada é enviado', `${sm().length}`);
  MonitorService.check(T0 + 31 * MIN); await sleep(30);
  check(sm().length === 1, 'mas se a nova queda persistir 20 min, avisa');

  // 2c. sem alerta secundário com a fonte em incidente
  AlertService._reset(); emails.length = 0;
  AlertService.down('fonte:ana', 'Fonte ana indisponível', 'timeout', T0);
  await sleep(30); emails.length = 0;
  mk(20, 12, 'telemetria.ana.gov.br');
  MonitorService.check(T0 + 1 * MIN); MonitorService.check(T0 + 25 * MIN); MonitorService.check(T0 + 40 * MIN); await sleep(30);
  check(sm().length === 0, 'ANA com incidente aberto: as estações da ANA atrasadas NÃO geram segundo alerta', JSON.stringify(sm().map((e) => e.subject)));
  mk(20, 12, 'nivelguaiba.com.br');
  MonitorService.check(T0 + 41 * MIN); MonitorService.check(T0 + 62 * MIN); await sleep(30);
  check(sm().length === 1 && /Estações sem leitura nova/.test(sm()[0].subject), 'atraso de OUTRA fonte (sem incidente) continua sendo avisado: falha nova não é escondida');

  // 2d. disjuntor aberto (antes mesmo do alerta da fonte) também conta como incidente
  AlertService._reset(); emails.length = 0; anaGate.resetForTests();
  for (let i = 0; i < 3; i++) { try { await anaGate.run(async () => { throw new SourceError('timeout', 'simulado'); }); } catch { /* esperado */ } }
  check(anaGate.snapshot().state === 'open', 'disjuntor da ANA aberto no teste');
  mk(20, 12, 'telemetria.ana.gov.br');
  MonitorService.check(T0); MonitorService.check(T0 + 25 * MIN); await sleep(30);
  check(sm().length === 0, 'disjuntor da ANA aberto: estações da ANA atrasadas não geram alerta próprio');
  anaGate.resetForTests();

  // 2e. os alertas da fonte continuam com as regras de antes (10 min) e a recuperação
  AlertService._reset(); emails.length = 0;
  AlertService.down('fonte:ana', 'Fonte ana indisponível', 'd', T0, { afterMs: 10 * MIN });
  AlertService.down('fonte:ana', 'Fonte ana indisponível', 'd', T0 + 5 * MIN, { afterMs: 10 * MIN }); await sleep(30);
  check(emails.length === 0, 'alerta de fonte: nada antes de 10 min (comportamento anterior preservado)');
  AlertService.down('fonte:ana', 'Fonte ana indisponível', 'd', T0 + 11 * MIN, { afterMs: 10 * MIN }); await sleep(30);
  AlertService.up('fonte:ana', 'Fonte ana voltou', '', T0 + 20 * MIN); await sleep(30);
  check(emails.length === 2 && /FALHA/.test(emails[0].subject) && /RECUPERADO/.test(emails[1].subject), 'falha da fonte e recuperação continuam funcionando');

  console.log('\n3. Coletas da partida escalonadas');
  const order: { n: string; at: number }[] = [];
  const bootT0 = Date.now();
  const orig = { w: CronService.runWeatherOnce, d: CronService.runDamOnce, m: CronService.runModelsOnce, f: CronService.runFlowOnce };
  (CronService as any).runWeatherOnce = async () => { order.push({ n: 'clima', at: Date.now() - bootT0 }); throw new Error('falha simulada no clima'); };
  (CronService as any).runDamOnce = async () => { order.push({ n: 'barragens', at: Date.now() - bootT0 }); };
  (CronService as any).runModelsOnce = async () => { order.push({ n: 'modelos', at: Date.now() - bootT0 }); };
  (CronService as any).runFlowOnce = async () => { order.push({ n: 'vazão', at: Date.now() - bootT0 }); };
  CronService.scheduleBootCollections({ weather: 40, dam: 120, models: 200, flow: 280 });
  await sleep(100);
  check(order.length === 1 && order[0].n === 'clima', 'na partida nada sai junto: só o clima na primeira janela', JSON.stringify(order));
  await sleep(300);
  check(order.map((o) => o.n).join(',') === 'clima,barragens,modelos,vazão', 'ordem: clima → barragens → modelos → vazão', order.map((o) => o.n).join(','));
  check(order.every((o, i) => i === 0 || o.at - order[i - 1].at >= 50), 'cada coleta sai em instante diferente (intervalos ≥ 50 ms no teste)', JSON.stringify(order));
  check(order.length === 4, 'a falha do clima não impediu as coletas seguintes');
  order.length = 0;
  CronService.scheduleBootCollections({ weather: 60, dam: 60, models: 60, flow: 60 });
  CronService.stopBootTimers(); await sleep(150);
  check(order.length === 0, 'desligamento durante a partida cancela as coletas pendentes');
  Object.assign(CronService, { runWeatherOnce: orig.w, runDamOnce: orig.d, runModelsOnce: orig.m, runFlowOnce: orig.f });
  const d = BOOT_DELAYS_MS;
  check(d.dam < d.weather && d.weather < d.models && d.models < d.flow, 'atrasos reais da partida em ordem crescente (barragens, clima, modelos, vazão)', JSON.stringify(d));
  check(d.weather - 30_000 >= 20_000, 'o clima sai depois da grade de chuva (que mantém o atraso original de 30 s), com folga');
  check(d.models - d.weather >= 40_000, 'os modelos saem depois de o clima (~35 s) terminar');
  const cronSrc = fs.readFileSync(new URL('../scheduler/cron.service.ts', import.meta.url), 'utf-8');
  check((cronSrc.match(/\}, 30_000\)\);/g) || []).length === 2, 'grade e radar de chuva: primeira coleta continua em 30 s (inalterado)');

  console.log('\n4. Vazão defasada do ciclo de nível, com a mesma frequência');
  const exprs: string[] = [];
  const realSchedule = (cron as any).schedule;
  (cron as any).schedule = (expr: string) => { exprs.push(expr); return { stop() {}, start() {} } as any; };
  CronService.startFlowScheduler(); CronService.startWeatherScheduler(); CronService.startDamScheduler();
  (cron as any).schedule = realSchedule;
  const flowExpr = exprs[0];
  const [minField] = flowExpr.split(' ');
  const m = /^(\d+)-(\d+)\/(\d+)$/.exec(minField)!;
  const minutes: number[] = []; for (let x = +m[1]; x <= +m[2]; x += +m[3]) minutes.push(x);
  check(cron.validate(flowExpr), 'expressão da vazão é válida', flowExpr);
  check(minutes.length === 4 && minutes.every((x, i) => i === 0 || x - minutes[i - 1] === 15), 'continua a cada 15 minutos: 4 execuções por hora (96 por dia, como antes)', JSON.stringify(minutes));
  check(minutes.every((x) => x % 5 !== 0), 'nenhum minuto da vazão coincide com o ciclo de nível (*/5)', JSON.stringify(minutes));
  check(exprs[1] === '*/15 * * * *' && exprs[2] === '*/30 * * * *', 'clima (*/15) e barragens (*/30) intactos', JSON.stringify(exprs));
  check(CronService.getCronExpression() === (process.env.CRON_INTERVAL || '*/5 * * * *'), 'ciclo de nível mantém a expressão original (*/5)');

  console.log(`\n=== RESULTADO: ${passed} passaram | ${failed} falharam ===\n`);
  globalThis.fetch = realFetch;
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
