-- Limpeza das leituras de Encantado gravadas com a régua errada (01/11/2026)
-- Causa: a niveldosrios repassa a estação ANA 86720000 (Encantado) em CENTÍMETROS rotulados como metros.
-- 17 cm / 22 cm / 40 cm foram gravados como 17 m / 22 m / 40 m (valores ≤ 40 passavam no validador);
-- agora chega 60 (= 0,60 m), que é barrado, e o site fica preso no último valor aceito (17,00).
-- Valor real em 01/11: Encantado ~0,60 m (ANA e nivelguaiba). Recorde histórico: 25,83 m.
-- O coletor passou a usar só a nivelguaiba para Encantado; aplicar o deploy antes/junto deste SQL.

-- 1) DIAGNÓSTICO: leituras de Encantado dos últimos 3 dias, por fonte
SELECT rl.source_origin, COUNT(*) AS leituras, MIN(rl.level) AS min_nivel, MAX(rl.level) AS max_nivel,
       MIN(rl.recorded_at) AS primeira, MAX(rl.recorded_at) AS ultima
FROM public.river_levels rl
JOIN public.cities c ON c.id = rl.city_id
WHERE c.slug = 'encantado' AND rl.recorded_at > NOW() - INTERVAL '3 days'
GROUP BY rl.source_origin;

-- 2) LIMPEZA: apaga as leituras de Encantado vindas da niveldosrios (régua em cm)
DELETE FROM public.river_levels rl
USING public.cities c
WHERE c.id = rl.city_id
  AND c.slug = 'encantado'
  AND rl.source_origin ILIKE '%guerreiros%';

-- 3) Tira o estado preso (17,00 / inundação) de Encantado; o próximo ciclo do coletor regrava com a nivelguaiba
UPDATE public.cities
SET current_level = 0.60, trend = 'descendo', rate_of_change = -0.01, status_level = 'normal'
WHERE slug = 'encantado';

-- 4) CONFERÊNCIA: o que sobrou de Encantado
SELECT rl.source_origin, rl.level, rl.recorded_at
FROM public.river_levels rl
JOIN public.cities c ON c.id = rl.city_id
WHERE c.slug = 'encantado'
ORDER BY rl.recorded_at DESC
LIMIT 10;
