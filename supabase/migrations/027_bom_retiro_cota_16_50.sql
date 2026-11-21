-- Migration 027: Bom Retiro do Sul volta para as cotas oficiais do SGB (inundação 16,50 m)
-- Target: Supabase / PostgreSQL. Idempotente.
--
-- A migration 026 trocou Bom Retiro do Sul para 13 / 15 / 17 / 19 achando que o site lia outra estação. Os dados mostram que não:
-- a régua tem mediana de ~5 m e chegou a 18,39 m na cheia de setembro/2026, escala em que a cota de inundação é 16,50 m
-- (SGB, estação 86881000; confirmado pelo responsável do site). Com 19 m a cheia de setembro/2026 nunca teria passado da inundação.
-- Alerta 12,00 m e inundação 16,50 m: boletim do SGB de 01/10/2026 (14,10 m = alerta + 2,10 m = inundação - 2,40 m). O SGB não define cota de atenção
-- separada para a estação, então atenção = alerta (12,00 m): o status passa de normal direto para alerta. Cota normal 8,00 m é só referência de exibição.
-- Cachoeira do Sul (21,50 m) da 026 NÃO é alterada.

UPDATE public.cities
SET normal_level = 8.00, attention_level = 12.00, alert_level = 12.00, flood_level = 16.50
WHERE slug = 'bomretirodosul';

UPDATE public.stations s
SET normal_level = 8.00, attention_level = 12.00, alert_level = 12.00, flood_level = 16.50
FROM public.cities c
WHERE s.city_id = c.id AND c.slug = 'bomretirodosul';
