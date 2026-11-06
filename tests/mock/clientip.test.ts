// Testes da identificação de IP (clientip.service.ts), com a cadeia REAL observada no Railway. npx tsx tests/mock/clientip.test.ts
import { resolveClientIp, configFromEnv, parseCidrList, bucketKey, isUnattributed, DEFAULT_TRUSTED, type ClientIpConfig } from '../../river-updater/src/services/clientip.service.ts';

const checks: Array<{ ok: boolean }> = [];
const eq = (name: string, got: any, want: any) => { const ok = JSON.stringify(got) === JSON.stringify(want); checks.push({ ok }); console.log(`  ${ok ? '✔' : '✘'} ${name}${ok ? '' : `  — obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`}`); };

const railway: ClientIpConfig = { trusted: parseCidrList(DEFAULT_TRUSTED), cloudflare: [], xffHops: 1 };
const cf: ClientIpConfig = { trusted: railway.trusted, cloudflare: parseCidrList('173.245.48.0/20, 103.21.244.0/22, 2400:cb00::/32'), xffHops: 1 };
const PEER = '100.64.0.2';       // conexão TCP observada no Railway
const EDGE = '46.151.194.130';   // IP público do edge do Railway, último valor do X-Forwarded-For (observado)
const run = (peer: string, xff: string | string[] | undefined, extra: any = {}, cfg = railway) => resolveClientIp(peer, { 'x-forwarded-for': xff, ...extra }, cfg);

console.log('\n=== Observado no Railway (2026-11-05)');
eq('requisição normal: XFF "179.127.139.57, edge" e X-Real-IP', run(PEER, `179.127.139.57, ${EDGE}`, { 'x-real-ip': '179.127.139.57' }).ip, '179.127.139.57');
const forged = run('100.64.0.3', `179.127.139.57, ${EDGE}`, { 'x-real-ip': '179.127.139.57' });
eq('requisição com XFF/X-Real-IP forjados: o edge sobrescreveu, vale o IP real', [forged.ip, forged.suspicious], ['179.127.139.57', false]);
eq('Forwarded, CF-Connecting-IP e True-Client-IP forjados (passam pelo edge) são ignorados', run(PEER, `179.127.139.57, ${EDGE}`, { 'x-real-ip': '179.127.139.57', 'cf-connecting-ip': '4.4.4.4', forwarded: 'for=3.3.3.3', 'true-client-ip': '5.5.5.5' }).ip, '179.127.139.57');

console.log('\n=== Cabeçalho ausente');
eq('atrás do proxy, sem cabeçalhos: usa o IP da conexão', run(PEER, undefined).ip, PEER);
eq('conexão direta (IP público), sem cabeçalho', run('203.0.113.9', undefined).ip, '203.0.113.9');
eq('cabeçalho vazio', run(PEER, '').ip, PEER);
eq('só o edge no XFF (nada à esquerda): cai para X-Real-IP', run(PEER, EDGE, { 'x-real-ip': '198.51.100.7' }).ip, '198.51.100.7');

console.log('\n=== Cabeçalho com um ou vários IPs');
eq('XFF "visitante, edge"', run(PEER, `198.51.100.7, ${EDGE}`).ip, '198.51.100.7');
eq('IPv6 de visitante', run(PEER, `2001:db8:1:2:3:4:5:6, ${EDGE}`).ip, '2001:db8:1:2:3:4:5:6');
eq('IPv4 com porta', run(PEER, `198.51.100.7:51234, ${EDGE}`).ip, '198.51.100.7');
eq('IPv4-mapeado na conexão', run('::ffff:100.64.0.2', `198.51.100.7, ${EDGE}`).ip, '198.51.100.7');
eq('cabeçalho repetido (array) é unido', run(PEER, ['198.51.100.7', EDGE]).ip, '198.51.100.7');

console.log('\n=== Cabeçalho falsificado pelo cliente (caso em que o edge ACRESCENTA em vez de sobrescrever)');
eq('cliente escreve 1.2.3.4 antes: o valor forjado fica à esquerda e não é lido', run(PEER, `1.2.3.4, 198.51.100.7, ${EDGE}`).ip, '198.51.100.7');
eq('cliente escreve vários IPs', run(PEER, `1.1.1.1, 2.2.2.2, 3.3.3.3, 198.51.100.7, ${EDGE}`).ip, '198.51.100.7');
eq('cliente escreve IP interno para se passar por proxy', run(PEER, `100.64.0.1, 198.51.100.7, ${EDGE}`).ip, '198.51.100.7');
eq('cliente escreve texto', run(PEER, `evil, 198.51.100.7, ${EDGE}`).ip, '198.51.100.7');
const junk = run(PEER, `198.51.100.7, <script>, ${EDGE}`);
eq('lixo logo antes do edge: não usa o texto, marca suspeito', [junk.ip, junk.suspicious], [PEER, true]);
eq('conexão DIRETA com cabeçalho forjado: ignorado', run('203.0.113.9', '1.2.3.4').ip, '203.0.113.9');
eq('conexão de IP privado fora da lista confiável: ignorado', run('10.0.0.5', '1.2.3.4').ip, '10.0.0.5');
const disagree = run(PEER, `198.51.100.7, ${EDGE}`, { 'x-real-ip': '9.9.9.9' });
eq('X-Real-IP discordando da cadeia: vale a cadeia e marca suspeito', [disagree.ip, disagree.suspicious], ['198.51.100.7', true]);
const old = (xff: string) => xff.split(',')[0].trim();
eq('(comparação) a lógica antiga, num caso de acréscimo, aceitaria o IP forjado', old(`1.2.3.4, 198.51.100.7, ${EDGE}`), '1.2.3.4');

console.log('\n=== Proxy confiável por variável de ambiente');
const envCfg = configFromEnv({ TRUSTED_PROXY_CIDRS: '192.0.2.0/24' } as any);
eq('proxy da lista: lê o cabeçalho', resolveClientIp('192.0.2.10', { 'x-forwarded-for': `198.51.100.7, ${EDGE}` }, envCfg).ip, '198.51.100.7');
eq('proxy fora da lista: ignora', resolveClientIp(PEER, { 'x-forwarded-for': `198.51.100.7, ${EDGE}` }, envCfg).ip, PEER);
eq('lista inválida não quebra', configFromEnv({ TRUSTED_PROXY_CIDRS: 'lixo' } as any).trusted.length, 0);
eq('padrão: 1 salto no XFF', configFromEnv({} as any).xffHops, 1);
eq('CLIENT_IP_XFF_HOPS=0 (sem proxy acrescentando)', configFromEnv({ CLIENT_IP_XFF_HOPS: '0' } as any).xffHops, 0);

console.log('\n=== Cenário futuro: Cloudflare na frente do Railway (cadeia: visitante, Cloudflare, edge)');
eq('com CLOUDFLARE_CIDRS: o visitante', run(PEER, `198.51.100.7, 173.245.48.1, ${EDGE}`, {}, cf).ip, '198.51.100.7');
eq('com CF-Connecting-IP vindo da Cloudflare', run(PEER, `198.51.100.7, 173.245.48.1, ${EDGE}`, { 'cf-connecting-ip': '198.51.100.7' }, cf).source, 'cf-connecting-ip');
eq('visitante forja XFF e CF-Connecting-IP: o forjado fica à esquerda', run(PEER, `9.9.9.9, 198.51.100.7, 173.245.48.1, ${EDGE}`, { 'cf-connecting-ip': '198.51.100.7' }, cf).ip, '198.51.100.7');
const fakeCf = run(PEER, `198.51.100.7, ${EDGE}`, { 'cf-connecting-ip': '1.2.3.4' }, cf);
eq('CF-Connecting-IP forjado por quem NÃO é Cloudflare: ignorado e marcado', [fakeCf.ip, fakeCf.suspicious], ['198.51.100.7', true]);
eq('Cloudflare em IPv6', run(PEER, `2001:db8::7, 2400:cb00::1, ${EDGE}`, {}, cf).ip, '2001:db8:0:0:0:0:0:7');
eq('ATENÇÃO: Cloudflare na frente e CLOUDFLARE_CIDRS vazio: todos virariam o IP da Cloudflare (a lista é obrigatória)', run(PEER, `198.51.100.7, 173.245.48.1, ${EDGE}`).ip, '173.245.48.1');


console.log('\n=== Produção real: nivelriotaquari.com.br JÁ passa pela Cloudflare (configuração padrão do código)');
const prod = configFromEnv({} as any);
eq('a configuração padrão traz as faixas da Cloudflare e 1 salto de XFF', [prod.cloudflare.length > 15, prod.xffHops], [true, 1]);
const viaCf1 = resolveClientIp('100.64.0.2', { 'x-forwarded-for': `104.16.10.20, ${EDGE}`, 'x-real-ip': '104.16.10.20', 'cf-connecting-ip': '179.127.139.57' }, prod);
eq('forma A (Railway vê a Cloudflare como cliente): vale o CF-Connecting-IP', [viaCf1.ip, viaCf1.source, isUnattributed(viaCf1, prod)], ['179.127.139.57', 'cf-connecting-ip', false]);
const viaCf2 = resolveClientIp('100.64.0.2', { 'x-forwarded-for': `179.127.139.57, ${EDGE}`, 'x-real-ip': '179.127.139.57', 'cf-connecting-ip': '179.127.139.57' }, prod);
eq('forma B (Railway já entrega o visitante no XFF): o visitante, sem alarme', [viaCf2.ip, isUnattributed(viaCf2, prod)], ['179.127.139.57', false]);
const noHdr = resolveClientIp('100.64.0.2', { 'x-forwarded-for': `104.16.10.20, ${EDGE}` }, prod);
eq('Cloudflare sem CF-Connecting-IP: visitante NÃO identificado -> grupo "sem-ip" (não divide o contador da Cloudflare)', [noHdr.ip, isUnattributed(noHdr, prod)], ['104.16.10.20', true]);
const bypass = resolveClientIp('100.64.0.2', { 'x-forwarded-for': `198.51.100.9, ${EDGE}`, 'x-real-ip': '198.51.100.9', 'cf-connecting-ip': '1.2.3.4' }, prod);
eq('acesso DIRETO ao domínio do Railway (sem Cloudflare) com CF-Connecting-IP forjado: ignorado', [bypass.ip, bypass.suspicious, isUnattributed(bypass, prod)], ['198.51.100.9', true, false]);
const none = resolveClientIp('100.64.0.2', {}, prod);
eq('sem nenhum cabeçalho atrás do proxy: grupo "sem-ip"', isUnattributed(none, prod), true);
eq('CLOUDFLARE_CIDRS=none desliga a Cloudflare', configFromEnv({ CLOUDFLARE_CIDRS: 'none' } as any).cloudflare.length, 0);


console.log('\n=== Agrupamento IPv6');
eq('IPv4 inalterado', bucketKey('198.51.100.7'), '198.51.100.7');
eq('mesmo /64 divide o contador', bucketKey('2001:db8:1:2:aaaa::1') === bucketKey('2001:db8:1:2:bbbb::2'), true);
eq('/64 diferentes têm contadores diferentes', bucketKey('2001:db8:1:2::1') === bucketKey('2001:db8:1:3::1'), false);

const failed = checks.filter((c) => !c.ok).length;
console.log(`\nResumo: ${checks.length - failed}/${checks.length} verificações passaram.`);
process.exit(failed ? 1 : 0);
