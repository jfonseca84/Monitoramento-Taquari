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

  console.log('\n4. Eventos das fontes (circuito aberto/fechado) viram alerta e recuperação');
  sent.length = 0; AlertService._reset();
  logGateEvent({ source: 'ana', event: 'circuit_open', result: 'http' as any, status: 429, consecutiveFailures: 3, backoffMs: 34000 });
  logGateEvent({ source: 'ana', event: 'circuit_open', result: 'http' as any, status: 429, consecutiveFailures: 4, backoffMs: 60000 });
  await wait();
  check(sent.length === 1 && /ana/i.test(sent[0].subject) && /429/.test(sent[0].text) && /limite de requisições/.test(sent[0].text), 'HTTP 429 → 1 alerta (o segundo é deduplicado)');
  logGateEvent({ source: 'guaiba', event: 'circuit_open', result: 'http' as any, status: 403, consecutiveFailures: 3 });
  logGateEvent({ source: 'rios', event: 'circuit_open', result: 'timeout' as any, consecutiveFailures: 3 });
  logGateEvent({ source: 'rios2', event: 'circuit_open', result: 'http' as any, status: 503, consecutiveFailures: 3 });
  await wait();
  check(sent.some((s) => /acesso negado/.test(s.text)) && sent.some((s) => /timeout/.test(s.text)) && sent.some((s) => /erro do servidor/.test(s.text)), '403, timeout e 5xx são descritos corretamente');
  logGateEvent({ source: 'ana', event: 'circuit_closed' });
  await wait();
  check(sent.some((s) => /RECUPERADO/.test(s.subject) && /ana/i.test(s.subject)), 'circuito fechado → e-mail de recuperação');

  console.log('\n5. Vigia: o worker não quebra e não alerta à toa');
  sent.length = 0; AlertService._reset();
  let threw = false; try { MonitorService.check(Date.now()); } catch { threw = true; }
  await wait();
  check(!threw && sent.length === 0, 'recém-iniciado e sem dados: nenhum alerta falso');

  console.log(`\n=== RESULTADO: ${passed} passaram | ${failed} falharam ===\n`);
  globalThis.fetch = realFetch;
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
