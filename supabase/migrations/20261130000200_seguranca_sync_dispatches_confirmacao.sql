-- Correções preventivas de segurança, parte A (aplicar ANTES da publicação do site):
--
-- 1) sync_logs: a política "Service role write sync_logs" liberava ESCRITA (FOR ALL) a qualquer usuário logado ("authenticated"), apesar do nome,
--    e o cadastro de contas do Supabase Auth é aberto. Com a remoção, a escrita fica só com o servidor (a chave de serviço ignora a RLS, então as
--    coletas continuam gravando). A "Admin write sync_logs" também sai: o site nunca grava em sync_logs (só lê). A LEITURA pública permanece
--    ("Public read sync_logs"), sem mudança. Nenhum registro é tocado.
-- 2) alert_dispatches: remove a leitura pública (a coluna "destino" guarda o contato do destinatário). Os administradores seguem com acesso total
--    pela política "Admin write alert_dispatches" (FOR ALL, is_admin()), que o painel administrativo usa.
-- 3) confirmar_alerta(uuid): a confirmação de recebimento de alerta feita por moradores na página pública dependia de uma política de UPDATE
--    aberta a qualquer visitante, em qualquer coluna. Passa a ser uma função restrita: só marca confirmed_at (se ainda vazio) do código informado
--    e devolve verdadeiro/falso. Não lê nem mostra nada. A parte B (outro arquivo) remove as políticas abertas DEPOIS do site novo no ar.

DROP POLICY IF EXISTS "Service role write sync_logs" ON public.sync_logs;
DROP POLICY IF EXISTS "Admin write sync_logs" ON public.sync_logs;

DROP POLICY IF EXISTS "Public read alert_dispatches" ON public.alert_dispatches;

CREATE OR REPLACE FUNCTION public.confirmar_alerta(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    n integer;
BEGIN
    UPDATE public.alert_notifications
       SET confirmed_at = now()
     WHERE id = p_id AND confirmed_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.confirmar_alerta(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirmar_alerta(uuid) TO anon, authenticated;
