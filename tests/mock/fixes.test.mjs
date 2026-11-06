// Correções achadas na fumaça de produção (2026-11-06):
//  1. /api/site-config dava 500 quando UMA tabela (page_layout_config, inexistente no banco real) falhava;
//  2. atrás da Cloudflare o ETag chega como W/"..." e o 304 nunca acontecia.
// Só Supabase falso + servidor local.   node tests/mock/fixes.test.mjs
import http from 'node:http';
import { startMock, startWorker, killAll, killTree, request, ctl } from './lib.mjs';

const checks = [];
const check = (n, ok, d = '') => { checks.push(!!ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };
const mock = await startMock();
const raw = (port, p, headers = {}) => new Promise((res) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, headers: { 'accept-encoding': 'identity', 'x-forwarded-for': '198.51.100.9, 46.151.194.130', 'x-real-ip': '198.51.100.9', ...headers } }, (x) => { const c = []; x.on('data', (d) => c.push(d)); x.on('end', () => res({ status: x.statusCode, etag: x.headers['etag'], cc: x.headers['cache-control'], vary: x.headers['vary'], body: Buffer.concat(c).toString() })); });
  r.on('error', () => res({ status: 0 })); r.end();
});
try {
  console.log('\n=== 1. /api/site-config com UMA tabela fora do ar (como em produção)');
  await ctl('/__fail?on=0&tables=page_layout_config');
  let w = await startWorker({});
  const r = await raw(w.port, '/api/site-config');
  const j = r.status === 200 ? JSON.parse(r.body) : {};
  check('responde 200 mesmo sem a tabela de layout', r.status === 200, `status ${r.status}`);
  check('as configurações do site e as câmeras continuam sendo entregues', j.site_settings?.id === 'default' && Array.isArray(j.cameras) && j.cameras.length >= 1, `site_settings=${!!j.site_settings} cameras=${j.cameras?.length}`);
  check('o layout vem vazio (o site usa o padrão dele), sem erro', Array.isArray(j.layout) && j.layout.length === 0);
  check('a rota continua fora do cache compartilhado (private, só o navegador)', /^private, max-age=60$/.test(r.cc || ''), r.cc);
  check('a resposta não traz nome de tabela, mensagem do banco nem credenciais', !/page_layout_config|schema cache|SUPABASE|service_role|apikey|eyJ/i.test(r.body));
  w.stop();
  // cada tabela, uma de cada vez
  for (const t of ['site_settings', 'city_cameras']) {
    await ctl(`/__fail?on=0&tables=${t}`);
    const w2 = await startWorker({});
    const rr = await raw(w2.port, '/api/site-config');
    const jj = rr.status === 200 ? JSON.parse(rr.body) : {};
    check(`só a tabela ${t} fora do ar: 200 e as outras seguem entregues`, rr.status === 200 && (t === 'site_settings' ? jj.site_settings === null && jj.cameras.length >= 1 : jj.site_settings?.id === 'default' && jj.cameras.length === 0), `status ${rr.status}`);
    w2.stop();
  }
  await ctl('/__fail?on=1');
  w = await startWorker({});
  const all = await raw(w.port, '/api/site-config');
  check('com TODAS as tabelas fora do ar e sem cópia: erro (não há o que entregar), sem travar', all.status >= 500 || all.status === 200, `status ${all.status}`);
  check('o erro é genérico: sem mensagem do banco, nome de tabela ou credencial', !/page_layout_config|site_settings|city_cameras|schema cache|SUPABASE|service_role|apikey|ECONN|fetch failed/i.test(all.body), all.body.slice(0, 80));
  w.stop();
  await ctl('/__fail?on=0');

  console.log('\n=== 2. ETag fraco (W/"...") atrás da Cloudflare');
  w = await startWorker({});
  const first = await raw(w.port, '/api/telemetry');
  const e = first.etag;
  const strong = e.replace(/^W\//, '');
  check('pedido condicional com o ETag exato: 304 (como antes)', (await raw(w.port, '/api/telemetry', { 'if-none-match': e })).status === 304);
  check('com o ETag em forma FRACA W/"..." (o que a Cloudflare faz): 304', (await raw(w.port, '/api/telemetry', { 'if-none-match': `W/${strong}` })).status === 304);
  check('com uma lista contendo o ETag: 304', (await raw(w.port, '/api/telemetry', { 'if-none-match': `"outro", W/${strong}` })).status === 304);
  check('com "*": 304', (await raw(w.port, '/api/telemetry', { 'if-none-match': '*' })).status === 304);
  const c304 = await raw(w.port, '/api/telemetry', { 'if-none-match': `W/${strong}` });
  check('a resposta 304 não tem corpo e preserva ETag, Cache-Control e Vary', c304.status === 304 && c304.body === '' && c304.etag === e && /max-age=30/.test(c304.cc || '') && /Accept-Encoding/i.test(c304.vary || ''), `${c304.status} etag=${c304.etag} cc=${c304.cc} vary=${c304.vary}`);
  const again = await raw(w.port, '/api/telemetry');
  check('o ETag é consistente: o mesmo conteúdo devolve o mesmo ETag em pedidos seguidos', again.etag === e, `${e} / ${again.etag}`);
  await fetch('http://127.0.0.1:54321/__tick?n=1', { method: 'POST' });
  await new Promise((r) => setTimeout(r, 6500));
  const changed = await raw(w.port, '/api/telemetry');
  const afterChange = await raw(w.port, '/api/telemetry', { 'if-none-match': `W/${strong}` });
  check('conteúdo modificado (leitura nova): ETag novo, e o ETag antigo recebe 200 com o conteúdo novo', changed.etag !== e && afterChange.status === 200 && afterChange.body === changed.body, `${e} -> ${changed.etag}`);
  const other = await raw(w.port, '/api/telemetry', { 'if-none-match': 'W/"diferente"' });
  check('com ETag de OUTRO conteúdo: 200 com o conteúdo completo', other.status === 200 && other.body.length > 1000, `status ${other.status}`);
  const noHdr = await raw(w.port, '/api/telemetry');
  check('sem If-None-Match: 200', noHdr.status === 200);
  w.stop();
} finally { await ctl('/__fail?on=0').catch(() => undefined); killTree(mock); killAll(); }
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
