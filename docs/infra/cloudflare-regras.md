# Cloudflare: o que foi verificado e o que você precisa configurar

## Verificado de fora (2026-11-06), sem acesso ao painel
- `nivelriotaquari.com.br` usa os servidores de nomes da Cloudflare (`martha` e `rodney`), responde com `Server: cloudflare`, brotli, HTTP/3, IPv4 e IPv6. HTTPS funciona.
- Arquivos do site (`/assets/*`, `Cache-Control: public, max-age=31536000, immutable`): cacheados (primeira resposta `MISS`, depois `HIT`).
- **Respostas de `/api/*`: `cf-cache-status: DYNAMIC`.** A Cloudflare não guarda JSON sem uma regra. Hoje **todo** pedido da API chega ao Railway.
- Não verificável de fora: modo SSL/TLS, WAF, Bot Fight, regras de rate limiting, Tiered Cache.

## O que o servidor entrega para a Cloudflare (nesta branch)
Política: `Cache-Control: public, max-age=N, stale-if-error=21600`. **Sem `s-maxage`.**

Por quê (documentação da Cloudflare, "Cache-Control directives"): `s-maxage` implica `proxy-revalidate`, e o `stale-if-error` é **ignorado** quando existe `s-maxage`, `proxy-revalidate`, `must-revalidate`, `no-cache` ou `no-store`. A primeira versão desta branch usava `s-maxage` e, por isso, **não** serviria a última cópia numa falha; foi corrigida. O `stale-if-error` só vale para erro 5xx da origem (500, 502, 503, 504), nunca para 404/400/429.

Consequências:
- Enquanto o Railway responde normalmente, nada fica velho por mais que o `max-age` (30 s na telemetria): vencido o prazo, a Cloudflare busca de novo.
- Se o Railway devolver 5xx, a Cloudflare entrega a **última cópia por até 6 horas**. A tela mostra a idade real da leitura ("Desatualizado: última leitura 05:15 (há 10 h)").
- O `max-age` vale também para o navegador (mesmo prazo da borda).
- Erros, `/health`, assistente de IA, coleta administrativa, respostas 429/503/405/413 e respostas provisórias saem com `no-store`.

Tabela de prazos (frequência real de atualização no servidor: nível a cada 5 min, vazão do rio a cada 15 min, clima a cada 15 min, modelos de previsão de hora em hora, barragens a cada 30 min):

| Rota | max-age | Atualização do dado | Justificativa |
|---|---|---|---|
| `/api/telemetry`, `/api/bootstrap` | 30 s | nível a cada 5 min; o servidor percebe leitura nova em até 30 s | prazo curto: é o dado que mais importa numa cheia; os visitantes consultam a cada 60 s |
| `/api/cities` | 30 s | igual à telemetria | mesmo conteúdo dos níveis |
| `/api/history/series` | 30 s | igual (renovada por versão da leitura) | gráfico segue o nível |
| `/api/history/readings` | 30 s | igual | tabela do Histórico inclui as últimas horas |
| `/api/alerts` | 30 s | quando o painel publica um alerta | alerta de cheia não pode demorar |
| `/api/history` | 60 s | agregado por hora | uma hora de resolução; 60 s sobra |
| `/api/site-config` | 60 s | quando o administrador salva | mudança do painel aparece em até ~1 min (mais o cache do servidor de 2 min) |
| `/api/news` | 120 s | coleta de notícias a cada algumas horas | conteúdo editorial |
| `/api/weather`, `/api/weather-series`, `/api/headwater-rain` | 120 s | clima a cada 15 min | prazo bem abaixo da atualização |
| `/api/flood-events` | 120 s | derivado das leituras de nível (cache do servidor de 15 min) | evento em andamento pode mudar |
| `/api/weather-models` | 300 s | de hora em hora | |
| `/api/weather-history`, `/api/river-flow`, `/api/river-flow-history` | 300 s | a cada 15 min | |
| `/api/dam-flow`, `/api/dam-history` | 300 s | a cada 30 min (CERAN publica de hora em hora) | |

`/api/river-flow` e `/api/dam-flow` só ganham esse prazo quando o dado real já está carregado; a resposta provisória do primeiro pedido (fonte lenta) vai com `no-store`.

## O que VOCÊ precisa fazer no painel (nesta ordem, só depois da publicação e do teste de fumaça)

### 1. Regra de cache da API
Painel Cloudflare → selecione `nivelriotaquari.com.br` → **Caching → Cache Rules → Create rule**.
- Nome: `API publica - cache na borda`
- Em "If incoming requests match…" → **Edit expression** e cole:
```
(starts_with(http.request.uri.path, "/api/")
 and http.request.method eq "GET"
 and not starts_with(http.request.uri.path, "/api/news/collect")
 and not starts_with(http.request.uri.path, "/api/chat")
 and not starts_with(http.request.uri.path, "/api/gemini/"))
```
- **Cache eligibility:** Eligible for cache
- **Edge TTL:** *Use cache-control header if present, bypass cache if not* — **não** use "Ignore cache-control header and use this TTL": a documentação diz que esse modo desliga as diretivas de revalidação e o `stale-if-error` deixa de valer
- **Browser TTL:** *Respect origin TTL*
- Não ative *Always Online* para a API (a documentação diz que ele faz a Cloudflare ignorar o `stale-if-error`).
- Deploy.

Conferência (no seu computador): `curl -sI https://nivelriotaquari.com.br/api/telemetry | findstr /i "cf-cache-status age"` duas vezes seguidas. A segunda deve mostrar `cf-cache-status: HIT` e `age:`.

### 2. Tiered Cache (gratuito)
**Caching → Tiered Cache →** ative **Smart Tiered Cache Topology**. Reduz os pedidos que chegam ao Railway quando vários pontos da Cloudflare pedem o mesmo dado.

### 3. SSL/TLS
**SSL/TLS → Overview →** modo **Full (strict)**. **SSL/TLS → Edge Certificates →** *Always Use HTTPS* ligado.

### 4. Proteção das rotas caras (se o plano permitir)
**Security → WAF → Rate limiting rules → Create rule**:
- Expression: `(http.request.uri.path in {"/api/chat" "/api/gemini/chat" "/api/news/collect"})`
- Characteristics: IP; Requests: **10** por **1 minuto** (ou o menor período que o plano oferecer); Action: *Block*.
O servidor já limita (10/min por IP, 120/min no total e 3.000/dia no assistente), então esta regra é uma segunda camada.

### 5. Bots
**Security → Settings →** *Bot fight mode* ligado.

## O que NÃO fazer
- Não cachear `/api/chat`, `/api/gemini/chat` nem `/api/news/collect` (excluídos na expressão acima).
- Não usar "Cache Everything" na zona inteira: o HTML deve continuar sempre revalidado.
- Não ligar *Always Online* para o JSON: a política acima já cobre falhas da origem.

## Como o servidor se comporta com a Cloudflare
- O IP do visitante vem do `CF-Connecting-IP`, somente quando a conexão chegou de uma faixa oficial da Cloudflare (lista embutida em `river-updater/src/services/clientip.service.ts`, conferida em 2026-11-05; se a Cloudflare mudar as faixas, atualizar a lista ou definir `CLOUDFLARE_CIDRS`).
- Se o visitante não puder ser identificado, os pedidos vão ao grupo `sem-ip` (limites por IP × 50) em vez de dividirem o contador da Cloudflare. `/health → http.clientIp.unattributed` mostra quantos.
- Com o cache da regra 1 ligado, a maior parte dos visitantes é atendida pela Cloudflare e **nem chega** ao servidor; o limite por IP do servidor passa a valer só para o que chega ao Railway.
