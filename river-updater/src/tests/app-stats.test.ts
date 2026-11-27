import assert from 'node:assert/strict';
import { SupabaseService } from '../services/supabase.service.js';
import { AppStatsService, platformOf, isDeviceId } from '../services/app-stats.service.js';

assert.equal(platformOf('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120'), 'android');
assert.equal(platformOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari'), 'ios');
assert.equal(platformOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120'), 'desktop');
assert.equal(platformOf('curl/8'), 'outro');
assert.ok(isDeviceId('3f1c2b6e-8a47-4d3e-9b2a-1c5d7e9f0a11'));
assert.ok(!isDeviceId('abc') && !isDeviceId(undefined) && !isDeviceId("3f1c2b6e-8a47-4d3e-9b2a-1c5d7e9f0a11'; drop table x"));

// Banco falso em memória: select/maybeSingle e upsert
const rows = new Map<string, any>();
(SupabaseService as any).getClient = () => ({
  from: () => {
    let id = '';
    const b: any = {
      select: () => b,
      eq: (_c: string, v: string) => { id = v; return b; },
      maybeSingle: () => Promise.resolve({ data: rows.get(id) ?? null }),
      upsert: (r: any) => { rows.set(r.device_id, { ...(rows.get(r.device_id) ?? {}), ...r }); return Promise.resolve({ error: null }); }
    };
    return b;
  }
});

const ID = '3f1c2b6e-8a47-4d3e-9b2a-1c5d7e9f0a11';
const T0 = 1_800_000_000_000;
const run = async () => {
  assert.ok(!(await AppStatsService.ping({ deviceId: 'x', event: 'open' }, 'Android', T0)), 'código inválido é recusado');
  assert.ok(await AppStatsService.ping({ deviceId: ID, event: 'open' }, 'Mozilla/5.0 (Linux; Android 14)', T0));
  let r = rows.get(ID);
  assert.equal(r.opens, 1); assert.equal(r.platform, 'android'); assert.ok(r.first_app_open); assert.equal(r.installed_at, null);
  // outra abertura dentro de 10 min não grava de novo
  assert.ok(await AppStatsService.ping({ deviceId: ID, event: 'open' }, 'Android', T0 + 60_000));
  assert.equal(rows.get(ID).opens, 1, 'abertura repetida em menos de 10 min não conta de novo');
  // depois de 10 min conta
  assert.ok(await AppStatsService.ping({ deviceId: ID, event: 'open' }, 'Android', T0 + 11 * 60_000));
  assert.equal(rows.get(ID).opens, 2);
  // instalação grava a data e não zera nada
  assert.ok(await AppStatsService.ping({ deviceId: ID, event: 'installed' }, 'Android', T0 + 12 * 60_000));
  r = rows.get(ID);
  assert.ok(r.installed_at); assert.equal(r.opens, 2);
  // nada de dados pessoais
  assert.deepEqual(Object.keys(r).sort(), ['device_id', 'first_app_open', 'installed_at', 'last_app_open', 'opens', 'platform', 'updated_at']);
  console.log('app-stats.test: tudo certo');
};
run();
