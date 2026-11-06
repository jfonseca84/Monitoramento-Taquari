// Sobe o Supabase falso (escrita persistente), uma ANA FALSA controlável e o servidor real, e fica no ar até ser encerrado. Usado nos testes de
// tela em navegador de verdade (atualização automática sem F5):   node tests/mock/ui-stack.mjs
//   ANA falsa:  GET http://127.0.0.1:<porta>/__ctl?mode=ok|500&vazao=2600   (porta impressa em ANA_CTL)
// Para um build de TESTE com intervalo de atualização curto:  VITE_REFRESH_MS=6000 npx vite build   (produção usa 60 s)
import http from 'node:http';
process.env.MOCK_PERSIST = '1';
const MIN = 60_000;
const ana = { mode: 'ok', vazao: 2500 };
const srv = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://x');
  if (u.pathname === '/__ctl') {
    if (u.searchParams.get('mode')) ana.mode = u.searchParams.get('mode');
    if (u.searchParams.get('vazao')) ana.vazao = Number(u.searchParams.get('vazao'));
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(ana));
  }
  if (!u.pathname.endsWith('/DadosHidrometeorologicos')) { res.writeHead(404); return res.end(); }
  if (ana.mode === '500') { res.writeHead(500); return res.end('erro'); }
  const now = Date.now();
  const base = Math.floor(now / (15 * MIN)) * 15 * MIN;       // a ANA publica de 15 em 15 min; a mais nova vem primeiro
  const rows = [];
  for (let t = base; t >= now - 6 * 86400_000; t -= 15 * MIN) {
    const dt = new Date(t - 3 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    rows.push(`<DadosHidrometereologicos><DataHora>${dt}</DataHora><Nivel>1090.00</Nivel><Vazao>${ana.vazao}.00</Vazao><Chuva>0.40</Chuva></DadosHidrometereologicos>`);
  }
  res.writeHead(200, { 'content-type': 'text/xml' });
  res.end(`<DocumentElement>${rows.join('')}</DocumentElement>`);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const anaPort = srv.address().port;
const lib = await import('./lib.mjs');
await lib.startMock();
const w = await lib.startWorker({
  ANA_BASE_URL: `http://127.0.0.1:${anaPort}`, VERSION_POLL_MS: '2000', TELEMETRY_TTL_MS: '3000',
  RIVER_FLOW_TTL_MS: '3000', FLOOD_EVENTS_TTL_MS: '3000', FLOOD_PARTIAL_TTL_MS: '1000', CACHE_RETRY_AFTER_FAIL_MS: '1000', ANA_TIMEOUT_MS: '1500', ANA_BACKOFF_BASE_MS: '500'
});
console.log(`ANA_CTL http://127.0.0.1:${anaPort}`);
console.log(`STACK_READY http://127.0.0.1:${w.port}`);
setInterval(() => {}, 1 << 30);
