// Textos de origem da medição exibidos no site (fonte real, fonte alternativa e régua compartilhada). npx tsx tests/mock/readingsource.test.ts
// @ts-ignore
import { readingSourceNote } from '../../src/lib/readingSource.ts';
// @ts-ignore
import { sourceLabelFromOrigin, STATION_RULES } from '../../river-updater/src/services/station-sources.ts';
// @ts-ignore
import { readingSourceInfo } from '../../river-updater/src/services/cache.service.ts';

const checks: boolean[] = [];
const check = (n: string, ok: boolean, d = '') => { checks.push(ok); console.log(`  ${ok ? '✔' : '✘'} ${n}${d ? `  — ${d}` : ''}`); };

console.log('\n=== Rótulo da fonte a partir da origem gravada');
check('telemetria.ana.gov.br → "ANA"', sourceLabelFromOrigin('telemetria.ana.gov.br') === 'ANA');
check('nivelguaiba.com.br → "Nível Guaíba (SGB)"', sourceLabelFromOrigin('nivelguaiba.com.br') === 'Nível Guaíba (SGB)');
check('niveldosrios.guerreirosdohumaita.com.br → "Nível dos Rios"', sourceLabelFromOrigin('niveldosrios.guerreirosdohumaita.com.br') === 'Nível dos Rios');
check('origem desconhecida ou vazia → sem rótulo (não inventa fonte)', sourceLabelFromOrigin('teste') === null && sourceLabelFromOrigin('') === null && sourceLabelFromOrigin(null) === null);

console.log('\n=== Informação enviada pelo servidor para cada cidade');
const laj = readingSourceInfo('lajeado', 'telemetria.ana.gov.br');
check('Lajeado lida da ANA: fonte ANA, sem aviso de alternativa, régua de Estrela 86879300', laj.reading_source === 'ANA' && laj.reading_fallback === false && laj.shared_gauge?.code === '86879300' && laj.shared_gauge?.name === 'Estrela', JSON.stringify(laj));
const lajG = readingSourceInfo('lajeado', 'nivelguaiba.com.br');
check('Lajeado lida do Guaíba (ANA falhou): fonte "Nível Guaíba (SGB)" e aviso de fonte alternativa', lajG.reading_source === 'Nível Guaíba (SGB)' && lajG.reading_fallback === true);
const estR = readingSourceInfo('estrela', 'niveldosrios.guerreirosdohumaita.com.br');
check('Estrela lida da Nível dos Rios: fonte alternativa e régua compartilhada', estR.reading_source === 'Nível dos Rios' && estR.reading_fallback === true && estR.shared_gauge?.members.includes('cruzeirodosul'));
const cruz = readingSourceInfo('cruzeirodosul', 'telemetria.ana.gov.br');
check('Cruzeiro do Sul: régua compartilhada com Lajeado e Estrela (as três continuam cidades distintas)', cruz.shared_gauge?.members.join(',') === 'lajeado,estrela,cruzeirodosul');
const pc = readingSourceInfo('passocarreiro', 'telemetria.ana.gov.br');
check('Passo Carreiro (só ANA): fonte ANA, nunca "alternativa", sem régua compartilhada', pc.reading_source === 'ANA' && pc.reading_fallback === false && pc.shared_gauge === undefined);
const pa = readingSourceInfo('portoalegre', 'niveldosrios.guerreirosdohumaita.com.br');
check('Porto Alegre (só Nível dos Rios): fonte própria, sem aviso de alternativa', pa.reading_source === 'Nível dos Rios' && pa.reading_fallback === false);
check('leitura antiga de origem desconhecida: nenhum campo de fonte (a tela não afirma uma fonte que não conhece)', readingSourceInfo('lajeado', 'teste').reading_source === undefined);
check('só Lajeado, Estrela e Cruzeiro do Sul têm régua compartilhada declarada', Object.entries(STATION_RULES).filter(([, r]: any) => r.sharedGauge).map(([k]) => k).sort().join(',') === 'cruzeirodosul,estrela,lajeado');

console.log('\n=== Textos mostrados no site');
const n1 = readingSourceNote({ slug: 'cruzeirodosul', ...cruz, ...readingSourceInfo('cruzeirodosul', 'telemetria.ana.gov.br') } as any);
check('"Fonte: ANA" e "Medição da régua de Estrela — ANA 86879300"', n1.sourceLine === 'Fonte: ANA' && n1.sharedGaugeLine === 'Medição da régua de Estrela — ANA 86879300' && n1.fallbackLine === null, JSON.stringify(n1));
const n2 = readingSourceNote({ slug: 'lajeado', ...readingSourceInfo('lajeado', 'nivelguaiba.com.br') } as any);
check('com contingência: aviso discreto e sem alarmismo', /Fonte alternativa em uso/.test(n2.fallbackLine || '') && !/erro|falha|alerta/i.test(n2.fallbackLine || ''), n2.fallbackLine || '');
const n3 = readingSourceNote({ slug: 'mucum' } as any);
check('sem dados de fonte: nenhuma linha (nada inventado)', n3.sourceLine === null && n3.fallbackLine === null && n3.sharedGaugeLine === null);
check('nenhum texto menciona o código interno da estação ANA nas cidades sem régua compartilhada', readingSourceNote({ slug: 'encantado', ...readingSourceInfo('encantado', 'telemetria.ana.gov.br') } as any).sharedGaugeLine === null);
const bad = checks.filter((c) => !c).length;
console.log(`\nResumo: ${checks.length - bad}/${checks.length} verificações passaram.`);
process.exit(bad ? 1 : 0);
