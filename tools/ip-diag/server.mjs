// INSTRUMENTAÇÃO TEMPORÁRIA — apagar depois da validação. Servidor isolado, sem dependências, sem credenciais.
// Mostra a quem pediu: o IP da conexão TCP (quem abriu o socket) e os cabeçalhos de encaminhamento recebidos.
// Nada é gravado em disco nem em log; a resposta só vai para quem fez o pedido. Exige o token DIAG_TOKEN no
// cabeçalho "x-diag-token" e se desliga sozinho depois de DIAG_TTL_MIN minutos (padrão 30), respondendo 404.
//
//   DIAG_TOKEN=<segredo> node tools/ip-diag/server.mjs        (PORT é lido do ambiente; padrão 8080)
import http from 'node:http';
import crypto from 'node:crypto';

const TOKEN = process.env.DIAG_TOKEN || '';
const TTL_MS = (Number(process.env.DIAG_TTL_MIN) || 30) * 60_000;
const START = Date.now();
if (TOKEN.length < 16) { console.error('Defina DIAG_TOKEN com pelo menos 16 caracteres.'); process.exit(1); }

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const WANTED = ['x-forwarded-for', 'x-real-ip', 'x-forwarded-proto', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'true-client-ip', 'x-envoy-external-address', 'x-request-id', 'via'];

http.createServer((req, res) => {
  const expired = Date.now() - START > TTL_MS;
  if (expired || !same(req.headers['x-diag-token'] || '', TOKEN)) { res.writeHead(404); return res.end(); }
  const h = {};
  for (const k of WANTED) if (req.headers[k] !== undefined) h[k] = req.headers[k];
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify({
    conexaoTcp: { remoteAddress: req.socket.remoteAddress, remotePort: req.socket.remotePort, localAddress: req.socket.localAddress },
    cabecalhosDeEncaminhamento: h,
    totalDeCabecalhosRecebidos: Object.keys(req.headers).length,
    expiraEmSegundos: Math.max(0, Math.round((START + TTL_MS - Date.now()) / 1000))
  }, null, 1));
}).listen(Number(process.env.PORT) || 8080, '0.0.0.0');
