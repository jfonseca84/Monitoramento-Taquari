-- Migration 031: previsão DIÁRIA por modelo, guardada com antecedência (1, 2 e 3 dias), para medir
-- depois qual modelo (europeu, alemão, americano) mais se aproxima da chuva REALMENTE medida.
-- A tabela weather_model_forecasts (030) é sobrescrita a cada hora e não serve para isso: quando a hora
-- chega, ela já contém a previsão "em cima da hora". Aqui guardamos o que foi previsto antes.
-- Tabela nova e independente: não altera nenhuma tabela usada hoje pelo site.

CREATE TABLE IF NOT EXISTS public.weather_model_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    city_id UUID NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
    model TEXT NOT NULL,                 -- 'ecmwf_ifs025' | 'icon_global' | 'gfs_global'
    target_date DATE NOT NULL,           -- dia previsto (fuso de Brasília)
    lead_days SMALLINT NOT NULL,         -- com quantos dias de antecedência (1 = feita na véspera)
    forecast_mm NUMERIC(7,2) NOT NULL,   -- chuva total prevista para o dia
    issued_at TIMESTAMPTZ NOT NULL,      -- última coleta feita no dia da emissão
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Uma linha por cidade, modelo, dia previsto e antecedência (a coleta seguinte do mesmo dia sobrescreve)
CREATE UNIQUE INDEX IF NOT EXISTS idx_wms_city_model_date_lead
    ON public.weather_model_snapshots (city_id, model, target_date, lead_days);

CREATE INDEX IF NOT EXISTS idx_wms_date ON public.weather_model_snapshots (target_date);

ALTER TABLE public.weather_model_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read weather model snapshots" ON public.weather_model_snapshots;
CREATE POLICY "Public read weather model snapshots" ON public.weather_model_snapshots FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin write weather model snapshots" ON public.weather_model_snapshots;
CREATE POLICY "Admin write weather model snapshots" ON public.weather_model_snapshots
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
