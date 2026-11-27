-- Pedidos de ajuda enviados pelo botão "Pedir ajuda" do site. Dados sensíveis (nome, WhatsApp, localização):
-- RLS ligada SEM políticas, então só o servidor (service role) lê e grava; o navegador nunca acessa direto.
-- Retenção: pedidos resolvidos/descartados devem ser apagados depois de 90 dias (rotina do servidor).

CREATE TABLE IF NOT EXISTS public.help_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    protocol TEXT NOT NULL UNIQUE,                 -- código curto que a pessoa recebe (ex.: A4F7K2)
    name TEXT NOT NULL,
    whatsapp TEXT NOT NULL,                        -- só dígitos, com 55 na frente
    message TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    accuracy_m REAL,                               -- precisão do GPS em metros
    address_text TEXT,                             -- rua/bairro digitados, quando não há GPS
    city_slug TEXT,
    status TEXT NOT NULL DEFAULT 'novo' CHECK (status IN ('novo','em_contato','encaminhado','resolvido','descartado')),
    notes TEXT,                                    -- anotações da equipe
    consent_at TIMESTAMPTZ NOT NULL,               -- quando a pessoa concordou com o uso dos dados
    ip_hash TEXT,                                  -- resumo do IP (só para limitar abuso; o IP em si não é guardado)
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    contacted_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_help_requests_status ON public.help_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_help_requests_ip ON public.help_requests (ip_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_help_requests_whatsapp ON public.help_requests (whatsapp, created_at DESC);

ALTER TABLE public.help_requests ENABLE ROW LEVEL SECURITY;
