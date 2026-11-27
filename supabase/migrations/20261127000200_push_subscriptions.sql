-- Avisos no celular (Web Push), sem cadastro: a pessoa escolhe a cidade e os tipos de aviso; nada de nome, e-mail ou WhatsApp.
-- Tabelas novas e independentes. RLS ligada SEM políticas: só o servidor (service role) lê e grava; o navegador nunca acessa direto.

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    endpoint TEXT NOT NULL UNIQUE,                -- endereço do navegador/aparelho que recebe o aviso
    p256dh TEXT NOT NULL,                         -- chaves públicas da inscrição (necessárias para criptografar o aviso)
    auth TEXT NOT NULL,
    city_slug TEXT NOT NULL,                      -- cidade em que a pessoa quer acompanhar o rio
    topics TEXT[] NOT NULL DEFAULT ARRAY['rio','chuva'],  -- 'rio' = cotas do rio; 'chuva' = chuva forte nas cabeceiras
    user_agent TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    fail_count INTEGER NOT NULL DEFAULT 0,        -- falhas seguidas de entrega (inscrição removida quando o aparelho some)
    last_sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_city ON public.push_subscriptions (city_slug) WHERE active;

-- Último estado visto (para só avisar quando MUDA): chave -> valor
CREATE TABLE IF NOT EXISTS public.push_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_state ENABLE ROW LEVEL SECURITY;
