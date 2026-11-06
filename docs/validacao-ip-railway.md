# Validação da cadeia de proxies do Railway (2026-11-05)

Serviço temporário isolado (projeto `tmp-ip-diag`, função Bun sem credenciais, protegida por token, 30 min de vida). Duas requisições reais pela URL pública `*.up.railway.app`, mais variações. O serviço foi **apagado** logo depois (a URL passou a responder 404).

## Resultado observado
| Item | Observado |
|---|---|
| Conexão TCP | `100.64.0.x` (rede interna do Railway; muda a cada requisição) |
| `X-Forwarded-For` | `<IP do visitante>, <IP público do edge do Railway>` (edge visto: `46.151.194.129` e `.130`) |
| `X-Real-IP` | IP do visitante |
| `X-Forwarded-Proto` / `-Host` | `https` / domínio público |
| Requisição com `X-Forwarded-For: 1.2.3.4, 100.64.0.1` e `X-Real-IP: 9.9.9.9` forjados | **O edge sobrescreveu os dois**: o serviço recebeu apenas o IP real e o edge |
| Duas linhas de `X-Forwarded-For`, `X-Forwarded-Host: evil`, `X-Forwarded-Proto: http` forjados | Também sobrescritos |
| `Forwarded`, `CF-Connecting-IP`, `True-Client-IP` forjados | **Passaram sem validação** (devem ser ignorados) |
| IPv6 | Não testado (a máquina de teste não tem IPv6) |

## Consequência para o código
- O primeiro valor do `X-Forwarded-For` é o visitante hoje, mas depender disso seria frágil; a regra adotada descarta o último valor (o do edge, `CLIENT_IP_XFF_HOPS=1`) e lê o anterior, de modo que um valor escrito pelo cliente, mesmo que o edge passasse a acrescentar em vez de sobrescrever, fica à esquerda e não é lido.
- A regra antiga ("rightmost não confiável") teria atribuído **todos** os visitantes ao IP do edge (público, fora de 100.64.0.0/10): por isso foi ajustada.
- Cabeçalhos de encaminhamento só são lidos quando a conexão vem de `100.64.0.0/10` ou loopback (`TRUSTED_PROXY_CIDRS`).
- Cloudflare **não** foi ativada. Antes de colocá-la na frente é obrigatório preencher `CLOUDFLARE_CIDRS` e revalidar a cadeia (haverá um salto a mais: `CLIENT_IP_XFF_HOPS` e a lista precisam refletir isso).
