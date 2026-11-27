import assert from 'node:assert/strict';
import { planRioMessages, planRainMessages, isAllowedEndpoint } from '../services/push.service.js';

// --- rio ---
const city = (status: string, level = 14) => [{ slug: 'lajeado', name: 'Lajeado', status_level: status, current_level: level, attention_level: 15, alert_level: 17, flood_level: 19 }];
let r = planRioMessages(city('normal'), new Map());
assert.equal(r.messages.length, 0, 'primeira vez: só memoriza');
r = planRioMessages(city('atencao', 15.2), new Map([['rio:lajeado', 'normal']]));
assert.equal(r.messages.length, 1);
assert.match(r.messages[0].title, /🟡 Lajeado: Atenção ↑/);
assert.equal(r.messages[0].icon, '/push/push-atencao.png');
assert.match(r.messages[0].body, /15,20 m/);
assert.equal(planRioMessages(city('atencao'), new Map([['rio:lajeado', 'atencao']])).messages.length, 0, 'sem mudança: nada');
assert.equal(planRioMessages(city('normal'), new Map([['rio:lajeado', 'atencao']])).messages.length, 0, 'descida de atenção: silêncio');
r = planRioMessages(city('atencao', 16), new Map([['rio:lajeado', 'alerta']]));
assert.equal(r.messages.length, 1, 'descida de alerta: avisa');
assert.match(r.messages[0].title, /🟢 Lajeado: o rio baixou ↓/);
assert.equal(r.messages[0].icon, '/push/push-baixou.png');
r = planRioMessages(city('inundacao', 19.3), new Map([['rio:lajeado', 'alerta']]));
assert.match(r.messages[0].body, /inundação \(19,00 m\)/);
assert.match(r.messages[0].title, /🔴 Lajeado: Inundação/);
assert.equal(r.messages[0].icon, '/push/push-inundacao.png');

// --- chuva ---
const NOW = 1_800_000_000_000;
const st = (slug: string, o: any) => ({ slug, name: slug === 'vacaria' ? 'Vacaria' : 'Auler / Soledade', rain1h: 0, rain24h: 0, forecast72h: 0, ...o });
let c = planRainMessages([st('vacaria', { rain24h: 80 })], new Map(), NOW);
assert.equal(c.messages.length, 0, 'primeira vez: só memoriza');
c = planRainMessages([st('vacaria', { rain24h: 80 })], new Map([['chuva:vacaria', '0|0|0']]), NOW);
assert.equal(c.messages.length, 1);
assert.match(c.messages[0].title, /Chuva forte/);
assert.match(c.messages[0].body, /80 mm em 24 h/);
// mesma situação depois: nada
c = planRainMessages([st('vacaria', { rain24h: 85 })], c.newState, NOW + 3600_000);
assert.equal(c.messages.length, 0);
// piorou para alerta, mesmo dentro das 6 h: avisa
c = planRainMessages([st('vacaria', { rain24h: 120 })], c.newState, NOW + 2 * 3600_000);
assert.equal(c.messages.length, 1);
assert.match(c.messages[0].title, /🔴 Chuva muito forte/);
assert.equal(c.messages[0].icon, '/push/push-chuva.png');
// vai e volta em torno do limite dentro de 6 h: não repete
let s2 = planRainMessages([st('auler', { rain24h: 30 })], new Map([['chuva:auler', '0|0|0']]), NOW);
s2 = planRainMessages([st('auler', { rain24h: 55 })], s2.newState, NOW + 1000);
assert.equal(s2.messages.length, 1);
s2 = planRainMessages([st('auler', { rain24h: 40 })], s2.newState, NOW + 3600_000);
s2 = planRainMessages([st('auler', { rain24h: 55 })], s2.newState, NOW + 2 * 3600_000);
assert.equal(s2.messages.length, 0, 'oscilação dentro de 6 h não repete');
// vários pontos viram um aviso só
c = planRainMessages([st('vacaria', { rain24h: 60 }), st('auler', { rain1h: 25 })], new Map([['chuva:vacaria', '0|0|0'], ['chuva:auler', '0|0|0']]), NOW);
assert.equal(c.messages.length, 1);
assert.match(c.messages[0].title, /2 pontos/);

// --- endereços aceitos (proteção contra uso do servidor para chamar endereços internos) ---
assert.ok(isAllowedEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
assert.ok(isAllowedEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'));
assert.ok(isAllowedEndpoint('https://web.push.apple.com/abc'));
assert.ok(isAllowedEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x'));
assert.ok(!isAllowedEndpoint('http://fcm.googleapis.com/x'));
assert.ok(!isAllowedEndpoint('https://127.0.0.1/x'));
assert.ok(!isAllowedEndpoint('https://localhost:3000/x'));
assert.ok(!isAllowedEndpoint('https://fcm.googleapis.com.evil.com/x'));
assert.ok(!isAllowedEndpoint('https://169.254.169.254/latest/meta-data'));
console.log('push.test: tudo certo');
