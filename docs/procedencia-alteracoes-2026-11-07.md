# Procedência das alterações da branch `feat/chuva-na-bacia` (07/11/2026)

Documento só de leitura: **nada foi commitado, revertido, descartado ou separado em commits.** Tudo abaixo está na árvore de trabalho (não commitado), a partir de `f1c8c48`.

## Base de comparação
- Branch `feat/chuva-na-bacia`: local, **não existe no remoto**; criada a partir de `centro-de-analises` (`f1c8c48`).
- Commits da branch à frente de `origin/main` (`06c3323`): `bcabb9a` (Centro de Análises), `1627645`, `a3d64bd`, `f1c8c48` (menu de estações). O menu já está na `main` por cherry-pick (`5e8b9e7`, `dc0b2d4`, `06c3323`).
- `git diff --stat HEAD`: 21 arquivos rastreados modificados (+663/−70) e os arquivos novos (untracked) abaixo.

## 1. Camada de chuva (radar + previsão em grade) — desta missão
Novos: `river-updater/src/services/rain-grid.service.ts`, `rain-radar.service.ts`, `rain-http.ts`, `river-updater/src/tests/rain.test.ts`, `src/components/RainLayers.tsx`, `tests/mock/raininteg.test.ts`, `docs/chuva-na-bacia.md`, este documento.
Modificados (só os trechos da chuva):
- `river-updater/src/index.ts` (3 rotas, `/health.rain`, início/parada dos agendadores)
- `river-updater/src/scheduler/cron.service.ts` (agendadores de chuva)
- `river-updater/src/collectors/weather.collector.ts` (apenas `export const OPEN_METEO_SHARED`)
- `river-updater/src/services/cache-policy.ts`, `ratelimit.service.ts` (+3 rotas)
- `docs/infra/cloudflare-regras.md`, `tests/mock/edgesecurity.test.ts` (16→19 rotas)
- `river-updater/package.json` (script `test:rain`)
- `src/components/BasinMapGL.tsx` e `src/App.tsx`: apenas a integração `<RainLayers/>` e o `React.lazy` (carregamento sob demanda)

## 2. Mapa novo (MapLibre `?gl=1`)
Novos: `src/components/BasinMapGL.tsx`, `public/geo/rios-taquari.json`, `rios-guaiba.json`, `bacia-guaiba-regiao.json`, `package-lock.json` (já estava untracked antes).
Modificados: `package.json` (+`maplibre-gl ^6.16.0`), `src/App.tsx` (`glEnabled()`, ramo de render), `src/components/BasinMap.tsx` (exports reaproveitados; experimentos do mapa SVG antigo).
Experimentos do mapa SVG antigo (não usados pelo mapa novo): `public/images/mapa-bacia-claro.png`, `mapa-bacia-escuro.png`.

## 3. Rios, réguas e estações (trabalho anterior, sem relação com a chuva)
- `river-updater/src/collectors/river.collector.ts` (`NO_COTAS_SLUGS`, códigos ANA/Defesa Civil, cabeceiras novas)
- `river-updater/src/services/station-sources.ts`, `cache.service.ts`
- `src/data/cityThresholds.ts`, `src/data/initialData.ts`
- `src/components/homeTheme.ts`, `CitySidebar.tsx`, `HeadwaterHero.tsx`, `LiveCameraHero.tsx`
- `supabase/functions/collect-river-data/index.ts` (cópia legada, coordenadas)
- `supabase/migrations/034_headwater_nascentes_taquari.sql` (**não aplicada**)
- `docs/auditoria-reguas-2026-11-07.md`

## 4. Testes e resultados gerados
- `tests/mock/results/` (untracked; gerado por rodadas dos testes `ratelimit`/`schedule`; saída de execução, não é código).
- Os testes da chuva estão em (1).

## 5. Untracked que já existiam e **não são desta sessão**
`.claude/`, `aulas-informatica/`, `jogo-ragdoll/`.

## Observações
- Correção (08/11): `src/App.tsx` é só do mapa novo (categoria 2); não mistura. Os arquivos que realmente misturam são `river-updater/src/index.ts` (chuva + seed de estações) e `src/components/BasinMapGL.tsx` (mapa novo + pontos de integração da chuva). Detalhes na proposta de commits.
- Nenhuma alteração toca `main`/`origin/main`, banco compartilhado, chaves ou configuração de produção.
