// Só o servidor (o Supabase falso já está no ar): usado para derrubar e subir o servidor durante o teste da atualização automática.
const lib = await import('./lib.mjs');
const w = await lib.startWorker({ VERSION_POLL_MS: '3000', TELEMETRY_TTL_MS: '5000' });
console.log(`WORKER_READY http://127.0.0.1:${w.port}`);
setInterval(() => {}, 1 << 30);
