# Centro de Análises — pesquisa e arquitetura

Status: proposta para aprovação (nenhum código alterado). Data: 06/11/2026.
Escopo desta etapa: **o que precisamos saber e coletar para projetar o rio**, e **como estruturar o sistema**. O design visual vem depois.

---

## 1. Resumo em 10 linhas

1. O próprio Serviço Geológico do Brasil (SGB/CPRM) já publicou **tempos de viagem da onda de cheia** entre as estações da nossa bacia. Usamos esses números como ponto de partida, não chute.
2. De Linha José Júlio até Lajeado/Estrela a água leva **cerca de 10 h**; da barragem 14 de Julho, **cerca de 12 h**; de Passo do Carreiro, **cerca de 24 h**. Sua intuição de "~12 h" bate.
3. Muçum → Encantado é praticamente **instantâneo** (13 km, tempo desprezível). O trecho lento e que pesa é **Encantado → Estrela/Lajeado: 6 h**.
4. Existem **três famílias de método**, e cada uma cobre um horizonte diferente: propagação (4 a 12 h), analogia com cheias passadas (forma e pico), e chuva prevista + estado do solo (1 a 3 dias). O Centro de Análises deve ter os três e mostrar **qual método sustenta cada número**.
5. O maior gargalo **não é código, é dado histórico**: o banco já guarda série horária de nível **desde julho/2026** (aparece nos eventos de set/2026), mas as cheias anteriores (2024, 2025) só têm o **pico**. Para comparar "hoje com setembro de 2025" precisamos importar as séries **horárias** (nível, chuva, barragens) desses eventos. Ver `AUDITORIA-ARMAZENAMENTO.md`.
6. Esse histórico existe nas fontes públicas (ANA HidroWeb, SGB, CERAN). Dá para **importar** uma vez e ficar rodando.
7. A projeção nunca sai como número único: sai **central + faixa baixo/alto**, com o método e a confiança ao lado, como no seu gráfico.
8. Todo número projetado é **gravado** e, depois, **comparado com o que aconteceu**. Isso dá o erro real do nosso modelo e é o que o torna confiável com o tempo.
9. Cada cidade tem o seu "motor"; o painel só desenha o que o motor entrega. Assim dá para trocar método sem refazer tela.
10. Seguimos a regra que o projeto já tem: **nada de valor inventado**. Se um dado não existe, aparece "sem dado".

---

## 2. O que a pesquisa mostrou

### 2.1 Tempos de propagação da onda de cheia (fonte oficial)

Fonte principal: **CPRM/SGB, "Relatório Sistema de Alerta da Bacia do Rio do Taquari" (Porto Alegre, março/2014)**, Tabela 5.9 e seção 5.6. Calibrado com cheias de 2003 a 2013. Códigos são os mesmos que o site já usa em `station-sources.ts`.

| De | Para | Distância | Tempo adotado | Observação |
|---|---|---|---|---|
| Usina 14 de Julho (86471000) | Linha José Júlio (86472000) | 15 km | **2 h** | defluência da usina em *t* = Linha José Júlio em *t+2* |
| Linha José Júlio (86472000) | **Muçum** (86510000) | 41,5 km | **4 h** | calculado em 11 h, observado 4 h |
| Usina 14 de Julho | **Muçum** | 56,5 km | **6 h** | cheias de 2009 a 2012, dados horários |
| Passo do Carreiro (86500000, rio Carreiro) | Muçum | 48 km | **18 h** | rio Carreiro é lento |
| Muçum | **Encantado** (86720000) | 13 km | **≈ 0 h** | "desprezível"; Muçum e Encantado se confirmam |
| Santa Lúcia (86580000, rio Guaporé) | Encantado | 19 km | **12 h** | cheias 2003 a 2011 |
| Encantado / Passo Coimbra (86745000) | **Porto Estrela** (≈ Lajeado) | 46 e 58 km | **6 h** | só vale acima de 13,60 m em Estrela |
| Porto Estrela | Barragem Bom Retiro (86881000) | 22 km | **2 h** | |
| Barragem Bom Retiro | Porto Mariante (86895000) | 12 km | **3 h** | |
| Porto Mariante | **Taquari** (86950000) | 21 km | **12 h** | trecho com remanso (0,6 m/s) |

Pontos que importam para nós:

- **Lajeado não tem régua própria.** O SGB e o próprio site usam a estação **Estrela (86879300)** para Lajeado, Estrela e Cruzeiro do Sul. Então "chegar em Lajeado" = "chegar em Estrela".
- **Tempos compostos até Lajeado/Estrela** (somando os trechos acima):
  - Linha José Júlio → Muçum → Encantado → Estrela: 4 + 0 + 6 = **≈ 10 h**
  - Usina 14 de Julho → Estrela: 6 + 0 + 6 = **≈ 12 h**
  - Santa Lúcia (Guaporé) → Encantado → Estrela: 12 + 6 = **≈ 18 h**
  - Passo do Carreiro → Muçum → Estrela: 18 + 0 + 6 = **≈ 24 h**
- **A onda anda cerca do dobro da velocidade medida em vazão normal.** O relatório explica que as vazões medidas são bem menores que as de cheia, e que nos cotagramas a onda de cheia viaja ~2× mais rápido. Moral: o tempo **não é fixo**; encurta quando a cheia é grande. O motor deve **reestimar o atraso** com as cheias recentes, não gravar um número só.
- **Isso é média de poucos eventos** (2003 a 2013) e a calha mudou depois (um estudo do IPH aponta leito ~17 cm mais alto após a cheia de 2024). Os tempos devem ser **recalibrados com os nossos próprios dados** (seção 5).

### 2.2 Equações que o SGB usou (modelo de propagação de vazão)

São regressões simples, em vazão (m³/s), com defasagem de horas. Exemplos reais do relatório:

- Muçum em *t+6* = 1,45 × Q(Usina 14 de Julho em *t*) − 0,20 × Q(Muçum em *t−6*) + 190
- Muçum em *t+4* = 1,45 × Q(Linha José Júlio em *t*) − 0,20 × Q(Muçum em *t−4*) + 190
- Com o rio Carreiro: soma-se 1,32 × Q(Passo do Carreiro em *t−18*)
- Encantado ≈ 1,15 × Muçum, ou Muçum + Santa Lúcia(*t−12*)
- Estrela em *t* = 0,5 × Estrela(*t−6*) + 0,5 × Encantado(*t−6*) + Coimbra(*t−6*) + 500

Leitura prática: **a vazão de montante hoje, mais um termo de inércia do próprio ponto, prevê o ponto de baixo**. Depois converte vazão em nível pela **curva-chave**.

Limites declarados pelo próprio SGB:
- Modelo de propagação é **mais simples e acerta mais**, mas dá antecedência só de **horas**.
- Modelo chuva-vazão dá antecedência de **dias**, porém é mais complexo e erra mais no tempo de subida e no pico.
- Para bacias acima de ~15.000 km², primeiro se calibra propagação; chuva-vazão vem depois. É exatamente a ordem que propomos.
- Em 2022 o erro médio operacional do SAH-Taquari foi de **21,5 cm (Muçum), 10,4 cm (Encantado) e 16,5 cm (Estrela)**. É a **régua de comparação** para o nosso modelo.
- Boletins operacionais usam 4 h (Muçum), 6 h (Estrela), 2 h (Bom Retiro), 3 h (Mariante) e 12 h (Taquari) de antecedência.

### 2.3 Como um engenheiro hídrico montaria a projeção de amanhã

Dados que ele exigiria, em ordem de importância para a nossa bacia:

| # | Dado | Para quê | Temos hoje? |
|---|---|---|---|
| 1 | Nível/vazão **agora e nas últimas 24 a 72 h** em cada estação de montante | Propagação: é o que vai chegar | **Sim** (`river_levels`, `river_flow_readings`) |
| 2 | **Vazão defluente das barragens** (14 de Julho, Monte Claro, Castro Alves) | Controla o rio das Antas, a maior contribuição para Muçum | **Sim** (`dam_levels`, CERAN) |
| 3 | **Chuva medida** nas cabeceiras (últimas 24/72 h) | Água que ainda vai escoar | **Sim** (12 estações de cabeceira) |
| 4 | **Chuva prevista** por modelo (próximas 24 a 72 h) | Água que ainda vai cair | **Sim** (ECMWF, ICON, GFS em `weather_model_forecasts`) |
| 5 | **Umidade do solo / chuva antecedente** | Mesma chuva gera cheias bem diferentes em solo seco ou saturado | **Sim** (4 camadas do Open-Meteo em `weather_readings`; chuva de 7 dias também) |
| 6 | **Curva-chave** (nível ↔ vazão) por estação | Converter vazão prevista em nível | **Parcial** (`river_flow_readings` tem os dois, mas sem curva ajustada) |
| 7 | **Cheias passadas em série horária** (nível, chuva, barragens) | Analogia e calibração dos atrasos | **Parcial** (série horária desde jul/2026; antes disso só picos) |
| 8 | **Topologia** da rede (quem alimenta quem, atraso, distância) | Motor de propagação | **Parcial** (`PropagacaoOndaView` tem uma cadeia fixa em código) |
| 9 | **Histórico das previsões** (de chuva já; do nível ainda não) vs realidade | Medir o erro real e corrigir | **Chuva: sim a partir da migração 033** (`rain_forecast_runs`). Projeção de nível: ainda não existe |
| 10 | Remanso/maré do Guaíba (para Taquari e Mariante) | Trecho baixo | Não (fora do escopo inicial) |

**Resposta direta à sua pergunta**: os dados 1 a 5 já são coletados e guardados. O que falta para sair de "mostrar" para "projetar bem" é **6, 7 (importar o passado), 8 e 9 (projeção de nível)**.

---

## 3. A ideia: três motores e um combinador

O Centro de Análises passa a ser, literalmente, o lugar onde se vê **que dados entram, como foram combinados e que projeção saiu**.

```
          DADOS COLETADOS                      MOTORES                       RESULTADO
  ┌───────────────────────────┐
  │ nível / vazão (estações)  │──┐
  │ barragens CERAN           │  ├──►  A. PROPAGAÇÃO ───────────┐
  └───────────────────────────┘  │     (o que já está a caminho) │
  ┌───────────────────────────┐  │         4 a 12 h              │
  │ histórico de cheias       │──┼──►  B. ANALOGIA  ─────────────┼──►  COMBINADOR  ──►  central + faixa
  │ (série horária)           │  │     (parece com qual cheia?)  │     (pesos por        + método
  └───────────────────────────┘  │        forma e pico           │      horizonte e      + confiança
  ┌───────────────────────────┐  │                               │      erro histórico)
  │ chuva medida/prevista     │──┤──►  C. CHUVA + SOLO ──────────┘
  │ umidade do solo           │──┘     (o que ainda vai chegar)
  └───────────────────────────┘           1 a 3 dias
```

### Motor A — Propagação da onda (curto prazo, 4 a 12 h)
- **Pergunta**: "o que já subiu rio acima e ainda não chegou aqui?"
- **Como**: cada trecho tem um atraso (tabela 2.1) e uma regressão nível→nível (ou vazão→vazão). A saída de um trecho vira entrada do próximo, em cadeia.
- **Exemplo**: Linha José Júlio subiu 1,2 m às 10 h → Muçum sobe ~às 14 h → Encantado praticamente junto → Lajeado ~às 20 h.
- **Mostra na tela**: "onda a caminho", com horário estimado de chegada em cada cidade, e o quanto o nível deve subir.
- **Aprende com os dados**: reajusta atraso e coeficiente por faixa de nível (cheia grande anda mais rápido).

### Motor B — Analogia com cheias passadas (forma e pico)
- **Pergunta**: "hoje se parece com qual cheia?"
- **Como**: monta um "retrato do momento" (vetor de características) e procura as cheias mais parecidas no histórico (técnica de vizinhos mais próximos, usada operacionalmente em serviços de previsão de cheia na Europa).
- **Retrato do momento** (o que o seu texto descreveu):
  - nível em cada estação (Muçum, Encantado, Roca Sales, Estrela)
  - taxa de subida das últimas 6 e 24 h
  - vazão defluente das três barragens
  - chuva medida em 24 h, 72 h e 7 dias nas cabeceiras (Santa Tereza, Passo Carreiro, Linha José Júlio…)
  - chuva prevista nas próximas 24 e 48 h
  - umidade do solo / chuva antecedente
- **Saída**: "92% parecido com setembro/2025 (as 3 mais parecidas: set/2025, out/2023, jul/2020)", com **o que aconteceu depois** em cada uma, desenhado sobre o hoje.
- **Por que os pesos importam**: não vale tratar tudo igual. O peso de cada característica deve ser **ajustado por teste retroativo** (seção 6), senão a semelhança engana.

### Motor C — Chuva + estado do solo (médio prazo, 1 a 3 dias)
- **Pergunta**: "a chuva que vem vai fazer o rio subir quanto?"
- **Como (versão 1, simples e honesta)**: chuva prevista (média e dispersão entre ECMWF/ICON/GFS) × umidade do solo → resposta histórica do rio em cheias com chuva e solo parecidos. É uma regressão/analogia **orientada por chuva**, não um modelo hidrológico completo.
- **Como (versão 2, futura)**: modelo chuva-vazão semi-distribuído calibrado (é o que o SGB planeja fazer como etapa 2).
- **Dispersão entre modelos de chuva** vira a **largura da faixa**: se ECMWF diz 80 mm e GFS diz 20 mm, a faixa abre.

### Combinador
- Junta A, B e C **por horizonte**: até ~12 h manda A; de 12 a 36 h mistura A, B e C; além disso mandam B e C.
- Os **pesos saem do erro histórico de cada motor** em cada horizonte (seção 6). Nada de peso escolhido no olho.
- Entrega: **central**, **faixa baixo–alto** (como no seu gráfico), **método dominante** e **confiança**.
- **Rotula o que sustenta o número**: "Projeção de 20 h: 8,35 m — propagação (Linha José Júlio) + analogia set/2025".

---

## 4. Como a aba organiza o conteúdo

Seguindo sua ideia de "dados coletados → comparação → projeção":

1. **Situação agora** — resumo por cidade: nível, tendência, projeção 20 h e 8 h, status (atenção/alerta/inundação). Cartões como no seu gráfico.
2. **Projeção por cidade** — o gráfico que você mostrou: observado, central, faixa, linhas de atenção/alerta/inundação, rótulos de 20 h e 8 h. Mais o texto do método.
3. **Onda a caminho** — linha do tempo rio abaixo: onde a água está agora, que horas chega em cada cidade, quanto sobe.
4. **Quem está alimentando o rio** — barragens (vazão vs. média histórica), chuva nas cabeceiras (medida e prevista) e solo.
5. **Comparador de cheias** — "hoje parece com…": sobreposição da cheia atual com as 3 mais parecidas, e o que aconteceu depois nelas.
6. **Histórico de eventos** — ficha de cada cheia (setembro/2025 etc.) com o que se sabe: chuva, barragens, níveis, propagação observada entre cidades. É o "banco de memória" do motor B.
7. **Transparência** — qual método sustenta cada número, **erro real das últimas projeções** e aviso de que não substitui a Defesa Civil e o SGB.

Reaproveitar (já existe no repositório): `PropagacaoOndaView`, `FloodPeakProjection`, `forecastOutlook`, `FloodHistoryChart`, `HistoricoEnchentesView`, `damsData`, `headwaterRainData`, mapa de propagação. Recomendação: criar o Centro de Análises novo em uma pasta própria e **não** estender o `CentroAnalisesView.tsx` atual (4.618 linhas, com dados de exemplo embutidos no código).

---

## 5. Estrutura técnica proposta

### 5.1 Camadas

| Camada | Responsabilidade | Onde vive |
|---|---|---|
| Coleta | Já existe: níveis, vazão, barragens, chuva, modelos de tempo | `river-updater/src/collectors/*` |
| **Importação histórica** | Carga única (e depois incremental) de séries horárias de cheias | novo script em `river-updater` |
| **Motores** | A, B, C e combinador, funções puras e testáveis | novo `river-updater/src/forecast/*` |
| **Agendador** | Roda os motores a cada coleta e grava o resultado | `cron.service.ts` (já existe) |
| **API** | Entrega ao site a projeção pronta (o site não calcula) | `/api/forecast`, `/api/analogs`, `/api/forecast-accuracy` |
| **Painel** | Só desenha | novo `src/centro-analises/*` |

Princípio: **o cálculo roda no servidor (worker) e o site só lê**. Isso evita 4 mil linhas de lógica no navegador, permite medir erro e mantém o histórico das projeções.

### 5.2 Tabelas novas (Supabase)

| Tabela | Conteúdo |
|---|---|
| `river_reaches` | Topologia: estação de montante → jusante, distância, atraso padrão (h), atraso mínimo/máximo, fonte do número |
| `flood_events` | Catálogo de cheias: id, nome ("Setembro/2025"), início, fim, pico por estação, fonte |
| `flood_event_series` | Série horária de cada evento por estação: nível, vazão, chuva, defluência das barragens |
| `flood_event_features` | O "retrato do momento" calculado (por hora de cada evento) para a busca de analogias |
| `stage_discharge_curves` | Curva-chave por estação e período (a calha mudou após 2024) |
| `soil_state_readings` | Umidade do solo / índice de chuva antecedente por sub-bacia |
| `forecast_runs` | Uma linha por rodada: quando rodou, versão do motor, pesos, entradas usadas |
| `forecast_points` | Pontos de cada rodada: cidade, hora-alvo, central, baixo, alto, método dominante |
| `forecast_verification` | Depois que a hora-alvo passa: previsto × observado × erro, por cidade e horizonte |

Tudo com **RLS no mesmo padrão** das migrações 017/021/027 (leitura pública, escrita admin/service_role). Próxima migração livre: `033`.

### 5.3 De onde vêm os dados novos

| Dado | Fonte | Observação |
|---|---|---|
| Séries históricas de nível/vazão/chuva | **ANA HidroWeb** (convencional e telemetria). Existem clientes não-oficiais (ex.: `hidroana`) | Interface não é oficialmente documentada; **validar antes de depender** |
| Níveis máximos e datas oficiais | **SGB** (relatório de maio/2024; série de Lajeado 1912–2024, Univates/UFRGS/SGB) | Já usado em `historicalFloodsData.ts` |
| Vazão das barragens | **CERAN** | Coletor já existe; precisa **guardar o histórico por evento** |
| Boletins de previsão do SGB | `sgb.gov.br/sace/taquari` | Úteis como **referência de comparação** externa |
| Solo | **Já coletado**: Open-Meteo, 4 camadas (0–1, 1–3, 3–9, 9–27 cm), gravado em `weather_readings`. Para o passado, ERA5-Land (camadas 0–7, 7–28, 28–100 cm, ~9 km, de 1950 até ~3 meses atrás) | Falta só reconstruir o solo dos eventos antigos |

### 5.4 Fluxo de dados e agenda

1. **A cada coleta** (já ocorre): grava nível, vazão, barragens, chuva.
2. **Logo depois**: o worker monta o retrato do momento, roda A, B e C, combina e grava em `forecast_runs` e `forecast_points`.
3. **Todo dia**: preenche `forecast_verification` com o que aconteceu e recalcula erro por motor e horizonte.
4. **Toda semana** (ou após evento relevante): reajusta atrasos e pesos com os dados novos.
5. O site pede `/api/forecast`, que devolve o último resultado já pronto, **com cache** (a infraestrutura de cache e limite de acesso já existe).

---

## 6. Como saber se está certo (e continuar certo)

- **Teste retroativo**: rodar os motores sobre cheias passadas "como se fosse naquele dia" e medir o erro. Sem isso, o peso dos motores é palpite.
- **Régua de comparação**: o erro operacional do SGB em 2022 (10 a 22 cm no curto prazo). Se o nosso erro for maior, a tela diz.
- **Erro exposto no site**: "nas últimas 30 projeções de 8 h para Lajeado, o erro médio foi de X cm".
- **Faixa honesta**: a faixa baixo–alto deve cobrir ~80% dos casos reais; se cobrir menos, alarga.
- **Eventos extremos**: cheias como 2024 estão **fora do que a maioria do histórico viu**. Nesses casos o motor deve **dizer que está extrapolando** em vez de mostrar confiança.
- **Mudança do rio**: curva-chave e atrasos têm data de validade; por isso `stage_discharge_curves` tem período.

---

## 7. Riscos e como tratamos

| Risco | Tratamento |
|---|---|
| Pouco histórico horário de cheias antigas | Importar da ANA/SGB; onde não houver, o evento entra no catálogo **sem série** e fica **fora da analogia**, só na ficha |
| Número parecer oficial | Rótulo fixo "estimativa estatística; não substitui Defesa Civil/SGB"; método sempre visível |
| Cheia fora da faixa histórica | Aviso de extrapolação; confiança cai |
| Dependência de fonte instável (HidroWeb, CERAN) | Guardar o que já foi coletado; marcar dado ausente; padrão `source-gate`/contingência que o projeto já tem |
| Peso de chuva prevista alto demais | Faixa abre conforme divergem os modelos; peso só sobe se o erro histórico justificar |
| Complexidade do `CentroAnalisesView` atual | Não estender; construir módulo novo e aposentar o antigo depois |

---

## 8. Roadmap sugerido

| Fase | Entrega | O que o usuário vê |
|---|---|---|
| **0** | Confirmar fontes de histórico e mapear códigos de estação do site ↔ SGB | — (decisões abaixo) |
| **1** | Topologia (`river_reaches`) + **Motor A** + gravação das projeções + verificação | "Onda a caminho" e projeção de 8/20 h com erro medido. **Já entrega valor sem histórico** |
| **2** | Importação histórica + catálogo de eventos + **Motor B** | Comparador "hoje parece com…" e fichas de cheia |
| **3** | Solo + **Motor C** + combinador por horizonte | Projeção de 1 a 3 dias com faixa honesta |
| **4** | Design final do painel (como no seu gráfico, com as cores do site) e publicação da aba | Aba reaberta |

A Fase 1 usa só dados que **já coletamos** e a tabela do SGB; vale começar por ela.

### Tarefa combinada para depois (pedida em 06/11/2026): atualizar a aba Histórico

**Só começa depois que o projeto do Centro de Análises for concluído.** Escopo: revisar a aba Histórico (`HistoricoEnchentesView`, `HistoricoPage`, `src/data/historicalFloodsData.ts`) e preencher, **para cada cidade**, o que os relatórios do SGB/CPRM documentam: propagação da onda entre cidades, horário do pico, início e fim da cheia, quando houver.

Regra do projeto que continua valendo: `historicalFloodsData.ts` hoje diz que duração, chuva, vazão e propagação **não** estão documentados por evento e não devem ser preenchidos com estimativa. Então só entra dado com fonte citável; o que não existir fica como "sem dado". Esse trabalho alimenta também o catálogo `flood_events` da Fase 2.

---

## 9. O que preciso de você para seguir

1. **O terceiro dado**: sua mensagem cortou no meio ("O que que tu…") e você citou dois pilares com clareza (histórico/analogia e propagação). Eu propus o terceiro como **chuva prevista + estado do solo**. Confirma ou corrige?
2. **Qual enchente é a "de referência"**: você citou setembro/2025. Quais outras cheias entram no banco (maio/2024, set/2023, jul/2020…)? Nas que não tiverem série horária, vale entrar só como ficha?
3. **Horizonte das projeções**: manter **20 h de hoje e 8 h de amanhã** como no gráfico, ou usar horizontes fixos (6 h, 12 h, 24 h, 48 h)?
4. **Quais cidades** na primeira versão: Muçum, Encantado, Roca Sales, Lajeado, Bom Retiro do Sul e Taquari (as do gráfico)?
5. **Posso buscar o histórico na ANA/HidroWeb?** É a maior incógnita técnica; uma tentativa curta de baixar uma série me diz se o caminho é viável.

---

## 10. Fontes consultadas

- CPRM/SGB. *Relatório Sistema de Alerta da Bacia do Rio do Taquari*, março/2014: tempos de viagem, equações, boletins. rigeo.sgb.gov.br (bitstream b772845b-ba72-4567-8915-0372b9cf76dc).
- SGB. *Relatório de Operação do Sistema de Alerta Hidrológico da Bacia do Rio Taquari, 2022*: erros médios por estação (21,5 / 10,4 / 16,5 cm). rigeo.sgb.gov.br (bitstream cfb7f9ef-3abf-4a2d-8f27-6ef599577287).
- Marcuzzo et al. *Inundação de maio de 2024 no RS: levantamento dos níveis máximos* (SGB, 2024): picos por estação (Muçum 26,00 m; Encantado 23,14 m; Estrela 33,67 m).
- UFRGS (Lume). *Previsão em tempo atual de níveis fluviais com redes neurais artificiais: aplicação à bacia do Rio Taquari-Antas/RS*: alternativa de aprendizado de máquina com a rede telemétrica horária (resumo lido via busca; texto completo não aberto).
- IPH/UFRGS. Nota técnica sobre modificações do leito do rio Taquari (assoreamento pós-2024).
- Literatura de propagação e previsão de cheias (Muskingum, curva-chave, vizinhos mais próximos, umidade antecedente): resultados de busca; **não li os artigos completos**.
- Dados de umidade do solo ERA5-Land (camadas e resolução): catálogos Google Earth Engine e Meteoblue.

**Limites desta pesquisa**: a tabela de tempos de viagem veio de PDF com colunas parcialmente embaralhadas na extração; usei os valores confirmados no **texto** do relatório (seção 5.6) e anotei onde a tabela diverge (ex.: Santa Lúcia → Encantado aparece como 6 h na tabela e 12 h no texto; adotei 12 h). Os tempos são de 2014 e devem ser recalibrados.
