import http from 'node:http';
import { RainRadarService } from './rain-radar.service.js';
import { etagMatches } from './http-respond.js';
import { hardenCacheControl, publicCache } from './cache-policy.js';

/**
 * Resposta HTTP do bloco (PNG) do radar: valida quadro/coordenadas (RainRadarService.getTile), ETag + If-None-Match (304) e Cache-Control
 * público curto. Separado do index.ts só para poder ser testado sem subir o worker inteiro.
 */
export function sendRainTile(req: http.IncomingMessage, res: http.ServerResponse, q: { f: string | null; z: string | null; x: string | null; y: string | null; p?: string | null }): void {
  const t = RainRadarService.getTile(q);
  if (t.status !== 200 || !t.buf || !t.etag) {
    res.writeHead(t.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: t.error || 'erro' }));
    return;
  }
  // Bloco de um quadro fixo nunca muda: guardar por 10 min no navegador/borda; se mudar, o ETag muda
  const cacheControl = hardenCacheControl(req, publicCache(600));
  if (etagMatches(req.headers['if-none-match'], t.etag)) {
    res.writeHead(304, { 'Cache-Control': cacheControl, ETag: t.etag });
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': cacheControl, ETag: t.etag, 'Content-Length': t.buf.length });
  res.end(req.method === 'HEAD' ? undefined : t.buf);
}
