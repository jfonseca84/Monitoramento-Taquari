-- SOS municipal, Fase 1: cada município participante é um "inquilino" (tenant) da plataforma, com a própria central, usuários e chamados
-- isolados. Mesmo site, mesmo banco, mesmo mapa. Todo acesso passa pelo servidor, que valida o login (Supabase Auth) e o município do usuário;
-- RLS ligada SEM políticas, então o navegador nunca lê estas tabelas diretamente. Não toca em help_requests nem no monitoramento.
-- A lista de municípios é configurável (cadastrada pelo administrador Nível Taquari): não há número fixo de municípios.
--
-- Substitui as tabelas "instituicoes" e "instituicao_membros" criadas horas antes, ainda VAZIAS (0 linhas), da primeira versão do plano
-- (instituições centralizadas). A guarda abaixo impede qualquer perda: só apaga se estiverem vazias.

DO $$
BEGIN
    IF to_regclass('public.instituicao_membros') IS NOT NULL AND (SELECT count(*) FROM public.instituicao_membros) > 0 THEN
        RAISE EXCEPTION 'instituicao_membros tem dados: não apagar';
    END IF;
    IF to_regclass('public.instituicoes') IS NOT NULL AND (SELECT count(*) FROM public.instituicoes) > 0 THEN
        RAISE EXCEPTION 'instituicoes tem dados: não apagar';
    END IF;
END $$;
DROP TABLE IF EXISTS public.instituicao_membros;
DROP TABLE IF EXISTS public.instituicoes;

CREATE TABLE IF NOT EXISTS public.sos_municipios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,                              -- nome de exibição
    nome_geo TEXT NOT NULL,                          -- nome exatamente como está nos polígonos municipais (public/geo): é por ele que o chamado é ligado ao município
    uf TEXT NOT NULL DEFAULT 'RS',
    ativo BOOLEAN NOT NULL DEFAULT TRUE,             -- módulo SOS municipal ligado/desligado (FALSE = todos os usuários do município perdem o acesso na hora)
    motivo_suspensao TEXT,
    suspenso_em TIMESTAMPTZ,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    criado_por UUID,                                 -- administrador Nível Taquari que cadastrou
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sos_municipios_geo ON public.sos_municipios (LOWER(nome_geo), uf);

CREATE TABLE IF NOT EXISTS public.sos_membros (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    municipio_id UUID NOT NULL REFERENCES public.sos_municipios (id) ON DELETE RESTRICT,
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users (id) ON DELETE RESTRICT,   -- login individual; cada pessoa pertence a UM município
    nome TEXT NOT NULL,
    email TEXT NOT NULL,
    telefone TEXT,
    papel TEXT NOT NULL CHECK (papel IN ('admin_municipal', 'coordenador', 'operador', 'integrante')),
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    deve_trocar_senha BOOLEAN NOT NULL DEFAULT TRUE, -- senha temporária: precisa trocar no primeiro acesso
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    criado_por UUID,                                 -- administrador Nível Taquari ou administrador municipal
    desativado_em TIMESTAMPTZ,
    ultimo_acesso TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sos_membros_email ON public.sos_membros (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_sos_membros_municipio ON public.sos_membros (municipio_id, ativo);

ALTER TABLE public.sos_municipios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sos_membros ENABLE ROW LEVEL SECURITY;
