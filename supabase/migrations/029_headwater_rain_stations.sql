-- 7 novas estações de chuva nas cabeceiras do Taquari-Antas (Rede Hidrometeorológica da Defesa
-- Civil RS), cadastradas como "cidades" só de chuva (sem monitoramento de nível de rio). Somadas
-- às 5 cabeceiras já existentes (SGB/SACE), passam a cobrir 12 pontos na aba "Cabeceiras".
--
-- Esta migration documenta o cadastro; a inserção de fato roda via upsert no boot do worker
-- (river-updater/src/index.ts, seedHeadwaterCities, gated por SEED_HEADWATER_CITIES=1), então
-- rodar este script manualmente é opcional/idempotente (upsert por slug).

INSERT INTO public.cities (
  name, slug, river, municipality, latitude, longitude,
  basin, basin_section, classification, station_type, source_origin, influence_notes, active
) VALUES
  ('Bom Jesus / Jaquirana', 'bomjesus', 'Cabeceiras do Taquari-Antas', 'Bom Jesus', -28.7988, -50.4298,
   'taquari', 'cabeceira', 'cabeceira', 'Pluviométrica Defesa Civil RS', 'Defesa Civil RS',
   'Estação de chuva nas cabeceiras do Taquari-Antas (sem monitoramento de nível de rio).', true),
  ('São Francisco de Paula / Cambará do Sul', 'saofranciscopaula', 'Cabeceiras do Taquari-Antas', 'São Francisco de Paula', -29.2649, -50.3149,
   'taquari', 'cabeceira', 'cabeceira', 'Pluviométrica Defesa Civil RS', 'Defesa Civil RS',
   'Estação de chuva nas cabeceiras do Taquari-Antas (sem monitoramento de nível de rio).', true),
  ('Muitos Capões / Lagoa Vermelha', 'muitoscapoes', 'Cabeceiras do Taquari-Antas', 'Muitos Capões', -28.3233, -51.3368,
   'taquari', 'cabeceira', 'cabeceira', 'Pluviométrica Defesa Civil RS', 'Defesa Civil RS',
   'Estação de chuva nas cabeceiras do Taquari-Antas (sem monitoramento de nível de rio).', true),
  ('Protásio Alves / Ipê', 'protasioalves', 'Rio das Antas', 'Protásio Alves', -28.7385, -51.4259,
   'taquari', 'cabeceira', 'cabeceira', 'Pluviométrica Defesa Civil RS', 'Defesa Civil RS',
   'Estação de chuva nas cabeceiras do Taquari-Antas (sem monitoramento de nível de rio).', true),
  ('Antônio Prado / Flores da Cunha', 'antonioprado', 'Rio das Antas', 'Antônio Prado', -28.9399, -51.1885,
   'taquari', 'cabeceira', 'cabeceira', 'Pluviométrica Defesa Civil RS', 'Defesa Civil RS',
   'Estação de chuva nas cabeceiras do Taquari-Antas (sem monitoramento de nível de rio).', true),
  ('Guaporé / Anta Gorda', 'guapore', 'Rio Guaporé', 'Guaporé', -28.9110, -51.9525,
   'taquari', 'cabeceira', 'cabeceira', 'Pluviométrica Defesa Civil RS', 'Defesa Civil RS',
   'Estação de chuva nas cabeceiras do Taquari-Antas (sem monitoramento de nível de rio).', true),
  ('Cotiporã / Dois Lajeados', 'cotipora', 'Rio Carreiro', 'Cotiporã', -28.9957, -51.7547,
   'taquari', 'cabeceira', 'cabeceira', 'Pluviométrica Defesa Civil RS', 'Defesa Civil RS',
   'Estação de chuva nas cabeceiras do Taquari-Antas (sem monitoramento de nível de rio).', true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  river = EXCLUDED.river,
  municipality = EXCLUDED.municipality,
  latitude = EXCLUDED.latitude,
  longitude = EXCLUDED.longitude,
  basin = EXCLUDED.basin,
  basin_section = EXCLUDED.basin_section,
  classification = EXCLUDED.classification,
  station_type = EXCLUDED.station_type,
  source_origin = EXCLUDED.source_origin,
  influence_notes = EXCLUDED.influence_notes,
  active = EXCLUDED.active;
