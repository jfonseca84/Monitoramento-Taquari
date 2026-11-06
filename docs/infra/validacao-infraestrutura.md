# Validação da infraestrutura — relatório consolidado (2026-11-06)

Branch `feat/ip-seguro-proposta`. Nada foi publicado, nenhum merge em `main`, nenhum volume contratado, nenhum coletor, fórmula, cota, integração ou dado hidrológico alterado.

**Legenda:** 🟢 validado localmente (Supabase falso, mesma máquina, borda de cache simulada) · 🔵 observado de fora na produção real (somente leitura) · 🟡 pendente: só se confirma depois da publicação.

## 1. Problemas encontrados e correções
| # | Problema | Evidência | Correção |
|---|---|---|---|
| 1 | Cloudflare não guarda a API (`cf-cache-status: DYNAMIC`): 100% dos pedidos chegam ao Railway | 🔵 cabeçalhos reais | Política de cache por rota + regra de cache documentada (item 7) |
| 2 | A política `s-maxage` + `stale-if-error` seria **ignorada** pela Cloudflare (`s-maxage` implica `proxy-revalidate`) | documentação da Cloudflare; 🟢 teste | `max-age` curto + `stale-if-error=21600`, sem `s-maxage` |
| 3 | IP do visitante: a produção já está atrás da Cloudflare; a regra anterior agruparia todos nos IPs da Cloudflare | 🔵 `Server: cloudflare`; 🟢 testes | `CF-Connecting-IP` só quando a conexão vem de faixa oficial da Cloudflare; grupo `sem-ip` (limites ×50) se o visitante não for identificado |
| 4 | Cadeia do Railway desconhecida | 🔵 serviço temporário (apagado): conexão `100.64.0.x`, XFF = "visitante, edge", edge sobrescreve XFF e X-Real-IP; `Forwarded`/`CF-Connecting-IP` passam sem validação | `clientip.service.ts` ajustado e ativado |
| 5 | Rotas sem proteção: `dam-history`, `weather-series`, `history/readings`; `cityId` inventado gerava 2 consultas por pedido | 🟢 | validação contra lista fixa/cache; orçamento de consultas; teto global |
| 6 | Rotas lentas por fonte externa (`river-flow`, `flood-events`: 40–93 s em produção) | 🔵 logs HTTP | `river-flow` e `dam-flow`: resposta em ≤4 s a frio (fallback `no-store`, carga continua em segundo plano). `flood-events`: **não alterado** (ver limitações) |
| 7 | Assistente de IA: corpo ilimitado, sem teto de custo; métodos arbitrários aceitos | 🟢 | corpo ≤32 KB (413), teto diário 3.000, 405 para métodos não permitidos, prazo de 30 s por pedido |
| 8 | Respostas 429/503/405/413/IA/`/health` sem `Cache-Control` | 🟢 | `no-store` explícito |
| 9 | Horário mostrado podia ser o do processamento; sem aviso de leitura velha | código | servidor devolve a última leitura real; tela mostra o horário da **medição** e "Desatualizado: última leitura … (há N h)" acima de 60 min |
| 10 | Duas instâncias: ETag diferente em cada uma (304 caía a ~47%); coletores duplicariam | 🟢 teste | ETag por conteúdo (304 = 100% com 2 instâncias). Duplicação de coletores: **não resolvida** (precisa de `WORKER_ROLE`, não autorizado) |
| 11 | Disco do Railway efêmero (sem volume) | 🔵 configuração | Camada durável = `stale-if-error` da Cloudflare (6 h); volume só como proposta (item 10) |
| 12 | Resolução de IP custava ~33 µs por pedido | 🟢 medição | memória de resultados: ~8 µs |

## 2. Tabela de cache por rota (`Cache-Control: public, max-age=N, stale-if-error=21600`)
Atualização no servidor: nível a cada 5 min; vazão do rio e clima a cada 15 min; barragens a cada 30 min; modelos de previsão de hora em hora.

| Rota | max-age | Justificativa |
|---|---|---|
| `/api/telemetry`, `/api/bootstrap`, `/api/cities`, `/api/history/series`, `/api/history/readings`, `/api/alerts` | **30 s** | dados do nível/alertas, os mais sensíveis numa cheia; visitantes consultam a cada 60 s |
| `/api/site-config` | 60 s | mudanças do painel |
| `/api/history` (legado) e `/api/history/readings` | `private` (60 s / 30 s só no navegador) | **fora do cache público** (datas/parâmetros livres) |
| `/api/news`, `/api/weather`, `/api/weather-series`, `/api/headwater-rain`, `/api/flood-events` | 120 s | atualização de 15 min ou mais lenta; eventos derivados do nível |
| `/api/weather-models`, `/api/weather-history`, `/api/river-flow`, `/api/river-flow-history`, `/api/dam-flow`, `/api/dam-history` | 300 s | atualização de 15 a 60 min |
| `/api/chat`, `/api/gemini/chat`, `/api/news/collect`, `/health`, erros (400/404/429/5xx), respostas provisórias | `no-store` | nunca guardar |
| Site (HTML / assets / imagens) | inalterado | HTML revalidado; `/assets` imutável |

Pior caso de atraso com a Railway funcionando: o `max-age` da rota (30 s no nível). A cópia de até 6 h só é entregue se a origem devolver 5xx, e a tela mostra a idade real da leitura.

## 3. Resultados das baterias (todas 🟢)
| Bateria | Resultado |
|---|---|
| Regressão integral (`phase1`) | **49/49**; 21/21 respostas idênticas ao servidor original |
| Rate limit e concorrência por IP | 18/18 |
| Proteções globais, cityId, IP forjado, NAT, Cloudflare, Supabase fora, cold start, pico de 10 mil | 36/36 |
| IP do visitante (Railway, Cloudflare, forjados, IPv4/IPv6) | 42/42 |
| Endurecimento (corpo, métodos, teto diário, cabeçalhos) | 15/15 |
| Borda de cache simulada | 20/20 |
| Texto de leitura desatualizada | 9/9 |
| Reinício à força / sem cópia / banco fora | 8/8 |
| Cache frio e quente, resposta rápida de fonte lenta | OK |
| ETag estável e por conteúdo | 12/12 |
| Agenda de atualização (10 mil, backoff) | 11/11 |
| 10 mil visitantes, cache frio (chegada em 60 s) | 6/6: 0 erros, p50 2,8 ms, p99 222 ms, CPU 8% de 1 núcleo, memória pico 224 MB, 354 consultas ao banco para 164.529 pedidos |
| 10 mil visitantes, cache quente | 6/6: 0 erros, 160 consultas ao banco |
| 10 mil visitantes, **banco fora** | 4/4: 0 erros em 144.878 pedidos; leitura nova aparece 2,4 s após o banco voltar |
| 10 mil visitantes, chegada concentrada em 20 s | 0 erros, mas p50 de chegada 3,7 s e p99 5,4 s (processo único saturado a ~2.800 pedidos/s) |

## 4. As três evidências (🟢 borda simulada; 🟡 na Cloudflare real)
1. **Redução de pedidos ao Railway** — 1.500 visitantes × 4 rotas × 2 ciclos = 12.000 pedidos: sem cache de borda, **12.000** chegam ao Railway; com cache, **28** (99,8% atendidos pela borda; HIT 11.972, MISS 8, EXPIRED 20).
2. **Indisponibilidade** — com os dados de Lajeado com ~3 h: antes da queda a tela já mostra "Desatualizado: última leitura 19:45 (há 3 h)"; com o Railway fora, a borda entrega a mesma cópia (`STALE`, 200) e a tela continua dizendo "Desatualizado: última leitura 19:45 (há 3 h)": o horário da medição não é renovado e nunca aparece "Atualizado às".
3. **Recuperação** — com o Railway de volta e uma leitura nova: `EXPIRED`, conteúdo novo, tela passa a "Atualizado às 22:50" (hora real da nova medição) e a resposta nova volta a `HIT`.
Também: com a política antiga (`s-maxage`), o mesmo teste entrega 502 ao visitante, o que prova a necessidade da troca.

## 5. Duas instâncias (🟢)
3.000 visitantes, balanceador alternando: consultas ao banco **64 → 128** (dobram, cada instância tem seu cache); segunda atualização com ETag: **304 em 3.000/3.000** (antes da correção do ETag: 1.424/3.000). Erros: 0. **Coletores:** cada instância rodaria o agendador; o código não tem eleição de líder. Manter **1 réplica** até existir `WORKER_ROLE` (proposta separada).

## 6. Limitações da simulação local
- Supabase falso: sem latência de rede, sem limites de conexão, sem RLS; payloads menores que os de produção (telemetria 12 KB x ~24 KB).
- Gerador de carga e servidor na mesma máquina Windows; sem latência/banda reais; ~1.600 recusas de conexão do sistema operacional contabilizadas nos testes de 10 mil.
- Borda simulada: **um** cache (a Cloudflare real tem um por data center; Tiered Cache mitiga); segue a documentação, não é a Cloudflare.
- Arquivos estáticos (~0,9 MB por visitante novo) não foram simulados.
- Capacidade demonstrada: **10 mil visitantes distribuídos em 60 s sem erro e com latência baixa, em ambiente local**. Chegada concentrada em 20 s satura o processo único (latência de segundos, sem erros). **Capacidade em produção não está comprovada.**
- `flood-events` a frio continua dependendo de fonte externa (até ~90 s no primeiro pedido de cada cidade após reinício); não foi alterado para não mexer em cálculo de cheias.
- Supabase real: **não testado** (item 8).
- IPv6 real de visitantes e a leitura de IP atrás da Cloudflare: 🟡 só após a publicação (`CLIENT_IP_DIAG=1`).

## 7. O que configurar no painel da Cloudflare
Ver `docs/infra/cloudflare-regras.md` (caminhos exatos e expressão da regra). Resumo, nesta ordem e só **depois** da publicação e do teste de fumaça:
1. Caching → Cache Rules → regra para `/api/` (GET, exceto `/api/chat`, `/api/gemini/`, `/api/news/collect`): *Eligible for cache*; Edge TTL **"Use cache-control header if present, bypass cache if not"** (não usar "Ignore cache-control": desliga o `stale-if-error`); Browser TTL *Respect origin*.
2. Caching → Tiered Cache → Smart Tiered Cache Topology.
3. SSL/TLS → Full (strict); Always Use HTTPS.
4. Security → WAF → Rate limiting: 10/min para `/api/chat`, `/api/gemini/chat`, `/api/news/collect` (se o plano permitir).
5. Não ativar *Always Online* para a API (faz a Cloudflare ignorar o `stale-if-error`).
Validação real (🟡), após a regra: `curl -sI https://nivelriotaquari.com.br/api/telemetry` duas vezes → 1ª `cf-cache-status: MISS`, 2ª `HIT` com `age:`; esperar 31 s → `EXPIRED`/`REVALIDATED`; `curl -sI .../api/chat` e `.../health` → nunca `HIT`.

## 8. Supabase real — como validar sem expor chaves
Sonda somente leitura (~30 GETs), credenciais só no ambiente do Railway. No seu computador (PowerShell), uma vez:
```
npm install -g @railway/cli
railway login
railway link          # escolha o projeto cooperative-expression, ambiente production
railway run --service Monitoramento-Taquari node scripts/supabase-probe.mjs
```
`railway run` injeta as variáveis só no processo local; a sonda não imprime chaves. Saída: tempo (mín/p50/máx) e tamanho de cada consulta do worker e a contagem estimada de `river_levels`. Cole a saída para análise.

## 9. Procedimento de merge, publicação e rollback
Ver `docs/infra/publicacao-e-rollback.md`. Resumo: (1) você autoriza; (2) merge de `feat/ip-seguro-proposta` em `main` (Railway implanta `main` sozinho) — não incluir as worktrees de contingência SGB e gráficos derivados; (3) variável `CLIENT_IP_DIAG=1` durante a conferência; (4) teste de fumaça (`/health`, `http.clientIp`, 304, telas); (5) só depois a regra de cache da Cloudflare; (6) rollback: Railway → Deployments → implantação `c1248941-efed-4097-a094-cc59da7f65d3` → Rollback, ou `git revert -m 1` do merge. Nenhuma migração de banco nesta publicação.

## 10. Volume do Railway — avaliação (nada contratado)
- Custo (documentação do Railway): US$ 0,15 por GB ao mês. O cache em disco ocupa poucas dezenas de MB: **≈ US$ 0,01–0,02/mês** (1 GB mínimo seria US$ 0,15).
- Benefício: reinício com o **Supabase fora do ar** voltaria com o último dado do disco. Sem volume, esse caso (reinício + banco fora ao mesmo tempo) mostra erro controlado, e a Cloudflare ainda entrega a cópia de até 6 h.
- Custos/limites: volume impede múltiplas réplicas no mesmo serviço e costuma trazer uma interrupção curta a cada redeploy; é um recurso novo no projeto.
- **Recomendação:** não contratar agora. Com o cache de borda ligado e o `stale-if-error`, o risco residual é baixo (exige reinício e banco fora simultaneamente e a cópia da borda expirada). Reavaliar se a Cloudflare real não entregar o `stale-if-error` como documentado.

## 11. Pendências reais antes de publicar
1. Aplicar e validar a regra de cache na Cloudflare real (item 7).
2. Rodar a sonda do Supabase (item 8).
3. Conferir `http.clientIp` em produção com `CLIENT_IP_DIAG=1` (cadeia atrás da Cloudflare: simulada nas duas formas possíveis, não observada).
4. Decidir `WORKER_ROLE` (multi-instância) e o volume — fora desta rodada.
