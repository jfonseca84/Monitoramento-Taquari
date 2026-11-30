-- Links de visualização do painel de chamados (para Bombeiros, prefeitura etc.): quem tem o link só VÊ os chamados em aberto num mapa.
-- Não recebe aviso, não muda situação, não entra no painel administrativo. O link é uma senha longa: aqui fica só o resumo (hash) dela.
-- RLS ligada SEM políticas: só o servidor (service role) lê e grava.

CREATE TABLE IF NOT EXISTS public.help_viewer_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label TEXT NOT NULL,                           -- quem usa (ex.: Corpo de Bombeiros de Lajeado)
    token_hash TEXT NOT NULL UNIQUE,               -- SHA-256 do código do link (o código em si nunca é guardado)
    show_phone BOOLEAN NOT NULL DEFAULT FALSE,     -- mostrar o telefone da pessoa a quem usa este link
    show_message BOOLEAN NOT NULL DEFAULT TRUE,    -- mostrar o relato da pessoa
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,                        -- opcional: o link deixa de valer nesta data
    revoked_at TIMESTAMPTZ,                        -- preenchido quando o administrador desativa o link
    last_used_at TIMESTAMPTZ
);

ALTER TABLE public.help_viewer_links ENABLE ROW LEVEL SECURITY;
