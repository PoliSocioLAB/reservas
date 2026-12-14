-- Prueba aislada en transacción revertida: verifica privilegios, agrupación del último
-- turno del día, enfriamiento de 30 días y ausencia de envíos retroactivos.
begin;

do $$
declare
  v_now_madrid timestamp := timezone('Europe/Madrid', now());
  v_target_date date := (v_now_madrid - interval '3 hours')::date;
  v_slot1_start time := date_trunc('hour', v_now_madrid - interval '4 hours')::time;
  v_slot1_end time := date_trunc('hour', v_now_madrid - interval '3 hours')::time;
  v_slot2_start time := date_trunc('hour', v_now_madrid - interval '3 hours')::time;
  v_slot2_end time := date_trunc('hour', v_now_madrid - interval '2 hours')::time;
  v_b1 uuid;
  v_b2 uuid;
  v_due_id uuid;
  v_due_count integer;
begin
  -- Garantiza franja válida dentro del mismo día incluso de madrugada
  if v_slot1_end <= v_slot1_start or v_slot2_end <= v_slot2_start or v_slot2_start < v_slot1_end then
    v_target_date := v_now_madrid::date - 1;
    v_slot1_start := time '10:00';
    v_slot1_end := time '11:00';
    v_slot2_start := time '11:00';
    v_slot2_end := time '12:00';
  end if;

  if has_function_privilege('anon', 'public.get_bookings_due_for_feedback(integer)', 'execute')
     or has_function_privilege('authenticated', 'public.get_bookings_due_for_feedback(integer)', 'execute') then
    raise exception 'get_bookings_due_for_feedback no debe ser ejecutable por anon ni authenticated';
  end if;

  if not has_function_privilege('service_role', 'public.get_bookings_due_for_feedback(integer)', 'execute') then
    raise exception 'get_bookings_due_for_feedback debe ser ejecutable por service_role';
  end if;

  if has_table_privilege('anon', 'public.feedback_email_log', 'select')
     or has_table_privilege('authenticated', 'public.feedback_email_log', 'select')
     or has_table_privilege('anon', 'public.feedback_config', 'select')
     or has_table_privilege('authenticated', 'public.feedback_config', 'select') then
    raise exception 'Las tablas de feedback deben ser privadas para service_role';
  end if;

  -- Sin retroactividad: con enabled_since = now(), una reserva ya finalizada no debe devolverse
  insert into public.bookings (
    requester_name, requester_email, purpose, resource_id, booking_date, start_time, end_time, status
  ) values (
    'Prueba Feedback', 'prueba.feedback@go.ugr.es', 'Prueba 1', 'RADIO',
    v_target_date, v_slot1_start, v_slot1_end, 'APROBADA'
  ) returning id into v_b1;

  select count(*) into v_due_count
  from public.get_bookings_due_for_feedback(10)
  where requester_email = 'prueba.feedback@go.ugr.es';

  if v_due_count <> 0 then
    raise exception 'No deberían devolverse reservas finalizadas antes de enabled_since';
  end if;

  -- Al retrasar enabled_since, debe elegir solo el último turno del mismo día
  update public.feedback_config set enabled_since = now() - interval '48 hours' where id = 1;

  insert into public.bookings (
    requester_name, requester_email, purpose, resource_id, booking_date, start_time, end_time, status
  ) values (
    'Prueba Feedback', 'prueba.feedback@go.ugr.es', 'Prueba 2', 'CUALITATIVO1',
    v_target_date, v_slot2_start, v_slot2_end, 'APROBADA'
  ) returning id into v_b2;

  select count(*), min(booking_id::text)::uuid
  into v_due_count, v_due_id
  from public.get_bookings_due_for_feedback(10)
  where requester_email = 'prueba.feedback@go.ugr.es';

  if v_due_count <> 1 or v_due_id <> v_b2 then
    raise exception 'Debía devolver únicamente el último turno del día (% esperado, % obtenido, count=%)',
      v_b2, v_due_id, v_due_count;
  end if;

  -- Tras registrar envío en feedback_email_log, el enfriamiento bloquea nuevos avisos
  insert into public.feedback_email_log (booking_id, requester_email)
  values (v_b2, 'prueba.feedback@go.ugr.es');

  select count(*) into v_due_count
  from public.get_bookings_due_for_feedback(10)
  where requester_email = 'prueba.feedback@go.ugr.es';

  if v_due_count <> 0 then
    raise exception 'El enfriamiento de 30 días no bloqueó un segundo envío';
  end if;
end;
$$;

rollback;
