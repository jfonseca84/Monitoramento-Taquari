# Pendências de validação

Registro do que **ainda não foi validado** nas Fases 0 a 2 (branch `feat/dados-somente-cache`).
Nada abaixo foi publicado em produção.

## Telas e áreas não verificadas no navegador

| Área | Situação | O que falta |
|---|---|---|
| **Barragens** (`/barragens`) | Usa `/api/dam-flow` e `/api/dam-history` (já pelo servidor). O texto **não** foi comparado com o site original. | Comparar o texto e o visual com o site original; conferir o gráfico de vazão. |
| **Cabeceiras** (`/cabeceiras`) | Usa `/api/headwater-rain`, `/api/weather-history` e o pacote `/api/weather`. O texto **não** foi comparado com o site original. | Idem: comparar texto e visual; conferir a lista "Chuva ao longo do dia". |
| **Painel administrativo** | **Não foi executado.** Continua consultando o Supabase direto, por decisão. As mudanças do admin (configurações, layout, patrocinadores, câmeras) aparecem no site público em até 2 a 5 minutos por causa do cache. | Entrar no painel e salvar cada tipo de configuração; conferir que o painel mostra o que foi salvo e que o site público atualiza dentro do prazo. |
| **Dispositivos móveis** | Só foi feita uma checagem rápida no painel pequeno do navegador e a troca para o tema escuro. Sem comparação visual lado a lado. | Testar em celular real (iOS e Android): carregar, trocar de cidade, abrir Histórico, voltar para a aba, perda de conexão. |

## Funcionalidades hoje desativadas no menu público

Estas páginas aparecem como "Em breve" e ninguém chega a elas hoje. Os dados delas **já foram migrados** para o servidor, mas **nunca foram abertas no navegador**:

- **Câmeras ao vivo** (usa `/api/site-config`).
- **Centro de Análises** (usa `/api/weather`, `/api/weather-series`; ainda chama Open-Meteo e RainViewer direto do navegador, tratado na Fase 5).
- **Alertas / cadastro de alertas** (a gravação do cadastro ainda é **direta no banco**; migração prevista na Fase 5).
- **Notícias em página inteira**.

Antes de reativar qualquer uma delas no menu, é preciso abri-la contra o servidor novo e rodar `npm run mock:assert`.

## Outros limites

- Tudo foi testado contra um **Supabase falso**, nunca contra o Supabase real nem contra um Supabase de teste. As regras de segurança (RLS) e a latência real do banco não foram exercitadas.
- Cloudflare (CDN, compressão, cache) ainda não foi configurado (Fase 6).
- Os caminhos que dependem de fontes externas (`/api/dam-flow`, `/api/river-flow`, eventos de cheia com cheias reais) não foram exercitados nos testes, por exigirem acesso externo.
- A manutenção de "último dado válido" para as barragens (por usina) foi revisada no código, mas não testada.
- Em bursts de mais de ~1.000 conexões novas simultâneas, o Windows de teste recusa conexões (limite do sistema). O teste reconecta e conta essas tentativas.

## Achados da investigação das fontes (aguardam decisão, nada foi alterado)

1. A ANA falha sem alarme: o `/health` registra a ANA como "ok" com 0 estações devolvidas.
2. A telemetria mostra "atualizado há minutos" para uma estação cuja última leitura tem 10 h (campo `last_updated` cai para a hora de atualização da cidade).
3. Encantado e Cachoeira do Sul só aceitam a ANA; sem ela, param, mesmo havendo valor atual em outra fonte.
4. Valores travados da rede de sensores passaram pelo filtro de salto isolado.

## Fase 3 (atualização automática e escalabilidade): o que não está comprovado

- **10 mil visitantes não estão comprovados.** A simulação roda numa máquina Windows só, com o gerador de carga no mesmo computador, sem latência nem banda de rede reais, contra um Supabase falso (rápido, sem limites). O servidor real do Railway pode ter CPU menor.
- **Arquivos estáticos não foram simulados.** Cada visitante novo baixa ~0,92 MB (JavaScript, CSS, mapa, imagem e logo); 10 mil visitantes novos são ~9 GB. Depende de CDN (Fase 6).
- **O mock tem payloads menores** que os de produção (telemetria de 12 KB contra ~24 KB).
- **Limite por IP (revisado depois da Fase 3):** o limite único de 120/min deu lugar a limites por classe de rota (`river-updater/src/services/ratelimit.service.ts`): GETs públicos em cache isentos do limite de 120 (teto de abuso de 6.000/min por IP), rotas com parâmetro 300/min, histórico por intervalo 60/min, assistente de IA 10/min por IP, coleta administrativa 10/min, demais rotas e escritas 120/min, mais teto de 200 pedidos simultâneos por IP. **Pendente em ambiente real:** o IP vem de `X-Forwarded-For` (primeiro valor), que um cliente pode forjar para fugir do limite por IP; o teto global do assistente de IA cobre o caso mais caro, mas a leitura correta do IP atrás do Railway/Cloudflare precisa ser validada.
- **Cenário de chegada em 20 s** (2.200 a 2.500 pedidos/s) satura o processo único do Node (latência p50 de 3 s). O cenário principal usa chegada em 60 s.
- O comportamento do cache HTTP e das requisições condicionais em navegadores reais, em escala, não foi medido (só em um navegador, na Fase 2).
