begin;

-- Proteger también las pestañas antiguas y las solicitudes que esperan un bloqueo.
create or replace function public.prevent_late_booking_cancellation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if old.booking_date + old.start_time <= timezone('Europe/Madrid', clock_timestamp()) then
    raise exception 'El turno ya ha comenzado y no se puede cancelar.' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_late_booking_cancellation() from public, anon, authenticated;

create or replace trigger prevent_late_booking_cancellation
before update of status on public.bookings
for each row
when (new.status = 'CANCELADA' and old.status is distinct from new.status)
execute function public.prevent_late_booking_cancellation();

commit;
