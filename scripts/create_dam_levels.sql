CREATE TABLE IF NOT EXISTS dam_levels (
  id BIGSERIAL PRIMARY KEY,
  station_code TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  nivel_montante NUMERIC,
  nivel_jusante NUMERIC,
  vazao_afluente NUMERIC,
  vazao_turbinada NUMERIC,
  vazao_vertida NUMERIC,
  vazao_remanescente NUMERIC,
  vazao_defluente NUMERIC,
  source_origin TEXT DEFAULT 'ceran.com.br',
  UNIQUE (station_code, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_dam_levels_station_time ON dam_levels (station_code, recorded_at DESC);
