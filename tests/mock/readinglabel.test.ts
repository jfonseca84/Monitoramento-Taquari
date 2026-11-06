// O horário mostrado ao visitante é o da MEDIÇÃO, e leitura velha é identificada como desatualizada. npx tsx tests/mock/readinglabel.test.ts
import { getReadingLabel, READING_STALE_MINUTES } from '../../src/lib/dateUtils.ts';

let bad = 0;
const eq = (n: string, got: string, want: RegExp) => { const ok = want.test(got); if (!ok) bad++; console.log(`  ${ok ? '✔' : '✘'} ${n}  — "${got}"`); };
const now = Date.parse('2026-11-05T22:00:00Z'); // 19:00 em Brasília
const ago = (min: number) => new Date(now - min * 60000).toISOString();

eq('leitura de 5 min: "Atualizado às HH:MM" com a hora da MEDIÇÃO (18:55)', getReadingLabel(ago(5), now), /^Atualizado às 18:55$/);
eq(`leitura de ${READING_STALE_MINUTES} min ainda é atual`, getReadingLabel(ago(READING_STALE_MINUTES), now), /^Atualizado às 18:00$/);
eq('leitura de 61 min: desatualizada, com minutos', getReadingLabel(ago(61), now), /^Desatualizado: última leitura 17:59 \(há 61 min\)$/);
eq('leitura de 10 h (mesmo dia): desatualizada com a hora da medição', getReadingLabel(ago(600), now), /^Desatualizado: última leitura 09:00 \(há 10 h\)$/);
eq('leitura de ontem: mostra dia e mês', getReadingLabel(ago(60 * 20), now), /^Desatualizado: última leitura 04\/11 23:00 \(há 20 h\)$/);
eq('leitura de 3 dias', getReadingLabel(ago(60 * 24 * 3), now), /^Desatualizado: última leitura 02\/11 19:00 \(há 3 dias\)$/);
eq('sem horário: não inventa "agora"', getReadingLabel(null, now), /^Aguardando leitura$/);
eq('texto antigo do banco volta como veio', getReadingLabel('Atualizado às 15:30', now), /^Atualizado às 15:30$/);
eq('a hora mostrada NÃO muda com o relógio do servidor: só a idade muda', getReadingLabel(ago(600), now + 3600000), /última leitura 09:00 \(há 11 h\)/);
console.log(bad ? `\nResumo: ${bad} FALHA(S)` : '\nResumo: OK');
process.exit(bad ? 1 : 0);
