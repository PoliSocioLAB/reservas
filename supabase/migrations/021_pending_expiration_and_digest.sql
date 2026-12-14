begin;

-- Ciclo de vida de solicitudes pendientes sin confirmar:
-- 1) Añade el estado CADUCADA para peticiones que vencen sin confirmación previa al turno.
-- 2) Permite al personal reabrir y aprobar una solicitud CADUCADA mientras el turno no haya empezado.
-- 3) Expone funciones exclusivas de service_role para caducar pendientes, listar el resumen
--    interno y registrar envíos de resumen sin duplicados.

alter table public.bookings
  drop constraint if exists bookings_status_check;

alter table public.bookings
  add constraint bookings_status_check
  check (status in ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CANCELADA', 'CADUCADA'));

-- Permite también reabrir y aprobar una solicitud CADUCADA si el turno aún no ha comenzado.
create or replace function public.staff_reassign_or_approve_booking(
  p_booking_id uuid,
  p_target_room text,
  p_seat_count integer default 1,
  p_note text default '',
  p_allow_reopen boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_staff_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_now_madrid timestamp := timezone('Europe/Madrid', now());
  v_today date := v_now_madrid::date;
  v_now_time time := v_now_madrid::time;
  v_clean_note text := left(
    trim(
      regexp_replace(
        replace(replace(coalesce(p_note, ''), E'\r\n', E'\n'), E'\r', E'\n'),
        E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]',
        '',
        'g'
      )
    ),
    500
  );
  v_booking public.bookings;
  v_old_resource public.resources;
  v_target_room text := upper(trim(coalesce(p_target_room, '')));
  v_is_pooled_room boolean;
  v_teaching_id text;
  v_room_display text;
  v_seat_count integer := coalesce(p_seat_count, 1);
  v_assigned_resource_id text;
  v_assigned_seat_ids text[] := null;
  v_label text;
  v_lock_a text;
  v_lock_b text;
begin
  if not public.is_staff() then
    raise exception 'Acceso reservado al personal autorizado.' using errcode = '42501';
  end if;

  if v_target_room not in ('RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO') then
    raise exception 'El laboratorio de destino no es válido.';
  end if;

  select * into v_booking
  from public.bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'No se encontró la reserva.';
  end if;

  select * into v_old_resource
  from public.resources
  where id = v_booking.resource_id;

  if v_booking.status in ('RECHAZADA', 'CANCELADA', 'CADUCADA') then
    if not coalesce(p_allow_reopen, false) then
      raise exception 'Se requiere confirmación explícita para reabrir y aprobar una reserva cerrada o caducada.';
    end if;
    if length(v_clean_note) < 5 then
      raise exception 'Escribe un mensaje para el solicitante (mínimo 5 caracteres) al aprobar una reserva cerrada o caducada.';
    end if;
  end if;

  if v_booking.booking_date < v_today
     or (v_booking.booking_date = v_today and v_booking.start_time <= v_now_time) then
    raise exception 'El turno ya ha comenzado y no se puede aprobar ni reubicar.';
  end if;

  v_is_pooled_room := v_target_room in ('CUALITATIVO2', 'CUANTITATIVO');
  if not v_is_pooled_room then
    v_seat_count := 1;
  elsif v_seat_count < 1 or v_seat_count > 10 then
    raise exception 'El número de plazas debe estar entre 1 y 10.';
  end if;

  v_teaching_id := case
    when v_target_room = 'CUALITATIVO2' then 'CUALITATIVO2_DOCENCIA'
    when v_target_room = 'CUANTITATIVO' then 'CUANTITATIVO_DOCENCIA'
    else null
  end;
  v_room_display := case
    when v_target_room = 'CUALITATIVO2' then 'Laboratorio cualitativo 2'
    when v_target_room = 'CUANTITATIVO' then 'Laboratorio cuantitativo'
    when v_target_room = 'CUALITATIVO1' then 'Laboratorio cualitativo 1'
    else 'Laboratorio de radio'
  end;

  if not public.range_within_opening_hours(
    v_target_room, v_booking.booking_date, v_booking.start_time, v_booking.end_time
  ) then
    raise exception 'El turno está fuera del horario de apertura del laboratorio de destino.';
  end if;

  v_lock_a := least(coalesce(v_old_resource.room, v_target_room), v_target_room);
  v_lock_b := greatest(coalesce(v_old_resource.room, v_target_room), v_target_room);
  perform pg_advisory_xact_lock(
    hashtext('polisociolab:room:' || v_lock_a || ':' || v_booking.booking_date::text)
  );
  if v_lock_b <> v_lock_a then
    perform pg_advisory_xact_lock(
      hashtext('polisociolab:room:' || v_lock_b || ':' || v_booking.booking_date::text)
    );
  end if;

  if v_is_pooled_room then
    if v_seat_count = 10 then
      if not exists (select 1 from public.resources where id = v_teaching_id and active = true) then
        raise exception 'La modalidad de sala completa no está habilitada en ese laboratorio.';
      end if;
      if public.has_resource_conflict(
        v_teaching_id, v_target_room, v_booking.booking_date,
        v_booking.start_time, v_booking.end_time, v_booking.id
      ) then
        raise exception 'No se puede asignar la sala completa. Hay una reserva o un bloqueo que coincide con el turno.';
      end if;
      v_assigned_resource_id := v_teaching_id;
      v_assigned_seat_ids := null;
      v_label := v_room_display || ' (sala completa para docencia)';
    elsif v_seat_count > 1 then
      select array_agg(avail.id order by avail.sort_order)
      into v_assigned_seat_ids
      from (
        select r.id, r.sort_order
        from public.resources r
        where r.room = v_target_room
          and r.active = true
          and r.id <> v_teaching_id
          and not public.has_resource_conflict(
            r.id, r.room, v_booking.booking_date,
            v_booking.start_time, v_booking.end_time, v_booking.id
          )
        order by r.sort_order asc
        limit v_seat_count
      ) avail;

      if coalesce(cardinality(v_assigned_seat_ids), 0) < v_seat_count then
        raise exception 'Solo quedan % plazas libres en % durante ese horario.',
          coalesce(cardinality(v_assigned_seat_ids), 0),
          v_room_display;
      end if;
      v_assigned_resource_id := v_assigned_seat_ids[1];
      v_label := v_room_display || ' (' || v_seat_count || ' plazas)';
    else
      select r.id
      into v_assigned_resource_id
      from public.resources r
      where r.room = v_target_room
        and r.active = true
        and r.id <> v_teaching_id
        and not public.has_resource_conflict(
          r.id, r.room, v_booking.booking_date,
          v_booking.start_time, v_booking.end_time, v_booking.id
        )
      order by r.sort_order asc
      limit 1;

      if v_assigned_resource_id is null then
        raise exception 'El % ya ha alcanzado su aforo máximo de 10 plazas en ese horario.', v_room_display;
      end if;
      v_assigned_seat_ids := null;
      v_label := v_room_display;
    end if;
  else
    if not exists (select 1 from public.resources where id = v_target_room and active = true) then
      raise exception 'El espacio seleccionado no está disponible.';
    end if;
    if public.has_resource_conflict(
      v_target_room, v_target_room, v_booking.booking_date,
      v_booking.start_time, v_booking.end_time, v_booking.id
    ) then
      raise exception 'El % ya está ocupado o bloqueado en ese horario.', v_room_display;
    end if;
    v_assigned_resource_id := v_target_room;
    v_assigned_seat_ids := null;
    v_label := v_room_display;
  end if;

  update public.bookings
  set resource_id = v_assigned_resource_id,
      seat_ids = v_assigned_seat_ids,
      status = 'APROBADA',
      reviewed_at = now(),
      reviewed_by = v_staff_email,
      review_note = v_clean_note,
      mail_status = 'EN_COLA',
      mail_error = ''
  where id = v_booking.id
  returning * into v_booking;

  return jsonb_build_object(
    'id', v_booking.id,
    'status', v_booking.status,
    'resource_id', v_booking.resource_id,
    'resource_label', v_label,
    'reviewed_by', v_booking.reviewed_by,
    'reviewed_at', v_booking.reviewed_at,
    'requester_email', v_booking.requester_email,
    'mail_status', v_booking.mail_status
  );
end;
$$;

revoke all on function public.staff_reassign_or_approve_booking(uuid, text, integer, text, boolean) from public, anon;
grant execute on function public.staff_reassign_or_approve_booking(uuid, text, integer, text, boolean) to authenticated;

-- Caduca automáticamente solicitudes PENDIENTE cuando faltan <= p_cutoff_minutes para su inicio
-- (por defecto 30 minutos en Europe/Madrid) y devuelve los registros actualizados para su aviso.
create or replace function public.expire_unconfirmed_bookings(
  p_cutoff_minutes integer default 30
)
returns table (
  id uuid,
  requester_name text,
  requester_email text,
  purpose text,
  resource_id text,
  seat_ids text[],
  booking_date date,
  start_time time,
  end_time time,
  review_note text,
  resource_label text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff_minutes integer := greatest(0, least(coalesce(p_cutoff_minutes, 30), 240));
  v_deadline timestamptz := now() + make_interval(mins => v_cutoff_minutes);
begin
  return query
  with due as (
    select b.id
    from public.bookings b
    where b.status = 'PENDIENTE'
      and ((b.booking_date + b.start_time) at time zone 'Europe/Madrid') <= v_deadline
    order by b.booking_date asc, b.start_time asc, b.created_at asc
    for update skip locked
  ),
  updated as (
    update public.bookings b
    set status = 'CADUCADA',
        reviewed_at = now(),
        reviewed_by = 'sistema',
        review_note = 'Solicitud no confirmada antes del inicio del turno.',
        mail_status = 'EN_COLA',
        mail_error = ''
    from due
    where b.id = due.id
    returning b.*
  )
  select
    u.id,
    u.requester_name,
    u.requester_email,
    u.purpose,
    u.resource_id,
    u.seat_ids,
    u.booking_date,
    u.start_time,
    u.end_time,
    u.review_note,
    case
      when coalesce(cardinality(u.seat_ids), 0) > 1 then
        (case when r.room = 'CUANTITATIVO' then 'Laboratorio cuantitativo' else 'Laboratorio cualitativo 2' end)
        || ' (' || cardinality(u.seat_ids) || ' plazas)'
      else coalesce(r.label, u.resource_id)
    end as resource_label
  from updated u
  left join public.resources r on r.id = u.resource_id
  order by u.booking_date asc, u.start_time asc;
end;
$$;

revoke all on function public.expire_unconfirmed_bookings(integer) from public, anon, authenticated;
grant execute on function public.expire_unconfirmed_bookings(integer) to service_role;

-- Registro interno de idempotencia para resúmenes periódicos al personal.
create table if not exists public.staff_digest_log (
  digest_day date not null,
  slot_key text not null check (length(trim(slot_key)) between 1 and 40),
  pending_count integer not null default 0 check (pending_count >= 0),
  sent_at timestamptz not null default now(),
  primary key (digest_day, slot_key)
);

alter table public.staff_digest_log enable row level security;
revoke all on public.staff_digest_log from public, anon, authenticated;
grant select, insert, delete on public.staff_digest_log to service_role;

-- Consulta interna de pendientes vigentes para construir el resumen al personal.
create or replace function public.get_pending_bookings_for_digest()
returns table (
  id uuid,
  created_at timestamptz,
  requester_name text,
  requester_email text,
  purpose text,
  resource_id text,
  room text,
  seat_count integer,
  booking_date date,
  start_time time,
  end_time time,
  resource_label text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    b.id,
    b.created_at,
    b.requester_name,
    b.requester_email,
    b.purpose,
    b.resource_id,
    coalesce(r.room, b.resource_id) as room,
    case
      when b.resource_id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA') then 10
      else coalesce(cardinality(b.seat_ids), 1)
    end::integer as seat_count,
    b.booking_date,
    b.start_time,
    b.end_time,
    case
      when coalesce(cardinality(b.seat_ids), 0) > 1 then
        (case when r.room = 'CUANTITATIVO' then 'Laboratorio cuantitativo' else 'Laboratorio cualitativo 2' end)
        || ' (' || cardinality(b.seat_ids) || ' plazas)'
      else coalesce(r.label, b.resource_id)
    end as resource_label
  from public.bookings b
  left join public.resources r on r.id = b.resource_id
  where b.status = 'PENDIENTE'
    and ((b.booking_date + b.start_time) at time zone 'Europe/Madrid') > now()
  order by b.booking_date asc, b.start_time asc, b.created_at asc;
$$;

revoke all on function public.get_pending_bookings_for_digest() from public, anon, authenticated;
grant execute on function public.get_pending_bookings_for_digest() to service_role;

notify pgrst, 'reload schema';
commit;
