-- Migration 20261121015202 (antes 033; renomeada para casar com a versão registrada no banco): histórico das PREVISÕES de chuva por modelo, uma linha por cidade, modelo e rodada (a cada 3 h).
--
-- Por que existe: weather_model_forecasts (030) é sobrescrita a cada hora e apagada após 2 dias, e
-- weather_forecasts (021) também é sobrescrita. Quando a hora prevista chega, só sobra a previsão feita
-- "em cima da hora". weather_model_snapshots (031) guarda só o total DIÁRIO com 1 a 3 dias de antecedência.
-- Esta tabela guarda o que cada modelo previa, naquela rodada, para as próximas 24, 48 e 72 horas, e o pico
-- horário. Com a chuva medida (weather_readings) e o nível do rio (river_levels), dá para o Centro de Análises
-- comparar "o que se previa" com "o que choveu" e com "o que o rio fez" em cada evento.
--
-- Tabela nova e independente: não altera nenhuma tabela usada hoje pelo site.
-- Volume: ~36 cidades x 3 modelos x 8 rodadas/dia ≈ 860 linhas/dia (≈ 315 mil/ano, poucas dezenas de MB).

CREATE TABLE IF NOT EXISTS public.rain_forecast_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    city_id UUID NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
    model TEXT NOT NULL,                 -- 'ecmwf_ifs025' | 'icon_global' | 'gfs_global'
    run_bucket TIMESTAMPTZ NOT NULL,     -- início da janela de 3 h em que a rodada foi coletada (UTC)
    issued_at TIMESTAMPTZ NOT NULL,      -- hora exata da última coleta dentro da janela
    next_24h_mm NUMERIC(7,2),            -- chuva prevista nas próximas 24 h
    next_48h_mm NUMERIC(7,2),
    next_72h_mm NUMERIC(7,2),
    peak_1h_mm NUMERIC(6,2),             -- maior chuva horária prevista nas próximas 72 h
    peak_1h_at TIMESTAMPTZ,              -- hora desse pico
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Uma linha por cidade, modelo e janela de 3 h (coletas seguintes da mesma janela sobrescrevem)
CREATE UNIQUE INDEX IF NOT EXISTS idx_rfr_city_model_bucket
    ON public.rain_forecast_runs (city_id, model, run_bucket);

CREATE INDEX IF NOT EXISTS idx_rfr_city_bucket
    ON public.rain_forecast_runs (city_id, run_bucket DESC);

ALTER TABLE public.rain_forecast_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read rain forecast runs" ON public.rain_forecast_runs;
CREATE POLICY "Public read rain forecast runs" ON public.rain_forecast_runs FOR SELECT USING (true);

-- Mesmo padrão das migrações 017/021/030 (service_role, usado pelo worker, passa em is_admin()).
DROP POLICY IF EXISTS "Admin write rain forecast runs" ON public.rain_forecast_runs;
CREATE POLICY "Admin write rain forecast runs" ON public.rain_forecast_runs
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
