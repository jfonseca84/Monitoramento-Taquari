// Sonda: quantos visitantes atrás do MESMO IP (CGNAT de operadora, escola, empresa) passam pelo limite de 120 pedidos/min por IP.
import { startMock, startWorker, killAll, killTree, request, fmt } from './lib.mjs';
const mock = await startMock();
const cities = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
const w = await startWorker({});
const LAJ = cities.find((c) => c.slug === 'lajeado').id;
const page = (ip) => Promise.all([
  request(w.port, '/api/telemetry', { ip }), request(w.port, '/api/site-config', { ip }),
  request(w.port, `/api/history/series?cityId=${LAJ}&timeframe=24h`, { ip }), request(w.port, `/api/history?cityId=${LAJ}&timeframe=12h`, { ip }),
  request(w.port, `/api/history?cityId=${LAJ}&timeframe=6h`, { ip }), request(w.port, `/api/weather?city=${LAJ}&hw=${cities[0].id}`, { ip }),
  request(w.port, '/api/headwater-rain', { ip })
]);
for (const users of [5, 10, 15, 20, 50, 200]) {
  const ip = `203.0.113.${users}`;
  let ok = 0, limited = 0, pagesOk = 0;
  for (let i = 0; i < users; i++) {
    const rs = await page(ip);
    ok += rs.filter((r) => r.status === 200).length; limited += rs.filter((r) => r.status === 429).length;
    if (rs.every((r) => r.status === 200)) pagesOk++;
  }
  console.log(`${String(users).padStart(4)} visitantes no mesmo IP, 1 página cada (7 pedidos): ${pagesOk} abriram completa, ${limited} pedidos recusados (429)`);
}
w.stop(); killTree(mock); killAll();
process.exit(0);
