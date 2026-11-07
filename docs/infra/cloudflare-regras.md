# Cloudflare (plano Free): pacote de configuração para aprovação

**Nada disto foi aplicado.** O painel só foi aberto para leitura e para testar o editor (o rascunho foi descartado; a lista continua com "0 Cache Rules").

## 1. Estado verificado (2026-11-06)
- Zona `nivelriotaquari.com.br`, plano **Free**. Servidores de nomes da Cloudflare; HTTPS, brotli, HTTP/3.
- **Cache Rules: 0.** Por isso `/api/*` aparece como `cf-cache-status: DYNAMIC` e todo pedido chega ao Railway.
- SSL/TLS: modo **Completo** (não "strict"), modo automático ativo.
- Certificado do Railway para o domínio (conferido com `openssl s_client`, SNI `nivelriotaquari.com.br`): emitido pela Let's Encrypt para `nivelriotaquari.com.br` (SAN idêntico), válido de 2026-10-03 a **2027-01-01**, verificação OK. Logo o modo **Full (strict)** é compatível hoje. Risco: a renovação automática do Railway; se falhar, o strict daria erro 526 (ver §6).

## 2. A allowlist: exatamente 19 caminhos
Fonte única no código: `river-updater/src/services/cache-policy.ts` (`CF_CACHEABLE_PATHS`).

1. `/api/telemetry`
2. `/api/bootstrap`
3. `/api/cities`
4. `/api/news`
5. `/api/alerts`
6. `/api/headwater-rain`
7. `/api/river-flow`
8. `/api/dam-flow`
9. `/api/history/series`
10. `/api/weather`
11. `/api/weather-models`
12. `/api/weather-series`
13. `/api/weather-history`
14. `/api/river-flow-history`
15. `/api/dam-history`
16. `/api/flood-events`
17. `/api/rain-forecast` (chuva na bacia: previsão de modelo em grade; só responde com `RAIN_GRID_ENABLED=true`)
18. `/api/rain-radar` (lista de quadros do radar; só responde com `RAIN_RADAR_ENABLED=true`)
19. `/api/rain-radar-tile` (blocos PNG do radar; quadro e coordenadas validados contra lista fechada, o resto é 400/404 com `no-store`)

## 3. Rotas que ficam em BYPASS (nunca em cache compartilhado)
- `/api/site-config` — **fora de propósito**: o servidor lê tabelas com a chave de serviço e não há prova de que todo o conteúdo seja público (a tabela de layout não tem migração no repositório). Responde `private, max-age=60` (só o navegador guarda).
- `/api/history` (legado) e `/api/history/readings` (datas livres) — `private, max-age=…` (só navegador).
- `/api/chat`, `/api/gemini/chat` (IA), `/api/news/collect` (administrativa), `/health` — `no-store`.
- Qualquer caminho não listado: `/api/qualquer-coisa`, variações (`/API/telemetry`, `/api/telemetry/`, `/api/telemetry;x`, `//api/telemetry`, `%2F`), rotas futuras.
- Qualquer requisição com `Authorization` ou com cookie (mesmo nas 19 rotas).
- Qualquer método diferente de GET.
- Erros (400/404/429/5xx), respostas provisórias e respostas com `Set-Cookie`, `private` ou `no-store`.
A origem reforça: `Authorization` → `private, no-store`; cookie → `private`; o servidor nunca envia `Set-Cookie`.

## 4. A Cache Rule (uma só)
Painel → `nivelriotaquari.com.br` → **Caching → Cache Rules → Criar regra → Cache Rules**.

| Campo | Valor |
|---|---|
| Nome da regra | `API publica - allowlist 19 rotas` |
| Quando as solicitações recebidas coincidirem… | **Editar expressão** e colar a expressão abaixo |
| Elegibilidade de cache | **Qualificado para cache** (Eligible for cache) |
| TTL da borda → Adicionar configuração | **Usar cabeçalho de controle de cache se presente; ignorar o cache se não** (*Use cache-control header if present, bypass cache if not*) |
| TTL do navegador | **Respeitar TTL da origem** (*Respect origin TTL*) |
| Chave de cache | **não alterar** (padrão: URL inteira, com a query string) |
| Qualquer outra configuração | **não adicionar** (nada de "Ignorar cache-control", nada de TTL fixo, nada de "Ignore query string") |

Expressão (gerada por `cloudflareRuleExpression()`; 19 caminhos):
```
(http.request.method eq "GET" and http.request.uri.path in {"/api/telemetry" "/api/bootstrap" "/api/cities" "/api/news" "/api/alerts" "/api/headwater-rain" "/api/river-flow" "/api/dam-flow" "/api/history/series" "/api/weather" "/api/weather-models" "/api/weather-series" "/api/weather-history" "/api/river-flow-history" "/api/dam-history" "/api/flood-events" "/api/rain-forecast" "/api/rain-radar" "/api/rain-radar-tile"} and not any(http.request.headers.names[*] == "authorization") and http.cookie eq "")
```
Por que estes campos: o `max-age` curto (30 s a 300 s) e o `stale-if-error=21600` vêm da origem; "ignorar cache-control e usar TTL" no Free tem mínimo de 2 horas e desligaria o `stale-if-error`, por isso é proibido aqui.

### Compatibilidade da expressão com o editor do Free (o que foi e o que NÃO foi possível verificar)
- Colei a expressão no editor do plano Free: o editor aceita o texto (444 de 4.000 caracteres), mas **não mostra erro de sintaxe nem para uma expressão claramente inválida**; a validação só acontece ao salvar. O "criador de expressões" visual recusa a expressão (ele não representa `any(...)`), o que **não** significa que ela seja inválida.
- **Portanto a aceitação final só se comprova salvando.** Procedimento seguro: ao criar a regra, usar **Salvar como rascunho** (a regra fica desativada, mas a Cloudflare valida a sintaxe). Só depois de aceita, ativar.
- Se o Free rejeitar a parte `any(http.request.headers.names[*] == "authorization")`, alternativas em ordem de preferência (sem enfraquecer a segurança):
  - **B:** trocar essa parte por `len(http.request.headers["authorization"]) eq 0`.
  - **C:** se nenhuma for aceita, usar a expressão **sem** a condição de Authorization e manter a proteção na origem (Authorization → `private, no-store`, já testado). Só use C com a minha confirmação, porque a regra deixa de excluir sozinha esse cabeçalho.

## 5. Tiered Cache (gratuito)
**Caching → Cache em camadas →** ativar **Smart Tiered Cache Topology** (Free). Reduz os pedidos ao Railway quando vários pontos da Cloudflare pedem o mesmo dado.

## 6. SSL/TLS (preparado, não aplicado)
- **SSL/TLS → Visão geral → Configurar →** modo **Full (strict)** (Completo (estrito)). Pré-requisito verificado: certificado do Railway válido e com o nome correto (§1).
- **SSL/TLS → Certificados de borda →** **Sempre usar HTTPS** ligado.
- Risco: validade do certificado até 2027-01-01 (Railway renova sozinho). Se algum dia aparecer erro 526, voltar o modo para **Completo** (rollback imediato, 1 clique) e verificar o domínio no Railway.

## 7. Rate limiting (Free: 1 regra)
Não é necessário agora: o servidor já limita por IP, por classe de rota, globalmente e por dia para a IA, e foi testado com IP forjado. Avaliar a regra única da Cloudflare só se os logs mostrarem abuso (sugestão futura: `/api/chat`, `/api/gemini/chat`, `/api/news/collect`, 10 por 10 s por IP, ação Bloquear).

## 8. Procedimento de validação (depois de aplicar; PowerShell/CMD; todos são GET públicos)
1. `curl -sI https://nivelriotaquari.com.br/api/telemetry` (duas vezes seguidas): 1ª `cf-cache-status: MISS`, 2ª `HIT` e `age:`.
2. Aguardar 31 s e repetir: `EXPIRED` ou `REVALIDATED` (confirma que a Cloudflare Free respeita o `max-age` de 30 s).
3. **Nunca HIT** (esperado `BYPASS` ou `DYNAMIC`): `/health`, `/api/chat`, `/api/news/collect`, `/api/site-config`, `/api/history/readings?cityId=x&from=2026-11-01&to=2026-11-02`, `/api/qualquer`, `/API/telemetry`, `/api/telemetry/`.
4. Com credencial: `curl -sI -H "Cookie: a=b" https://nivelriotaquari.com.br/api/telemetry` e `curl -sI -H "Authorization: Bearer x" https://nivelriotaquari.com.br/api/telemetry` — nunca `HIT` e, para Authorization, `cache-control: private, no-store`.
5. Conferir o site: níveis, gráfico (24 h/12 h/6 h), Histórico, Clima, Barragens, Cabeceiras; e `https://nivelriotaquari.com.br/health` (`http.clientIp`: poucos `unattributed`).
6. Se muitos navegadores reais mostrarem BYPASS (cookie `__cf_bm` do Bot Fight Mode), é só mais carga no Railway, sem risco; decidir com dados antes de relaxar a condição de cookie.

## 9. Rollback
- **Regra de cache:** Caching → Cache Rules → desativar (interruptor) ou excluir a regra. Efeito imediato; o conteúdo já guardado expira em segundos (30–300 s). Opcional: Caching → Configuração → *Purge Everything*.
- **SSL:** voltar para *Completo*.
- **Tiered Cache:** desativar.
- **Aplicação (Railway):** Deployments → implantação anterior → Rollback (ver `publicacao-e-rollback.md`).

## 10. O que o servidor entrega (resumo)
`Cache-Control: public, max-age=N, stale-if-error=21600` nas 19 rotas (sem `s-maxage`, que anula o `stale-if-error` segundo a documentação da Cloudflare). Prazos: 30 s (telemetry, bootstrap, cities, alerts, history/series), 120 s (news, weather, weather-series, headwater-rain, flood-events), 300 s (weather-models, weather-history, river-flow, river-flow-history, dam-flow, dam-history). As rotas novas de chuva na bacia: previsão em grade `max-age` 30 s (teto da regra de segurança de atualização; o corpo só muda a cada 3 h, então quase tudo é 304), lista do radar 30 s e blocos do radar 600 s (cada bloco de um quadro fixo é imutável). Enquanto o Railway responde, nada fica mais velho que o `max-age`; se ele devolver 5xx, a última cópia sai por até 6 h e a tela mostra a idade real da leitura.
