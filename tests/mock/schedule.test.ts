// Testa a agenda de atualização (src/lib/refreshSchedule.ts) com 10 mil visitantes simulados, sem rede nem servidor.
//   npx tsx tests/mock/schedule.test.ts
import { REFRESH_MS, MAX_BACKOFF_MS, firstRefreshDelay, nextRefreshDelay, wakeDelay } from '../../src/lib/refreshSchedule';
import fs from 'node:fs';
import path from 'node:path';

const N = 10_000;
const checks: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${detail ? `  — ${detail}` : ''}`);
};
const f = (n: number, d = 1) => n.toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d });
const results: Record<string, unknown> = {};

// ---------------------------------------------------------------- 1) distribuição ao longo do minuto
console.log('\n=== Distribuição dos 10.000 visitantes ao longo do intervalo de 60 s');
const phases = Array.from({ length: N }, () => firstRefreshDelay());
check('primeiro disparo sempre dentro de [0, 60 s)', phases.every((p) => p >= 0 && p < REFRESH_MS));

// pedidos por segundo durante 10 minutos, cada visitante buscando de 60 em 60 s a partir da sua fase
const SECONDS = 600;
const perSec = new Uint32Array(SECONDS);
for (const p of phases) for (let t = p; t < SECONDS * 1000; t += REFRESH_MS) perSec[Math.floor(t / 1000)]++;
const steady = Array.from(perSec.slice(60)); // ignora o primeiro minuto (rampa)
const mean = steady.reduce((a, b) => a + b, 0) / steady.length;
const peak = Math.max(...steady);
const sorted = [...steady].sort((a, b) => a - b);
const p99 = sorted[Math.floor(sorted.length * 0.99)];
console.log(`  média ${f(mean)} pedidos/s · p99 ${p99} · pico ${peak} · mínimo ${Math.min(...steady)}  (sincronizados seriam ${N.toLocaleString('pt-BR')} no mesmo segundo)`);
check(`média ≈ ${f(N / 60)}/s (10.000 ÷ 60 s)`, Math.abs(mean - N / 60) < 3, `${f(mean)}/s`);
check('pico por segundo menos de 1,4× a média (sem picos)', peak < mean * 1.4, `pico ${peak} = ${f(peak / mean, 2)}× a média`);
const bucketCounts = Array.from({ length: 60 }, () => 0);
for (const p of phases) bucketCounts[Math.floor(p / 1000)]++;
check('fases uniformes: nenhum segundo do minuto com mais de 1,3× a média', Math.max(...bucketCounts) < (N / 60) * 1.3, `maior ${Math.max(...bucketCounts)}, menor ${Math.min(...bucketCounts)}`);
results.uniform = { visitors: N, meanPerSecond: mean, p99PerSecond: p99, peakPerSecond: peak, synchronizedWouldBe: N };

// ---------------------------------------------------------------- 2) recuo em falhas
console.log('\n=== Recuo (backoff) em falhas seguidas');
const bo: Record<number, { min: number; max: number }> = {};
for (const failures of [0, 1, 2, 3, 4, 6, 10]) {
  const ds = Array.from({ length: 5000 }, () => nextRefreshDelay(failures));
  bo[failures] = { min: Math.min(...ds) / 1000, max: Math.max(...ds) / 1000 };
  console.log(`  ${failures} falha(s) seguida(s): de ${f(bo[failures].min, 0)} s a ${f(bo[failures].max, 0)} s`);
}
check('sem falhas: exatamente 60 s', bo[0].min === 60 && bo[0].max === 60);
check('1 falha: ~2 min (±25%)', bo[1].min >= 90 - 0.01 && bo[1].max <= 150 + 0.01);
check('2 falhas: ~4 min (±25%)', bo[2].min >= 180 - 0.01 && bo[2].max <= 300 + 0.01);
check('3 ou mais falhas: ~5 min (±25%), nunca passa disso', bo[10].min >= 225 - 0.01 && bo[10].max <= (MAX_BACKOFF_MS / 1000) * 1.25 + 0.01);

// ---------------------------------------------------------------- 3) tempestade de retentativas na volta do servidor
console.log('\n=== Servidor fora por 10 min e volta: ritmo de retentativas dos 10.000 visitantes');
type C = { next: number; failures: number };
function simulate(useBackoff: boolean) {
  const clients: C[] = phases.map((p) => ({ next: p, failures: 0 }));
  const DOWN_UNTIL = 600_000;
  const END = 1_200_000;
  const retries = new Uint32Array(END / 1000);
  for (const c of clients) {
    while (c.next < END) {
      const ok = c.next >= DOWN_UNTIL;
      if (c.next >= DOWN_UNTIL) retries[Math.floor(c.next / 1000)]++;
      c.failures = ok ? 0 : c.failures + 1;
      c.next += useBackoff ? nextRefreshDelay(c.failures) : REFRESH_MS;
    }
  }
  const after = Array.from(retries.slice(DOWN_UNTIL / 1000, DOWN_UNTIL / 1000 + 300));
  return { peak: Math.max(...after), mean: after.reduce((a, b) => a + b, 0) / after.length };
}
const withBo = simulate(true);
console.log(`  com recuo: pico ${withBo.peak}/s, média ${f(withBo.mean)}/s nos 5 min seguintes à volta`);
check('na volta do servidor o pico fica abaixo de 1,5× o regime normal (167/s)', withBo.peak < (N / 60) * 1.5, `pico ${withBo.peak}/s`);
results.recovery = withBo;

// ---------------------------------------------------------------- 4) voltar para a aba
const wakes = Array.from({ length: N }, () => wakeDelay());
check('ao voltar para a aba: atraso sorteado em [0, 15 s)', wakes.every((w) => w >= 0 && w < 15_000), `média ${f(wakes.reduce((a, b) => a + b, 0) / N / 1000)} s`);
const wakeBuckets = Array.from({ length: 15 }, () => 0);
for (const w of wakes) wakeBuckets[Math.floor(w / 1000)]++;
check('10.000 aparelhos acordando juntos se espalham em 15 s (nenhum segundo com mais de 1,3× a média)', Math.max(...wakeBuckets) < (N / 15) * 1.3, `maior ${Math.max(...wakeBuckets)}/s (média ${f(N / 15, 0)}/s)`);

const bad = checks.filter((c) => !c.ok);
console.log(`\nResumo: ${checks.length - bad.length}/${checks.length} verificações passaram.`);
fs.mkdirSync(path.resolve('tests/mock/results'), { recursive: true });
fs.writeFileSync(path.resolve('tests/mock/results/phase3-schedule.json'), JSON.stringify({ checks, results }, null, 2));
process.exit(bad.length ? 1 : 0);
