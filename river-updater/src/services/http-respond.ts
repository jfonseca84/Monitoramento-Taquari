import http from 'node:http';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { BoundedCache } from './cache-kit.js';
import { hardenCacheControl } from './cache-policy.js';

/**
 * Respostas HTTP da camada de disponibilização: compressão (brotli/gzip), ETag e 304.
 * A serialização e a compressão são feitas UMA vez por dado em cache (e não a cada visitante):
 * o resultado fica ligado ao próprio objeto em cache (WeakMap) e some junto com ele.
 */

const MIN_COMPRESS_BYTES = 1024;

type Encoding = 'br' | 'gzip' | null;

interface Encoded {
  json: Buffer;
  etag: string;
  gzip?: Promise<Buffer>;
  br?: Promise<Buffer>;
}

const encodedMemo = new WeakMap<object, Encoded>();

export function pickEncoding(req: http.IncomingMessage): Encoding {
  const h = String(req.headers['accept-encoding'] || '').toLowerCase();
  if (/\bbr\b/.test(h)) return 'br';
  if (/\bgzip\b/.test(h)) return 'gzip';
  return null;
}

function compress(buf: Buffer, enc: Exclude<Encoding, null>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const cb = (err: Error | null, out: Buffer) => (err ? reject(err) : resolve(out));
    if (enc === 'br') {
      zlib.brotliCompress(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }, cb);
    } else {
      zlib.gzip(buf, { level: 6 }, cb);
    }
  });
}

function encode(data: unknown): Encoded {
  const isObj = typeof data === 'object' && data !== null;
  if (isObj) {
    const memo = encodedMemo.get(data as object);
    if (memo) return memo;
  }
  const json = Buffer.from(JSON.stringify(data) ?? 'null', 'utf8');
  // O ETag identifica o CONTEÚDO: as horas de renovação do cache (cachedAt/expiresAt, diferentes em cada instância) ficam
  // de fora. Assim, duas instâncias com o mesmo conteúdo geram o mesmo ETag e o navegador recebe 304 de qualquer uma delas.
  let basis: Buffer = json;
  if (isObj && !Array.isArray(data) && typeof (data as any).cachedAt === 'string' && typeof (data as any).expiresAt === 'string') {
    const { cachedAt: _c, expiresAt: _e, ...content } = data as Record<string, unknown>;
    basis = Buffer.from(JSON.stringify(content) ?? 'null', 'utf8');
  }
  const etag = `"${crypto.createHash('sha1').update(basis).digest('base64url').slice(0, 20)}"`;
  const enc: Encoded = { json, etag };
  if (isObj) encodedMemo.set(data as object, enc);
  return enc;
}

function bodyFor(enc: Encoded, encoding: Encoding): Promise<Buffer> | Buffer {
  if (!encoding || enc.json.length < MIN_COMPRESS_BYTES) return enc.json;
  if (encoding === 'br') return (enc.br ||= compress(enc.json, 'br'));
  return (enc.gzip ||= compress(enc.json, 'gzip'));
}

/** Envia JSON com compressão, ETag e suporte a If-None-Match (304). */
/**
 * If-None-Match, comparação FRACA (RFC 9110): o navegador pode enviar o ETag como W/"x" (a Cloudflare transforma o ETag em fraco
 * ao comprimir), uma lista ("a", "b") ou "*". Comparar a string inteira fazia todo pedido condicional atrás da Cloudflare virar 200.
 */
export function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (raw.trim() === '*') return true;
  const strip = (v: string) => v.trim().replace(/^W\//i, '');
  const mine = strip(etag);
  return raw.split(',').some((v) => strip(v) === mine);
}

export async function sendJson(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  data: unknown,
  cacheControl: string,
  status = 200
): Promise<void> {
  try {
    const enc = encode(data);
    const encoding = pickEncoding(req);
    const headers: Record<string, string | number> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': hardenCacheControl(req, cacheControl),
      Vary: 'Accept-Encoding'
    };
    if (status === 200) headers['ETag'] = enc.etag;

    if (status === 200 && etagMatches(req.headers['if-none-match'], enc.etag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }

    const small = enc.json.length < MIN_COMPRESS_BYTES;
    const body = await bodyFor(enc, encoding);
    if (encoding && !small) headers['Content-Encoding'] = encoding;
    headers['Content-Length'] = body.length;
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (err: any) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: err?.message || String(err) }));
    } else {
      res.end();
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Arquivos estáticos do site: lidos uma vez, comprimidos uma vez, servidos da memória
// ---------------------------------------------------------------------------------------------
const COMPRESSIBLE_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.xml', '.txt']);
const MAX_STATIC_COMPRESS_BYTES = 5 * 1024 * 1024;

interface StaticEntry {
  mtimeMs: number;
  size: number;
  raw: Buffer;
  gzip?: Promise<Buffer>;
  br?: Promise<Buffer>;
}

const staticMemo = new BoundedCache<StaticEntry>('static', 80, 64);

export function isCompressibleStatic(ext: string, size: number): boolean {
  return COMPRESSIBLE_EXT.has(ext) && size > 0 && size <= MAX_STATIC_COMPRESS_BYTES;
}

/**
 * Serve um arquivo de texto do site com compressão. Devolve false se não puder (o chamador serve como antes).
 * `headers` já traz Content-Type e Cache-Control; aqui entram ETag por variante, Vary e Content-Encoding.
 */
export async function sendStaticCompressed(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string,
  stats: fs.Stats,
  headers: Record<string, string>
): Promise<boolean> {
  try {
    let entry = staticMemo.get(filePath);
    if (!entry || entry.mtimeMs !== stats.mtimeMs || entry.size !== stats.size) {
      const raw = await fs.promises.readFile(filePath);
      entry = { mtimeMs: stats.mtimeMs, size: stats.size, raw };
      staticMemo.set(filePath, entry, raw.length * 3);
    }
    const encoding = entry.raw.length >= MIN_COMPRESS_BYTES ? pickEncoding(req) : null;
    const out: Record<string, string | number> = { ...headers, Vary: 'Accept-Encoding' };
    out['ETag'] = `"${stats.size}-${stats.mtime.getTime()}${encoding ? '-' + encoding : ''}"`;

    const ifNoneMatch = req.headers['if-none-match'];
    const ifModifiedSince = req.headers['if-modified-since'];
    if (etagMatches(ifNoneMatch, out['ETag'] as string) || (!ifNoneMatch && ifModifiedSince && new Date(ifModifiedSince) >= stats.mtime)) {
      res.writeHead(304, out);
      res.end();
      return true;
    }

    let body: Buffer = entry.raw;
    if (encoding === 'br') body = await (entry.br ||= compress(entry.raw, 'br'));
    else if (encoding === 'gzip') body = await (entry.gzip ||= compress(entry.raw, 'gzip'));
    if (encoding) out['Content-Encoding'] = encoding;
    out['Content-Length'] = body.length;
    res.writeHead(200, out);
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  } catch {
    return false;
  }
}
