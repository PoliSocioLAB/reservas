-- Prueba aislada en transacción revertida: verifica el estado CADUCADA, la función
-- expire_unconfirmed_bookings, los privilegios de service_role y staff_digest_log.
begin;

do $$
declare
  v_now_madrid timestamp := timezone('Europe/Madrid', now());
  v_past_date date := (v_now_madrid - interval '2 hours')::date;
  v_past_start time := date_trunc('hour', v_now_madrid - interval '2 hours')::time;
  v_past_end time := (date_trunc('hour', v_now_madrid - interval '2 hours') + interval '1 hour')::time;
  v_future_date date := (v_now_madrid + interval '2 days')::date;
  v_due_id uuid;
  v_future_id uuid;
  v_expired_count integer;
  v_due_status text;
  v_future_status text;
  v_constraint_def text;
begin
  -- Asegura franja válida dentro del mismo día (si el reloj estuviera entre 00:00 y 02:59)
  if v_past_end <= v_past_start then
    v_past_date := v_now_madrid::date - 1;
    v_past_start := time '10:00';
    v_past_end := time '11:00';
  end if;

  select pg_get_constraintdef(oid) into strict v_constraint_def
  from pg_constraint
  where conrelid = 'public.bookings'::regclass
    and conname = 'bookings_status_check';

  if v_constraint_def not like '%CADUCADA%' then
    raise exception 'bookings_status_check no incluye CADUCADA';
  end if;

  if has_function_privilege('anon', 'public.expire_unconfirmed_bookings(integer)', 'execute')
     or has_function_privilege('authenticated', 'public.expire_unconfirmed_bookings(integer)', 'execute') then
    raise exception 'expire_unconfirmed_bookings no debe ser ejecutable por anon ni authenticated';
  end if;

  if not has_function_privilege('service_role', 'public.expire_unconfirmed_bookings(integer)', 'execute') then
    raise exception 'expire_unconfirmed_bookings debe ser ejecutable por service_role';
  end if;

  if has_function_privilege('anon', 'public.get_pending_bookings_for_digest()', 'execute')
     or has_function_privilege('authenticated', 'public.get_pending_bookings_for_digest()', 'execute') then
    raise exception 'get_pending_bookings_for_digest no debe ser ejecutable por anon ni authenticated';
  end if;

  if has_table_privilege('anon', 'public.staff_digest_log', 'select')
     or has_table_privilege('authenticated', 'public.staff_digest_log', 'select') then
    raise exception 'staff_digest_log no debe ser legible por anon ni authenticated';
  end if;

  insert into public.bookings (
    requester_name, requester_email, purpose, resource_id, booking_date, start_time, end_time, status
  ) values (
    'Prueba Caducidad', 'prueba.caducidad@go.ugr.es', 'Prueba automática', 'RADIO',
    v_past_date, v_past_start, v_past_end, 'PENDIENTE'
  ) returning id into v_due_id;

  insert into public.bookings (
    requester_name, requester_email, purpose, resource_id, booking_date, start_time, end_time, status
  ) values (
    'Prueba Futura', 'prueba.futura@go.ugr.es', 'Prueba automática futura', 'RADIO',
    v_future_date, time '12:00', time '13:00', 'PENDIENTE'
  ) returning id into v_future_id;

  select count(*) into v_expired_count
  from public.expire_unconfirmed_bookings(30)
  where id = v_due_id;

  if v_expired_count <> 1 then
    raise exception 'expire_unconfirmed_bookings no devolvió la reserva vencida (devueltas: %)', v_expired_count;
  end if;

  select status into strict v_due_status from public.bookings where id = v_due_id;
  select status into strict v_future_status from public.bookings where id = v_future_id;

  if v_due_status <> 'CADUCADA' then
    raise exception 'La reserva vencida quedó en estado % en lugar de CADUCADA', v_due_status;
  end if;

  if v_future_status <> 'PENDIENTE' then
    raise exception 'La reserva futura no debía caducar (estado: %)', v_future_status;
  end if;
end;
$$;

rollback;
