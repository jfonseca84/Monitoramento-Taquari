# Alterações aprovadas em 06/12/2026 (ainda não publicadas)

Registro de tudo o que foi combinado e feito nesta sessão. Nada foi commitado nem enviado (regra: só subir depois que o João conferir e autorizar).

## Carrossel "Rios e cidades da bacia" (`src/components/RiverCardsCarousel.tsx`)
- Fita linear, de montante para jusante: o card selecionado fica no lugar e só sobe; tamanho e posição constantes entre cidades; arrasta com o mouse; cards maiores e mais altos; crédito da foto removido.
- Card selecionado: nome um pouco mais alto, selo de situação maior (11,5 px), variação 23 px, "Descendo/Subindo" e "Sem cota de inundação" um pouco mais abaixo.
- Painel azul "Rios acima": no Forqueta (sem rios acima) mostra "Rio Forqueta", nome Forqueta, Descendo/Subindo, valor e M/H (reaproveita `UpstreamRiseCard`, com os campos opcionais `titulo` e `nome`).

## Tempo e chuva (`src/components/WaterBackground.tsx`)
- Cache do tempo por cidade até a próxima rodada do servidor (localStorage `tempoCidades.v2`); sem piscada sol→chuva ao trocar de cidade.
- Chovendo a partir de 0,1 mm/h de um pluviômetro medido (raio 60 km).
- Forqueta usa o mesmo tempo/pluviômetro de Lajeado (`TEMPO_COMO`).

## Régua e cotas
- Topo de 34 m para todos os rios; a régua começa no metro inteiro do nível quando o rio está abaixo do normal (`src/lib/regua.ts`, `src/components/RuaNivel.tsx`).
- Card "Cotas de referência": normal, atenção, alerta, inundação (sem "Máxima no dia").
- **Forqueta:** cota normal 15 m (`COTA_NORMAL_MEDIDA`); régua com atenção/alerta/inundação provisórios em 19,9 m (máxima real da enchente de 25/11/2026, `src/App.tsx`); card mostra só "Cota normal" e "Máxima no mês" (leituras brutas de `/api/history/series`, mês corrente). Série do Forqueta começa em 08/11/2026; picos de 29 a 36 m em 11 e 13/11 são falhas do sensor.

## Fotos do Forqueta (só a entrada `forquetahd` em `FOTOS`)
- `public/images/hero-forqueta-por-do-sol-hd.webp` (sol) e `hero-forqueta-chuva-hd.webp` (chuva): versões finais aprovadas.
- Sobe 4% (`SOBE_FORQUETA`); `funil: [0.566, 0.520, 0.566, 0.60]` (+ `SOBE_FORQUETA` nos três primeiros) para as ondas rio adentro.
- Shader, ondas e linha d'água não foram alterados (ver `docs/configuracao-ondas-aprovada.md`).

## Topo da Início (`src/components/LiveCameraHero.tsx`, todas as cidades)
- Card Situação: textos centralizados e 12 px à esquerda; card Variação: texto 12 px à direita.
- Número do nível: 190 px, sem o "m" dentro dos parênteses; "m" pequeno (22 px) fora, no canto de cima à direita; faixa central 580 px e faixa total 1200 px.

## Abertura do site (`src/components/LocationPrompt.tsx`)
- Computador: abre sempre em Lajeado e pede a localização ao navegador; se permitir, passa para a estação certa. Nada é guardado. Só na página inicial (`/`).
- Celular: fluxo anterior, sem mudanças.

## Pendências
- Cotas de atenção, alerta e inundação do Forqueta (hoje provisórias em 19,9 m).
- Onde colocar a "Máxima no dia" (saiu do card de cotas).
- Nada publicado: aguardar o João conferir e mandar subir.
