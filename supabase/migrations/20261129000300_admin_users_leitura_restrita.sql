-- Segurança: a tabela admin_users tinha a política "Public read admin_users" (USING true), que deixava QUALQUER pessoa com a chave pública
-- do site ler nome, e-mail e nível de acesso dos administradores. Substituída por: cada usuário logado lê somente a PRÓPRIA linha
-- (por user_id ou pelo e-mail pré-autorizado, que é o que o site usa para saber se quem entrou é administrador).
--
-- O que NÃO muda (verificado antes):
--  - O painel administrativo continua listando todos os administradores: a política "Admin write admin_users" (FOR ALL, is_admin()) já cobre SELECT.
--  - is_admin() é SECURITY DEFINER e não depende desta política.
--  - O servidor usa a chave de serviço (ignora RLS).
--  - verifyAdminUserProfile (src/lib/supabase.ts) consulta por user_id e por e-mail do próprio usuário: continua funcionando.

DROP POLICY IF EXISTS "Public read admin_users" ON public.admin_users;
DROP POLICY IF EXISTS "Read own admin_users row" ON public.admin_users;

CREATE POLICY "Read own admin_users row" ON public.admin_users
    FOR SELECT TO authenticated
    USING (
        (user_id IS NOT NULL AND user_id = auth.uid())
        OR (email IS NOT NULL AND LOWER(email) = LOWER(COALESCE(auth.jwt() ->> 'email', '')))
    );
