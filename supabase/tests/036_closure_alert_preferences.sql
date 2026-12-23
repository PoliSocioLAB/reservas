-- Ejecutar después de la migración 036. Todo se deshace al terminar.
begin;
do $$
declare
  v_open date := date '2027-02-10';     -- miércoles lectivo
  v_saturday date := date '2027-02-13';
  v_closed date := date '2027-02-11';   -- jueves con cierre manual
  v_christmas date := date '2026-12-28';
  v_policy jsonb;
begin
  delete from public.holidays where holiday_date in (v_open, v_saturday, v_closed, v_christmas);
  insert into public.holidays (holiday_date, name, active) values (v_closed, 'Cierre de prueba', true);
  update public.staff_users set notify_during_closures = false;

  if (public.get_new_request_alert_policy(v_open)->>'closed')::boolean then
    raise exception 'Un día laborable no debe contar como cierre';
  end if;
  if not (public.get_new_request_alert_policy(v_saturday)->>'closed')::boolean then
    raise exception 'El fin de semana debe contar como cierre';
  end if;
  if not (public.get_new_request_alert_policy(v_closed)->>'closed')::boolean then
    raise exception 'Un cierre manual debe contar como cierre';
  end if;
  v_policy := public.get_new_request_alert_policy(v_christmas);
  if not (v_policy->>'closed')::boolean or v_policy->'closure_recipients' <> '[]'::jsonb then
    raise exception 'En Navidad nadie debe recibir avisos por defecto: %', v_policy;
  end if;

  insert into public.staff_users (email, display_name, role, notify_during_closures)
  values ('prueba.cierres@go.ugr.es', 'Prueba', 'staff', true);
  v_policy := public.get_new_request_alert_policy(v_christmas);
  if v_policy->'closure_recipients' <> '["prueba.cierres@go.ugr.es"]'::jsonb then
    raise exception 'Falta quien activó los avisos: %', v_policy;
  end if;

  -- Un cierre desactivado a mano vuelve a contar como día abierto
  insert into public.holidays (holiday_date, name, active) values (v_christmas, 'Apertura excepcional', false);
  if (public.get_new_request_alert_policy(v_christmas)->>'closed')::boolean then
    raise exception 'Una apertura excepcional no debe silenciar los avisos';
  end if;

  if has_function_privilege('anon', 'public.set_my_closure_alerts(boolean)', 'execute')
     or has_function_privilege('anon', 'public.get_new_request_alert_policy(date)', 'execute')
     or has_function_privilege('authenticated', 'public.get_new_request_alert_policy(date)', 'execute') then
    raise exception 'Permisos de ejecución demasiado amplios';
  end if;
  if not has_function_privilege('service_role', 'public.get_new_request_alert_policy(date)', 'execute') then
    raise exception 'notify-new-request no puede consultar los cierres';
  end if;

  begin
    perform public.set_my_closure_alerts(true);
    raise exception 'set_my_closure_alerts debe exigir sesión de personal';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;
rollback;
