-- Migration 035: Alinha a coordenada de cada estação à do inventário da ANA
-- Target: Supabase / PostgreSQL
--
-- Por que existe:
--   * Barra do Fão estava no banco a ~4,4 km do Rio Forqueta (-29.2783/-52.0514): o ponto verde
--     aparecia deslocado do rio. Passo Carreiro (17,6 km), Passo Tainhas (14,2 km) e Linha Colombo
--     (9,6 km) também estavam longe da estação real. O código (river.collector.ts) já usava a
--     coordenada da ANA, mas só vale para estações criadas do zero; a linha existente não mudava.
--   * Regra: a coordenada de cada régua é a do inventário da ANA (HidroInventario, consultado em
--     09/11/2026), a mesma estação cujo nível o site mostra.
--
-- Não alterados de propósito: Lajeado, Estrela e Cruzeiro do Sul (compartilham a régua de Estrela,
-- ANA 86879300; cada cidade mantém o seu ponto).
--
-- Rodar manualmente no SQL Editor do Supabase. É idempotente.

WITH ana (slug, lat, lon) AS (
  VALUES
    ('santatereza',    -29.1781, -51.7322),
    ('linhajosejulio', -29.0978, -51.6997),
    ('passocarreiro',  -28.8489, -51.8325),
    ('linhacolombo',   -28.9122, -51.9531),
    ('passotainhas',   -28.8681, -50.4561),
    ('barradofao',     -29.2239, -52.1622),
    ('forqueta',       -29.4214, -51.9661),
    ('mucum',          -29.1672, -51.8686),
    ('encantado',      -29.2344, -51.8550),
    ('portomariante',  -29.6922, -51.9700),
    ('taquari',        -29.8069, -51.8758),
    ('cachoeiradosul', -30.0078, -53.0156),
    ('linhagonzaga',   -29.3075, -50.9958),
    ('novapalmira',    -29.3356, -51.1889),
    ('valereal',       -29.3997, -51.2536),
    ('saovendelino',   -29.3828, -51.3689),
    ('arroiocaraa',    -29.7908, -50.4217),
    ('altorolante',    -29.6450, -50.5106)
)
UPDATE public.cities c
SET latitude = ana.lat, longitude = ana.lon
FROM ana
WHERE c.slug = ana.slug
  AND (c.latitude IS DISTINCT FROM ana.lat OR c.longitude IS DISTINCT FROM ana.lon);
