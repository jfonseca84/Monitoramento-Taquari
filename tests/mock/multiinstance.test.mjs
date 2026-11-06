// Múltiplas instâncias (cada uma com seu cache em memória, atrás de um balanceador que alterna entre elas).
// Mede o que muda no banco e nos 304 quando se passa de 1 para 2 instâncias. Só Supabase falso + servidores locais.
import fs from 'node:fs';
import path from 'node:path';
import { root, sleep, startMock, startWorker, killAll, killTree, request, mockStats, mockReset } from './lib.mjs';

const mock = await startMock();
const cities = await (await fetch('http://127.0.0.1:54321/rest/v1/cities?select=id,slug&order=ordem.asc', { headers: { apikey: 'service-key-test' } })).json();
const LAJ = cities.find((c) => c.slug === 'lajeado').id;
const gets = async () => Object.entries((await mockStats()).service.bySig).filter(([k]) => k.startsWith('GET ')).reduce((a, [, n]) => a + n, 0);
const fakeIp = (i) => `${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}.${1 + (i % 250)}`;
const out = {};

async function scenario(label, ports) {
  await mockReset();
  const N = 3000;
  const t0 = Date.now();
  let errors = 0, r200 = 0, r304 = 0, seq = 0;
  await Promise.all(Array.from({ length: N }, (_, i) => new Promise((res) => setTimeout(async () => {
    const ip = fakeIp(i + 1);
    const pick = () => ports[seq++ % ports.length]; // balanceador alternando
    const first = await request(pick(), '/api/telemetry', { ip });
    await Promise.all([
      request(pick(), '/api/site-config', { ip }), request(pick(), `/api/history/series?cityId=${LAJ}&timeframe=24h`, { ip }),
      request(pick(), '/api/headwater-rain', { ip }), request(pick(), `/api/weather?city=${LAJ}&hw=${cities[0].id}`, { ip })
    ]).then((rs) => { errors += rs.filter((r) => ![200, 304].includes(r.status)).length; });
    // segundo ciclo de atualização do mesmo visitante, com o ETag que recebeu
    const again = await request(pick(), '/api/telemetry', { ip, etag: first.etag });
    if (again.status === 304) r304++; else if (again.status === 200) r200++; else errors++;
    res();
  }, Math.random() * 20000))));
  await sleep(500);
  out[label] = { instancias: ports.length, visitantes: N, errosFora200_304: errors, segundaAtualizacao200: r200, segundaAtualizacao304: r304, consultasAoBanco: await gets(), segundos: Number(((Date.now() - t0) / 1000).toFixed(1)) };
  console.log(`  ${label}: ${JSON.stringify(out[label])}`);
}

try {
  const a = await startWorker({});
  await scenario('1 instância', [a.port]);
  a.stop(); await sleep(500);
  const b1 = await startWorker({}), b2 = await startWorker({});
  await scenario('2 instâncias', [b1.port, b2.port]);
  b1.stop(); b2.stop();
} finally { killTree(mock); killAll(); }
const one = out['1 instância'], two = out['2 instâncias'];
console.log(`\nConsultas ao banco: ${one.consultasAoBanco} (1 instância) → ${two.consultasAoBanco} (2 instâncias)`);
console.log(`Segunda atualização com ETag: 304 em ${one.segundaAtualizacao304}/${one.visitantes} (1 instância) → ${two.segundaAtualizacao304}/${two.visitantes} (2 instâncias)`);
fs.mkdirSync(path.join(root, 'tests/mock/results'), { recursive: true });
fs.writeFileSync(path.join(root, 'tests/mock/results/multiinstance.json'), JSON.stringify(out, null, 1));
process.exit(one.errosFora200_304 + two.errosFora200_304 ? 1 : 0);
