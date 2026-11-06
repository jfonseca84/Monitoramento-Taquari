# Contingência entre fontes de nível, portão de consultas e transparência da origem

Documento da branch `feat/resiliencia-fontes` (não publicada). Descreve o que muda, como configurar, como testar e o que continua sem comprovação.

## 1. Cadeia de fontes por estação

Prioridade: **1) ANA → 2) Nível Guaíba (SGB, nivelguaiba) → 3) Nível dos Rios (Guerreiros do Humaitá, niveldosrios)**, **só onde a mesma régua física está comprovada** nas duas fontes. A consulta é **sequencial e preguiçosa**: a fonte seguinte só é consultada se a anterior falhou (timeout, 429, erro HTTP, conteúdo inválido), não deu leitura válida ou deu leitura antiga (mais de 45 min). A ANA volta a ser a primeira consultada a cada ciclo: quando ela volta a dar leitura válida e atual, reassume sozinha.

Fonte única de verdade: `river-updater/src/services/station-sources.ts` (`STATION_RULES`).

| Estação | Cadeia | Observação |
|---|---|---|
| Lajeado, Estrela, Cruzeiro do Sul | ANA 86879300 → Guaíba (`lajeado.json`) → Nível dos Rios (`lajeado`) | **Régua compartilhada de Estrela.** Comprovado: a ANA entrega 144 leituras em **cm** (1453 cm = 14,53 m); o `lajeado.json` do Guaíba tem os mesmos valores nos 97 horários em comum (diferença máxima 0,000 m); a Nível dos Rios informa o mesmo código. Uma consulta serve às três cidades; cada uma grava seu próprio registro. |
| Encantado | ANA 86720000 → Guaíba | Nível dos Rios fora (já repassou centímetros rotulados como metros). |
| Passo Carreiro, Passo Tainhas, Linha José Júlio, Linha Colombo, Barra do Fão, Porto Mariante | **só ANA** | Sem correspondência no Guaíba (HTTP 404) nem na Nível dos Rios. O SGB/SACE do Passo Carreiro difere 12,6 cm da ANA no mesmo horário: **não é a mesma leitura**, então não é fonte equivalente. Nenhuma estação próxima é usada. |
| Cachoeira do Sul | só ANA 85642000 | As outras fontes usam outra régua (6,08 m e 19,37 m). |
| Muçum, Bom Retiro do Sul, São Leopoldo, S. Sebastião do Caí, Feliz, Dona Francisca, Rio Pardo | Guaíba → Nível dos Rios | Valor e horário coincidem nas duas fontes. A Nível dos Rios retransmite a ANA: não é independente dela. |
| Santa Tereza, Roca Sales, Gravataí, Montenegro, Taquari, Taquara | só Guaíba | Roca Sales: a Nível dos Rios devolve a régua de Encantado. Gravataí: valores divergem. Taquara: a Nível dos Rios está desatualizada. |
| Porto Alegre | só Nível dos Rios | O Guaíba lê o Gasômetro (outro zero). |

## 2. Validação antes de gravar
Estação e fonte (mapeamento acima); valor numérico e plausível (−5 a 40 m); **horário real da medição** (ANA `DataHora`; Guaíba chave BRT; Nível dos Rios **`readingAt`**, nunca `ts`, que é a hora da consulta); não pode estar no futuro; não pode ter mais de 12 h; HTTP 200 sozinho não vale. Uma fonte alternativa não pode destoar mais de 30 cm da última leitura válida recente. Sem horário real válido a leitura é **descartada** (não se inventa horário). Nunca zero, estimativa ou dado de estação vizinha.

Uma leitura mais antiga (ou igual) à já gravada para a estação **nunca** a substitui. Sem fonte válida nada é gravado: a última leitura válida fica e a tela a mostra como desatualizada pelo horário real. A origem real de cada leitura fica em `river_levels.source_origin`.

## 3. Portão de consultas (`source-gate.ts`, `source-gates.ts`)
Limite de consultas simultâneas por fonte (ANA 3, Guaíba 4, Nível dos Rios 2), fila por prioridade (nível, depois vazão, depois chuva), deduplicação de consultas iguais, timeout por consulta (ANA 25 s, outras 10 s; a espera na fila não conta), **uma** tentativa por chamada, 429 abre o disjuntor na hora com espera crescente (respeita `Retry-After`), 3 falhas seguidas (timeout, rede, 5xx) também abrem, e passada a espera **uma** consulta de teste decide se a fonte voltou (as demais esperam o resultado dela). 404 e conteúdo inválido não contam como falha da fonte. Nível, vazão, chuva e eventos de cheia usam o **mesmo** portão da ANA. As consultas de cada ciclo saem escalonadas em até 20 s dentro do intervalo (`SOURCE_SPREAD_MS`); **as frequências de coleta não mudaram**.

Variáveis opcionais (valores padrão entre parênteses): `ANA_MAX_CONCURRENT` (3), `ANA_TIMEOUT_MS` (25000), `ANA_FAIL_THRESHOLD` (3), `ANA_BACKOFF_BASE_MS` (30000), `ANA_BACKOFF_MAX_MS` (900000), `GUAIBA_*`, `RIOS_*` equivalentes, `SOURCE_SPREAD_MS` (20000), `LEVEL_FRESH_MIN` (45), `LEVEL_MAX_AGE_H` (12), `FALLBACK_MAX_DIVERGENCE_M` (0.3). Nenhuma é obrigatória.

## 4. `/api/flood-events` e vazão
- **Eventos de cheia:** o essencial (episódios, pico, duração, nível médio) vem do banco; o enriquecimento com chuva e vazão medidas da ANA tem espera máxima de 5 s (`FLOOD_ENRICH_WAIT_MS`) e prazo total de 120 s em segundo plano. Resposta provisória leva `enrichment: "parcial"` por evento, vale 2 min (`FLOOD_PARTIAL_TTL_MS`) e nunca substitui um resultado **completo** que já existia. Falha da ANA nunca é guardada como completa por 15 min.
- **Vazão:** leitura `null` (falha da ANA) não substitui a última leitura válida e não é guardada como dado; a resposta provisória vazia sai com `no-store` (a Cloudflare não a guarda). Resposta provisória vence na hora de tentar de novo (`CACHE_RETRY_AFTER_FAIL_MS`, 15 s) e não só ao fim do prazo normal.

## 5. Interface
Campos novos e opcionais em `/api/telemetry` (`reading_source`, `reading_fallback`, `shared_gauge`). O Início mostra "Fonte: ANA | Nível Guaíba (SGB) | Nível dos Rios", um aviso discreto quando uma fonte alternativa está em uso e, em Lajeado, Estrela e Cruzeiro do Sul, "Medição da régua de Estrela — ANA 86879300". As três continuam como localidades distintas, cada uma com nome, nível, situação, horário real, gráfico e histórico.

Correções da atualização automática (sem F5), comprovadas no navegador: o horário "Última atualização" só era refeito quando o **nível** mudava (com o rio parado no mesmo valor, ficava velho até recarregar); a vazão só era buscada ao abrir a página; e uma falha do servidor com dado em memória era tratada como sucesso (sem recuo).

## 6. Logs e diagnóstico
Linhas JSON em uma linha, prefixo `FONTE` (estado do disjuntor, falhas, fonte alternativa, leitura antiga, sem leitura válida, resumo do ciclo) e `HTTP` (`resposta_5xx` com método, rota **sem parâmetros**, status e duração, no máximo 20 por minuto). `/health` traz `http.recent5xx`, `http.routes[*].s5xx` e `sourceGates` (estado de cada fonte). Sem chaves, cabeçalhos, URLs de fonte nem corpo de respostas.

## 8. Correções da auditoria (etapa 2.1)
- **Eventos de cheia (A1):** o núcleo (início, pico, fim, nível médio) é SEMPRE o do banco. Com a ANA fora, a chuva e a vazão anteriores só são reaproveitadas no MESMO evento (mesmo `startAt`), o evento continua `enrichment: "parcial"` e traz `enrichedAt` (quando foram calculadas). Um evento novo não herda nada.
- **Atualização automática (A2):** o App emite uma batida (`refreshBus.ts`) a cada atualização bem-sucedida; cabeceiras, barragens, vazão, eventos de cheia, previsão, Centro de Análises e Histórico refazem a busca nela (sem limpar a tela; falha mantém o último dado válido). As janelas de reaproveitamento no navegador (20 s) são menores que a batida (60 s). Eventos parciais são refeitos a cada batida; completos, a cada 5. Sem acesso direto ao banco.
- **Régua compartilhada (A3):** "Medição da régua de Estrela — ANA 86879300" e o aviso de fonte alternativa aparecem em todos os painéis que mostram nível, fonte ou horário (`ReadingSourceNote`).
- **Disjuntor (M1, M2):** Retry-After limitado a 15 min (configurável); só a consulta de teste fecha o disjuntor, um sucesso de chamada iniciada antes da abertura é ignorado.
- **Horário de consulta (M3):** registros antigos da Nível dos Rios com horário de consulta (segundos/milissegundos) NÃO são alterados nem apagados, mas deixam de ser a "última leitura", de entrar nos gráficos e de aparecer como horário de medição; sem leitura de horário confirmado a cidade mostra "sem horário de medição confirmado (dado histórico)" e o Histórico marca "(coleta)".
- **Rótulo único (M4):** ANA, Nível Guaíba (SGB) ou Nível dos Rios, a fonte efetiva da leitura, em `source_origin` e `reading_source` (mesmo texto).
- **Vazão (M5):** a tela mostra o horário real da medição e, quando antigo, "Desatualizado: última leitura ... (há N h)"; o servidor nunca renova o horário de uma leitura reaproveitada.
- **Nível zero (M6):** investigado: na ANA a ausência de medição vem como `<Nivel>` vazio (2 e 14 leituras em 3 dias), nunca 0 (0 ocorrências em ~1.000 leituras brutas; 1 zero isolado em 30 dias de 13 estações). Zero NÃO é sentinela e não é rejeitado sempre. **Etapa 2.3:** só vale com DUAS leituras consecutivas da ANA (mesma estação, horários distintos, a anterior também zero, no máximo 60 min entre elas — `ZERO_CONFIRM_MAX_GAP_MIN` — e recente), lidas da mesma resposta da ANA, sem memória do servidor (reinício não muda o resultado). Queda real e abrupta é aceita no ciclo em que a confirmação aparece; sem confirmação o zero é descartado, a cadeia segue e a última leitura válida é preservada. Só a ANA confirma; vazio/ausente nunca vira zero.
- **Cache (2.3):** o frescor HTTP (navegador/borda) das leituras públicas é no máximo 30 s (`REFRESH_SAFE_MAX_AGE_S`), menor que a batida de 60 s; passado esse prazo o navegador revalida com `If-None-Match` e o servidor responde 304 a partir do cache em memória (ETag por conteúdo: dado novo nunca recebe 304). Os TTLs do cache do servidor não mudaram.
- **Limite de pontos (2.3):** o filtro de horário confirmado vale ANTES do limite (leitura em páginas, `fetchConfirmedRows`, no máximo 4 páginas; sem linhas legadas é 1 consulta). Nada no banco é alterado.

## 7. Testes
`gate.test.ts`, `sources.test.ts`, `floods.test.ts`, `readingsource.test.ts` (novos) e as baterias anteriores. Todos usam fontes falsas locais e o Supabase falso; **nada disso certifica a capacidade em produção**.
