-- Teste das políticas de segurança de sync_logs, alert_dispatches e alert_notifications (e da função confirmar_alerta).
-- COMO USAR: execute inteiro no editor SQL do Supabase. Ele cria dados de teste, simula visitante (anon), usuário logado comum, administrador e o
-- servidor (service_role), mede o ANTES e o DEPOIS das migrações e termina com um ERRO PROPOSITAL ("RESULTADO: ..."), que desfaz TUDO:
-- nenhum dado fica gravado. Leia o texto do erro: ele é o relatório.
--
-- Resultado esperado DEPOIS das migrações A e B (os trechos "ANTES" refletem o estado antigo e mudam quando as migrações já estão aplicadas):
--   anon lê dispatches=0 | anon lê notifications=0 | anon altera notifications=0 | anon ainda lê sync_logs=SIM | anon grava sync_logs=nao
--   confirmar_alerta: 1ª vez=true, 2ª=false, inexistente=false, nulo=false | logado comum: lê 0 e 0, grava/altera/apaga sync_logs: nao/0/0
--   administrador lê 1 e 1 e altera dispatches=1 | servidor grava sync_logs=SIM e lê dispatches=1 | mensagem da notificação intacta=true

DO $$
DECLARE
  r text := '';
  n int;
  adm_uid text; adm_email text;
  s_id uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
  h_id uuid := 'aaaaaaaa-0000-4000-8000-000000000002';
  n_id uuid := 'aaaaaaaa-0000-4000-8000-000000000003';
  d_id uuid := 'aaaaaaaa-0000-4000-8000-000000000004';
  l_id uuid := 'aaaaaaaa-0000-4000-8000-000000000005';
  ok boolean; msg text;
BEGIN
  SELECT user_id::text, email INTO adm_uid, adm_email FROM public.admin_users LIMIT 1;
  INSERT INTO public.alert_subscribers (id, name, city_slug, neighborhood) VALUES (s_id, 'Fixture', 'lajeado', 'Centro');
  INSERT INTO public.alert_history (id, cidade, nivel_rio, cota_disparada, mensagem, tipo_alerta) VALUES (h_id, 'Lajeado', 10, 9, 'fixture', 'atencao');
  INSERT INTO public.alert_dispatches (id, alert_history_id, subscriber_id, canal, destino, mensagem) VALUES (d_id, h_id, s_id::text, 'whatsapp', 'CONTATO-FIXTURE', 'fixture');
  INSERT INTO public.alert_notifications (id, subscriber_id, city_slug, alert_type, river_level, message) VALUES (n_id, s_id, 'lajeado', 'atencao', 10, 'mensagem original');
  INSERT INTO public.sync_logs (id, status, message) VALUES (l_id, 'sucesso', 'fixture');

  PERFORM set_config('request.jwt.claims', json_build_object('role','anon')::text, true);
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM public.alert_dispatches;                         r := r || 'anon le dispatches=' || n || '; ';
  SELECT count(*) INTO n FROM public.alert_notifications;                      r := r || 'anon le notifications=' || n || '; ';
  UPDATE public.alert_notifications SET message = 'ADULTERADO' WHERE id = n_id; GET DIAGNOSTICS n = ROW_COUNT; r := r || 'anon altera notifications=' || n || '; ';
  SELECT count(*) INTO n FROM public.sync_logs;                                r := r || 'anon ainda le sync_logs=' || (CASE WHEN n > 0 THEN 'SIM' ELSE 'NAO' END) || '; ';
  BEGIN INSERT INTO public.sync_logs (status, message) VALUES ('sucesso','x'); r := r || 'anon grava sync_logs=SIM; '; EXCEPTION WHEN OTHERS THEN r := r || 'anon grava sync_logs=nao; '; END;
  BEGIN SELECT public.confirmar_alerta(n_id) INTO ok; r := r || 'confirmar_alerta 1a vez=' || ok || '; ';
        SELECT public.confirmar_alerta(n_id) INTO ok; r := r || 'confirmar_alerta 2a vez=' || ok || '; ';
        SELECT public.confirmar_alerta('bbbbbbbb-0000-4000-8000-00000000ffff') INTO ok; r := r || 'confirmar_alerta inexistente=' || ok || '; ';
        SELECT public.confirmar_alerta(NULL) INTO ok; r := r || 'confirmar_alerta nulo=' || coalesce(ok::text,'null') || '; ';
  EXCEPTION WHEN undefined_function THEN r := r || 'confirmar_alerta=NAO EXISTE (aplique a migracao A); '; END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid()::text, 'email','qualquer@exemplo.com','role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.alert_dispatches;                         r := r || 'logado comum le dispatches=' || n || '; ';
  SELECT count(*) INTO n FROM public.alert_notifications;                      r := r || 'logado comum le notifications=' || n || '; ';
  BEGIN INSERT INTO public.sync_logs (status, message) VALUES ('sucesso','x'); r := r || 'logado comum grava sync_logs=SIM; '; EXCEPTION WHEN OTHERS THEN r := r || 'logado comum grava sync_logs=nao; '; END;
  UPDATE public.sync_logs SET message = 'ADULTERADO' WHERE id = l_id; GET DIAGNOSTICS n = ROW_COUNT; r := r || 'logado comum altera sync_logs=' || n || '; ';
  DELETE FROM public.sync_logs WHERE id = l_id; GET DIAGNOSTICS n = ROW_COUNT; r := r || 'logado comum apaga sync_logs=' || n || '; ';
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm_uid, 'email', adm_email, 'role','authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.alert_dispatches WHERE id = d_id;         r := r || 'administrador le dispatches=' || n || '; ';
  SELECT count(*) INTO n FROM public.alert_notifications WHERE id = n_id;      r := r || 'administrador le notifications=' || n || '; ';
  UPDATE public.alert_dispatches SET status = 'enviado' WHERE id = d_id; GET DIAGNOSTICS n = ROW_COUNT; r := r || 'administrador altera dispatches=' || n || '; ';
  RESET ROLE;

  SET LOCAL ROLE service_role;
  BEGIN INSERT INTO public.sync_logs (status, message) VALUES ('sucesso','coleta do servidor'); r := r || 'servidor grava sync_logs=SIM; ';
  EXCEPTION WHEN OTHERS THEN r := r || 'servidor grava sync_logs=NAO (PROBLEMA); '; END;
  SELECT count(*) INTO n FROM public.alert_dispatches WHERE id = d_id;         r := r || 'servidor le dispatches=' || n || '; ';
  RESET ROLE;

  SELECT message INTO msg FROM public.alert_notifications WHERE id = n_id;     r := r || 'mensagem da notificacao intacta=' || (msg = 'mensagem original') || '; ';
  RAISE EXCEPTION 'RESULTADO: %', r;
END $$;
