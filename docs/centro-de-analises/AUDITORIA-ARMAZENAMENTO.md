# Auditoria: o que o site guarda hoje (06/11/2026)

Feita lendo o código do worker (`river-updater/src`), as migrações (`supabase/migrations`) e a API pública do site publicado.
**Limite da auditoria**: não tenho credencial do banco, então os números de linhas e datas só ficam exatos quando o inventário do painel (`/api/analise/cobertura`) estiver publicado. Até lá, o que está abaixo vem do código e de amostras da API pública.

## Resultado

| Dado | Tabela | Como é gravado | Fica para sempre? | Situação |
|---|---|---|---|---|
| Nível dos rios (estações) | `river_levels` | Insere cada leitura confirmada; ignora duplicata | **Sim** | OK |
| Vazão, nível e chuva da ANA | `river_flow_readings` | Upsert por cidade e horário (a cada 15 min) | **Sim** | OK |
| Barragens CERAN (3 usinas) | `dam_levels` | Upsert por usina e horário (a cada 30 min) | **Sim** | OK |
| Chuva medida, solo e clima por cidade (inclui as 12 cabeceiras) | `weather_readings` | Upsert por cidade e hora (a cada 15 min) | **Sim** | OK. Guarda chuva 1 h/6 h/24 h/72 h/7 d e 4 camadas de solo |
| Previsão diária por modelo, 1 a 3 dias antes | `weather_model_snapshots` | Upsert por cidade, modelo, dia e antecedência | **Sim** | OK, mas só o total do dia |
| Previsão horária por modelo | `weather_model_forecasts` | Upsert e **apaga após 2 dias** | Não | Serve só para exibir |
| Previsão horária (Open-Meteo) | `weather_forecasts` | Upsert por cidade e hora prevista | Não, **é sobrescrita** | Perde o que foi previsto antes |
| **Previsão de chuva por rodada (24/48/72 h + pico)** | `rain_forecast_runs` | **Nova (migração 033)**: 1 linha por cidade, modelo e janela de 3 h | **Sim** | **Lacuna fechada neste trabalho** |
| Projeção do nível do rio | não existe | Hoje é calculada no navegador (`FloodPeakProjection`, `forecastOutlook`) e some | Não | Lacuna aberta: depende do motor de projeção |
| Cotas, tendência e status de cada cidade | `cities` | Atualiza a linha (só o valor atual) | Não | Sem problema: o histórico está em `river_levels` |

## Lacunas encontradas

1. **Previsões de chuva eram descartadas.** Quando a hora prevista chegava, o banco só tinha a previsão "em cima da hora". Sem o que se previa **antes**, não dá para saber qual modelo acerta nem se a chuva "prevista no fim de semana" bateu com a medida.
   - **Corrigido**: migração `033_rain_forecast_runs.sql` + gravação em `weather-models.service.ts`. Passa a valer depois de aplicar a migração e publicar o worker.
2. **Projeção do nível do rio não é guardada.** Ainda não existe projeção própria no servidor; as que aparecem no site são cálculos do navegador. Entra com o motor de propagação (Fase 1 do plano).
3. **Histórico anterior à coleta.** O banco tem série horária de nível desde **julho/2026** (há eventos com 540 e 775 leituras em set/2026). As cheias de 2024 e 2025 só têm o pico. Importar o passado da ANA é uma tarefa à parte.
4. **Média histórica das barragens** (linha tracejada que o painel de barragens do site mostra) não é guardada, só vem da página da CERAN no momento.

## Pontos de atenção

- **Tamanho do banco.** `weather_readings` cresce ~36 cidades × 96 leituras/dia ≈ 1,3 milhão de linhas por ano. Vale conferir o plano do Supabase e o espaço usado. Se precisar, a saída é agregar leituras antigas (por hora) em vez de apagar.
- **Aplicar a migração 033 no Supabase** (SQL Editor). Até lá o worker apenas registra um aviso no log e segue normal.
- Não há limpeza automática em nenhuma tabela de histórico permanente (só nas previsões sobrescritas acima).

## O que foi feito

- `supabase/migrations/033_rain_forecast_runs.sql`: tabela nova, com RLS no mesmo padrão das outras.
- `river-updater/src/services/weather-models.service.ts`: grava a rodada (a cada coleta de modelos, a cada hora; uma linha por janela de 3 h). Falha na gravação nunca interrompe a coleta.
- `river-updater/src/services/analysis.service.ts` e rotas `/api/analise/*` em `index.ts`: leitura do que está guardado para o painel (inventário, estação, barragens, rodadas). Só leitura; fora do cache público da Cloudflare.
