-- 7 novas estações de chuva nas cabeceiras do Taquari-Antas (Rede Hidrometeorológica da Defesa
-- Civil RS), cadastradas como "cidades" só de chuva (sem monitoramento de nível de rio). Somadas
-- às 5 cabeceiras já existentes (SGB/SACE), passam a cobrir 12 pontos na aba "Cabeceiras".
--
-- Só grava as colunas que realmente existem em public.cities (ver 003_complete_production_schema.sql):
-- não há basin/basin_section/classification/station_type/source_origin/municipality na tabela —
-- esses campos são só do frontend (mesclados com src/data/initialData.ts por slug).
--
-- Esta migration documenta o cadastro; a inserção de fato roda via upsert no boot do worker
-- (river-updater/src/index.ts, seedHeadwaterCities, gated por SEED_HEADWATER_CITIES=1), então
-- rodar este script manualmente é opcional/idempotente (upsert por slug).

INSERT INTO public.cities (name, slug, river, latitude, longitude, active) VALUES
  ('Bom Jesus / Jaquirana', 'bomjesus', 'Cabeceiras do Taquari-Antas', -28.7988, -50.4298, true),
  ('São Francisco de Paula / Cambará do Sul', 'saofranciscopaula', 'Cabeceiras do Taquari-Antas', -29.2649, -50.3149, true),
  ('Muitos Capões / Lagoa Vermelha', 'muitoscapoes', 'Cabeceiras do Taquari-Antas', -28.3233, -51.3368, true),
  ('Protásio Alves / Ipê', 'protasioalves', 'Rio das Antas', -28.7385, -51.4259, true),
  ('Antônio Prado / Flores da Cunha', 'antonioprado', 'Rio das Antas', -28.9399, -51.1885, true),
  ('Guaporé / Anta Gorda', 'guapore', 'Rio Guaporé', -28.9110, -51.9525, true),
  ('Cotiporã / Dois Lajeados', 'cotipora', 'Rio Carreiro', -28.9957, -51.7547, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  river = EXCLUDED.river,
  latitude = EXCLUDED.latitude,
  longitude = EXCLUDED.longitude,
  active = EXCLUDED.active;
