/**
 * Política de cache PÚBLICO (Cloudflare) — fonte única.
 *
 * Só as rotas desta lista podem ser guardadas pela Cloudflare. TODO o resto (incluindo qualquer rota nova ou desconhecida)
 * fica fora do cache. A lista é usada em três lugares: pelas próprias rotas (só estas emitem "public"), pelos testes e pela
 * expressão da regra de cache da Cloudflare (docs/infra/cloudflare-regras.md deve refletir `cloudflareRuleExpression()`).
 *
 * Critério para entrar: GET, só dados públicos (os mesmos que o visitante já lia pelo Supabase com a chave pública), sem
 * parâmetro de formato livre (cityId/stationCode são conferidos contra listas conhecidas; erros saem com no-store).
 *
 * FORA da lista de propósito: /api/site-config (lê tabelas com a chave de serviço; não há prova de que o conteúdo seja integralmente
 * público: a tabela de layout não tem migração no repositório), /api/history (legado), /api/history/readings (datas livres),
 * /api/chat, /api/gemini/chat, /api/news/collect, /health e qualquer rota nova.
 */
import type http from 'node:http';

export const CF_CACHEABLE_PATHS: readonly string[] = [
  '/api/telemetry', '/api/bootstrap', '/api/cities', '/api/news', '/api/alerts',
  '/api/headwater-rain', '/api/basin-rain', '/api/flood-history', '/api/river-flow', '/api/dam-flow',
  '/api/history/series', '/api/weather', '/api/weather-models', '/api/weather-series', '/api/weather-history',
  '/api/river-flow-history', '/api/dam-history', '/api/flood-events',
  // Chuva na bacia: previsão de modelo (grade), lista de quadros do radar e blocos do radar (quadro/bloco validados contra lista fechada)
  '/api/rain-forecast', '/api/rain-radar', '/api/rain-radar-tile'
];

/**
 * Expressão da regra de cache da Cloudflare (Rules language). Allowlist de caminhos EXATOS, só GET, sem Authorization e sem cookie.
 * Qualquer caminho fora da lista (variações de maiúsculas, barra final, /api/chat, /api/news/collect, /health, rotas novas) não casa.
 */
export function cloudflareRuleExpression(): string {
  const paths = CF_CACHEABLE_PATHS.map((p) => `"${p}"`).join(' ');
  return `(http.request.method eq "GET" and http.request.uri.path in {${paths}} and not any(http.request.headers.names[*] == "authorization") and http.cookie eq "")`;
}

/** Cache-Control de leitura pública: frescor curto + última cópia por 6 h se a origem falhar. NUNCA com s-maxage (anula o stale-if-error). */
export const publicCache = (maxAgeSeconds: number) => `public, max-age=${maxAgeSeconds}, stale-if-error=21600`;
/**
 * Frescor máximo no navegador/borda das leituras que a tela refaz sozinha. Precisa ser MENOR que o intervalo de atualização
 * (60 s): um max-age de 120–300 s fazia o navegador responder da própria cópia em todas as batidas, escondendo dado novo do servidor.
 * O custo continua baixo: depois deste prazo o navegador pergunta ao servidor com If-None-Match; o servidor responde 304 (sem corpo)
 * a partir do cache em memória, sem consultar o banco nem a ANA. O ETag é por conteúdo, então dado novo nunca recebe 304.
 */
export const REFRESH_SAFE_MAX_AGE_S = 30;
export const publicCacheRefreshSafe = (maxAgeSeconds: number) => publicCache(Math.min(maxAgeSeconds, REFRESH_SAFE_MAX_AGE_S));
/** Respostas que só o navegador pode guardar (rotas fora da allowlist). */
export const browserOnlyCache = (maxAgeSeconds: number) => `private, max-age=${maxAgeSeconds}`;

/**
 * Defesa na origem: se a requisição traz credencial, a resposta nunca pode ir para um cache compartilhado,
 * mesmo que a regra da Cloudflare seja alterada por engano. Authorization → private, no-store; Cookie → private.
 */
export function hardenCacheControl(req: http.IncomingMessage, cacheControl: string): string {
  if (req.headers['authorization']) return 'private, no-store';
  if (req.headers['cookie'] && /^\s*public\b/i.test(cacheControl)) {
    return cacheControl.replace(/^\s*public\b/i, 'private').replace(/,\s*stale-if-error=\d+/i, '');
  }
  return cacheControl;
}
