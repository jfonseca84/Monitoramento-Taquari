// Substituto do node-cron para o teste de integração: guarda as tarefas e deixa o teste dispará-las sob demanda.
const tasks = (globalThis.__cronTasks ||= []);
export function schedule(expr, fn) {
  const t = { expr, fn, stopped: false, stop() { this.stopped = true; }, start() { this.stopped = false; }, destroy() { this.stopped = true; } };
  tasks.push(t);
  return t;
}
export function validate() { return true; }
export class ScheduledTask {}
export default { schedule, validate };
