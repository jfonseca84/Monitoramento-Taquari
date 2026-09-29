CREATE TABLE IF NOT EXISTS river_flow_readings (
  id BIGSERIAL PRIMARY KEY,
  city_id UUID NOT NULL REFERENCES cities(id),
  recorded_at TIMESTAMPTZ NOT NULL,
  vazao_m3s NUMERIC,
  nivel_m NUMERIC,
  chuva_mm NUMERIC,
  source_origin TEXT DEFAULT 'telemetria.ana.gov.br',
  UNIQUE (city_id, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_river_flow_readings_city_time ON river_flow_readings (city_id, recorded_at DESC);
