import { AlertService } from '../services/alert.service.js';
import { MonitorService } from '../services/monitor.service.js';
import { logGateEvent } from '../services/source-gates.js';

/** Testes dos alertas por e-mail (deduplicação, recuperação, teto por hora, sem configuração). Nada chama a internet. Rodar: npm run test:alerts */
let passed = 0, failed = 0;
function check(cond: boolean, name: string, extra = '') {
  if (cond) { console.log(`  [PASS] ${name}`); passed++; } else { console.error(`  [FAIL] ${name} ${extra}`); failed++; }
}
const sent: { subject: string; text: string; auth: string; to: string[] }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (u: any, init: any) => {
  if (!String(u).includes('api.resend.com')) throw new Error('requisição inesperada ' + u);
  const b = JSON.parse(init.body);
  sent.push({ subject: b.subject, text: b.text, auth: String(init.headers.Authorization), to: b.to });
  return { ok: true, status: 200 } as any;
}) as any;
const wait = () => new Promise((r) => setTimeout(r, 30));
const T0 = Date.UTC(2026, 10, 7, 12, 0, 0);

async function main() {
  console.log('\n=== TESTES: ALERTAS POR E-MAIL ===\n');

  console.log('1. Sem configuração: nada é enviado, mas fica registrado');
  for (const k of ['ALERT_EMAIL_TO', 'ALERT_EMAIL_FROM', 'ALERT_EMAIL_API_KEY']) delete process.env[k];
  AlertService._reset();
  AlertService.down('x:1', 'Fonte X fora', 'detalhe', T0); await wait();
  let st = AlertService.getStats();
  check(sent.length === 0 && st.enabled === false && st.missing.length === 3, 'sem destinatário, remetente e chave: nenhum envio; /health lista o que falta', JSON.stringify(st.missing));
  check(st.open.length === 1 && st.open[0].key === 'x:1', 'o alerta aberto aparece em getStats()');

  console.log('\n2. Com configuração: falha, deduplicação, lembrete e recuperação');
  process.env.ALERT_EMAIL_TO = 'a@example.test, b@example.test'; process.env.ALERT_EMAIL_FROM = 'alertas@example.test'; process.env.ALERT_EMAIL_API_KEY = 'chave-secreta-de-teste';
  AlertService._reset();
  AlertService.down('x:1', 'Fonte X fora', 'detalhe', T0); await wait();
  check(sent.length === 1 && /FALHA/.test(sent[0].subject) && sent[0].to.length === 2, 'a falha envia 1 e-mail para os 2 destinatários');
  AlertService.down('x:1', 'Fonte X fora', 'detalhe', T0 + 10 * 60_000); AlertService.down('x:1', 'Fonte X fora', 'detalhe', T0 + 120 * 60_000); await wait();
  check(sent.length === 1, 'enquanto o problema continua, não repete (deduplicação)', `${sent.length}`);
  AlertService.down('x:1', 'Fonte X fora', 'detalhe', T0 + 361 * 60_000); await wait();
  check(sent.length === 2 && /Lembrete/.test(sent[1].text), 'passadas 6 h, envia 1 lembrete');
  AlertService.up('x:1', 'Fonte X voltou', '', T0 + 400 * 60_000); await wait();
  check(sent.length === 3 && /RECUPERADO/.test(sent[2].subject), 'a recuperação envia 1 e-mail');
  AlertService.up('x:1', 'Fonte X voltou', '', T0 + 401 * 60_000); AlertService.up('y:9', 'nunca falhou', '', T0); await wait();
  check(sent.length === 3, 'recuperação sem falha anunciada não envia nada');
  check(sent.every((s) => !s.text.includes('chave-secreta-de-teste') && !s.subject.includes('chave-secreta')), 'a chave nunca aparece no corpo nem no assunto');
  check(!JSON.stringify(AlertService.getStats()).includes('chave-secreta'), 'nem no que o /health mostra');
  check(sent.every((s) => /não é um serviço oficial de alerta/.test(s.text) || /RECUPERADO/.test(s.subject)), 'e-mails de falha avisam que o sistema não é serviço oficial de alerta');
  const hist = AlertService.getStats().history;
  check(hist.length === 3 && hist[0].tipo === 'recuperacao' && hist[1].tipo === 'lembrete' && hist[2].tipo === 'falha' && hist.every((h) => h.enviado), 'histórico de incidentes: falha, lembrete e recuperação (mais recente primeiro)', JSON.stringify(hist.map((h) => h.tipo)));

  console.log('\n3. Teto por hora e resumo');
  sent.length = 0; AlertService._reset(); process.env.ALERT_MAX_PER_HOUR = '3';
  for (let i = 0; i < 8; i++) AlertService.down(`k:${i}`, `Falha ${i}`, 'd', T0 + i * 1000);
  await wait();
  check(sent.length === 3, 'no máximo 3 e-mails na hora', `${sent.length}`);
  check(AlertService.getStats().queuedNow === 5, 'o excedente fica na fila (5)');
  await AlertService.flushBacklog(T0 + 30 * 60_000);
  check(sent.length === 3, 'ainda dentro da hora: a fila espera');
  await AlertService.flushBacklog(T0 + 61 * 60_000);
  check(sent.length === 4 && /Resumo de 5/.test(sent[3].subject), 'passada a hora: 1 único e-mail de resumo');
  delete process.env.ALERT_MAX_PER_HOUR;

  console.log('\n4. Eventos das fontes (circuito aberto/fechado): só avisa se a falha persistir (10 min); oscilação não gera e-mail');
  sent.length = 0; AlertService._reset();
  const realNow = Date.now; let clock = T0; Date.now = () => clock;
  logGateEvent({ source: 'ana', event: 'circuit_open', result: 'http' as any, status: 429, consecutiveFailures: 3, backoffMs: 34000 });
  clock += 2 * 60_000; logGateEvent({ source: 'ana', event: 'circuit_closed' });
  clock += 60_000; logGateEvent({ source: 'ana', event: 'circuit_open', result: 'http' as any, status: 429, consecutiveFailures: 3, backoffMs: 34000 });
  clock += 3 * 60_000; logGateEvent({ source: 'ana', event: 'circuit_open', result: 'http' as any, status: 429, consecutiveFailures: 4, backoffMs: 60000 });
  await wait();
  check(sent.length === 0, 'fonte que oscila (cai e volta em poucos minutos, ou cai há menos de 10 min): nenhum e-mail', `${sent.length}`);
  clock += 8 * 60_000; logGateEvent({ source: 'ana', event: 'circuit_open', result: 'http' as any, status: 429, consecutiveFailures: 5, backoffMs: 120000 });
  await wait();
  check(sent.length === 1 && /ana/i.test(sent[0].subject) && /429/.test(sent[0].text) && /limite de requisições/.test(sent[0].text), 'falha que persiste por 10 min → 1 alerta (HTTP 429)');
  clock += 60_000; logGateEvent({ source: 'ana', event: 'circuit_open', result: 'http' as any, status: 429, consecutiveFailures: 6, backoffMs: 120000 });
  await wait();
  check(sent.length === 1, 'continuando a falhar: não repete (deduplicação)');
  for (const [src, st, res] of [['guaiba', 403, 'http'], ['rios', undefined, 'timeout'], ['rios2', 503, 'http']] as any[]) {
    logGateEvent({ source: src, event: 'circuit_open', result: res, status: st, consecutiveFailures: 3 });
    clock += 11 * 60_000; logGateEvent({ source: src, event: 'circuit_open', result: res, status: st, consecutiveFailures: 4 });
  }
  await wait();
  check(sent.some((s) => /acesso negado/.test(s.text)) && sent.some((s) => /timeout/.test(s.text)) && sent.some((s) => /erro do servidor/.test(s.text)), '403, timeout e 5xx são descritos corretamente');
  logGateEvent({ source: 'ana', event: 'circuit_closed' });
  await wait();
  check(sent.some((s) => /RECUPERADO/.test(s.subject) && /ana/i.test(s.subject)), 'circuito fechado → e-mail de recuperação');
  Date.now = realNow;

  console.log('\n5. Vigia: o worker não quebra e não alerta à toa');
  sent.length = 0; AlertService._reset();
  let threw = false; try { MonitorService.check(Date.now()); } catch { threw = true; }
  await wait();
  check(!threw && sent.length === 0, 'recém-iniciado e sem dados: nenhum alerta falso');

  console.log('\n6. Envio de teste');
  sent.length = 0; AlertService._reset();
  for (const k of ['ALERT_EMAIL_TO', 'ALERT_EMAIL_FROM', 'ALERT_EMAIL_API_KEY']) delete process.env[k];
  let r = await AlertService.sendTest(T0);
  check(!r.ok && sent.length === 0, 'sem configuração: não envia e explica');
  process.env.ALERT_EMAIL_TO = 'a@example.test'; process.env.ALERT_EMAIL_FROM = 'alertas@example.test'; process.env.ALERT_EMAIL_API_KEY = 'chave-secreta-de-teste';
  r = await AlertService.sendTest(T0 + 1000);
  check(r.ok && sent.length === 1 && /TESTE/.test(sent[0].subject) && AlertService.getStats().open.length === 0, 'configurado: 1 e-mail de teste, sem abrir alerta');
  r = await AlertService.sendTest(T0 + 2000);
  check(!r.ok && sent.length === 1, 'segundo teste em menos de 5 min é recusado');

  console.log(`\n=== RESULTADO: ${passed} passaram | ${failed} falharam ===\n`);
  globalThis.fetch = realFetch;
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
