-- Correções preventivas de segurança, parte B (aplicar DEPOIS que o site novo, que usa confirmar_alerta(), estiver no ar):
--
-- alert_notifications: remove a leitura pública ("Public select") e o UPDATE aberto a qualquer visitante, em qualquer coluna
-- ("Public update ... confirmation"). Visitantes deixam de consultar ou modificar registros; a confirmação continua funcionando pela função
-- confirmar_alerta() (parte A). Os administradores seguem com acesso total pela política "Admin write/read alert_notifications" (is_admin()).

DROP POLICY IF EXISTS "Public select alert_notifications" ON public.alert_notifications;
DROP POLICY IF EXISTS "Public update alert_notifications confirmation" ON public.alert_notifications;
