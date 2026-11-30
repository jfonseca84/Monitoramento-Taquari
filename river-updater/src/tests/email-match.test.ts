import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { casarEmail, escaparLike } from '../services/email-match.js';

/** Correção preventiva: a comparação de e-mail do administrador não pode tratar %, _ e * como curingas. */

/** Construtor de consulta falso: só registra qual filtro foi usado e com qual valor. */
const falso = () => {
  const chamadas: { metodo: string; coluna: string; valor: string }[] = [];
  const q: any = {
    ilike: (coluna: string, valor: string) => { chamadas.push({ metodo: 'ilike', coluna, valor }); return q; },
    eq: (coluna: string, valor: string) => { chamadas.push({ metodo: 'eq', coluna, valor }); return q; }
  };
  return { q, chamadas };
};

test('e-mail comum: ilike com o mesmo texto (sem diferença entre maiúsculas e minúsculas)', () => {
  const { q, chamadas } = falso();
  casarEmail(q, '  Admin@Provedor.com ');
  assert.deepEqual(chamadas, [{ metodo: 'ilike', coluna: 'email', valor: 'Admin@Provedor.com' }]);
});

test('% e _ são escapados com barra invertida (viram texto, não curinga)', () => {
  assert.equal(escaparLike('adm_n@x.com'), 'adm\\_n@x.com');
  assert.equal(escaparLike('%@x.com'), '\\%@x.com');
  assert.equal(escaparLike('a\\b@x.com'), 'a\\\\b@x.com');
  assert.equal(escaparLike('joao.silva@x.com'), 'joao.silva@x.com', 'e-mail sem caracteres especiais não muda');
  const { q, chamadas } = falso();
  casarEmail(q, 'joao_silva@x.com');
  assert.deepEqual(chamadas, [{ metodo: 'ilike', coluna: 'email', valor: 'joao\\_silva@x.com' }]);
});

test('e-mail com * usa comparação exata (eq), porque * não tem escape no PostgREST', () => {
  const { q, chamadas } = falso();
  casarEmail(q, 'a*b@x.com');
  assert.deepEqual(chamadas, [{ metodo: 'eq', coluna: 'email', valor: 'a*b@x.com' }]);
});

test('o padrão gerado, usado como ILIKE do Postgres, não casa com e-mail de outra pessoa', () => {
  // Simula o ILIKE do Postgres (barra invertida escapa; % e _ são curingas) para provar a diferença
  const ilike = (texto: string, padrao: string): boolean => {
    let re = '^';
    for (let i = 0; i < padrao.length; i++) {
      const c = padrao[i];
      if (c === '\\' && i + 1 < padrao.length) { re += padrao[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
      re += c === '%' ? '.*' : c === '_' ? '.' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(re + '$', 'i').test(texto);
  };
  const admin = 'admin@provedor.com';
  assert.equal(ilike(admin, 'adm_n@provedor.com'), true, 'sem escape, o _ casaria com outro e-mail (era o problema)');
  assert.equal(ilike(admin, escaparLike('adm_n@provedor.com')), false, 'com escape não casa');
  assert.equal(ilike(admin, '%@provedor.com'), true, 'sem escape, o % casaria com qualquer administrador do provedor');
  assert.equal(ilike(admin, escaparLike('%@provedor.com')), false);
  assert.equal(ilike(admin, escaparLike('ADMIN@Provedor.com')), true, 'o próprio administrador continua entrando, mesmo com maiúsculas');
});

test('GUARDA: nenhum ilike("email", ...) sem escape no código do servidor e do site', () => {
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const achados: string[] = [];
  const varrer = (dir: string) => {
    for (const nome of fs.readdirSync(dir, { withFileTypes: true })) {
      if (nome.name === 'node_modules' || nome.name === 'dist' || nome.name === '.git' || nome.name === 'tests') continue;
      const p = path.join(dir, nome.name);
      if (nome.isDirectory()) { varrer(p); continue; }
      if (!/\.(ts|tsx)$/.test(nome.name)) continue;
      fs.readFileSync(p, 'utf8').split('\n').forEach((linha, i) => {
        if (!/\.ilike\(\s*['"]email['"]/.test(linha)) return;
        if (p.endsWith('email-match.ts')) return; // o próprio comparador seguro
        if (!/replace\(\/\[\\\\%_\]\/g/.test(linha)) achados.push(`${path.relative(raiz, p)}:${i + 1}`);
      });
    }
  };
  varrer(path.join(raiz, 'river-updater', 'src'));
  varrer(path.join(raiz, 'src'));
  assert.deepEqual(achados, [], `ilike de e-mail sem escape em: ${achados.join(', ')}`);
});
