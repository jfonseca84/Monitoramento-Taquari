-- Senha dos links de visualização do painel de chamados: o link sozinho não abre os dados; é preciso digitar também a senha.
-- Só ficam aqui o "sal" e o resumo (scrypt) da senha; a senha em si nunca é guardada.
-- Links antigos (sem senha) continuam valendo até serem desativados.

ALTER TABLE public.help_viewer_links
    ADD COLUMN IF NOT EXISTS password_salt TEXT,
    ADD COLUMN IF NOT EXISTS password_hash TEXT;

-- Encerrar chamado: o pedido sai da lista e do mapa e vai para o histórico (continua em Atendidos ou Encaminhados). NULL = ainda em andamento.
ALTER TABLE public.help_requests
    ADD COLUMN IF NOT EXISTS encerrado_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_help_requests_encerrado ON public.help_requests (encerrado_at);
