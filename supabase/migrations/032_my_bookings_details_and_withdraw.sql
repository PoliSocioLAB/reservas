-- Migración 032: detalles en «Mis reservas» (motivo y comentario del personal) y retirada de solicitudes pendientes por el solicitante.

drop function if exists public.get_my_bookings();

create function public.get_my_bookings()
returns table (
  id uuid,
  resource_id text,
  seat_count integer,
  booking_date date,
  start_time time,
  end_time time,
  status text,
  purpose text,
  review_note text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    b.id,
    b.resource_id,
    case
      when b.resource_id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA') then 10
      else coalesce(cardinality(b.seat_ids), 1)
    end::integer as seat_count,
    b.booking_date,
    b.start_time,
    b.end_time,
    b.status,
    b.purpose,
    b.review_note
  from public.bookings b
  where (select public.is_verified_go_ugr_user())
    and lower(b.requester_email) = (select lower(auth.jwt() ->> 'email'));
$$;

revoke all on function public.get_my_bookings() from public, anon;
grant execute on function public.get_my_bookings() to authenticated;

create or replace function public.cancel_my_pending_booking(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_now timestamp;
  v_today date;
  v_now_time time;
  v_booking public.bookings%rowtype;
begin
  if not (select public.is_verified_go_ugr_user()) then
    raise exception 'Debes iniciar sesión con tu cuenta institucional @go.ugr.es.';
  end if;

  v_email := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  if v_email = '' then
    raise exception 'No se pudo verificar tu cuenta institucional.';
  end if;

  select *
    into v_booking
    from public.bookings
   where id = p_booking_id
   for update;

  if not found or lower(coalesce(v_booking.requester_email, '')) <> v_email then
    raise exception 'No se encontró la solicitud indicada.';
  end if;

  if v_booking.status <> 'PENDIENTE' then
    raise exception 'Solo puedes retirar solicitudes que sigan pendientes de revisión.';
  end if;

  v_now := timezone('Europe/Madrid', now());
  v_today := v_now::date;
  v_now_time := v_now::time;

  if v_booking.booking_date < v_today
     or (v_booking.booking_date = v_today and v_booking.start_time <= v_now_time) then
    raise exception 'La reserva ya ha comenzado y no se puede retirar.';
  end if;

  update public.bookings
     set status = 'CANCELADA',
         review_note = 'Retirada por la persona solicitante',
         reviewed_by = v_email,
         reviewed_at = now(),
         mail_status = 'NO_APLICA',
         mail_error = ''
   where id = v_booking.id
   returning * into v_booking;

  return jsonb_build_object(
    'id', v_booking.id,
    'status', v_booking.status,
    'review_note', v_booking.review_note
  );
end;
$$;

revoke all on function public.cancel_my_pending_booking(uuid) from public, anon;
grant execute on function public.cancel_my_pending_booking(uuid) to authenticated;
