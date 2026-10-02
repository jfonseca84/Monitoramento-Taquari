-- Pontos de chuva nas cabeceiras dos rios dos Sinos e Caí (Bacia do Guaíba), cadastrados como
-- "cidades" só de chuva (sem nível de rio). Sem pluviômetro: a chuva vem do modelo Open-Meteo
-- pela coordenada. Coordenadas aproximadas (centro dos municípios de cabeceira).
-- A inserção de fato roda via seedHeadwaterCities (SEED_HEADWATER_CITIES=1); este script é idempotente.

INSERT INTO public.cities (name, slug, river, latitude, longitude, active) VALUES
  ('Caraá / Serra do Sinos', 'caraa', 'Rio dos Sinos', -29.787, -50.431, true),
  ('Rolante', 'rolante', 'Rio Rolante (Bacia do Sinos)', -29.646, -50.58, true),
  ('Canela / Alto Caí', 'canela', 'Rio Caí', -29.365, -50.811, true),
  ('Caxias do Sul / Alto Caí', 'caxiasdosul', 'Rio Caí', -29.1681, -51.1794, true)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  river = EXCLUDED.river,
  latitude = EXCLUDED.latitude,
  longitude = EXCLUDED.longitude,
  active = EXCLUDED.active;
