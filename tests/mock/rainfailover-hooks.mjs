// Gancho de resolução de módulos (só para o teste de integração da troca de fonte da chuva): troca o `node-cron` por um substituto que NÃO
// agenda por relógio; as tarefas ficam registradas em globalThis.__cronTasks e o teste as dispara quando quiser (sem esperar horas).
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'node-cron' && process.env.RAINTEST_CRON_SHIM_URL) {
    return { url: process.env.RAINTEST_CRON_SHIM_URL, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
