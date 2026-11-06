/**
 * Identificação segura do IP do visitante, ajustada com a cadeia REAL observada no Railway (ver docs/validacao-ip-railway.md):
 *   conexão TCP vinda de 100.64.0.x; X-Forwarded-For = "<visitante>, <IP público do edge do Railway>"; X-Real-IP = visitante.
 *   O edge SOBRESCREVE X-Forwarded-For e X-Real-IP (valores forjados pelo cliente não chegam). Forwarded, CF-Connecting-IP e
 *   True-Client-IP passam sem validação, então são ignorados, salvo CF-Connecting-IP com Cloudflare configurada.
 *
 * Regras:
 *  1. Cabeçalhos de encaminhamento só são lidos quando quem abriu o socket é um proxy CONFIÁVEL (TRUSTED_PROXY_CIDRS;
 *     padrão: 100.64.0.0/10 do Railway, observado, e loopback). Conexão direta de IP público: cabeçalhos ignorados.
 *  2. Do X-Forwarded-For descartam-se os últimos `xffHops` valores (acrescentados pelos proxies confiáveis; observado: 1,
 *     o edge do Railway). Do que sobra, percorre-se da direita para a esquerda pulando faixas confiáveis (Cloudflare, se
 *     configurada); o primeiro IP restante é o visitante. O que o visitante escreve fica à esquerda e nunca é lido, mesmo
 *     que o edge passe a acrescentar em vez de sobrescrever.
 *  3. Entrada inválida interrompe a leitura (nunca se usa texto do cliente); sem cadeia utilizável, usa X-Real-IP e, por fim,
 *     o IP da conexão. X-Real-IP e cadeia discordando marca a requisição como suspeita (usa a cadeia).
 *  4. CF-Connecting-IP só vale se o salto anterior estiver nas faixas da Cloudflare (CLOUDFLARE_CIDRS). Sem a lista, com
 *     Cloudflare na frente todos os visitantes viram o IP da Cloudflare: NÃO ativar Cloudflare sem preencher a lista.
 *  5. IPv4-mapeado é normalizado; IPv6 é agrupado por /64.
 */

export interface Cidr { family: 4 | 6; net: bigint; bits: number }

const BIG = (n: number) => BigInt(n);

export function parseIp(raw: string): { family: 4 | 6; value: bigint } | null {
  let s = String(raw ?? '').trim();
  if (!s) return null;
  if (s.startsWith('[') && s.includes(']')) s = s.slice(1, s.indexOf(']')); // [::1]:1234
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) s = s.slice(0, s.lastIndexOf(':')); // 1.2.3.4:5678
  s = s.replace(/%.+$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s);
  if (mapped) s = mapped[1];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) {
    const p = s.split('.').map(Number);
    if (p.some((x) => x > 255 || Number.isNaN(x)) || s.split('.').some((x) => x.length > 1 && x.startsWith('0'))) return null;
    return { family: 4, value: (BIG(p[0]) << 24n) | (BIG(p[1]) << 16n) | (BIG(p[2]) << 8n) | BIG(p[3]) };
  }
  if (!s.includes(':') || !/^[0-9a-f:.]+$/i.test(s)) return null;
  let head = s, tail = '';
  if (s.includes('::')) {
    if (s.split('::').length > 2) return null;
    [head, tail] = s.split('::');
  }
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = s.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return { family: 6, value: groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n) };
}

export function parseCidr(text: string): Cidr | null {
  const [addr, len] = String(text).trim().split('/');
  const ip = parseIp(addr);
  if (!ip) return null;
  const max = ip.family === 4 ? 32 : 128;
  const bits = len === undefined ? max : Number(len);
  if (!Number.isInteger(bits) || bits < 0 || bits > max) return null;
  const mask = bits === 0 ? 0n : ((1n << BIG(max)) - 1n) ^ ((1n << BIG(max - bits)) - 1n);
  return { family: ip.family, net: ip.value & mask, bits };
}

export function parseCidrList(text: string | undefined): Cidr[] {
  return String(text ?? '').split(/[\s,]+/).filter(Boolean).map(parseCidr).filter((c): c is Cidr => !!c);
}

export function inCidrs(raw: string, list: Cidr[]): boolean {
  const ip = parseIp(raw);
  if (!ip) return false;
  return list.some((c) => {
    if (c.family !== ip.family) return false;
    const max = ip.family === 4 ? 32 : 128;
    const mask = c.bits === 0 ? 0n : ((1n << BIG(max)) - 1n) ^ ((1n << BIG(max - c.bits)) - 1n);
    return (ip.value & mask) === c.net;
  });
}

/** Rede privada do Railway (CGNAT 100.64.0.0/10 e fd12::/16), loopback local */
export const DEFAULT_TRUSTED = '100.64.0.0/10, 127.0.0.0/8, ::1/128, fd00::/8';

export interface ClientIpConfig {
  /** proxies cujo cabeçalho pode ser lido (o salto imediato e os saltos intermediários da cadeia) */
  trusted: Cidr[];
  /** faixas da Cloudflare; vazio = Cloudflare ainda não está na frente do site */
  cloudflare: Cidr[];
  /** quantos valores do FIM do X-Forwarded-For foram acrescentados por proxies confiáveis (Railway observado: 1) */
  xffHops: number;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ClientIpConfig {
  const hops = Number(env.CLIENT_IP_XFF_HOPS);
  return { trusted: parseCidrList(env.TRUSTED_PROXY_CIDRS ?? DEFAULT_TRUSTED), cloudflare: parseCidrList(env.CLOUDFLARE_CIDRS), xffHops: Number.isInteger(hops) && hops >= 0 ? hops : 1 };
}

export interface ClientIp {
  ip: string;
  source: 'peer' | 'x-forwarded-for' | 'x-real-ip' | 'cf-connecting-ip';
  /** a conexão veio de um proxy confiável */
  viaTrustedProxy: boolean;
  /** cabeçalho presente porém inválido/incoerente: o valor lido não foi usado */
  suspicious: boolean;
}

const norm = (raw: string): string => {
  const p = parseIp(raw);
  if (!p) return raw;
  if (p.family === 4) { const v = p.value; return [24n, 16n, 8n, 0n].map((sh) => Number((v >> sh) & 255n)).join('.'); }
  const g: string[] = [];
  for (let i = 7; i >= 0; i--) g.push(((p.value >> BIG(i * 16)) & 0xffffn).toString(16));
  return g.join(':');
};

export function resolveClientIp(
  peer: string | undefined,
  headers: { 'x-forwarded-for'?: string | string[]; 'x-real-ip'?: string | string[]; 'cf-connecting-ip'?: string | string[] },
  cfg: ClientIpConfig
): ClientIp {
  const peerIp = norm(peer || 'unknown');
  const allTrusted = [...cfg.trusted, ...cfg.cloudflare];
  if (!inCidrs(peerIp, cfg.trusted)) return { ip: peerIp, source: 'peer', viaTrustedProxy: false, suspicious: false };

  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(',') : v ?? '');
  const full = first(headers['x-forwarded-for']).split(',').map((s) => s.trim()).filter(Boolean);
  const chain = cfg.xffHops > 0 ? full.slice(0, Math.max(0, full.length - cfg.xffHops)) : full;
  let lastValid = peerIp;
  let suspicious = false;
  let found: string | null = null;
  for (let i = chain.length - 1; i >= 0; i--) {
    const e = chain[i];
    if (!parseIp(e)) { suspicious = true; break; }
    lastValid = norm(e);
    if (inCidrs(lastValid, allTrusted)) continue;
    found = lastValid;
    break;
  }
  const realIpRaw = first(headers['x-real-ip']).trim();
  const realIp = realIpRaw && parseIp(realIpRaw) ? norm(realIpRaw) : null;
  if (found && realIp && realIp !== found && !cfg.cloudflare.length) suspicious = true;
  if (!found && realIp && !inCidrs(realIp, allTrusted) && !cfg.cloudflare.length) {
    return { ip: realIp, source: 'x-real-ip', viaTrustedProxy: true, suspicious };
  }

  // Cloudflare: o IP do visitante vem em CF-Connecting-IP, mas só se o salto anterior é mesmo da Cloudflare
  const cf = first(headers['cf-connecting-ip']).trim();
  if (cf && cfg.cloudflare.length) {
    const hopBefore = chain.length ? chain[chain.length - 1] : peerIp;
    if (inCidrs(hopBefore, cfg.cloudflare) && parseIp(cf)) return { ip: norm(cf), source: 'cf-connecting-ip', viaTrustedProxy: true, suspicious };
    if (!inCidrs(hopBefore, cfg.cloudflare)) suspicious = true; // CF-Connecting-IP vindo de quem não é Cloudflare: ignorado
  }

  if (found) return { ip: found, source: 'x-forwarded-for', viaTrustedProxy: true, suspicious };
  return { ip: lastValid, source: chain.length ? 'x-forwarded-for' : 'peer', viaTrustedProxy: true, suspicious };
}

/** Chave do contador: IPv4 inteiro; IPv6 pelo prefixo /64 */
export function bucketKey(ip: string): string {
  const p = parseIp(ip);
  if (!p || p.family === 4) return ip;
  const hextets: string[] = [];
  for (let i = 7; i >= 4; i--) hextets.push(((p.value >> BIG(i * 16)) & 0xffffn).toString(16));
  return `${hextets.join(':')}::/64`;
}
