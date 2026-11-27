import assert from 'node:assert/strict';
import { normalizeWhatsapp, validateHelp, hashIp } from '../services/help.service.js';

assert.equal(normalizeWhatsapp('(51) 99999-8888'), '5551999998888');
assert.equal(normalizeWhatsapp('+55 51 99999-8888'), '5551999998888');
assert.equal(normalizeWhatsapp('51999998888'), '5551999998888');
assert.equal(normalizeWhatsapp('5133334444'), '555133334444', 'fixo com DDD também vale');
assert.equal(normalizeWhatsapp('1234'), null);
assert.equal(normalizeWhatsapp('(51) 89999-8888'), null, 'celular precisa do 9');
assert.equal(normalizeWhatsapp('(05) 99999-8888'), null, 'DDD inválido');
assert.equal(normalizeWhatsapp('abc'), null);

const ok = { name: '  Maria  da Silva ', whatsapp: '(51) 99999-8888', message: 'Água entrando em casa', latitude: -29.46, longitude: -51.96, accuracy: 18.4, consent: true };
let r = validateHelp(ok);
assert.ok(r.ok);
if (r.ok) { assert.equal(r.value.name, 'Maria da Silva'); assert.equal(r.value.latitude, -29.46); assert.equal(r.value.accuracy_m, 18.4); }
assert.ok(!validateHelp({ ...ok, consent: false }).ok, 'sem concordância não envia');
assert.ok(!validateHelp({ ...ok, name: ' ' }).ok);
assert.ok(!validateHelp({ ...ok, whatsapp: '123' }).ok);
assert.ok(!validateHelp({ ...ok, latitude: undefined, longitude: undefined }).ok, 'sem posição nem endereço');
assert.ok(validateHelp({ ...ok, latitude: undefined, longitude: undefined, address: 'Rua das Flores 10, Centro' }).ok, 'endereço digitado vale');
assert.ok(!validateHelp({ ...ok, latitude: 999, longitude: 0, address: '' }).ok, 'coordenada inválida');
assert.ok(!validateHelp({ ...ok, website: 'http://spam' }).ok, 'campo-isca de robô');
r = validateHelp({ ...ok, message: 'x'.repeat(900) });
assert.ok(r.ok && r.value.message!.length === 500, 'mensagem limitada a 500');
r = validateHelp({ ...ok, name: 'Ana\u0000\n<script>' });
assert.ok(r.ok && !/[\u0000\n]/.test(r.value.name), 'caracteres de controle removidos');
assert.notEqual(hashIp('1.2.3.4'), hashIp('1.2.3.5'));
assert.ok(!hashIp('1.2.3.4').includes('1.2.3.4'));
console.log('help.test: tudo certo');
