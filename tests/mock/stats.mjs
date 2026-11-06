// Mostra (ou zera com --reset) os contadores do Supabase falso.
//   node tests/mock/stats.mjs            resumo legível
//   node tests/mock/stats.mjs --reset    zera os contadores
//   node tests/mock/stats.mjs --assert-anon-zero   falha (código 1) se o navegador consultou o banco
const base = process.env.MOCK_URL || 'http://127.0.0.1:54321';
const arg = process.argv[2];

if (arg === '--reset') {
  await fetch(`${base}/__reset`);
  console.log('Contadores zerados.');
  process.exit(0);
}

const s = await (await fetch(`${base}/__stats`)).json();
const line = (name, b) =>
  `${name.padEnd(10)} leituras=${String(b.reads).padStart(4)}  escritas=${String(b.writes).padStart(3)}  tempo-real=${String(b.realtime).padStart(3)}  ` +
  `tabelas: ${Object.entries(b.byTable).map(([t, n]) => `${t}×${n}`).join(', ') || '-'}`;

console.log(`Desde ${s.since}`);
console.log(line('NAVEGADOR', s.anon));
console.log(line('SERVIDOR', s.service));
if (s.unknown.reads + s.unknown.writes > 0) console.log(line('DESCONHEC.', s.unknown));

if (arg === '--assert-anon-zero') {
  const bad = s.anon.reads + s.anon.writes + s.anon.realtime;
  if (bad > 0) {
    console.error(`\nFALHOU: o navegador fez ${s.anon.reads} leitura(s), ${s.anon.writes} escrita(s) e ${s.anon.realtime} conexão(ões) em tempo real.`);
    process.exit(1);
  }
  console.log('\nOK: nenhuma consulta direta do navegador ao Supabase.');
}
