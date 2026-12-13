-- Prueba aislada con filas ficticias. Nunca se escribe en public.bookings.
begin;
create temporary table sample_bookings (
  id integer primary key, status text, booking_date date, start_time time
) on commit drop;

do $$
declare
  definition text;
  local_now timestamp := timezone('Europe/Madrid', clock_timestamp());
begin
  select pg_get_triggerdef(oid) into strict definition from pg_trigger
   where tgrelid = 'public.bookings'::regclass and tgname = 'prevent_late_booking_cancellation'
     and tgenabled = 'O';
  execute replace(definition, ' ON public.bookings ', ' ON pg_temp.sample_bookings ');

  insert into sample_bookings values
    (1, 'APROBADA', local_now::date - 1, '10:00'),
    (2, 'APROBADA', local_now::date, local_now::time),
    (3, 'APROBADA', local_now::date + 1, '10:00'),
    (4, 'PENDIENTE', local_now::date - 1, '10:00');

  for i in 1..2 loop
    begin
      update sample_bookings set status = 'CANCELADA' where id = i;
      raise exception 'Se permitió cancelar un turno ya iniciado';
    exception when check_violation then
      if sqlerrm <> 'El turno ya ha comenzado y no se puede cancelar.' then raise; end if;
    end;
  end loop;
  update sample_bookings set status = 'CANCELADA' where id = 3;
  update sample_bookings set status = 'RECHAZADA' where id = 4;
  if (select array_agg(status order by id) from sample_bookings)
     <> array['APROBADA','APROBADA','CANCELADA','RECHAZADA'] then
    raise exception 'Transiciones de estado incorrectas';
  end if;
end;
$$;
rollback;
