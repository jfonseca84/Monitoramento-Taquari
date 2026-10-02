-- Migration 030: previsão de chuva POR MODELO (ECMWF, ICON, GFS), por cidade.
-- Objetivo: mostrar no site onde os modelos concordam ou divergem, por cidade.
-- Tabela NOVA e independente: não altera weather_readings nem weather_forecasts (usadas hoje pelo site).

CREATE TABLE IF NOT EXISTS public.weather_model_forecasts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    city_id UUID NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
    model TEXT NOT NULL,                  -- 'ecmwf_ifs025' | 'icon_global' | 'gfs_global'
    forecast_for TIMESTAMPTZ NOT NULL,    -- hora prevista
    issued_at TIMESTAMPTZ NOT NULL,       -- quando esta previsão foi coletada pela última vez
    precipitation_mm NUMERIC(6,2),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Uma linha por cidade, modelo e hora prevista (a coleta seguinte sobrescreve): ~10 mil linhas no total.
-- Mesmo padrão de weather_forecasts. Histórico de acertos por modelo fica para uma etapa futura.
CREATE UNIQUE INDEX IF NOT EXISTS idx_wmf_city_model_target
    ON public.weather_model_forecasts (city_id, model, forecast_for);

-- Consulta do site: previsões mais recentes de uma cidade
CREATE INDEX IF NOT EXISTS idx_wmf_city_issued
    ON public.weather_model_forecasts (city_id, issued_at DESC);

ALTER TABLE public.weather_model_forecasts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read weather model forecasts" ON public.weather_model_forecasts;
CREATE POLICY "Public read weather model forecasts" ON public.weather_model_forecasts FOR SELECT USING (true);

-- Mesmo padrão das migrações 017/021 (service_role, usado pelo worker, passa em is_admin()).
DROP POLICY IF EXISTS "Admin write weather model forecasts" ON public.weather_model_forecasts;
CREATE POLICY "Admin write weather model forecasts" ON public.weather_model_forecasts
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Limpeza: o worker apaga horas previstas que já passaram há mais de 2 dias (weather-models.collector.ts)
