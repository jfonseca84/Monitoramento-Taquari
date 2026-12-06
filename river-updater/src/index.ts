import http from 'http';
import fs from 'fs';
import crypto from 'crypto';
import path from 'path';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { LoggerService } from './logs/logger.service.js';
import { gatesSnapshot } from './services/source-gates.js';
import { SupabaseService } from './services/supabase.service.js';
import { CronService } from './scheduler/cron.service.js';
import { HEADWATER_SLUGS } from './collectors/river.collector.js';
import { BASIN_SLUGS, basinRainSummary } from './services/basin-rain.js';
import { FLOOD_HISTORY, PEAK_LABELS } from './data/floodHistory.js';
import { HealthService, STATION_STALE_MINUTES } from './services/health.service.js';
import { checkRequest, rateLimitStats } from './services/ratelimit.service.js';
import { publicCacheRefreshSafe, browserOnlyCache } from './services/cache-policy.js';
import { sendRainTile } from './services/rain-http.js';
import { RainGridService } from './services/rain-grid.service.js';
import { RainRadarService } from './services/rain-radar.service.js';
import { AlertService } from './services/alert.service.js';
import { PushService } from './services/push.service.js';
import { HelpService } from './services/help.service.js';
import { PainelService } from './services/painel.service.js';
import { ehRotaSos, tratarRotaSos } from './services/sos.routes.js';
import { casarEmail } from './services/email-match.js';
import { AppStatsService } from './services/app-stats.service.js';
import { MonitorService } from './services/monitor.service.js';
import { resolveClientIpMemo, configFromEnv, bucketKey, isUnattributed } from './services/clientip.service.js';
import { CacheService } from './services/cache.service.js';
import { sendJson, sendStaticCompressed, isCompressibleStatic, etagMatches } from './services/http-respond.js';
import { WeatherCacheService } from './services/weather-cache.service.js';
import { WeatherModelsService } from './services/weather-models.service.js';
import { AnalysisService } from './services/analysis.service.js';
import { AnalysisExtraService } from './services/analysis-extra.service.js';
import { startAnalysisWarmup } from './services/analysis-warm.js';
import { ProjectionLogService } from './services/projection-log.service.js';
import { NewsCollector } from './collectors/news.collector.js';

// Carrega variáveis de ambiente locais sem sobrescrever as variáveis injetadas na Railway
try {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  dotenv.config({ path: path.resolve(__dirname, '../.env') });
  dotenv.config({ path: path.resolve(process.cwd(), 'river-updater/.env') });
  dotenv.config({ path: path.resolve(process.cwd(), '.env') });
} catch {
  dotenv.config();
}

const PORT = Number(process.env.PORT) || 3000;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

// Disparo manual de coleta: só administradores logados. O painel envia o token da sessão do Supabase
// (Authorization: Bearer); aqui ele é validado e conferido na tabela admin_users. O cron não passa
// por esta rota, chama o NewsCollector direto.
async function isAdminRequest(req: http.IncomingMessage): Promise<boolean> {
  const auth = String(req.headers['authorization'] || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return false;
  try {
    const client = SupabaseService.getClient();
    const { data, error } = await client.auth.getUser(token);
    if (error || !data?.user) return false;
    const email = (data.user.email || '').toLowerCase().trim();
    const { data: byUid } = await client.from('admin_users').select('id').eq('user_id', data.user.id).maybeSingle();
    if (byUid) return true;
    if (!email) return false;
    const { data: byEmail } = await casarEmail(client.from('admin_users').select('id'), email).maybeSingle();
    return !!byEmail;
  } catch {
    return false;
  }
}

// Lê o corpo JSON de um POST (limite de tamanho). Devolve null se grande demais ou inválido (a resposta de erro já foi enviada).
function readJsonBody(req: http.IncomingMessage, res: http.ServerResponse, maxBytes: number): Promise<any | null> {
  return new Promise((resolve) => {
    let body = '';
    let tooBig = false;
    const fail = (status: number, error: string) => {
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
        res.end(JSON.stringify({ error }));
      }
      resolve(null);
    };
    req.on('data', (chunk) => {
      if (tooBig) return;
      body += chunk;
      if (body.length > maxBytes) { tooBig = true; fail(413, 'Pedido grande demais'); req.destroy(); }
    });
    req.on('end', () => {
      if (tooBig) return;
      try { resolve(JSON.parse(body || '{}')); } catch { fail(400, 'Pedido inválido'); }
    });
    req.on('error', () => resolve(null));
  });
}

// Contadores de requisições (aparecem em /health): quantas por segundo, por status (200, 304, 429...) e por rota.
// Servem para acompanhar a carga real e o quanto o cache e o 304 estão poupando. Chaves limitadas (sem crescer).
const httpStats = {
  since: Date.now(),
  total: 0,
  byStatus: {} as Record<string, number>,
  byRoute: new Map<string, { n: number; s304: number; s5xx: number }>(),
  /** Últimas respostas 5xx (rota SEM query string, método, status, duração): o painel da Railway só mostra contagens por janela */
  recent5xx: [] as Array<{ at: string; method: string; route: string; status: number; ms: number }>,
  log5xxStamp: 0,
  log5xxCount: 0,
  perSec: new Uint32Array(60),
  perSecStamp: new Float64Array(60)
};
function recordHttp(pathname: string, status: number, method = 'GET', ms = 0): void {
  httpStats.total++;
  const st = String(status);
  httpStats.byStatus[st] = (httpStats.byStatus[st] || 0) + 1;
  const route = pathname.startsWith('/api/') ? pathname : pathname === '/health' ? '/health' : 'site';
  let r = httpStats.byRoute.get(route);
  if (!r && httpStats.byRoute.size < 60) {
    r = { n: 0, s304: 0, s5xx: 0 };
    httpStats.byRoute.set(route, r);
  }
  if (r) {
    r.n++;
    if (status === 304) r.s304++;
    if (status >= 500) r.s5xx++;
  }
  if (status >= 500) {
    // Identifica a rota de cada 5xx. A rota é só o caminho (sem parâmetros, que podem trazer ids); no máximo 20 linhas por minuto no log
    const entry = { at: new Date().toISOString(), method, route, status, ms };
    httpStats.recent5xx.push(entry);
    if (httpStats.recent5xx.length > 20) httpStats.recent5xx.shift();
    const minute = Math.floor(Date.now() / 60000);
    if (httpStats.log5xxStamp !== minute) { httpStats.log5xxStamp = minute; httpStats.log5xxCount = 0; }
    if (httpStats.log5xxCount++ < 20) LoggerService.warn('HTTP', JSON.stringify({ evento: 'resposta_5xx', metodo: method, rota: route, status, ms }));
  }
  const sec = Math.floor(Date.now() / 1000);
  const i = sec % 60;
  if (httpStats.perSecStamp[i] !== sec) {
    httpStats.perSecStamp[i] = sec;
    httpStats.perSec[i] = 0;
  }
  httpStats.perSec[i]++;
}
function httpStatsSummary() {
  const nowSec = Math.floor(Date.now() / 1000);
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < 60; i++) {
    if (nowSec - httpStats.perSecStamp[i] < 60) {
      sum += httpStats.perSec[i];
      if (httpStats.perSec[i] > peak) peak = httpStats.perSec[i];
    }
  }
  return {
    sinceSeconds: Math.round((Date.now() - httpStats.since) / 1000),
    total: httpStats.total,
    byStatus: httpStats.byStatus,
    last60s: { requests: sum, avgPerSecond: Number((sum / 60).toFixed(1)), peakPerSecond: peak },
    routes: Object.fromEntries(Array.from(httpStats.byRoute.entries()).sort((a, b) => b[1].n - a[1].n).slice(0, 25)),
    recent5xx: httpStats.recent5xx
  };
}

// Rotas que recebem id de cidade por parâmetro (o parâmetro, ou lista separada por vírgula no caso de "hw")
const CITY_PARAMS: Record<string, string[]> = {
  '/api/history/series': ['cityId'], '/api/history': ['cityId'], '/api/history/readings': ['cityId'],
  '/api/weather-series': ['cityId'], '/api/river-flow-history': ['cityId'], '/api/weather-history': ['cityId'],
  '/api/flood-events': ['cityId'], '/api/weather': ['city', 'hw'], '/api/weather-models': ['city', 'hw'],
  '/api/analise/estacao': ['cityId'], '/api/analise/previsao-chuva': ['cityId']
};
/**
 * Cache-Control das leituras públicas: frescor CURTO (max-age) + última cópia válida por 6 h se a origem falhar (stale-if-error).
 * Sem s-maxage/proxy-revalidate/must-revalidate: a Cloudflare IGNORA o stale-if-error quando qualquer um deles existe.
 * O mesmo max-age vale para o navegador e para a borda.
 */
const pub = publicCacheRefreshSafe;
const MAX_CITY_IDS_PER_REQUEST = 40;
const MAX_CHAT_BODY_BYTES = Number(process.env.MAX_CHAT_BODY_BYTES) > 0 ? Number(process.env.MAX_CHAT_BODY_BYTES) : 32 * 1024;
const CLIENT_IP_CONFIG = configFromEnv();
const UNATTRIBUTED_SCALE = Number(process.env.RL_UNATTRIBUTED_SCALE) > 0 ? Number(process.env.RL_UNATTRIBUTED_SCALE) : 50;
// Como o IP do visitante foi obtido (contadores no /health) e, só com CLIENT_IP_DIAG=1, as 5 primeiras amostras (IPs mascarados, só em memória/log do processo)
const clientIpStats = { bySource: {} as Record<string, number>, unattributed: 0, suspicious: 0, samples: 0 };
function maskIp(v: unknown): string { return String(v ?? '').replace(/(\d+\.\d+\.)\d+\.\d+/g, '$1x.x').replace(/([0-9a-f]+:[0-9a-f]+:)[0-9a-f:]+/gi, '$1x'); }
function recordClientIp(req: http.IncomingMessage, source: string, unattributed: boolean, suspicious: boolean): void {
  clientIpStats.bySource[source] = (clientIpStats.bySource[source] || 0) + 1;
  if (unattributed) clientIpStats.unattributed++;
  if (suspicious) clientIpStats.suspicious++;
  if (process.env.CLIENT_IP_DIAG === '1' && clientIpStats.samples < 5) {
    clientIpStats.samples++;
    LoggerService.info('CLIENT-IP', `amostra ${clientIpStats.samples}/5 | conexão=${maskIp(req.socket.remoteAddress)} | xff=${maskIp(req.headers['x-forwarded-for'])} | x-real-ip=${maskIp(req.headers['x-real-ip'])} | cf-connecting-ip=${req.headers['cf-connecting-ip'] ? 'presente' : 'ausente'} | origem=${source} | sem-ip=${unattributed}`);
  }
}
function cityIdsOf(pathname: string, url: URL, method: string | undefined): string[] {
  const params = CITY_PARAMS[pathname];
  if (!params || (method !== 'GET' && method !== 'HEAD')) return [];
  const ids: string[] = [];
  for (const p of params) for (const v of (url.searchParams.get(p) || '').split(',')) if (v.trim()) ids.push(v.trim());
  return Array.from(new Set(ids)).slice(0, MAX_CITY_IDS_PER_REQUEST);
}

function startHttpServer() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const publicDir = path.resolve(process.cwd(), 'public');

  const handleRequest = (req: http.IncomingMessage, res: http.ServerResponse, gated = false): void => {
    const rawUrl = req.url || '/';
    const parsedUrl = new URL(rawUrl, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;
    const reqStart = Date.now();
    if (!gated) res.on('finish', () => recordHttp(pathname, res.statusCode, req.method || 'GET', Date.now() - reqStart));

    // Headers CORS padrão
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

    // APIs e health-check são para o site, não para buscadores: robots.txt só pede, este header
    // faz o Google/Bing retirarem essas respostas JSON do índice.
    if (pathname.startsWith('/api/') || pathname === '/health') {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }

    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && !(req.method === 'POST' && (pathname.startsWith('/api/sos/') || pathname === '/api/chat' || pathname === '/api/gemini/chat' || pathname === '/api/push/subscribe' || pathname === '/api/push/unsubscribe' || pathname === '/api/help/request' || pathname === '/api/app/ping' || pathname === '/api/admin/help/update' || pathname === '/api/admin/painel/links' || pathname === '/api/admin/painel/links/revoke' || pathname === '/api/admin/push/subscribe' || pathname === '/api/admin/push/unsubscribe'))) {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Allow: 'GET, HEAD, OPTIONS' });
      res.end(JSON.stringify({ error: 'Método não permitido' }));
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Limite por IP e controle de concorrência, por CLASSE de rota (ver services/ratelimit.service.ts):
    // GETs públicos servidos do cache não sofrem o limite de 120/min; rotas caras, administrativas e escritas seguem rigorosas.
    if (pathname.startsWith('/api/') && !gated) {
      // IP do visitante pela cadeia de proxies validada no Railway (services/clientip.service.ts): nunca o valor escrito pelo cliente
      const who = resolveClientIpMemo(req.socket.remoteAddress, req.headers as any, CLIENT_IP_CONFIG);
      const unattributed = isUnattributed(who, CLIENT_IP_CONFIG);
      recordClientIp(req, who.source, unattributed, who.suspicious);
      const ip = unattributed ? 'sem-ip' : bucketKey(who.ip);
      const verdict = checkRequest(ip, req.method, pathname, unattributed ? UNATTRIBUTED_SCALE : 1);
      if (!verdict.allowed) {
        res.writeHead(verdict.status!, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': String(verdict.retryAfter ?? 60) });
        res.end(JSON.stringify({ error: verdict.status === 503 ? 'Servidor ocupado. Tente novamente em instantes.' : 'Muitas requisições. Tente novamente em instantes.' }));
        return;
      }
      res.on('close', verdict.release!);

      // Id de cidade inventado: 404 sem consultar o banco (a lista de cidades já está em cache)
      const wanted = cityIdsOf(pathname, parsedUrl, req.method);
      if (wanted.length > 0) {
        CacheService.areKnownCityIds(wanted)
          .then((ok) => {
            if (ok) return handleRequest(req, res, true);
            res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ error: 'Cidade não encontrada' }));
          })
          .catch(() => handleRequest(req, res, true));
        return;
      }
    }

    // Endpoint exclusivo de saúde do Worker
    if (pathname === '/health') {
      const healthInfo = HealthService.getHealth();
      const response = {
        status: 'online',
        service: 'river-monitor-worker',
        timestamp: new Date().toISOString(),
        version: process.env.WORKER_VERSION || '1.0.0',
        worker: {
          scheduler: 'active',
          lastSuccessAt: healthInfo.lastSuccessAt,
          lastFailureAt: healthInfo.lastFailureAt,
          nextRunAt: healthInfo.nextRunAt,
          status: healthInfo.status,
          totalExecutions: healthInfo.totalExecutions,
          totalErrors: healthInfo.totalErrors,
          minutesSinceLastSuccess: healthInfo.lastSuccessAt
            ? Math.round((Date.now() - new Date(healthInfo.lastSuccessAt).getTime()) / 60000)
            : null
        },
        sources: HealthService.getSources(),
        staleStations: HealthService.getStations().filter((s) => s.ageMinutes > STATION_STALE_MINUTES),
        stations: HealthService.getStations(),
        cache: CacheService.getStats(),
        http: { ...httpStatsSummary(), rateLimit: rateLimitStats(), clientIp: clientIpStats },
        // Estado de cada fonte externa (disjuntor, fila, falhas): só contadores e nomes, sem URL, chave ou conteúdo
        sourceGates: gatesSnapshot(),
        rain: { grid: RainGridService.getStats(), radar: RainRadarService.getStats() },
        alerts: AlertService.getStats(),
        memory: {
          rssMB: Math.round(process.memoryUsage().rss / 1048576),
          heapUsedMB: Math.round(process.memoryUsage().heapUsed / 1048576)
        }
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(response, null, 2));
      return;
    }

    // API ENDPOINTS COM CACHE EM MEMÓRIA DE ALTA PERFORMANCE
    if (pathname === '/api/chat' || pathname === '/api/gemini/chat') {
      if (req.method === 'POST') {
        let body = '';
        let tooBig = false;
        req.on('data', chunk => {
          if (tooBig) return;
          body += chunk;
          if (body.length > MAX_CHAT_BODY_BYTES) {
            tooBig = true;
            res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
            res.end(JSON.stringify({ error: 'Pergunta grande demais' }));
            req.destroy();
          }
        });
        req.on('end', async () => {
          if (tooBig) return;
          try {
            const { askHydrologicalAssistant } = await import('../../src/server/geminiService.js');
            const { question, context } = JSON.parse(body || '{}');
            const answer = await askHydrologicalAssistant(question, context);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ text: answer }));
          } catch (err: any) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ error: err?.message || 'Erro ao processar requisição do assistente' }));
          }
        });
        return;
      }
    }

    // Avisos no celular (sem cadastro): chave pública, inscrever e cancelar. Respostas nunca ficam em cache.
    if (pathname === '/api/push/key' && req.method === 'GET') {
      const key = PushService.publicKey();
      res.writeHead(key ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(key ? { publicKey: key } : { error: 'Avisos ainda não estão ativados' }));
      return;
    }
    if ((pathname === '/api/push/subscribe' || pathname === '/api/push/unsubscribe') && req.method === 'POST') {
      let body = '';
      let tooBig = false;
      req.on('data', (chunk) => {
        if (tooBig) return;
        body += chunk;
        if (body.length > 4096) {
          tooBig = true;
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
          res.end(JSON.stringify({ error: 'Pedido grande demais' }));
          req.destroy();
        }
      });
      req.on('end', async () => {
        if (tooBig) return;
        const send = (status: number, data: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(data));
        };
        try {
          const input = JSON.parse(body || '{}');
          if (pathname === '/api/push/subscribe') {
            const r = await PushService.subscribe(input);
            if ('error' in r) send(r.status, { error: r.error }); else send(200, { ok: true });
          } else {
            send(200, { ok: await PushService.unsubscribe(input?.endpoint) });
          }
        } catch {
          send(400, { error: 'Pedido inválido' });
        }
      });
      return;
    }

    // Pedir ajuda (público) e painel de pedidos (só administradores logados). Respostas nunca ficam em cache.
    if (pathname === '/api/help/request' && req.method === 'POST') {
      void (async () => {
        const input = await readJsonBody(req, res, 4096);
        if (input === null) return;
        const who = resolveClientIpMemo(req.socket.remoteAddress, req.headers as any, CLIENT_IP_CONFIG);
        const r = await HelpService.create(input, who.ip || 'sem-ip', String(req.headers['user-agent'] || ''));
        const failed = 'error' in r ? r : null;
        res.writeHead(failed ? failed.status : 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(failed ? { error: failed.error } : { ok: true, protocol: (r as { protocol: string }).protocol }));
      })();
      return;
    }
    // Contagem do aplicativo instalado (só aparelhos que abrem pelo ícone): código aleatório, sem dados pessoais
    if (pathname === '/api/app/ping' && req.method === 'POST') {
      void (async () => {
        const input = await readJsonBody(req, res, 512);
        if (input === null) return;
        let ok = false;
        try { ok = await AppStatsService.ping(input, String(req.headers['user-agent'] || '')); } catch { ok = false; }
        res.writeHead(ok ? 204 : 400, { 'Cache-Control': 'no-store' });
        res.end();
      })();
      return;
    }
    // SOS municipal (Fase 1): login individual (Supabase Auth) e gestão de municípios e usuários. Toda a autorização é feita no servidor.
    if (ehRotaSos(pathname)) {
      void tratarRotaSos(req, res, pathname, parsedUrl.searchParams);
      return;
    }
    // Painel de chamados só para visualização: o código do link vai no cabeçalho (nunca na URL, para não ficar em registros). Só lê.
    if (pathname === '/api/painel' && req.method === 'GET') {
      void (async () => {
        const noStore = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        try {
          const who = resolveClientIpMemo(req.socket.remoteAddress, req.headers as any, CLIENT_IP_CONFIG);
          const out = await PainelService.view(String(req.headers['x-painel-token'] || ''), String(req.headers['x-painel-senha'] || ''), who.ip || 'sem-ip');
          if (!out.ok) {
            const erro = (out as { ok: false; erro: 'link' | 'senha' | 'bloqueado' }).erro;
            const status = erro === 'link' ? 401 : erro === 'senha' ? 403 : 429;
            const msg = erro === 'link' ? 'Link inválido, desativado ou vencido' : erro === 'senha' ? 'Senha necessária ou incorreta' : 'Muitas tentativas. Aguarde alguns minutos.';
            res.writeHead(status, noStore); res.end(JSON.stringify({ error: msg, tipo: erro })); return;
          }
          const ok = out as { ok: true; label: string; requests: any[] };
          res.writeHead(200, noStore);
          res.end(JSON.stringify({ label: ok.label, requests: ok.requests }));
        } catch {
          res.writeHead(500, noStore);
          res.end(JSON.stringify({ error: 'Erro ao processar' }));
        }
      })();
      return;
    }
    if (pathname.startsWith('/api/admin/') && (pathname === '/api/admin/help' || pathname === '/api/admin/stats' || pathname === '/api/admin/help/update' || pathname === '/api/admin/painel/links' || pathname === '/api/admin/painel/links/revoke' || pathname === '/api/admin/push/subscribe' || pathname === '/api/admin/push/unsubscribe')) {
      void (async () => {
        const noStore = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        const send = (status: number, data: unknown) => { res.writeHead(status, noStore); res.end(JSON.stringify(data)); };
        if (!(await isAdminRequest(req))) { send(401, { error: 'Não autorizado' }); return; }
        try {
          if (pathname === '/api/admin/stats' && req.method === 'GET') {
            send(200, await AppStatsService.summary());
            return;
          }
          if (pathname === '/api/admin/painel/links' && req.method === 'GET') {
            send(200, { links: await PainelService.listLinks() });
            return;
          }
          if (pathname === '/api/admin/help' && req.method === 'GET') {
            send(200, { requests: await HelpService.list(parsedUrl.searchParams.get('status') || undefined), push: PushService.isEnabled() });
            return;
          }
          if (req.method !== 'POST') { send(405, { error: 'Método não permitido' }); return; }
          const input = await readJsonBody(req, res, 4096);
          if (input === null) return;
          if (pathname === '/api/admin/painel/links') {
            const r = await PainelService.createLink(input);
            if ('error' in r) send(400, { error: r.error }); else send(200, r);
          } else if (pathname === '/api/admin/painel/links/revoke') send(200, { ok: await PainelService.revoke(input?.id) });
          else if (pathname === '/api/admin/help/update') send(200, { ok: await HelpService.update(input?.id, { status: input?.status, notes: input?.notes, encerrar: input?.encerrar, reabrir: input?.reabrir }) });
          else if (pathname === '/api/admin/push/subscribe') {
            const r = await PushService.subscribe(input, true);
            if ('error' in r) send(r.status, { error: r.error }); else send(200, { ok: true });
          } else send(200, { ok: await PushService.unsubscribeAdmin(input?.endpoint) });
        } catch (e: any) {
          send(500, { error: 'Erro ao processar' });
        }
      })();
      return;
    }

    // Época dos dados em cache: o navegador pergunta só por ela a cada ciclo e busca o conteúdo apenas quando ela muda. Nunca guardada em cache.
    if (pathname === '/api/epoch') {
      CacheService.getTelemetryData().catch(() => undefined); // mantém a renovação por validade como antes (não espera)
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ epoch: CacheService.getEpoch() }));
      return;
    }

    if (pathname === '/api/telemetry' || pathname === '/api/bootstrap') {
      CacheService.getTelemetryData()
        .then((data) => sendJson(req, res, data, pub(30)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Erro ao buscar telemetria', details: err?.message || err }));
        });
      return;
    }

    // Previsão do tempo servida do cache em memória (mesmo modelo do /api/telemetry dos níveis)
    if (pathname === '/api/weather') {
      const cityId = parsedUrl.searchParams.get('city') || '';
      const headwaterIds = (parsedUrl.searchParams.get('hw') || '').split(',').filter(Boolean);
      WeatherCacheService.getBundle(cityId, headwaterIds)
        .then(({ status, body }) => sendJson(req, res, body, status === 200 ? pub(120) : 'no-store', status))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    // Chuva na bacia: previsão de modelo em grade (renovada a cada 3 h pelo worker). 503 enquanto não houver dado válido.
    if (pathname === '/api/rain-forecast') {
      const { status, body } = RainGridService.getBody();
      void sendJson(req, res, body, status === 200 ? pub(600) : 'no-store', status);
      return;
    }

    // Chuva na bacia: lista de quadros do radar (chuva observada) e seus blocos, do cache do worker
    if (pathname === '/api/rain-radar') {
      const { status, body } = RainRadarService.getList();
      void sendJson(req, res, body, status === 200 ? pub(60) : 'no-store', status);
      return;
    }
    if (pathname === '/api/rain-radar-tile') {
      const p = parsedUrl.searchParams;
      sendRainTile(req, res, { f: p.get('f'), z: p.get('z'), x: p.get('x'), y: p.get('y'), p: p.get('p') });
      return;
    }

    // Previsão por modelo (europeu, alemão, americano), do resumo em memória renovado pelo coletor de modelos
    if (pathname === '/api/weather-models') {
      const { status, body } = WeatherModelsService.getBody(
        parsedUrl.searchParams.get('city') || '',
        (parsedUrl.searchParams.get('hw') || '').split(',').filter(Boolean)
      );
      void sendJson(req, res, body, status === 200 ? pub(300) : 'no-store', status);
      return;
    }

    if (pathname === '/api/cities') {
      CacheService.getTelemetryData()
        .then((data) => sendJson(req, res, data.cities, pub(30)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || err }));
        });
      return;
    }

    if (pathname === '/api/news') {
      CacheService.getTelemetryData()
        .then((data) => sendJson(req, res, data.news, pub(120)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || err }));
        });
      return;
    }

    if (pathname === '/api/news/collect') {
      const sourceId = parsedUrl.searchParams.get('sourceId') || undefined;
      isAdminRequest(req)
        .then((allowed) => {
          if (!allowed) {
            res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ success: false, error: 'Não autorizado' }));
            return null;
          }
          return NewsCollector.checkAndCollectNews(sourceId);
        })
        .then((result) => {
          if (!result) return;
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store'
          });
          res.end(JSON.stringify({ success: true, ...result }));
        })
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err?.message || err }));
        });
      return;
    }

    // Teste do envio de e-mail de alertas: só existe se ALERT_TEST_TOKEN estiver definida (variável temporária); sem ela, a rota responde 404.
    if (pathname === '/api/alert-test') {
      const expected = process.env.ALERT_TEST_TOKEN || '';
      const given = String(req.headers['x-alert-test-token'] || '');
      const noStore = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
      if (!expected) { res.writeHead(404, noStore); res.end(JSON.stringify({ error: 'Não encontrado' })); return; }
      const a = Buffer.from(given), b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { res.writeHead(401, noStore); res.end(JSON.stringify({ success: false, error: 'Não autorizado' })); return; }
      AlertService.sendTest()
        .then((r) => { res.writeHead(r.ok ? 200 : 409, noStore); res.end(JSON.stringify({ success: r.ok, ...(r.reason ? { reason: r.reason } : {}) })); })
        .catch(() => { res.writeHead(500, noStore); res.end(JSON.stringify({ success: false })); });
      return;
    }

    if (pathname === '/api/alerts') {
      CacheService.getTelemetryData()
        .then((data) => sendJson(req, res, data.alerts, pub(30)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || err }));
        });
      return;
    }

    if (pathname === '/api/history/readings') {
      const cityId = parsedUrl.searchParams.get('cityId') || '';
      const from = parsedUrl.searchParams.get('from') || '';
      const to = parsedUrl.searchParams.get('to') || '';
      if (!cityId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cityId é obrigatório' }));
        return;
      }
      CacheService.getCityReadings(cityId, from, to)
        .then((data) => sendJson(req, res, data, browserOnlyCache(30)))
        .catch((err) => {
          if (err?.code === 'BUSY') {
            res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '5' });
            res.end(JSON.stringify({ error: err.message }));
            return;
          }
          res.writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    // Série de níveis para o gráfico (recorded_at, level), em cache no servidor
    if (pathname === '/api/history/series') {
      const cityId = parsedUrl.searchParams.get('cityId') || '';
      const timeframe = parsedUrl.searchParams.get('timeframe') || '24h';
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(cityId) || !CacheService.isValidSeriesTimeframe(timeframe)) {
        void sendJson(req, res, { error: 'cityId ou timeframe inválido' }, 'no-store', 400);
        return;
      }
      CacheService.getCitySeries(cityId, timeframe)
        .then((data) => sendJson(req, res, data, pub(30)))
        .catch((err) => sendJson(req, res, { error: err?.message || String(err) }, 'no-store', 500));
      return;
    }

    // Últimas leituras completas de clima de uma cidade (Centro de Análises), em cache no servidor
    if (pathname === '/api/weather-series') {
      const cityId = parsedUrl.searchParams.get('cityId') || '';
      const limit = Number(parsedUrl.searchParams.get('limit') || 24);
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(cityId)) {
        void sendJson(req, res, { error: 'cityId inválido' }, 'no-store', 400);
        return;
      }
      CacheService.getWeatherSeries(cityId, limit)
        .then((data) => sendJson(req, res, data, pub(120)))
        .catch((err) => sendJson(req, res, { error: err?.message || String(err) }, 'no-store', 500));
      return;
    }

    // Configuração pública (identidade do site, layout das páginas, câmeras) em uma resposta só
    if (pathname === '/api/site-config') {
      CacheService.getPublicConfig()
        .then((data) => sendJson(req, res, data, browserOnlyCache(60)))
        .catch((err) => {
          // O detalhe (nome de tabela, mensagem do banco) fica só no log do servidor; o visitante recebe uma mensagem genérica
          LoggerService.error('HTTP', `/api/site-config falhou: ${err?.message || err}`);
          void sendJson(req, res, { error: 'Configuração temporariamente indisponível' }, 'no-store', 500);
        });
      return;
    }

    if (pathname === '/api/history') {
      const cityId = parsedUrl.searchParams.get('cityId') || '';
      const timeframe = parsedUrl.searchParams.get('timeframe') || '24h';
      if (!cityId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cityId é obrigatório' }));
        return;
      }
      CacheService.getCityHistory(cityId, timeframe)
        .then((data) => sendJson(req, res, data, browserOnlyCache(60)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || err }));
        });
      return;
    }

    if (pathname === '/api/dam-flow') {
      CacheService.getDamFlow()
        .then((data) => sendJson(req, res, data, CacheService.hasCached('damFlow') ? pub(300) : 'no-store'))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    if (pathname === '/api/river-flow') {
      CacheService.getRiverFlow()
        .then((data) => sendJson(req, res, data, CacheService.hasCached('riverFlow') ? pub(300) : 'no-store'))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    if (pathname === '/api/river-flow-history') {
      const cityId = parsedUrl.searchParams.get('cityId') || '';
      if (!cityId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cityId é obrigatório' }));
        return;
      }
      CacheService.getRiverFlowHistory(cityId)
        // Resposta vazia provisória (banco falhou) não é guardada pela Cloudflare como se fosse dado válido
        .then((data) => sendJson(req, res, data, CacheService.hasCached('riverFlowHistory', cityId) ? pub(300) : 'no-store'))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    if (pathname === '/api/headwater-rain') {
      CacheService.getTelemetryData()
        .then((telemetry) => {
          const headwaterCities = (telemetry.cities || []).filter((c: any) => HEADWATER_SLUGS.includes(c.slug));
          return WeatherCacheService.getHeadwaterSummaries(headwaterCities);
        })
        .then((data) => sendJson(req, res, data, pub(120)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    if (pathname === '/api/basin-rain') {
      CacheService.getTelemetryData()
        .then((telemetry) => {
          const basinCities = (telemetry.cities || []).filter((c: any) => (BASIN_SLUGS as readonly string[]).includes(c.slug));
          return WeatherCacheService.getHeadwaterSummaries(basinCities);
        })
        .then((stations) => sendJson(req, res, basinRainSummary(stations), pub(120)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    if (pathname === '/api/flood-history') {
      sendJson(req, res, { events: FLOOD_HISTORY, peakLabels: PEAK_LABELS }, pub(3600));
      return;
    }

    if (pathname === '/api/weather-history') {
      const cityId = parsedUrl.searchParams.get('cityId') || '';
      if (!cityId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cityId é obrigatório' }));
        return;
      }
      CacheService.getWeatherHistory(cityId)
        .then((data) => sendJson(req, res, data, pub(300)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    if (pathname === '/api/dam-history') {
      const stationCode = parsedUrl.searchParams.get('stationCode') || '';
      if (!stationCode) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'stationCode é obrigatório' }));
        return;
      }
      if (!CacheService.isKnownDamStation(stationCode)) {
        void sendJson(req, res, { error: 'Barragem não encontrada' }, 'no-store', 404);
        return;
      }
      CacheService.getDamHistory(stationCode)
        .then((data) => sendJson(req, res, data, pub(300)))
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    if (pathname === '/api/flood-events') {
      const cityId = parsedUrl.searchParams.get('cityId') || '';
      if (!cityId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'cityId é obrigatório' }));
        return;
      }
      CacheService.getFloodEventsDetailed(cityId)
        // Resultado parcial (chuva/vazão da ANA ainda faltando) é guardado por pouco tempo; o completo, por 2 min
        .then((r) => sendJson(req, res, r.events, r.complete ? pub(120) : pub(30)))
        .catch((err) => {
          res.writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: err?.message || String(err) }));
        });
      return;
    }

    // Centro de Análises (campo de pesquisa): leituras do que o banco guardou. FORA da lista de cache público de propósito
    // (cache-policy.ts): só o navegador guarda, por pouco tempo.
    if (pathname.startsWith('/api/analise/')) {
      const days = Number(parsedUrl.searchParams.get('days') || 7);
      const cityId = parsedUrl.searchParams.get('cityId') || '';
      const cityRoute = pathname === '/api/analise/estacao' || pathname === '/api/analise/previsao-chuva' || pathname === '/api/analise/previsao-horaria' || pathname === '/api/analise/acerto-projecoes' || pathname === '/api/analise/vento' || pathname === '/api/analise/projecao-estendida';
      if (cityRoute && !/^[A-Za-z0-9_-]{1,64}$/.test(cityId)) {
        void sendJson(req, res, { error: 'cityId inválido' }, 'no-store', 400);
        return;
      }
      const job: Promise<unknown> | null =
        pathname === '/api/analise/cobertura' ? AnalysisService.getCoverage()
        : pathname === '/api/analise/estacao' ? AnalysisService.getStation(cityId, days)
        : pathname === '/api/analise/barragens' ? AnalysisService.getDams(days)
        : pathname === '/api/analise/previsao-chuva' ? AnalysisService.getRainRuns(cityId, days)
        : pathname === '/api/analise/previsao-horaria' ? AnalysisExtraService.getRainForecast(cityId)
        : pathname === '/api/analise/projecao-estendida' ? AnalysisExtraService.getExtendedProjection(cityId, days)
        : pathname === '/api/analise/vento' ? AnalysisExtraService.getWind(cityId, days)
        : pathname === '/api/analise/chuva-por-rio' ? AnalysisExtraService.getRainByRiver()
        : pathname === '/api/analise/chuva-bacia-historico' ? AnalysisExtraService.getBasinRainHistory()
        : pathname === '/api/analise/acerto-projecoes' ? AnalysisExtraService.getProjectionScore(cityId, days)
        : null;
      if (!job) {
        void sendJson(req, res, { error: 'Rota não encontrada' }, 'no-store', 404);
        return;
      }
      job
        .then((data) => sendJson(req, res, data, browserOnlyCache(60)))
        .catch((err) => sendJson(req, res, { error: err?.message || String(err) }, 'no-store', 500));
      return;
    }

    // Servir arquivos estáticos do Frontend (dist e public) com Políticas de Cache
    const tryServeStaticFile = (targetPath: string, onNotFound: () => void, forceHtmlPolicy = false) => {
      fs.stat(targetPath, (err, stats) => {
        if (!err && stats.isFile()) {
          const ext = path.extname(targetPath).toLowerCase();
          const contentType = MIME_TYPES[ext] || 'application/octet-stream';

          const headers: Record<string, string> = {
            'Content-Type': contentType,
            'Last-Modified': stats.mtime.toUTCString(),
            'ETag': `"${stats.size}-${stats.mtime.getTime()}"`,
          };

          if (forceHtmlPolicy || pathname === '/index.html' || ext === '.html' || pathname === '/sitemap.xml' || pathname === '/robots.txt' || pathname === '/sw.js' || pathname === '/manifest.webmanifest') {
            headers['Cache-Control'] = 'public, max-age=0, must-revalidate';
          } else if (pathname.startsWith('/assets/') || ['.js', '.css', '.woff2', '.woff', '.ttf', '.wasm'].includes(ext)) {
            headers['Cache-Control'] = 'public, max-age=31536000, immutable';
          } else {
            headers['Cache-Control'] = 'public, max-age=86400, stale-while-revalidate=3600';
          }

          const sendPlain = () => {
            const ifNoneMatch = req.headers['if-none-match'];
            const ifModifiedSince = req.headers['if-modified-since'];

            if (etagMatches(ifNoneMatch, headers['ETag'] as string) || (ifModifiedSince && new Date(ifModifiedSince) >= stats.mtime)) {
              res.writeHead(304, headers);
              res.end();
              return;
            }

            res.writeHead(200, headers);
            fs.createReadStream(targetPath).pipe(res);
          };

          // Arquivos de texto (html, js, css, json, svg...) saem comprimidos, lidos e comprimidos uma única vez
          if (isCompressibleStatic(ext, stats.size)) {
            sendStaticCompressed(req, res, targetPath, stats, headers).then((ok) => {
              if (!ok) sendPlain();
            });
            return;
          }
          sendPlain();
          return;
        }
        onNotFound();
      });
    };

    // Arquivos ocultos (.env, .git, ...) nunca são servidos nem caem na página do site (exceto /.well-known/)
    if (/\/\.(?!well-known\/)/.test(pathname)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('404 Not Found');
      return;
    }

    let filePath = path.join(distDir, pathname);

    // Segurança contra Directory Traversal
    if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Acesso negado' }));
      return;
    }

    // 1. Tenta servir de distDir
    tryServeStaticFile(filePath, () => {
      // 2. Se não estiver em distDir, tenta servir de publicDir
      const publicFilePath = path.join(publicDir, pathname);
      if (publicFilePath === publicDir || publicFilePath.startsWith(publicDir + path.sep)) {
        tryServeStaticFile(publicFilePath, () => {
          handleFallback();
        });
      } else {
        handleFallback();
      }
    });

    function handleFallback() {
      const ext = path.extname(pathname).toLowerCase();
      // Arquivos estáticos explícitos ou de SEO não devem cair na página HTML do SPA
      if (pathname === '/sitemap.xml' || pathname === '/robots.txt' || (ext && ext !== '.html')) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found');
        return;
      }

      // Se for rota de navegação do SPA (ex: /, /centro-de-analises, /meteorologia), serve index.html
      // (comprimido e guardado em memória; mesmos cabeçalhos de cache de antes)
      const indexPath = path.join(distDir, 'index.html');
      tryServeStaticFile(indexPath, () => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
            <!DOCTYPE html>
            <html lang="pt-BR">
            <head><meta charset="UTF-8"><title>Rio Taquari - Worker Online</title></head>
            <body style="font-family: sans-serif; padding: 2rem; background: #0f172a; color: #f8fafc;">
              <h1>🌊 Monitoramento Hidrológico do Rio Taquari</h1>
              <p>O backend worker está <strong>ONLINE</strong> e rodando perfeitamente na Railway.</p>
              <p>Acesse o health-check em <a href="/health" style="color: #38bdf8;">/health</a>.</p>
              <p><em>Aguardando build do frontend em <code>/dist</code>...</em></p>
            </body>
            </html>
          `);
      }, true);
    }
  };
  const server = http.createServer((req, res) => handleRequest(req, res));

  // Conexões reutilizadas: o Node fecha as ociosas após 5 s, e proxies/CDN (Railway, Cloudflare) mantêm as
  // delas por mais tempo; esse descompasso gera "connection reset" intermitentes. O prazo do servidor fica maior.
  server.requestTimeout = 30_000; // pedido inteiro (cabeçalho + corpo) em até 30 s: barra conexões lentas que ficam presas
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  // Fila de conexões maior (padrão 511): picos de milhares de visitantes chegando juntos não são recusados
  server.listen({ port: PORT, host: '0.0.0.0', backlog: 4096 }, () => {
    LoggerService.info('HTTP', `Servidor HTTP rodando na porta ${PORT} (0.0.0.0:${PORT})`);
    startAnalysisWarmup(); // Centro de Análises: cache mantido pelo servidor (só leitura, nada de coleta)
  });

  return server;
}

// Cadastro único das 7 novas estações de chuva das cabeceiras (Defesa Civil RS), como cidades
// "só chuva" (sem nível de rio). Roda uma vez quando SEED_HEADWATER_CITIES=1 estiver definida;
// upsert por slug é seguro para rodar mais de uma vez. Remover depois de usar.
const HEADWATER_SEED_CITIES = [
  {
    name: 'Bom Jesus / Jaquirana', slug: 'bomjesus', river: 'Cabeceiras do Taquari-Antas', municipality: 'Bom Jesus',
    latitude: -28.7988, longitude: -50.4298
  },
  {
    name: 'São Francisco de Paula / Cambará do Sul', slug: 'saofranciscopaula', river: 'Cabeceiras do Taquari-Antas', municipality: 'São Francisco de Paula',
    latitude: -29.2649, longitude: -50.3149
  },
  {
    name: 'Muitos Capões / Lagoa Vermelha', slug: 'muitoscapoes', river: 'Cabeceiras do Taquari-Antas', municipality: 'Muitos Capões',
    latitude: -28.3233, longitude: -51.3368
  },
  {
    name: 'Protásio Alves / Ipê', slug: 'protasioalves', river: 'Rio das Antas', municipality: 'Protásio Alves',
    latitude: -28.7385, longitude: -51.4259
  },
  {
    name: 'Antônio Prado / Flores da Cunha', slug: 'antonioprado', river: 'Rio das Antas', municipality: 'Antônio Prado',
    latitude: -28.9399, longitude: -51.1885
  },
  {
    name: 'Guaporé / Anta Gorda', slug: 'guapore', river: 'Rio Guaporé', municipality: 'Guaporé',
    latitude: -28.911, longitude: -51.9525
  },
  {
    name: 'Cotiporã / Dois Lajeados', slug: 'cotipora', river: 'Rio Carreiro', municipality: 'Cotiporã',
    latitude: -28.9957, longitude: -51.7547
  },
  {
    name: 'Vacaria', slug: 'vacaria', river: 'Rio da Telha', municipality: 'Vacaria',
    latitude: -28.4897, longitude: -50.9361
  },
  {
    name: 'Ibiraiaras', slug: 'ibiraiaras', river: 'Rio Carreiro', municipality: 'Ibiraiaras',
    latitude: -28.3811, longitude: -51.6331
  },
  {
    name: 'Auler / Soledade', slug: 'auler', river: 'Rio Forqueta', municipality: 'Soledade',
    latitude: -28.8039, longitude: -52.3817
  },
  {
    name: 'Marau', slug: 'marau', river: 'Rio Guaporé', municipality: 'Marau',
    latitude: -28.4568, longitude: -52.1892
  },
  {
    name: 'Caraá / Serra do Sinos', slug: 'caraa', river: 'Rio dos Sinos', municipality: 'Caraá',
    latitude: -29.787, longitude: -50.431
  },
  {
    name: 'Rolante', slug: 'rolante', river: 'Rio Rolante (Bacia do Sinos)', municipality: 'Rolante',
    latitude: -29.646, longitude: -50.58
  },
  {
    name: 'Canela / Alto Caí', slug: 'canela', river: 'Rio Caí', municipality: 'Canela',
    latitude: -29.365, longitude: -50.811
  },
  {
    name: 'Caxias do Sul / Alto Caí', slug: 'caxiasdosul', river: 'Rio Caí', municipality: 'Caxias do Sul',
  {
    name: 'Canudos do Vale', slug: 'canudosdovale', river: 'Bacia do Taquari-Antas', municipality: 'Canudos do Vale',
    latitude: -29.323, longitude: -52.236
  },
  {
    name: 'Imigrante', slug: 'imigrante', river: 'Bacia do Taquari-Antas', municipality: 'Imigrante',
    latitude: -29.35, longitude: -51.771
  },
  {
    name: 'Nova Roma / Farroupilha', slug: 'novaroma', river: 'Bacia do Taquari-Antas', municipality: 'Nova Roma do Sul',
    latitude: -29.058, longitude: -51.396
  },
  {
    name: 'Putinga', slug: 'putinga', river: 'Bacia do Taquari-Antas', municipality: 'Putinga',
    latitude: -29, longitude: -52.16
  },
  {
    name: 'Teutônia', slug: 'teutonia', river: 'Bacia do Taquari-Antas', municipality: 'Teutônia',
    latitude: -29.46, longitude: -51.768
  },
  {
    name: 'Travesseiro / Pouso Novo', slug: 'travesseiro', river: 'Bacia do Taquari-Antas', municipality: 'Travesseiro',
    latitude: -29.215, longitude: -52.16
  },
  {
    name: 'União da Serra', slug: 'uniaodaserra', river: 'Bacia do Taquari-Antas', municipality: 'União da Serra',
    latitude: -28.72, longitude: -52.083
  },
    latitude: -29.1681, longitude: -51.1794
  }
];

async function seedHeadwaterCities(): Promise<void> {
  // Padrão: cadastra SÓ as estações que ainda não existem (idempotente, nunca altera uma linha existente), a cada partida.
  // SEED_HEADWATER_CITIES=1 também atualiza nome/rio/coordenadas das existentes; SEED_HEADWATER_CITIES=0 desliga o cadastro.
  if (process.env.SEED_HEADWATER_CITIES === '0') return;
  const full = process.env.SEED_HEADWATER_CITIES === '1';
  const client = SupabaseService.getClient();
  // A tabela `cities` real não tem basin/basin_section/classification/station_type/source_origin/
  // municipality — esses campos só existem no lado do frontend (mesclados com initialData.ts por
  // slug). Aqui só gravamos as colunas que realmente existem no schema (ver 003_complete_production_schema.sql).
  const rows = HEADWATER_SEED_CITIES.map(({ municipality, ...c }) => ({
    ...c,
    active: true
  }));
  const { data, error } = await client.from('cities').upsert(rows, { onConflict: 'slug', ignoreDuplicates: !full }).select('id, slug, name');
  if (error) {
    LoggerService.error('SEED', `Falha ao cadastrar estações de cabeceira: ${error.message}`);
    return;
  }
  if ((data?.length ?? 0) > 0 || full) LoggerService.info('SEED', `${data?.length ?? 0} estação(ões) de cabeceira ${full ? 'cadastrada(s)/atualizada(s)' : 'nova(s) cadastrada(s)'}: ${(data || []).map((c: any) => c.slug).join(', ')}`);
}

async function bootstrapWorker() {
  LoggerService.info('WORKER', 'Iniciando processo river-monitor-worker');
  LoggerService.info('WORKER', `Sistema de Monitoramento Hidrológico - Rio Taquari (v${process.env.WORKER_VERSION || '1.0.0'})`);

  // 1. Iniciar o servidor HTTP imediatamente para garantir Port Binding e Healthcheck no Railway
  const httpServer = startHttpServer();

  // 2. Validar conexão com Supabase
  LoggerService.info('WORKER', 'Validando credenciais e conexão com o Supabase...');
  const connTest = await SupabaseService.testConnection();

  if (!connTest.ok) {
    LoggerService.error('ERROR', `Alerta na inicialização do worker: ${connTest.message}`);
    LoggerService.error('ERROR', 'Verifique as variáveis SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY na Railway.');
  } else {
    LoggerService.info('WORKER', connTest.message);
  }

  if (connTest.ok) {
    await seedHeadwaterCities().catch((err) => LoggerService.error('SEED', `Falha inesperada: ${err?.message || err}`));
  }

  // Modo de teste (tests/mock): só o servidor HTTP e os caches, sem coletores nem agendador, para não
  // acessar fontes externas nem gravar dados. Desligado por padrão; não altera o comportamento em produção.
  if (process.env.MOCK_MODE === '1') {
    LoggerService.info('WORKER', 'MOCK_MODE=1: coletores e agendador desativados (somente servidor HTTP e caches).');
    return;
  }

  // 3. Executar ciclo inicial imediato de sincronização (se Supabase OK)
  if (connTest.ok) {
    LoggerService.info('WORKER', 'Executando sincronização inicial de inicialização...');
    try {
      await CronService.runOnce(false);
    } catch (syncErr: any) {
      LoggerService.error('WORKER', `Falha na sincronização inicial: ${syncErr?.message || syncErr}`);
    }
  }

  // 4. Ativar Agendador Interno (node-cron)
  CronService.startScheduler();
  CronService.startWeatherScheduler();
  CronService.startModelsScheduler();
  ProjectionLogService.start();
  // Privacidade: pedidos de ajuda encerrados há mais de 90 dias são apagados (confere 1 vez por dia)
  const purgeTimer = setInterval(() => { HelpService.purgeOld().catch(() => undefined); }, 24 * 3600_000);
  purgeTimer.unref?.();
  CronService.startDamScheduler();
  CronService.startRainGridScheduler();
  CronService.startRainRadarScheduler();
  MonitorService.start();
  CronService.startFlowScheduler();

  // Coletas iniciais ESCALONADAS (clima, barragens, modelos, vazão; a grade de chuva tem o próprio atraso). Não bloqueia o boot em caso de falha
  if (connTest.ok) {
    CronService.scheduleBootCollections();
  }

  // 5. Manter o processo continuamente ativo (Heartbeat a cada 5 minutos)
  setInterval(() => {
    LoggerService.info('WORKER', 'Serviço em execução contínua 24/7 (Heartbeat OK)');
  }, 300000);

  // 6. Tratar desligamento gracioso
  const gracefulShutdown = (signal: string) => {
    LoggerService.info('WORKER', `Sinal ${signal} recebido. Encerrando river-monitor-worker graciosamente...`);
    CronService.stopScheduler();
    CronService.stopWeatherScheduler();
    CronService.stopDamScheduler();
    CronService.stopFlowScheduler();
    CronService.stopBootTimers();
    CronService.stopRainSchedulers();
    MonitorService.stop();
    httpServer.close(() => {
      LoggerService.info('HTTP', 'Servidor HTTP encerrado com sucesso.');
      process.exit(0);
    });
    httpServer.closeIdleConnections?.(); // as ociosas fecham já; as que estão respondendo terminam (até 8 s)

    setTimeout(() => process.exit(0), 8000);
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

// Captura global de exceções para evitar queda do processo
process.on('uncaughtException', (err) => {
  LoggerService.error('ERROR', `Exceção não tratada capturada no worker: ${err.message}`);
});

process.on('unhandledRejection', (reason: any) => {
  LoggerService.error('ERROR', `Rejeição de promessa não tratada: ${reason?.message || reason}`);
});

bootstrapWorker().catch((err) => {
  LoggerService.error('ERROR', `Falha na inicialização do worker: ${err.message}`);
  process.exit(1);
});

