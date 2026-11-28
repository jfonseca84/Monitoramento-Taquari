/**
 * Política de limite de requisições por IP e de concorrência.
 *
 * Antes: um único limite de 120 requisições/min por IP somando TODAS as rotas /api/*. Atrás de um mesmo IP
 * (operadora de celular, escola, empresa) só cabiam ~17 visitantes por minuto; os demais recebiam 429 mesmo lendo
 * dados já prontos no cache.
 *
 * Agora cada rota pertence a uma CLASSE, com contador e limite próprios:
 *  - public-cached : GET de leitura, sem parâmetro livre, servido do cache em memória (telemetria, cidades...).
 *                    Isento do limite de 120; mantém um teto alto só contra abuso de um único endereço.
 *  - param-cached  : GET de leitura com parâmetros (cidade, período...). Passa por validação e por cache com chave
 *                    limitada, mas o parâmetro é livre: limite próprio, mais folgado que o antigo.
 *  - download      : intervalo de datas livre (histórico em tabela/CSV): limite baixo.
 *  - costly        : assistente de IA (chama serviço pago): limite baixo por IP, global e de concorrência.
 *  - admin         : disparo de coleta, só administradores: limite rigoroso (barra tentativa em massa de token).
 *  - default       : qualquer outra rota /api/* ou método diferente de GET/HEAD: o limite original de 120/min.
 * Além disso, há um teto de requisições SIMULTÂNEAS por IP (protege contra conexões abertas em massa).
 * Tudo em memória; reinicia a cada deploy. Todos os valores podem ser ajustados por variável de ambiente.
 */

export type RouteClass = 'public-cached' | 'param-cached' | 'download' | 'costly' | 'admin' | 'default';

const envInt = (name: string, d: number): number => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : d;
};

export const WINDOW_MS = 60_000;

export const POLICY: Record<RouteClass, { perIpPerMin: number; globalPerMin?: number; maxConcurrentGlobal?: number }> = {
  'public-cached': { perIpPerMin: envInt('RL_PUBLIC_PER_MIN', 6000) },
  'param-cached': { perIpPerMin: envInt('RL_PARAM_PER_MIN', 300) },
  // Tetos GLOBAIS (somando todos os IPs): protegem quando o IP é forjado e cada pedido parece vir de um endereço novo
  download: { perIpPerMin: envInt('RL_DOWNLOAD_PER_MIN', 60), globalPerMin: envInt('RL_DOWNLOAD_GLOBAL_PER_MIN', 1200) },
  costly: { perIpPerMin: envInt('RL_COSTLY_PER_MIN', 10), globalPerMin: envInt('RL_COSTLY_GLOBAL_PER_MIN', 120), maxConcurrentGlobal: envInt('RL_COSTLY_CONCURRENT', 8) },
  admin: { perIpPerMin: envInt('RL_ADMIN_PER_MIN', 10), globalPerMin: envInt('RL_ADMIN_GLOBAL_PER_MIN', 30) },
  default: { perIpPerMin: envInt('RL_DEFAULT_PER_MIN', 120) }
};
/** Chamadas ao assistente de IA (serviço pago) por dia, somando todos os IPs: limita o custo máximo mesmo sob ataque */
export const COSTLY_DAILY_MAX = envInt('RL_COSTLY_DAILY', 3000);
let costlyDay = { day: '', n: 0 };

/** Requisições /api/* em andamento ao mesmo tempo no processo inteiro (acima disso: 503 imediato, sem trabalho) */
export const MAX_INFLIGHT_GLOBAL = envInt('RL_GLOBAL_CONCURRENT', 2000);
/** Requisições simultâneas por IP (todas as rotas /api/*) */
export const MAX_CONCURRENT_PER_IP = envInt('RL_CONCURRENT_PER_IP', 200);

/** GET sem parâmetro livre, resposta pronta no cache em memória do servidor */
export const PUBLIC_CACHED_ROUTES = [
  '/api/epoch',
  '/api/telemetry', '/api/bootstrap', '/api/cities', '/api/news', '/api/alerts',
  '/api/site-config', '/api/dam-flow', '/api/river-flow', '/api/headwater-rain', '/api/basin-rain', '/api/flood-history',
  // Chuva na bacia: respostas prontas do cache em memória; o bloco do radar tem parâmetros, mas só aceita a lista fechada de quadros/blocos
  '/api/rain-forecast', '/api/rain-radar', '/api/rain-radar-tile'
];
/** GET com parâmetros (cidade, período...) em cache com chave limitada */
export const PARAM_CACHED_ROUTES = [
  '/api/history/series', '/api/history', '/api/weather', '/api/weather-models', '/api/weather-series',
  '/api/river-flow-history', '/api/weather-history', '/api/dam-history', '/api/flood-events'
];
const DOWNLOAD_ROUTES = ['/api/history/readings'];
const COSTLY_ROUTES = ['/api/chat', '/api/gemini/chat'];
const ADMIN_ROUTES = ['/api/news/collect'];

export function classifyRoute(method: string | undefined, pathname: string): RouteClass {
  if (COSTLY_ROUTES.includes(pathname)) return 'costly';
  if (ADMIN_ROUTES.includes(pathname)) return 'admin';
  const readOnly = method === 'GET' || method === 'HEAD';
  if (!readOnly) return 'default';
  if (PUBLIC_CACHED_ROUTES.includes(pathname)) return 'public-cached';
  if (PARAM_CACHED_ROUTES.includes(pathname)) return 'param-cached';
  if (DOWNLOAD_ROUTES.includes(pathname)) return 'download';
  return 'default';
}

// ------------------------------------------------------------------------------------------------
const MAX_TRACKED = 200_000;
const hits = new Map<string, { count: number; windowStart: number }>();
const globalHits = new Map<RouteClass, { count: number; windowStart: number }>();
const inflightByIp = new Map<string, number>();
const inflightGlobal = new Map<RouteClass, number>();
const limited: Record<string, number> = {};
let inflightTotal = 0;
let inflightPeak = 0;

function bump(map: Map<string, { count: number; windowStart: number }>, key: string, now: number): number {
  const e = map.get(key);
  if (!e || now - e.windowStart > WINDOW_MS) {
    map.set(key, { count: 1, windowStart: now });
    return 1;
  }
  return ++e.count;
}

export interface Verdict {
  allowed: boolean;
  klass: RouteClass;
  reason?: 'ip-rate' | 'ip-concurrency' | 'global-rate' | 'global-concurrency' | 'process-concurrency';
  status?: 429 | 503;
  retryAfter?: number;
  /** Chamar quando a resposta terminar (libera os contadores de simultaneidade) */
  release?: () => void;
}

/** Decide se a requisição pode seguir. Se allowed, chame `release()` quando a resposta acabar. */
/** `scale` multiplica os limites POR IP (usado só pelo grupo "sem-ip", quando o visitante não pôde ser identificado). */
export function checkRequest(ip: string, method: string | undefined, pathname: string, scale = 1): Verdict {
  const klass = classifyRoute(method, pathname);
  const pol = POLICY[klass];
  const now = Date.now();

  if (hits.size > MAX_TRACKED) {
    for (const [k, v] of hits) if (now - v.windowStart > WINDOW_MS) hits.delete(k);
    if (hits.size > MAX_TRACKED) hits.clear();
  }
  const deny = (reason: NonNullable<Verdict['reason']>, status: 429 | 503, retryAfter = 60): Verdict => {
    limited[`${klass}:${reason}`] = (limited[`${klass}:${reason}`] || 0) + 1;
    return { allowed: false, klass, reason, status, retryAfter };
  };

  if (bump(hits, `${klass}|${ip}`, now) > pol.perIpPerMin * scale) return deny('ip-rate', 429);
  if (klass === 'costly') {
    const day = new Date(now).toISOString().slice(0, 10);
    if (costlyDay.day !== day) costlyDay = { day, n: 0 };
    if (++costlyDay.n > COSTLY_DAILY_MAX) return deny('global-rate', 429, 3600);
  }
  if (pol.globalPerMin) {
    const g = globalHits.get(klass);
    if (!g || now - g.windowStart > WINDOW_MS) globalHits.set(klass, { count: 1, windowStart: now });
    else if (++g.count > pol.globalPerMin) return deny('global-rate', 429);
  }
  if (inflightTotal >= MAX_INFLIGHT_GLOBAL) return deny('process-concurrency', 503, 2);
  if ((inflightByIp.get(ip) || 0) >= MAX_CONCURRENT_PER_IP * scale) return deny('ip-concurrency', 429, 5);
  if (pol.maxConcurrentGlobal && (inflightGlobal.get(klass) || 0) >= pol.maxConcurrentGlobal) return deny('global-concurrency', 503, 5);

  inflightByIp.set(ip, (inflightByIp.get(ip) || 0) + 1);
  inflightTotal++;
  if (inflightTotal > inflightPeak) inflightPeak = inflightTotal;
  if (pol.maxConcurrentGlobal) inflightGlobal.set(klass, (inflightGlobal.get(klass) || 0) + 1);
  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    inflightTotal = Math.max(0, inflightTotal - 1);
    const n = (inflightByIp.get(ip) || 1) - 1;
    if (n <= 0) inflightByIp.delete(ip); else inflightByIp.set(ip, n);
    if (pol.maxConcurrentGlobal) inflightGlobal.set(klass, Math.max(0, (inflightGlobal.get(klass) || 1) - 1));
  };
  return { allowed: true, klass, release };
}

export function rateLimitStats() {
  return {
    policy: Object.fromEntries(Object.entries(POLICY).map(([k, v]) => [k, { ...v }])),
    maxConcurrentPerIp: MAX_CONCURRENT_PER_IP,
    maxInflightGlobal: MAX_INFLIGHT_GLOBAL,
    costlyToday: costlyDay.n,
    costlyDailyMax: COSTLY_DAILY_MAX,
    inflightNow: inflightTotal,
    inflightPeak,
    trackedIps: hits.size,
    inflightIps: inflightByIp.size,
    rejected: { ...limited }
  };
}

// Evita que os mapas cresçam com IPs que não voltam mais
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (now - v.windowStart > WINDOW_MS * 5) hits.delete(k);
}, 5 * 60_000).unref();
