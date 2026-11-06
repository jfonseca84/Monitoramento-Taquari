# Procedimento de publicação e rollback

Estado verificado em 2026-11-05/06 (somente leitura). Produção: projeto Railway `cooperative-expression`, ambiente `production`, serviço `Monitoramento-Taquari`, 1 réplica em us-west1, origem GitHub `jfonseca84/Monitoramento-Taquari`, branch **`main`**, build `npm run build`, início `npm run worker:start`, healthcheck `/health`. Domínio `nivelriotaquari.com.br` atrás da Cloudflare. Implantação atual (boa): `c1248941-efed-4097-a094-cc59da7f65d3` (04/11/2026), código anterior às Fases 0 a 3.

**Nada abaixo foi executado.** Só vale com autorização expressa.

## 1. Antes de publicar
1. Congelar o conteúdo: branch `feat/ip-seguro-proposta` com os testes verdes (ver `validacao-infraestrutura.md`). Contingência SGB e gráficos derivados **não** entram.
2. Anotar o ponto de retorno: implantação `c1248941…` (a atual) e o hash do `main` atual.
3. Cloudflare (ação sua, ver `cloudflare-regras.md`): aplicar a regra de cache de `/api/*` **depois** da publicação e do teste de fumaça, não antes.
4. Variáveis no Railway: nenhuma obrigatória. Recomendado definir `CLIENT_IP_DIAG=1` antes de publicar (registra só as 5 primeiras amostras, IPs mascarados) e remover depois da conferência. Isso redeploya a versão atual (sem efeito: ela ignora a variável).
5. Escolher horário de baixo tráfego (o tráfego atual é ~3.000 pedidos/dia).

## 2. Publicar
1. Você autoriza; então: merge de `feat/ip-seguro-proposta` em `main` e push (o Railway implanta sozinho). Alternativa mais segura: abrir PR e usar o ambiente de PR/"Teste de produção" **sem** coletores (`MOCK_MODE` não serve: usa banco real) — só se você quiser; exige decisão sua.
2. Acompanhar o deploy no Railway até `SUCCESS` e o healthcheck passar (o servidor sobe e responde antes do primeiro ciclo de coleta).

## 3. Teste de fumaça (até 10 minutos)
- `GET /health`: `status online`, `worker.lastSuccessAt` renovando, `sources` sem falhas novas, `http.clientIp` (ver abaixo), `cache` com entradas.
- `GET /api/telemetry` duas vezes: segunda com `If-None-Match` deve dar 304.
- Abrir o site: níveis, gráfico (24h, 6h, 12h), Histórico, Clima, Barragens, Cabeceiras. Painel administrativo: login e uma leitura.
- **Identificação de IP atrás da Cloudflare:** em `/health` → `http.clientIp`: `bySource["cf-connecting-ip"]` deve concentrar quase todo o tráfego e `unattributed` deve ficar perto de zero. Se `unattributed` for grande, o visitante não está sendo identificado: nada quebra (vão para o grupo `sem-ip` com limite 50× maior), mas a proteção por IP fica desligada; corrigir antes de confiar nela.
- Logs do Railway (`CLIENT_IP_DIAG=1`): 5 linhas `CLIENT-IP` com conexão, XFF, X-Real-IP e presença de `CF-Connecting-IP`. Depois remover a variável.

## 4. Critérios de rollback (qualquer um)
- 5xx acima de 1% por 5 minutos; healthcheck falhando; reinício em loop.
- 429 acima de 2% do tráfego de visitantes normais.
- `unattributed` acima de 50% **e** pedidos legítimos recusados.
- Dado hidrológico parado (`staleStations` crescendo) sem causa externa, ou o site mostrando "offline" para todos.

## 5. Como voltar
- **Mais rápido (segundos/minutos):** Railway → serviço `Monitoramento-Taquari` → Deployments → implantação `c1248941-efed-4097-a094-cc59da7f65d3` → *Rollback/Redeploy*. Não mexe em dados.
- **No Git:** `git revert -m 1 <merge>` em `main` e push (novo deploy do estado anterior). Nunca `push --force`.
- Banco: esta publicação **não** altera tabelas nem dados (nenhuma migração). Nada a desfazer no Supabase. (A migração 025 de cotas e a contingência SGB são outra etapa.)
- Cloudflare: remover/desativar a regra de cache de `/api/*` se houver dado servido velho demais; "Purge Everything" não apaga dados, só o cache.
- Interruptores sem redeploy de código (variáveis, redeploy rápido): `RL_UNATTRIBUTED_SCALE` (afrouxa o grupo sem-ip), `RL_*_PER_MIN` (limites), `CLOUDFLARE_CIDRS=none` (desliga a leitura de CF-Connecting-IP).

## 6. Depois
Remover `CLIENT_IP_DIAG`; conferir `/health` por 1 hora; só então aplicar a regra de cache da Cloudflare; repetir o teste de fumaça e acompanhar `http.byStatus` e consultas ao banco.
