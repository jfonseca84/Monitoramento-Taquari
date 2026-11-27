-- Registro das PROJEÇÕES DE NÍVEL feitas pelo site e, depois que a hora chega, o nível que realmente aconteceu.
-- Com isso o Centro de Análises mostra "quanto acertamos" por horizonte, com dados reais e sem depender de um teste antigo.
--
-- Uma linha por cidade, método, hora em que a projeção foi feita e horizonte (1, 2, 3, 6, 9, 12 h).
-- observed/error ficam vazios até a hora prevista passar; um trabalho do worker preenche depois (nunca antes, nunca com estimativa).
-- Tabela nova e independente: não altera nenhuma tabela usada hoje pelo site. Volume: 6 linhas por hora ≈ 53 mil/ano (poucos MB).

CREATE TABLE IF NOT EXISTS public.level_projection_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    city_id UUID NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
    method TEXT NOT NULL,                 -- 'analogos' (situações parecidas)
    made_at TIMESTAMPTZ NOT NULL,         -- hora cheia do retrato usado na projeção
    horizon_h INTEGER NOT NULL,
    target_at TIMESTAMPTZ NOT NULL,       -- made_at + horizonte
    base_level NUMERIC(6,2) NOT NULL,     -- nível no retrato
    predicted NUMERIC(6,2) NOT NULL,      -- nível projetado para target_at
    band NUMERIC(5,2),                    -- erro típico (90%) anunciado para esse horizonte
    observed NUMERIC(6,2),                -- nível medido em target_at (média da hora)
    error NUMERIC(6,2),                   -- observed - predicted
    scored_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lpl_unique ON public.level_projection_log (city_id, method, made_at, horizon_h);
CREATE INDEX IF NOT EXISTS idx_lpl_pending ON public.level_projection_log (target_at) WHERE observed IS NULL;
CREATE INDEX IF NOT EXISTS idx_lpl_city_made ON public.level_projection_log (city_id, made_at DESC);

ALTER TABLE public.level_projection_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read level projection log" ON public.level_projection_log;
CREATE POLICY "Public read level projection log" ON public.level_projection_log FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admin write level projection log" ON public.level_projection_log;
CREATE POLICY "Admin write level projection log" ON public.level_projection_log
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
