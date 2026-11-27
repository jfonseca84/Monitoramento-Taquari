// Sobe tudo para ver o Centro de Análises com dados FICTÍCIOS: Supabase falso (MOCK_ANALISES=1) + servidor (worker) + vite na porta 3002.
//   node tests/mock/dev-analises.mjs
process.env.MOCK_ANALISES = '1';
process.env.MOCK_PERSIST = '1';
const lib = await import('./lib.mjs');
await lib.startMock();
const w = await lib.startWorker();
console.log(`worker http://127.0.0.1:${w.port}`);
lib.start(['vite', '--host', '127.0.0.1', '--port', '3002', '--strictPort'], {
  VITE_SUPABASE_URL: lib.MOCK_URL, VITE_SUPABASE_ANON_KEY: 'anon-key-test', DEV_API_TARGET: `http://127.0.0.1:${w.port}`,
});
await lib.waitFor('http://127.0.0.1:3002/');
console.log('VITE_READY http://127.0.0.1:3002');
setInterval(() => {}, 1 << 30);
