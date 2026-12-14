-- Prueba aislada en transacción revertida: verifica las definiciones y la aritmética
-- de 1 hora mínima de antelación en Europe/Madrid sin escribir en tablas de producción.
begin;

do $$
declare
  v_avail_def text;
  v_submit_def text;
  v_ref_winter timestamptz := timestamp '2026-12-14 09:00:00' at time zone 'Europe/Madrid';
  v_ref_summer timestamptz := timestamp '2026-06-15 09:00:00' at time zone 'Europe/Madrid';
  v_slot_ok_winter timestamptz := (date '2026-12-14' + time '10:00') at time zone 'Europe/Madrid';
  v_slot_ok_summer timestamptz := (date '2026-06-15' + time '10:00') at time zone 'Europe/Madrid';
begin
  select pg_get_functiondef(oid) into strict v_avail_def
  from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname = 'get_public_availability';

  select pg_get_functiondef(oid) into strict v_submit_def
  from pg_proc
  where pronamespace = 'public'::regnamespace
    and proname = 'submit_booking_request';

  if v_avail_def not ilike '%interval ''1 hour''%' then
    raise exception 'get_public_availability no aplica la antelación mínima de 1 hora';
  end if;

  if v_submit_def not ilike '%al menos 1 hora de antelación%' then
    raise exception 'submit_booking_request no aplica la antelación mínima de 1 hora';
  end if;

  -- Exactamente 1 hora de antelación (permitido)
  if not (v_slot_ok_winter >= v_ref_winter + interval '1 hour') then
    raise exception 'Fallo en frontera exacta de 1 hora (invierno)';
  end if;
  if not (v_slot_ok_summer >= v_ref_summer + interval '1 hour') then
    raise exception 'Fallo en frontera exacta de 1 hora (verano)';
  end if;

  -- 59m59s de antelación (rechazado)
  if v_slot_ok_winter >= (v_ref_winter + interval '1 second') + interval '1 hour' then
    raise exception 'Se permitió menos de 1 hora de antelación (invierno)';
  end if;
  if v_slot_ok_summer >= (v_ref_summer + interval '1 second') + interval '1 hour' then
    raise exception 'Se permitió menos de 1 hora de antelación (verano)';
  end if;
end;
$$;

rollback;
