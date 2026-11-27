-- Aparelhos que abrem o site pelo ícone do aplicativo instalado (e os que o navegador avisou que instalaram).
-- Só um código aleatório guardado no próprio aparelho: sem nome, telefone, localização ou IP. Serve para contar instalações e uso.
-- RLS ligada SEM políticas: só o servidor (service role) lê e grava.

CREATE TABLE IF NOT EXISTS public.app_devices (
    device_id UUID PRIMARY KEY,
    platform TEXT NOT NULL DEFAULT 'outro' CHECK (platform IN ('android','ios','desktop','outro')),
    installed_at TIMESTAMPTZ,            -- quando o navegador avisou que instalou (Android/Chrome)
    first_app_open TIMESTAMPTZ,          -- primeira vez aberto pelo ícone do aplicativo
    last_app_open TIMESTAMPTZ,
    opens INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_app_devices_last_open ON public.app_devices (last_app_open DESC);

ALTER TABLE public.app_devices ENABLE ROW LEVEL SECURITY;
