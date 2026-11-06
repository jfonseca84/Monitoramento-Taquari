// BORDA SIMULADA que segue o que a documentação da Cloudflare descreve (cache/concepts/cache-control) — NÃO é a Cloudflare real.
//  - guarda só GET com 200; não guarda no-store / private / no-cache; sem Cache-Control = não guarda (modo "bypass if not");
//  - frescor = s-maxage, se houver, senão max-age; s-maxage implica proxy-revalidate;
//  - stale-if-error só vale para 500/502/503/504 da origem (ou origem fora do ar, que o edge do Railway devolveria como 502) e é
//    IGNORADO se houver s-maxage, proxy-revalidate, must-revalidate, no-cache ou no-store.
// Esta simulação tem UM cache; a Cloudflare real tem um cache por data center (o Tiered Cache reduz essa multiplicação).
import http from 'node:http';

export const parseCC = (cc = '') => Object.fromEntries(cc.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).map((d) => { const [k, v] = d.split('='); return [k, v === undefined ? true : v]; }));
const blocksSIE = (cc) => cc['s-maxage'] !== undefined || cc['proxy-revalidate'] || cc['must-revalidate'] || cc['no-cache'] || cc['no-store'];

export function startEdge(getOriginPort) {
  const store = new Map();
  const counters = { received: 0, toOrigin: 0, hit: 0, miss: 0, expired: 0, stale: 0, bypass: 0 };
  const server = http.createServer((req, res) => {
    counters.received++;
    const key = `${req.method} ${req.url}`;
    const send = (st, h, body, cf) => { counters[cf.toLowerCase()]++; res.writeHead(st, { ...h, 'cf-cache-status': cf }); res.end(body); };
    const hit = store.get(key);
    const now = Date.now();
    if (req.method === 'GET' && hit && now - hit.at < hit.freshMs) return send(hit.status, hit.headers, hit.body, 'HIT');
    const staleOk = () => {
      if (!hit) return false;
      const cc = parseCC(hit.headers['cache-control']);
      return !blocksSIE(cc) && Number(cc['stale-if-error']) > 0 && now - hit.at < hit.freshMs + Number(cc['stale-if-error']) * 1000;
    };
    counters.toOrigin++;
    const fwd = http.request({ host: '127.0.0.1', port: getOriginPort(), path: req.url, method: req.method, headers: { ...req.headers } }, (o) => {
      const chunks = [];
      o.on('data', (c) => chunks.push(c));
      o.on('end', () => {
        const body = Buffer.concat(chunks);
        if ([500, 502, 503, 504].includes(o.statusCode) && staleOk()) return send(hit.status, hit.headers, hit.body, 'STALE');
        const cc = parseCC(o.headers['cache-control']);
        const fresh = cc['s-maxage'] !== undefined ? Number(cc['s-maxage']) : Number(cc['max-age']);
        const cacheable = req.method === 'GET' && o.statusCode === 200 && !!o.headers['cache-control'] && !cc['no-store'] && !cc.private && !cc['no-cache'] && fresh > 0;
        if (cacheable) store.set(key, { status: o.statusCode, headers: { ...o.headers }, body, at: now, freshMs: fresh * 1000 });
        send(o.statusCode, o.headers, body, cacheable ? (hit ? 'EXPIRED' : 'MISS') : 'BYPASS');
      });
    });
    fwd.on('error', () => {
      if (staleOk()) return send(hit.status, hit.headers, hit.body, 'STALE');
      send(502, { 'content-type': 'application/json' }, JSON.stringify({ error: 'Application failed to respond' }), 'BYPASS');
    });
    req.pipe(fwd);
  });
  return new Promise((r) => server.listen({ port: 0, host: '127.0.0.1', backlog: 4096 }, () => r({ port: server.address().port, counters, close: () => server.close() })));
}

const agent = new http.Agent({ keepAlive: true, maxSockets: 400 });
export const get = (port, p, { method = 'GET', body, ip = '198.51.100.7' } = {}) => new Promise((res) => {
  const headers = { 'accept-encoding': 'identity', 'x-forwarded-for': `${ip}, 46.151.194.130`, 'x-real-ip': ip };
  if (body) { headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(body); }
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers, agent }, (x) => {
    const c = [];
    x.on('data', (d) => c.push(d));
    x.on('end', () => res({ status: x.statusCode, cf: x.headers['cf-cache-status'], cc: x.headers['cache-control'], body: Buffer.concat(c).toString() }));
  });
  r.on('error', () => res({ status: 0 }));
  r.end(body);
});
