import assert from 'node:assert/strict';
import { swrCached, startAnalysisRefresher } from '../services/analysis-cache.js';
import { bumpDataEpoch } from '../services/data-epoch.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 1) acessos juntos num cache vazio compartilham UMA consulta
  let calls = 0;
  const load = async () => { calls++; await wait(60); return { n: calls }; };
  const first = await Promise.all(Array.from({ length: 50 }, () => swrCached('t1', 200, load)));
  assert.equal(calls, 1, '50 pedidos juntos = 1 consulta');
  assert.ok(first.every((v) => v.n === 1));

  // 2) dado vencido: responde na hora com o antigo e renova ao fundo
  await wait(250);
  const t0 = Date.now();
  const stale = await swrCached('t1', 200, load);
  assert.ok(Date.now() - t0 < 30, 'vencido não espera o banco');
  assert.equal(stale.n, 1, 'devolveu o dado antigo');
  await wait(120);
  assert.equal((await swrCached('t1', 200, load)).n, 2, 'a renovação ao fundo já entrou');

  // 3) o renovador atualiza sozinho quando chega dado novo (época muda), sem ninguém pedir
  let v = 0;
  const loadV = async () => ({ v: ++v });
  await swrCached('t2', 50, loadV);
  startAnalysisRefresher(40);
  await wait(120);
  const sem = v;
  bumpDataEpoch();
  await wait(300);
  assert.ok(v > sem, `renovou sozinho depois da época mudar (antes ${sem}, depois ${v})`);

  // 4) se a renovação falha, fica o último dado bom
  let fail = false;
  const loadF = async () => { if (fail) throw new Error('banco fora'); return { ok: 1 }; };
  await swrCached('t3', 30, loadF);
  fail = true;
  await wait(60);
  const kept = await swrCached('t3', 30, loadF);
  await wait(50);
  assert.deepEqual(kept, { ok: 1 });
  assert.deepEqual(await swrCached('t3', 30, loadF), { ok: 1 }, 'continua servindo o dado bom');

  // 5) primeira carga que falha sem dado nenhum: erro de verdade (não esconde)
  await assert.rejects(() => swrCached('t4', 30, async () => { throw new Error('sem dado'); }));

  console.log('OK: cache do Centro (pedidos juntos, vencido na hora, renovação sozinha, último dado bom)');
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
