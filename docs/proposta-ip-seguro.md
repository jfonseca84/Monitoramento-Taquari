# Proposta: identificação segura do IP do visitante (não implementada no servidor)

## Situação atual (commit 65c9e4c)
`x-forwarded-for` é lido pelo **primeiro** valor. Se o Railway acrescenta o IP real ao final da cadeia (o que a equipe do Railway afirma em parte das respostas públicas), o primeiro valor é o que o visitante escreveu: qualquer um escolhe o próprio IP e foge de todos os limites por IP.

## O que se sabe sobre a cadeia do Railway
A documentação oficial não descreve o tratamento de `X-Forwarded-For`. Respostas da equipe no fórum se contradizem (uma diz que o proxy acrescenta ao final e preserva o que o cliente enviou; outra, que o proxy remove o valor do cliente). Há relatos de IPs de CDN no lugar do IP do visitante quando existe outra CDN na frente. **Conclusão: não dá para decidir pela documentação; é preciso medir no serviço real** (ver "Validação").

## Solução proposta (`clientip.service.ts`, testada, ainda sem ligação ao servidor)
1. Só lê cabeçalhos quando quem abriu a conexão é um proxy confiável (`TRUSTED_PROXY_CIDRS`; padrão: rede interna do Railway 100.64.0.0/10, loopback e fd00::/8). Conexão direta: cabeçalhos ignorados.
2. Percorre `X-Forwarded-For` da direita para a esquerda, pulando proxies confiáveis; o primeiro IP não confiável é o visitante. O que o cliente escreve fica à esquerda e nunca é lido. Vale se o Railway acrescenta ou se remove o valor do cliente. Não depende de contar saltos.
3. Entrada inválida interrompe a leitura (não se usa texto do cliente) e a requisição é marcada como suspeita.
4. Com Cloudflare: `CLOUDFLARE_CIDRS` (lista oficial) é obrigatória; `CF-Connecting-IP` só vale se o salto anterior é da Cloudflare. Sem a lista, todos os visitantes viram o IP da Cloudflare (testado).
5. IPv6 agrupado por /64.

## Validação necessária antes de ligar (em ambiente real)
Um registro temporário (apenas log, sem alterar respostas) do IP da conexão e do cabeçalho em algumas requisições: uma normal e uma com `X-Forwarded-For` forjado enviada por um teste. Confirma a faixa de IP do proxy do Railway e se o valor forjado fica à esquerda.

## Lacunas de proteção quando o IP é forjado (medidas, código atual)
- Rotas com parâmetro (300/min) e histórico por datas (60/min): contornadas (1000/1000 e 300/300 respondidas).
- Assistente de IA: protegido pelo teto global (120/min e 8 simultâneos).
- Coleta administrativa: sem teto global; 300/300 tentativas de token chegaram à validação.
- Pedidos com `cityId` inventado: cada um gera consultas ao banco (600 consultas para 300 pedidos).
Medidas propostas (aguardam aprovação): teto global por minuto e de simultâneos para `admin` e `download`; validar `cityId` contra a lista de cidades do cache antes de consultar o banco (404 sem tocar no banco); teto global de pedidos em andamento no processo.

## Andamento (autorização controlada)
- Instrumentação temporária: `tools/ip-diag/server.mjs` (servidor isolado, sem dependências nem credenciais, protegido por token, responde só a quem pergunta, não grava nada e se desliga sozinho). Ainda NÃO executada no Railway: depende de decisão sobre onde subir (ver relatório).
- `clientip.service.ts` continua sem ligação ao servidor, aguardando os dados reais.
- Proteções globais implementadas (limites configuráveis): histórico por datas 1.200/min, coleta administrativa 30/min, 2.000 pedidos simultâneos no processo, validação de `cityId` contra a lista em cache.
