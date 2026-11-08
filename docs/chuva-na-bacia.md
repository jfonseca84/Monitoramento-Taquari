# Chuva na bacia (radar + previsão em grade)

Aba **"Chuva na bacia"** do mapa novo (`?gl=1`). **Tudo desligado por padrão.** Nada aqui altera réguas, leituras, fontes ANA/Defesa Civil, TTLs ou frequências de coleta existentes.

## Arquitetura
Toda coleta acontece no **worker**. O navegador só conversa com o nosso servidor (`/api/rain-*`): nunca com Open-Meteo nem RainViewer.

| Parte | Arquivo | Agenda | Ativação |
|---|---|---|---|
| Grade de previsão (108 pontos, blocos de 3 h, 5 dias) | `river-updater/src/services/rain-grid.service.ts` | a cada 3 h (`10 */3 * * *`), 1ª coleta ~30 s após ligar | `RAIN_GRID_ENABLED=true` |
| Radar (chuva observada) | `river-updater/src/services/rain-radar.service.ts` | a cada 10 min (`*/10 * * * *`), 1ª coleta ~30 s após ligar | `RAIN_RADAR_ENABLED=true` (independente da grade) |
| Resposta HTTP do bloco do radar | `river-updater/src/services/rain-http.ts` | — | — |
| Agendadores | `river-updater/src/scheduler/cron.service.ts` | — | — |
| Rotas | `river-updater/src/index.ts` | — | — |
| Controles do Open-Meteo compartilhados | `weather.collector.ts` (só exporta `OPEN_METEO_SHARED`; sem mudança de comportamento) | — | — |

### Rotas (todas GET, em `CF_CACHEABLE_PATHS`, classe "public-cached" do limite de acesso)
- `/api/rain-forecast`: grade de previsão (`kind: "previsao-de-modelo"`). ETag, `Cache-Control: public, max-age=30, stale-if-error=21600`. ~13,7 KB; ~1,5 KB comprimida.
- `/api/rain-radar`: lista dos quadros (`kind: "chuva-observada-radar"`), endereços já apontando para o nosso bloco. O endereço do RainViewer nunca é exposto.
- `/api/rain-radar-tile?f=<horário do quadro>&z&x&y`: PNG. Valida rigorosamente: só inteiros, quadro existente na lista atual, `z` em {6, 7} e `x/y` na cobertura da bacia (6 blocos). Erros: 400 (formato), 404 (quadro/bloco fora da lista), 503 (desativado/sem dado). Erros nunca vão para cache (`no-store`).
- Sem dado válido (desligado, ainda não coletado ou expirado) as rotas respondem **503** `{available:false}` e a tela mostra "indisponível". Última cópia válida é mantida em falha da fonte; `stale: true` após 4 h (grade) / 40 min (radar); expira em 12 h / 3 h.

### Proteções
- Grade em lotes de 10 pontos (11 requisições), com as mesmas tentativas, pausa em 429 e bloqueio do limite diário do coletor de clima; chave opcional `OPEN_METEO_API_KEY` reaproveitada. Grade **incompleta não é publicada** (um buraco seria lido como "sem chuva").
- Radar baixa só blocos que faltam, 2 por vez com pausa entre eles; só publica quadros **completos**.
- Cloudflare: allowlist passou de 16 para 19 rotas (`cache-policy.ts`, `docs/infra/cloudflare-regras.md`, `tests/mock/edgesecurity.test.ts`). **A regra no painel da Cloudflare só deve ser atualizada ao ativar.**
- `/health` ganhou `rain: { grid, radar }` (contadores, idade da cópia, última falha).

## Site
- `src/components/RainLayers.tsx`: "Chuva observada" (radar) e "Previsão" são modos separados, com rótulos e avisos próprios. Previsão traz a média prevista **dentro da bacia** em 24/48/72 h e o aviso fixo "não é previsão de nível dos rios". Não há modelo hidrológico, então nada afirma que a água chegará a uma cidade em certo horário.
- `src/App.tsx`: o mapa novo (MapLibre) é carregado **sob demanda** (`React.lazy`). Sem `?gl=1`, nenhum byte de MapLibre/`BasinMapGL`/`RainLayers` é baixado (conferido: 0 requisições).

## Termos de uso (verificado em 07/11/2026; NÃO é parecer jurídico)
- **Open-Meteo (gratuito):** uso **não comercial**; dados CC BY 4.0 (atribuição obrigatória). Comercial (site com anúncios ou assinaturas) exige plano pago com chave. A página não define o peso de consultas com vários pontos.
- **RainViewer (gratuito):** "uso pessoal e educacional"; integração comercial ou alto volume exige contato com eles. Atribuição visível ("Weather data by RainViewer", com link). Pedem cache agressivo.
- **Decisão pendente do responsável:** o site tem patrocinadores. Se isso o torna "comercial" para esses termos, é preciso a chave paga da Open-Meteo e acordo com o RainViewer **antes** de ligar as variáveis.

### Providências para uso comercial regular (nada disso foi feito nem presumido)
1. **Open-Meteo:** contratar plano pago (Standard, Professional ou Enterprise); o plano fornece chave de API e usa o host `customer-api`. Colocar a chave em `OPEN_METEO_API_KEY` no Railway **só depois** da contratação (o código já aceita a variável). Manter a atribuição CC BY 4.0 visível. Preços não foram obtidos na página.
2. **RainViewer:** entrar em contato para autorização/plano de uso comercial ou de alto volume (a página pública de planos retornou 404 na consulta). Manter "Weather data by RainViewer" com link visível.
3. Enquanto 1 e 2 não estiverem resolvidas, **manter `RAIN_GRID_ENABLED` e `RAIN_RADAR_ENABLED` desligadas**.

## Consumo (Open-Meteo)
Observado nos logs do worker em produção (07/11, ~19:30–20:00 UTC): coleta de clima a cada 15 min = **36 requisições** (1 por cidade, 0 retentativas, HTTP 200, ~150 ms) = **3.456/dia**; coletor de modelos: 4 requisições/hora (lotes de 10 cidades × 3 modelos). Nenhum 429 na janela observada.

Nova grade: **11 requisições por rodada, 8 rodadas/dia = 88 requisições/dia** (108 pontos por rodada = 864 pontos/dia).

Como a Open-Meteo não define o peso por ponto, o cálculo foi feito no pior caso (cada ponto = 1 chamada): clima 3.456 + modelos 864 a 2.592 + grade 864 = **5.184 a 6.912 por dia** de um limite de 10.000/dia (hora: 5.000; a grade usa 108 por rodada). Cabe com folga mesmo no pior caso. Se a contagem for por requisição, é desprezível. Não foi confirmado se `OPEN_METEO_API_KEY` está definida em produção.

## Radar: qualidade e cobertura (amostra única, 07/11/2026 ~20:20 UTC)
Comparação do eco do último quadro com o pluviômetro das 61 estações da Defesa Civil RS na região:
- 19 estações com chuva ≥ 0,2 mm na última hora: o radar mostrou eco em 14 (74%).
- 42 estações secas: 2 com eco fraco (5%).
- 20 estações com ≥ 0,5 mm em 3 h: radar detectou 13 (65%) nos 3 últimos quadros.
Limites: uma única amostra; o radar mostra **onde** chove e não mm exatos; é um mosaico global, não os radares oficiais da DECEA/CEMADEN.

## Fontes alternativas e troca de fonte (failover)
Cada modalidade tem uma fonte **principal** e uma **alternativa**. A alternativa só é consultada se a principal falhar de forma persistente.

| Modalidade | Principal | Alternativa | Como a tela identifica a alternativa |
|---|---|---|---|
| Previsão em grade | Open-Meteo | **ECMWF IFS (dados abertos, CC BY 4.0)** | "PREVISÃO ALTERNATIVA (modelo ECMWF; a fonte principal está indisponível)" e "· ECMWF" no rótulo |
| Chuva observada | RainViewer (radar) | **MERGE/CPTEC-INPE (CC BY 4.0)**: estimativa por satélite + pluviômetros, **não é radar** | Botão "Chuva estimada", rótulo "Estimativa · hora–hora · há ~X h", aviso "NÃO é radar", legenda em mm/h |

Regras (`rain-failover.ts`):
- Principal saudável: a alternativa **não faz nenhuma requisição**.
- Previsão: troca após **2** rodadas seguidas com falha. Radar: após **3** (ou quadros mais velhos que 60 min).
- Com a alternativa ativa, a principal é sondada com intervalo que dobra a cada falha (previsão 3 h a 6 h; radar 30 min a 2 h). Volta após **2** sondas boas seguidas.
- Partida a frio (sem nenhuma cópia da principal): busca a alternativa uma vez, sem trocar de modo.
- Dado inválido, incompleto ou antigo nunca é publicado. Com as duas fontes fora, vale a última cópia (marcada `stale`, depois 503 "expirado").
- Cada resposta traz `provider`, `fallback`, `kind` e `source`. Bloco do MERGE: `/api/rain-radar-tile?p=merge&f=…`; sem `p` é do RainViewer (um bloco nunca é entregue no lugar do outro).
- O ECMWF baixa só o campo `tp` (≈0,4 MB por passo, por faixa de bytes, 40 passos = ~19 MB por rodada, no máximo 1 rodada nova a cada 6 h). O decodificador GRIB2 (`grib2.ts`) foi validado contra o ecCodes.

### Variáveis (Railway)
| Variável | Padrão | Efeito |
|---|---|---|
| `RAIN_GRID_ENABLED`, `RAIN_RADAR_ENABLED` | desligadas | Chaves gerais de cada modalidade |
| `RAIN_GRID_OPENMETEO_ENABLED`, `RAIN_RADAR_RAINVIEWER_ENABLED` | ligadas (só `false` desliga) | Desligam a principal, **mas só se a alternativa estiver ligada** (senão são ignoradas, com aviso em `/health`) |
| `RAIN_GRID_ECMWF_ENABLED`, `RAIN_RADAR_MERGE_ENABLED` | desligadas (só `true` liga) | Habilitam as alternativas |
| `RAIN_GRID_FAILOVER_AFTER` / `_RECOVER_AFTER` | 2 / 2 | Falhas para trocar / sondas boas para voltar |
| `RAIN_RADAR_FAILOVER_AFTER` / `_RECOVER_AFTER` | 3 / 2 | Idem para o radar |
| `RAIN_RADAR_MAX_FRAME_AGE_MIN` | 60 | Quadro do RainViewer mais velho conta como falha (só para a troca) |
| `VITE_CABECEIRAS_ENABLED` | — | Mostra a aba "Chuva na bacia" (variável de build) |
| `VITE_MAPA_GL` | (mapa novo ligado) | `false` volta ao mapa antigo para todos (variável de build) |
| `SEED_HEADWATER_CITIES` | cadastra só as estações que faltam | `1` também atualiza as existentes; `0` desliga |

## Alertas por e-mail e monitoramento
- **Dentro do worker** (`alert.service.ts`, `monitor.service.ts`): falha e recuperação de cada fonte (circuito aberto/fechado: 401/403/429/5xx/timeout), entrada e saída do modo alternativo, previsão/radar desatualizados, estações sem leitura, ciclo de coleta parado. Fonte que oscila (cai e volta em menos de `ALERT_SOURCE_PERSIST_MIN`, padrão 10 min) **não gera e-mail**. Deduplicado (1 aviso por problema; lembrete a cada 6 h; recuperação 1 vez) e com teto de 6 e-mails por hora (o excedente vira um resumo).
- **Envio**: precisa de `ALERT_EMAIL_TO`, `ALERT_EMAIL_FROM` e `ALERT_EMAIL_API_KEY` (conta no Resend, remetente verificado). **Sem elas, nada é enviado**: os alertas ficam no log e em `/health.alerts` (que lista o que falta). A chave nunca é registrada nem exposta.
- **Queda do próprio worker**: `.github/workflows/monitor-site.yml` (GitHub Actions, independente do Railway e da Cloudflare) consulta `/health` e `/api/telemetry` a cada 15 min; após 3 falhas seguidas abre **uma** issue (o GitHub avisa por e-mail quem acompanha o repositório) e fecha quando o site volta.

## Cloudflare (cache das rotas de chuva)
A regra única da seção 4 de `docs/infra/cloudflare-regras.md` já inclui as 3 rotas de chuva. Pontos que importam: chave de cache **padrão** (a query string entra: `p=merge` fica separada); não usar "Ignorar query string" nem "Ignorar cache-control"; erros 400/404/503 saem com `no-store`; `/health` é `no-store`. Conferir depois de ativar: `curl -sI` duas vezes seguidas (MISS, depois HIT) em `/api/rain-radar` e em `/api/rain-radar-tile?...&p=merge`.

## Rollback
- Desligar a chuva: remover `RAIN_GRID_ENABLED`/`RAIN_RADAR_ENABLED` (as rotas voltam a 503 e a tela mostra "indisponível").
- Desligar só as alternativas: `RAIN_GRID_ECMWF_ENABLED=false`, `RAIN_RADAR_MERGE_ENABLED=false`.
- Voltar ao mapa antigo: `VITE_MAPA_GL=false` (e novo build), ou `?gl=0` por sessão.
- Código: Railway → Deployments → implantação anterior.

## Como ativar
1. Resolver os termos (acima).
2. Definir `RAIN_GRID_ENABLED=true` e/ou `RAIN_RADAR_ENABLED=true` no Railway (independentes).
3. Atualizar a Cache Rule da Cloudflare com a expressão de `cloudflareRuleExpression()`.
4. Acompanhar `/health` → `rain` e os logs `CHUVA-GRADE` / `CHUVA-RADAR`.
Para desligar: remover as variáveis (as rotas passam a responder 503 e a aba mostra "indisponível").

## Testes
`cd river-updater && npm run test:rain` (55 verificações, fetch simulado, sem internet). Regressões rodadas: `npm test` (worker, 9), `tests/mock/edgesecurity.test.ts` (37), `ratelimit.test.mjs` (18), `schedule` (11), `cronepoch` (20), `sources` (72), `epoch` (13), `readingsource` (16), `defesacivil` (65).
