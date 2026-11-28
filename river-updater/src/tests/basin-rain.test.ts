import assert from 'node:assert/strict';
import { BASIN_SLUGS, OWN_SCALE, basinRainSummary } from '../services/basin-rain.js';
import { planBasinRainMessage } from '../services/push.service.js';
import { FLOOD_HISTORY, eventRainAverage } from '../data/floodHistory.js';

const NOW = 1_800_000_000_000;
// as 25 estações, todas com a mesma chuva de 24 h (e opcionalmente 1 h / previsão 72 h)
const all = (rain24h: number, rain1h = 0, forecast72h = 0, rain72h: number | null = null) => BASIN_SLUGS.map((slug) => ({ slug, rain1h, rain24h, rain72h, forecast72h }));
const all72 = (rain72h: number) => all(0, 0, 0, rain72h);

assert.equal(BASIN_SLUGS.length, 25);
assert.equal(new Set(BASIN_SLUGS).size, 25, 'sem repetição');
assert.ok(!(BASIN_SLUGS as readonly string[]).includes('arroiodomeio') && !(BASIN_SLUGS as readonly string[]).includes('barradoforqueta'), 'co-localizadas contam uma vez');

// níveis pela média de 24 h
assert.equal(basinRainSummary(all(20)).level, 0);
assert.equal(basinRainSummary(all(45)).level, 1, 'média 45 mm = atenção');
assert.equal(basinRainSummary(all(75)).level, 2, 'média 75 mm = alerta');
assert.equal(basinRainSummary(all(0, 7)).level1h, 1);
assert.equal(basinRainSummary(all(0, 0, 120)).level72h, 2);

// estações fora da bacia e poucas estações medindo não contam
const out = basinRainSummary([...all(10), { slug: 'portoalegre', rain1h: 0, rain24h: 500, forecast72h: 0 }]);
assert.equal(out.stations, 25);
assert.equal(out.avg24h, 10, 'Porto Alegre está fora da bacia');
assert.equal(basinRainSummary(all(80).slice(0, 4)).level, 0, 'menos de 5 estações: não vale a média');

// reforço: muitas estações acima de 50 mm com média de 55 mm já é alerta
const wide = BASIN_SLUGS.map((slug, i) => ({ slug, rain1h: 0, rain24h: i < 12 ? 52 : 40, forecast72h: 0 }));
assert.equal(basinRainSummary(wide).level24h, 2, 'média 45,8 mm com 12 estações acima de 50 mm = alerta');
assert.equal(basinRainSummary(all(46)).level24h, 1, 'a mesma média sem espalhar fica em atenção');

// medição própria nas cheias de setembro/2026: média de 72 h de ~105 mm (24 h de no máximo 46 a 62 mm) tem de dar alerta
assert.equal(basinRainSummary(all72(105)).level, 2, '105 mm em 72 h = alerta');
assert.equal(basinRainSummary(all(46)).level >= 1, true, '24 h de 46 mm já é ao menos atenção');
// chuvas de 54 a 57 mm em 72 h (04/11 e 24/11, sem enchente) não passam de atenção
assert.equal(basinRainSummary(all72(56)).level, 0, '56 mm em 72 h ainda não avisa');

// o histórico: cada evento, na nossa escala (70% do CEMADEN, o pior caso), dá ao menos atenção; e a comparação aponta o próprio evento (ou um maior, parecido)
for (const ev of FLOOD_HISTORY.filter((e) => e.flood)) {
  const avg = eventRainAverage(ev);
  const s = basinRainSummary(all72(avg * OWN_SCALE));
  assert.ok(s.level >= 1, `${ev.id}: média de ${avg.toFixed(0)} mm (CEMADEN), mesmo na escala pessimista das nossas estações, deve ao menos dar atenção`);
  assert.ok(s.analog && s.analog.flood && s.analog.ratio >= 0.6, `${ev.id}: tem de se parecer com uma enchente registrada`);
}
assert.ok(FLOOD_HISTORY.filter((e) => e.flood).every((e) => eventRainAverage(e) > 100), 'toda enchente registrada teve média acima de 100 mm (CEMADEN)');
assert.ok(eventRainAverage(FLOOD_HISTORY.find((e) => !e.flood)!) < 100, 'a chuva sem enchente ficou abaixo de 100 mm');
const small = basinRainSummary(all72(56)).analog;
assert.ok(small && small.id === '2026-09-22' && small.ratio > 0.7 && small.ratio < 0.75, '56 mm em 72 h = cerca de 74% da chuva de 22/09 (ainda sem aviso)');
const ref = basinRainSummary(all72(40)).analog;
assert.ok(ref && !ref.flood, 'com 40 mm em 72 h o mais parecido é a chuva forte sem enchente de 01/05, que não é alarme');

// aviso: só quando sobe; primeira vez só memoriza
let m = planBasinRainMessage(basinRainSummary(all(45)), new Map(), NOW);
assert.equal(m.messages.length, 0);
m = planBasinRainMessage(basinRainSummary(all(45)), new Map([['chuva:bacia', '0|0|0']]), NOW);
assert.equal(m.messages.length, 1);
assert.match(m.messages[0].title, /🟠 Chuva forte na bacia/);
assert.match(m.messages[0].body, /Média de 45 mm em 24 h \(0 de 25 estações/);
m = planBasinRainMessage(basinRainSummary(all(45)), m.newState, NOW + 1000);
assert.equal(m.messages.length, 0, 'mesmo nível: não repete');
m = planBasinRainMessage(basinRainSummary(all(80)), m.newState, NOW + 2000);
assert.equal(m.messages.length, 1, 'atenção → alerta avisa na hora');
assert.match(m.messages[0].title, /🔴 Chuva muito forte/);

// aviso com a enchente comparada
m = planBasinRainMessage(basinRainSummary(all72(120)), new Map([['chuva:bacia', '0|0|0']]), NOW);
assert.equal(m.messages.length, 1);
assert.match(m.messages[0].title, /igual ou maior que a da enchente de 19\/06\/2025/);
assert.match(m.messages[0].body, /120 mm em 72 h/);

console.log('basin-rain.test OK');
