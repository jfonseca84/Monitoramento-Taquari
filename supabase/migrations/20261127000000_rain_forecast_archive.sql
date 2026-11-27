-- Arquivo das PREVISÕES HORÁRIAS de chuva por modelo: uma linha por cidade, modelo e rodada (a cada 6 h), com as 72 horas dentro da linha.
--
-- Por que existe: weather_model_forecasts (030) é sobrescrita a cada hora e apagada após 2 dias; rain_forecast_runs (033) guarda só os totais
-- de 24/48/72 h. Aqui fica o que cada modelo previa HORA A HORA naquela rodada, para sempre. Assim, daqui a um ano, dá para conferir qual modelo
-- acertou, em qual horário a chuva chegou e testar outras formas de medir o erro, sem depender de dado apagado.
--
-- Formato compacto: um vetor de 72 números por linha (em vez de 72 linhas). ~16 cidades x 3 modelos x 4 rodadas/dia = 192 linhas/dia ≈ 30 MB/ano.
-- Tabela nova e independente: não altera nenhuma tabela usada hoje pelo site.

CREATE TABLE IF NOT EXISTS public.rain_forecast_archive (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    city_id UUID NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
    model TEXT NOT NULL,                 -- 'ecmwf_ifs025' | 'icon_global' | 'gfs_global'
    run_bucket TIMESTAMPTZ NOT NULL,     -- início da janela de 6 h (UTC) em que a rodada foi coletada
    issued_at TIMESTAMPTZ NOT NULL,      -- hora exata da coleta
    first_hour TIMESTAMPTZ NOT NULL,     -- primeira hora prevista (mm[1] é a chuva dessa hora; as seguintes são de hora em hora)
    mm REAL[] NOT NULL,                  -- chuva prevista (mm) de cada hora; NULL = o modelo não cobre essa hora (nunca preenchido com zero)
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Uma linha por cidade, modelo e janela de 6 h (a primeira coleta da janela fica; as seguintes são ignoradas)
CREATE UNIQUE INDEX IF NOT EXISTS idx_rfa_city_model_bucket
    ON public.rain_forecast_archive (city_id, model, run_bucket);

CREATE INDEX IF NOT EXISTS idx_rfa_city_bucket
    ON public.rain_forecast_archive (city_id, run_bucket DESC);

ALTER TABLE public.rain_forecast_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read rain forecast archive" ON public.rain_forecast_archive;
CREATE POLICY "Public read rain forecast archive" ON public.rain_forecast_archive FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admin write rain forecast archive" ON public.rain_forecast_archive;
CREATE POLICY "Admin write rain forecast archive" ON public.rain_forecast_archive
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
