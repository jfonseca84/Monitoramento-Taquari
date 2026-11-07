-- Estações de chuva nas NASCENTES do Taquari-Antas (07/11/2026): Vacaria, Ibiraiaras e Auler (chuva estimada por modelo: os pluviômetros do SGB
-- nesses municípios não entregam dados pela ANA em 07/11/2026) e Marau (pluviômetro da Defesa Civil RS). Cadastradas como "cidades" só de chuva, como as outras cabeceiras (ver 029).
-- A inserção de fato roda via seedHeadwaterCities (SEED_HEADWATER_CITIES=1); este script é idempotente.

INSERT INTO public.cities (name, slug, river, latitude, longitude, active) VALUES
  ('Vacaria', 'vacaria', 'Rio da Telha', -28.4897, -50.9361, true),
  ('Ibiraiaras', 'ibiraiaras', 'Rio Carreiro', -28.3811, -51.6331, true),
  ('Auler / Soledade', 'auler', 'Rio Forqueta', -28.8039, -52.3817, true),
  ('Marau', 'marau', 'Rio Guaporé', -28.4568, -52.1892, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  river = EXCLUDED.river,
  latitude = EXCLUDED.latitude,
  longitude = EXCLUDED.longitude,
  active = EXCLUDED.active;
