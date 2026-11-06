// Guarda de regressão da atualização automática (sem F5): confere NO CÓDIGO que cada tela que carrega dados próprios refaz a busca a cada
// batida de atualização, sem acesso direto ao banco. Complementa (não substitui) os testes em navegador de verdade feitos com a build de teste.
//   npx tsx tests/mock/refresh.static.test.ts
import fs from 'node:fs';
import path from 'node:path';
// @ts-ignore
import { REFRESH_MS } from '../../src/lib/refreshSchedule.ts';

const root = path.resolve(import.meta.dirname || path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };

console.log('\n=== Intervalo e barramento');
check('o intervalo de atualização em produção continua 60 s (o override de teste só existe com VITE_REFRESH_MS no build)', REFRESH_MS === 60_000, String(REFRESH_MS));
const app = read('src/App.tsx');
check('o App emite a batida depois de cada atualização bem-sucedida da telemetria (só em atualização em segundo plano)', /ok = true;[\s\S]{0,400}if \(isRealtimeTrigger\) emitRefresh\(\);/.test(app));
check('o polling do App continua com sorteio no início e recuo por falha (refreshSchedule), só com a aba visível', /firstRefreshDelay\(\)/.test(app) && /nextRefreshDelay\(failures\)/.test(app) && /visibilityState !== 'hidden'/.test(app));
check('falha do servidor não é mascarada como sucesso (cópia devolvida não se declara "server")', /source: 'snapshot' as BootstrapSource/.test(read('src/lib/supabase.ts')));

console.log('\n=== Cada tela refaz a busca a cada batida (e não pisca: só limpa ao trocar de cidade/estação)');
const screens: Array<[string, string, RegExp]> = [
  ['Início: vazão', 'src/components/LiveCameraHero.tsx', /selectedCity\.updated_at, refreshTick\]/],
  ['Início: horário da leitura (nível igual)', 'src/components/LiveCameraHero.tsx', /\[selectedCity\.id, selectedCity\.current_level, selectedCity\.updated_at\]/],
  ['Início: "Nível ao longo do dia" (gráfico)', 'src/components/LevelChart.tsx', /selectedCity\.current_level, selectedCity\.updated_at\]/],
  ['Cabeceiras: chuva (pacote do clima)', 'src/components/HeadwaterHero.tsx', /\[selectedCity\.id, refreshTick\]/],
  ['Cabeceiras e Barragens: lista/mapa (App)', 'src/App.tsx', /\[basin, refreshTick\]/],
  ['Mapa da bacia: barragens e chuva', 'src/components/BasinMap.tsx', /\[basin, refreshTick\]/],
  ['Barragens: vazão e histórico', 'src/components/DamHero.tsx', /\[dam\.stationCode, refreshTick\]/],
  ['Eventos de cheia (parcial: a cada batida; completo: a cada 5)', 'src/lib/useFloodEvents.ts', /useRefreshTick\(partial \? 1 : 5\)[\s\S]*\[cityId, refreshTick\]/],
  ['Previsão do tempo (cidade, modelos, cabeceiras)', 'src/components/CityWeatherForecast.tsx', /\[selectedCity\?\.id, refreshTick\]/],
  ['Centro de Análises: clima', 'src/components/CentroAnalisesView.tsx', /\[currentStation\.db_id, refreshTick\]/],
  ['Histórico: tabela de leituras (período que inclui hoje)', 'src/components/HistoricoPage.tsx', /rangeInvalid, refreshDep\]/]
];
for (const [name, file, re] of screens) check(name, re.test(read(file)), file);
check('falha ao atualizar mantém o último dado válido na tela (sem limpar nem trocar por vazio)', /isMounted && data\.length > 0\) setRiverFlow\(data\)/.test(read('src/components/LiveCameraHero.tsx')) && /if \(!isNewKey\) return;/.test(read('src/components/HistoricoPage.tsx')) && /catch\(\(\) => \{\s*\/\/ falha de rede\/servidor: mantém/.test(read('src/lib/useFloodEvents.ts')));

console.log('\n=== Janelas de reaproveitamento menores que a batida (uma batida nunca cai dentro da janela)');
for (const [f, name] of [['src/data/riverFlowData.ts', 'RIVER_FLOW_MEMO_MS'], ['src/data/damsData.ts', 'DAM_FLOW_MEMO_MS'], ['src/data/headwaterRainData.ts', 'HEADWATER_RAIN_MEMO_MS'], ['src/lib/supabase.ts', 'WEATHER_BUNDLE_MEMO_MS']] as const) {
  const m = read(f).match(new RegExp(`${name} = ([0-9_ *]+);`));
  const v = m ? Function(`return ${m[1].replace(/_/g, '')}`)() : NaN;
  check(`${name} < ${REFRESH_MS / 1000} s`, v > 0 && v < REFRESH_MS, `${v} ms`);
}

console.log('\n=== Sem acesso direto ao banco nas telas e nos arquivos novos');
const touched = ['src/lib/refreshBus.ts', 'src/components/ReadingSourceNote.tsx', 'src/lib/readingSource.ts', 'src/lib/useFloodEvents.ts', 'src/components/HistoricoPage.tsx', 'src/components/DamHero.tsx', 'src/components/HeadwaterHero.tsx'];
check('nenhum deles usa supabase.from nem createClient', touched.every((f) => !/supabase\.from\(|createClient\(/.test(read(f))), touched.join(', '));

console.log('\n=== Origem da medição consistente em todos os painéis');
const withNote: Array<[string, string, RegExp]> = [
  ['Gráfico "Nível ao longo do dia"', 'src/components/LevelChart.tsx', /<ReadingSourceNote city=\{selectedCity\}/],
  ['Detalhes técnicos da estação (cartão do mapa)', 'src/components/StationInfoCard.tsx', /readingSourceNote\(city\)/],
  ['Dados técnicos da estação', 'src/components/TechnicalData.tsx', /<ReadingSourceNote city=\{selectedCity\}/],
  ['Painel flutuante da estação', 'src/components/StationHoverPanel.tsx', /<ReadingSourceNote city=\{city\}/],
  ['Modal do nível do rio', 'src/components/RiverLevelDetailModal.tsx', /<ReadingSourceNote city=\{selectedCity\}/],
  ['Modal da situação', 'src/components/SituationDetailModal.tsx', /<ReadingSourceNote city=\{activeCity\}/],
  ['Centro de Análises', 'src/components/CentroAnalisesView.tsx', /<ReadingSourceNote city=\{currentStation as any\}/]
];
for (const [name, file, re] of withNote) check(name, re.test(read(file)), file);
check('o horário de coleta da tela do Centro de Análises não se chama mais "Atualizado em" (é o horário da consulta do navegador)', !/Atualizado em: <strong/.test(read('src/components/CentroAnalisesView.tsx')));
check('Início, modal da situação e Centro usam o horário da CONSULTA (checkInfo/last_updated) e mostram a medição só quando desatualizado; o Histórico marca "(coleta)" nas linhas legadas', /checkInfo\(selectedCity\)/.test(read('src/components/LiveCameraHero.tsx')) && /checkState\.stale && checkState\.measureLine/.test(read('src/components/LiveCameraHero.tsx')) && /check_stale && activeCity\.measure_line/.test(read('src/components/SituationDetailModal.tsx')) && /\(coleta\)/.test(read('src/components/HistoricoPage.tsx')));
check('as linhas de origem da medição (fonte, régua compartilhada, fonte alternativa) NÃO são exibidas (SHOW_SOURCE_NOTES = false) e o Início não as renderiza', /SHOW_SOURCE_NOTES = false/.test(read('src/lib/readingSource.ts')) && !/reading-source/.test(read('src/components/LiveCameraHero.tsx')) && /if \(!SHOW_SOURCE_NOTES\) return null/.test(read('src/components/ReadingSourceNote.tsx')));

const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
