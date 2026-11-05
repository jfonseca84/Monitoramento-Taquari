// Testes da PROPOSTA de identificação de IP (clientip.service.ts). npx tsx tests/mock/clientip.test.ts
import { resolveClientIp, configFromEnv, parseCidrList, bucketKey, DEFAULT_TRUSTED, type ClientIpConfig } from '../../river-updater/src/services/clientip.service.ts';

const checks: Array<{ ok: boolean }> = [];
const eq = (name: string, got: any, want: any) => { const ok = JSON.stringify(got) === JSON.stringify(want); checks.push({ ok }); console.log(`  ${ok ? '✔' : '✘'} ${name}${ok ? '' : `  — obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`}`); };

const railway: ClientIpConfig = { trusted: parseCidrList(DEFAULT_TRUSTED), cloudflare: [] };
// Faixas de exemplo da Cloudflare (produção: copiar a lista oficial de cloudflare.com/ips para CLOUDFLARE_CIDRS)
const cf: ClientIpConfig = { trusted: railway.trusted, cloudflare: parseCidrList('173.245.48.0/20, 103.21.244.0/22, 2400:cb00::/32') };
const RW = '100.64.0.5'; // salto do Railway (rede interna)
const ip = (peer: string, xff: string | string[] | undefined, cfg = railway, extra: any = {}) => resolveClientIp(peer, { 'x-forwarded-for': xff, ...extra }, cfg);

console.log('\n=== Cabeçalho ausente');
eq('atrás do proxy, sem cabeçalho: usa o IP do salto', ip(RW, undefined).ip, '100.64.0.5');
eq('conexão direta (IP público), sem cabeçalho: usa o IP da conexão', ip('203.0.113.9', undefined).ip, '203.0.113.9');
eq('cabeçalho vazio', ip(RW, '').ip, '100.64.0.5');

console.log('\n=== Cabeçalho com um IP');
eq('proxy confiável + 1 IP: esse IP', ip(RW, '198.51.100.7').ip, '198.51.100.7');
eq('IPv6 de visitante', ip(RW, '2001:db8:1:2:3:4:5:6').ip, '2001:db8:1:2:3:4:5:6');
eq('IPv4 com porta', ip(RW, '198.51.100.7:51234').ip, '198.51.100.7');
eq('IPv4-mapeado normalizado', ip('::ffff:100.64.0.5', '198.51.100.7').ip, '198.51.100.7');

console.log('\n=== Cabeçalho com vários IPs');
eq('visitante + salto interno do Railway: o visitante', ip(RW, '198.51.100.7, 100.64.0.9').ip, '198.51.100.7');
eq('cadeia com dois saltos internos', ip(RW, '198.51.100.7, 100.64.0.9, 100.64.0.11').ip, '198.51.100.7');
eq('cabeçalho repetido (array) é unido', ip(RW, ['198.51.100.7', '100.64.0.9']).ip, '198.51.100.7');

console.log('\n=== Cabeçalho falsificado pelo cliente');
eq('cliente forja 1.2.3.4 e o proxy acrescenta o IP real: vale o real', ip(RW, '1.2.3.4, 198.51.100.7').ip, '198.51.100.7');
eq('cliente forja vários IPs', ip(RW, '1.1.1.1, 2.2.2.2, 3.3.3.3, 198.51.100.7').ip, '198.51.100.7');
eq('cliente forja IP interno para se passar por proxy', ip(RW, '100.64.0.1, 198.51.100.7').ip, '198.51.100.7');
eq('cliente forja texto: ignorado', ip(RW, 'evil, 198.51.100.7').ip, '198.51.100.7');
const junk = ip(RW, '198.51.100.7, <script>');
eq('lixo À DIREITA (não pode vir do proxy): não usa o texto, marca suspeito', [junk.ip, junk.suspicious], ['100.64.0.5', true]);
eq('conexão DIRETA com cabeçalho forjado: ignorado', ip('203.0.113.9', '1.2.3.4').ip, '203.0.113.9');
eq('conexão direta de IP "interno" fora da lista: ignorado', ip('10.0.0.5', '1.2.3.4').ip, '10.0.0.5');
const old = (xff: string) => xff.split(',')[0].trim();
eq('(comparação) a lógica ATUAL aceitaria o IP forjado', old('1.2.3.4, 198.51.100.7'), '1.2.3.4');

console.log('\n=== Proxy confiável configurado por variável de ambiente');
const envCfg = configFromEnv({ TRUSTED_PROXY_CIDRS: '192.0.2.0/24' } as any);
eq('proxy da lista: lê o cabeçalho', resolveClientIp('192.0.2.10', { 'x-forwarded-for': '198.51.100.7' }, envCfg).ip, '198.51.100.7');
eq('proxy fora da lista: ignora', resolveClientIp('100.64.0.5', { 'x-forwarded-for': '198.51.100.7' }, envCfg).ip, '100.64.0.5');
eq('lista de CIDR inválida não quebra (cai em nenhum proxy confiável)', configFromEnv({ TRUSTED_PROXY_CIDRS: 'lixo' } as any).trusted.length, 0);

console.log('\n=== Cenário futuro com Cloudflare na frente do Railway');
eq('cadeia visitante → Cloudflare → Railway: XFF "visitante, IP_da_Cloudflare"', ip(RW, '198.51.100.7, 173.245.48.1', cf).ip, '198.51.100.7');
eq('com CF-Connecting-IP vindo da Cloudflare', ip(RW, '198.51.100.7, 173.245.48.1', cf, { 'cf-connecting-ip': '198.51.100.7' }).source, 'cf-connecting-ip');
eq('visitante forja XFF e CF-Connecting-IP: a Cloudflare sobrescreve o dela; o forjado fica à esquerda', ip(RW, '9.9.9.9, 198.51.100.7, 173.245.48.1', cf, { 'cf-connecting-ip': '198.51.100.7' }).ip, '198.51.100.7');
const fakeCf = ip(RW, '198.51.100.7', cf, { 'cf-connecting-ip': '1.2.3.4' });
eq('CF-Connecting-IP forjado por quem NÃO é Cloudflare: ignorado e marcado', [fakeCf.ip, fakeCf.suspicious], ['198.51.100.7', true]);
eq('Cloudflare em IPv6', ip(RW, '2001:db8::7, 2400:cb00::1', cf).ip, '2001:db8:0:0:0:0:0:7');
eq('ATENÇÃO: com Cloudflare na frente e CLOUDFLARE_CIDRS vazio, todos virariam o IP da Cloudflare (por isso a lista é obrigatória)', ip(RW, '198.51.100.7, 173.245.48.1', railway).ip, '173.245.48.1');

console.log('\n=== Agrupamento IPv6');
eq('IPv4 inalterado', bucketKey('198.51.100.7'), '198.51.100.7');
eq('dois endereços do mesmo /64 dividem o contador', bucketKey('2001:db8:1:2:aaaa::1') === bucketKey('2001:db8:1:2:bbbb::2'), true);
eq('/64 diferentes têm contadores diferentes', bucketKey('2001:db8:1:2::1') === bucketKey('2001:db8:1:3::1'), false);

const failed = checks.filter((c) => !c.ok).length;
console.log(`\nResumo: ${checks.length - failed}/${checks.length} verificações passaram.`);
process.exit(failed ? 1 : 0);
