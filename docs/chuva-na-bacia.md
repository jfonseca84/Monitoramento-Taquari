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

## Como ativar (depois de aprovado)
1. Resolver os termos (acima).
2. Definir `RAIN_GRID_ENABLED=true` e/ou `RAIN_RADAR_ENABLED=true` no Railway (independentes).
3. Atualizar a Cache Rule da Cloudflare com a expressão de `cloudflareRuleExpression()`.
4. Acompanhar `/health` → `rain` e os logs `CHUVA-GRADE` / `CHUVA-RADAR`.
Para desligar: remover as variáveis (as rotas passam a responder 503 e a aba mostra "indisponível").

## Testes
`cd river-updater && npm run test:rain` (55 verificações, fetch simulado, sem internet). Regressões rodadas: `npm test` (worker, 9), `tests/mock/edgesecurity.test.ts` (37), `ratelimit.test.mjs` (18), `schedule` (11), `cronepoch` (20), `sources` (72), `epoch` (13), `readingsource` (16), `defesacivil` (65).
