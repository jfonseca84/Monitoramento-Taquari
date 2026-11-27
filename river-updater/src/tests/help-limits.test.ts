import assert from 'node:assert/strict';
import { SupabaseService } from '../services/supabase.service.js';
import { HelpService } from '../services/help.service.js';

// Banco falso em memória: só o que o serviço usa (select com contagem, eq, gte, insert)
const rows: any[] = [];
const fake = {
  from(_table: string) {
    const filters: Array<(r: any) => boolean> = [];
    let counting = false;
    const b: any = {
      select(_c: string, opts?: { count?: string; head?: boolean }) { counting = !!opts?.count; return b; },
      eq(col: string, v: any) { filters.push((r) => r[col] === v); return b; },
      gte(col: string, v: string) { filters.push((r) => r[col] >= v); return b; },
      insert(row: any) {
        if (rows.some((r) => r.protocol === row.protocol)) return Promise.resolve({ error: { message: 'duplicate key' } });
        rows.push({ ...row, created_at: new Date().toISOString() });
        return Promise.resolve({ error: null });
      },
      then(resolve: any) { const n = rows.filter((r) => filters.every((f) => f(r))).length; resolve({ count: counting ? n : undefined, data: null, error: null }); }
    };
    return b;
  }
};
(SupabaseService as any).getClient = () => fake;

const input = (n: number) => ({ name: 'Teste', whatsapp: `(51) 9999${n}-8888`, latitude: -29.46, longitude: -51.96, consent: true });

const run = async () => {
  // até 3 por hora do mesmo aparelho/rede
  for (let i = 1; i <= 3; i++) {
    const r = await HelpService.create(input(i), '203.0.113.9', 'teste');
    assert.ok(r.ok, `pedido ${i} deveria passar`);
    assert.match((r as any).protocol, /^[A-HJ-NP-Z2-9]{6}$/);
  }
  const blocked = await HelpService.create(input(4), '203.0.113.9', 'teste');
  assert.ok(!blocked.ok && (blocked as any).status === 429, 'o 4º pedido do mesmo aparelho na hora é barrado');
  assert.match((blocked as any).error, /199/, 'a recusa lembra do 199');
  // outro aparelho segue normal
  assert.ok((await HelpService.create(input(5), '203.0.113.10', 'teste')).ok, 'outro aparelho não é afetado');
  // o mesmo WhatsApp de aparelhos diferentes: até 3 por hora
  const same = (i: number) => HelpService.create({ ...input(7), name: `Outro ${i}` }, `198.51.100.${i}`, 'teste');
  assert.ok((await same(1)).ok && (await same(2)).ok && (await same(3)).ok);
  const b2 = await same(4);
  assert.ok(!b2.ok && (b2 as any).status === 429, 'o mesmo WhatsApp é barrado depois de 3 pedidos na hora');
  // o IP em si nunca é gravado
  assert.ok(rows.every((r) => !JSON.stringify(r).includes('203.0.113.9')), 'o IP não é gravado, só o resumo');
  console.log('help-limits.test: tudo certo');
};
run();
