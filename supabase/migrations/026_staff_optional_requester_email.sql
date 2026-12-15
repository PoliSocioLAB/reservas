begin;

-- Permite al personal autorizado registrar y editar reservas manuales (p. ej. solicitudes
-- recibidas por correo, teléfono o presencialmente) sin obligar a indicar un correo @ugr.es:
-- - El correo puede quedar vacío ('') o ser una dirección externa válida (p. ej. @gmail.com).
-- - Las solicitudes públicas (request_booking) siguen exigiendo cuenta verificada @go.ugr.es.
-- - Los avisos automáticos, recordatorios y encuestas solo se envían cuando el correo pertenece a ugr.es.

create or replace function public.is_valid_optional_email(p_email text)
returns boolean
language sql
immutable
strict
as $$
  select trim(p_email) = ''
    or lower(trim(p_email)) ~ '^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9-]+(\.[a-z0-9-]+)+$';
$$;

alter table public.bookings
  drop constraint if exists bookings_requester_email_check;

alter table public.bookings
  add constraint bookings_requester_email_check
  check (public.is_valid_optional_email(requester_email));

create or replace function public.staff_update_booking(
  p_booking_id uuid,
  p_target_room text default null,
  p_seat_count integer default null,
  p_booking_date date default null,
  p_start_time time default null,
  p_end_time time default null,
  p_requester_name text default null,
  p_requester_email text default null,
  p_purpose text default null,
  p_note text default null,
  p_target_status text default null,
  p_allow_reopen boolean default false,
  p_mark_mail_queued boolean default true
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
  v_booking public.bookings;
  v_old_resource public.resources;
  v_old_room text;
  v_old_seat_count integer;
  v_prev_seats text[];
  v_target_room text;
  v_is_pooled_room boolean;
  v_teaching_id text;
  v_room_display text;
  v_seat_count integer;
  v_date date;
  v_start_time time;
  v_end_time time;
  v_requester_name text;
  v_requester_email text;
  v_can_mail_ugr boolean;
  v_purpose text;
  v_note text;
  v_final_status text;
  v_is_reopen boolean;
  v_assigned_resource_id text;
  v_assigned_seat_ids text[] := null;
  v_label text;
  v_key_old text;
  v_key_new text;
  v_lock_1 text;
  v_lock_2 text;
  v_holiday_name text;
begin
  if not public.is_staff() then
    raise exception 'Acceso reservado al personal autorizado.' using errcode = '42501';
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

  v_old_room := coalesce(v_old_resource.room, 'RADIO');
  v_old_seat_count := case
    when v_booking.resource_id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA') then 10
    when coalesce(cardinality(v_booking.seat_ids), 0) > 1 then cardinality(v_booking.seat_ids)
    else 1
  end;
  v_prev_seats := coalesce(
    v_booking.seat_ids,
    case
      when v_booking.resource_id ~ '^[CQ](0[1-9]|10)$' then array[v_booking.resource_id]
      else array[]::text[]
    end
  );

  v_target_room := upper(trim(coalesce(nullif(p_target_room, ''), v_old_room)));
  if v_target_room not in ('RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO') then
    raise exception 'El laboratorio de destino no es válido.';
  end if;

  v_is_pooled_room := v_target_room in ('CUALITATIVO2', 'CUANTITATIVO');
  v_seat_count := coalesce(p_seat_count, case when v_is_pooled_room then v_old_seat_count else 1 end);
  if not v_is_pooled_room then
    v_seat_count := 1;
  elsif v_seat_count < 1 or v_seat_count > 10 then
    raise exception 'El número de plazas debe estar entre 1 y 10.';
  end if;

  v_date := coalesce(p_booking_date, v_booking.booking_date);
  v_start_time := coalesce(p_start_time, v_booking.start_time);
  v_end_time := coalesce(p_end_time, v_booking.end_time);

  if v_end_time <= v_start_time then
    raise exception 'La hora de fin debe ser posterior a la hora de inicio.';
  end if;

  v_is_reopen := v_booking.status in ('RECHAZADA', 'CANCELADA', 'CADUCADA');
  v_final_status := upper(trim(coalesce(nullif(p_target_status, ''), case when v_is_reopen then 'APROBADA' else v_booking.status end)));
  if v_final_status not in ('APROBADA', 'PENDIENTE') then
    raise exception 'Estado de destino no válido. Usa la acción de cancelar o rechazar para cerrar la reserva.';
  end if;

  v_requester_name := left(
    trim(
      regexp_replace(
        coalesce(p_requester_name, v_booking.requester_name),
        E'[\\r\\n\\x00-\\x1F\\x7F]+',
        ' ',
        'g'
      )
    ),
    120
  );
  if length(v_requester_name) < 2 then
    raise exception 'El nombre del solicitante debe tener al menos 2 caracteres.';
  end if;

  v_requester_email := case
    when p_requester_email is null then lower(trim(coalesce(v_booking.requester_email, '')))
    else lower(trim(p_requester_email))
  end;
  if not public.is_valid_optional_email(v_requester_email) then
    raise exception 'El correo introducido no tiene un formato válido (o déjalo vacío si no se dispone de él).';
  end if;
  v_can_mail_ugr := public.is_valid_ugr_email(v_requester_email);

  v_purpose := left(
    trim(
      regexp_replace(
        replace(replace(coalesce(p_purpose, v_booking.purpose, ''), E'\r\n', E'\n'), E'\r', E'\n'),
        E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]',
        '',
        'g'
      )
    ),
    400
  );

  v_note := left(
    trim(
      regexp_replace(
        replace(replace(coalesce(p_note, v_booking.review_note, ''), E'\r\n', E'\n'), E'\r', E'\n'),
        E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]',
        '',
        'g'
      )
    ),
    500
  );

  if v_is_reopen then
    if not coalesce(p_allow_reopen, false) then
      raise exception 'Se requiere confirmación explícita para reabrir y aprobar una reserva cerrada.';
    end if;
    if v_can_mail_ugr and coalesce(p_mark_mail_queued, true) and length(v_note) < 5 then
      raise exception 'Escribe un mensaje para el solicitante (mínimo 5 caracteres) al reabrir una reserva cerrada.';
    end if;
  end if;

  if v_date < v_today or (v_date = v_today and v_end_time <= v_now_time) then
    raise exception 'La fecha y hora de fin deben ser posteriores al momento actual.';
  end if;

  v_holiday_name := public.get_active_holiday(v_date);
  if v_holiday_name is not null then
    raise exception 'El día seleccionado es festivo (%) y los laboratorios permanecen cerrados.', v_holiday_name;
  end if;

  if not public.range_within_opening_hours(v_target_room, v_date, v_start_time, v_end_time) then
    raise exception 'El horario seleccionado está fuera del horario de apertura (lunes a viernes, de 08:00 a 21:00).';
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

  v_key_old := 'polisociolab:room:' || v_old_room || ':' || v_booking.booking_date::text;
  v_key_new := 'polisociolab:room:' || v_target_room || ':' || v_date::text;
  v_lock_1 := least(v_key_old, v_key_new);
  v_lock_2 := greatest(v_key_old, v_key_new);
  perform pg_advisory_xact_lock(hashtext(v_lock_1));
  if v_lock_2 <> v_lock_1 then
    perform pg_advisory_xact_lock(hashtext(v_lock_2));
  end if;

  if v_final_status = 'APROBADA' then
    if v_is_pooled_room then
      if v_seat_count = 10 then
        if not exists (select 1 from public.resources where id = v_teaching_id and active = true) then
          raise exception 'La modalidad de sala completa no está habilitada en ese laboratorio.';
        end if;
        if public.has_resource_conflict(
          v_teaching_id, v_target_room, v_date, v_start_time, v_end_time, v_booking.id
        ) then
          raise exception 'No se puede asignar la sala completa. Hay una reserva o un bloqueo que coincide con el turno.';
        end if;
        v_assigned_resource_id := v_teaching_id;
        v_assigned_seat_ids := null;
        v_label := v_room_display || ' (sala completa para docencia)';
      elsif v_seat_count > 1 then
        with picked as (
          select r.id, r.sort_order
          from public.resources r
          where r.room = v_target_room
            and r.active = true
            and r.id <> v_teaching_id
            and not public.has_resource_conflict(
              r.id, r.room, v_date, v_start_time, v_end_time, v_booking.id
            )
          order by (r.id = any(v_prev_seats)) desc, r.sort_order asc
          limit v_seat_count
        )
        select array_agg(p.id order by p.sort_order asc)
        into v_assigned_seat_ids
        from picked p;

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
            r.id, r.room, v_date, v_start_time, v_end_time, v_booking.id
          )
        order by (r.id = any(v_prev_seats)) desc, r.sort_order asc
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
        v_target_room, v_target_room, v_date, v_start_time, v_end_time, v_booking.id
      ) then
        raise exception 'El % ya está ocupado o bloqueado en ese horario.', v_room_display;
      end if;
      v_assigned_resource_id := v_target_room;
      v_assigned_seat_ids := null;
      v_label := v_room_display;
    end if;
  else
    if v_is_pooled_room then
      if v_seat_count = 10 then
        v_assigned_resource_id := v_teaching_id;
        v_assigned_seat_ids := null;
        v_label := v_room_display || ' (sala completa para docencia)';
      elsif v_seat_count > 1 then
        with picked as (
          select r.id, r.sort_order
          from public.resources r
          where r.room = v_target_room
            and r.active = true
            and r.id <> v_teaching_id
          order by (r.id = any(v_prev_seats)) desc, r.sort_order asc
          limit v_seat_count
        )
        select array_agg(p.id order by p.sort_order asc)
        into v_assigned_seat_ids
        from picked p;
        v_assigned_resource_id := v_assigned_seat_ids[1];
        v_label := v_room_display || ' (' || v_seat_count || ' plazas)';
      else
        select r.id
        into v_assigned_resource_id
        from public.resources r
        where r.room = v_target_room
          and r.active = true
          and r.id <> v_teaching_id
        order by (r.id = any(v_prev_seats)) desc, r.sort_order asc
        limit 1;
        v_assigned_seat_ids := null;
        v_label := v_room_display;
      end if;
    else
      v_assigned_resource_id := v_target_room;
      v_assigned_seat_ids := null;
      v_label := v_room_display;
    end if;
  end if;

  update public.bookings
  set resource_id = v_assigned_resource_id,
      seat_ids = v_assigned_seat_ids,
      booking_date = v_date,
      start_time = v_start_time,
      end_time = v_end_time,
      requester_name = v_requester_name,
      requester_email = v_requester_email,
      purpose = v_purpose,
      status = v_final_status,
      reviewed_at = case when v_final_status = 'APROBADA' then now() else reviewed_at end,
      reviewed_by = case when v_final_status = 'APROBADA' then v_staff_email else reviewed_by end,
      review_note = v_note,
      mail_status = case
        when not v_can_mail_ugr then 'NO_APLICA'
        when v_final_status = 'APROBADA' and coalesce(p_mark_mail_queued, true) then 'EN_COLA'
        else mail_status
      end,
      mail_error = case
        when not v_can_mail_ugr or (v_final_status = 'APROBADA' and coalesce(p_mark_mail_queued, true)) then ''
        else mail_error
      end
  where id = v_booking.id
  returning * into v_booking;

  return jsonb_build_object(
    'id', v_booking.id,
    'status', v_booking.status,
    'resource_id', v_booking.resource_id,
    'seat_ids', v_booking.seat_ids,
    'resource_label', v_label,
    'booking_date', v_booking.booking_date,
    'start_time', v_booking.start_time,
    'end_time', v_booking.end_time,
    'requester_name', v_booking.requester_name,
    'requester_email', v_booking.requester_email,
    'purpose', v_booking.purpose,
    'reviewed_by', v_booking.reviewed_by,
    'reviewed_at', v_booking.reviewed_at,
    'mail_status', v_booking.mail_status
  );
end;
$$;

create or replace function public.staff_create_booking(
  p_target_room text,
  p_booking_date date,
  p_start_time time,
  p_end_time time,
  p_requester_name text,
  p_requester_email text default '',
  p_seat_count integer default 1,
  p_purpose text default '',
  p_note text default '',
  p_mark_mail_queued boolean default true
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
  v_target_room text := upper(trim(coalesce(p_target_room, '')));
  v_is_pooled_room boolean;
  v_teaching_id text;
  v_room_display text;
  v_seat_count integer := coalesce(p_seat_count, 1);
  v_requester_name text;
  v_requester_email text;
  v_can_mail_ugr boolean;
  v_purpose text;
  v_note text;
  v_assigned_resource_id text;
  v_assigned_seat_ids text[] := null;
  v_label text;
  v_holiday_name text;
  v_created public.bookings;
begin
  if not public.is_staff() then
    raise exception 'Acceso reservado al personal autorizado.' using errcode = '42501';
  end if;

  if v_target_room not in ('RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO') then
    raise exception 'El laboratorio seleccionado no es válido.';
  end if;

  if p_booking_date is null or p_start_time is null or p_end_time is null then
    raise exception 'Indica fecha, hora de inicio y hora de fin.';
  end if;

  if p_end_time <= p_start_time then
    raise exception 'La hora de fin debe ser posterior a la hora de inicio.';
  end if;

  if p_booking_date < v_today or (p_booking_date = v_today and p_end_time <= v_now_time) then
    raise exception 'La fecha y hora de fin deben ser posteriores al momento actual.';
  end if;

  v_holiday_name := public.get_active_holiday(p_booking_date);
  if v_holiday_name is not null then
    raise exception 'El día seleccionado es festivo (%) y los laboratorios permanecen cerrados.', v_holiday_name;
  end if;

  if not public.range_within_opening_hours(v_target_room, p_booking_date, p_start_time, p_end_time) then
    raise exception 'El horario seleccionado está fuera del horario de apertura (lunes a viernes, de 08:00 a 21:00).';
  end if;

  v_requester_name := left(
    trim(regexp_replace(coalesce(p_requester_name, ''), E'[\\r\\n\\x00-\\x1F\\x7F]+', ' ', 'g')),
    120
  );
  if length(v_requester_name) < 2 then
    raise exception 'Indica el nombre completo de la persona solicitante.';
  end if;

  v_requester_email := lower(trim(coalesce(p_requester_email, '')));
  if not public.is_valid_optional_email(v_requester_email) then
    raise exception 'El correo introducido no tiene un formato válido (o déjalo vacío si no se dispone de él).';
  end if;
  v_can_mail_ugr := public.is_valid_ugr_email(v_requester_email);

  v_purpose := left(
    trim(
      regexp_replace(
        replace(replace(coalesce(p_purpose, ''), E'\r\n', E'\n'), E'\r', E'\n'),
        E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]',
        '',
        'g'
      )
    ),
    400
  );

  v_note := left(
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

  perform pg_advisory_xact_lock(
    hashtext('polisociolab:room:' || v_target_room || ':' || p_booking_date::text)
  );

  if v_is_pooled_room then
    if v_seat_count = 10 then
      if not exists (select 1 from public.resources where id = v_teaching_id and active = true) then
        raise exception 'La modalidad de sala completa no está habilitada en ese laboratorio.';
      end if;
      if public.has_resource_conflict(
        v_teaching_id, v_target_room, p_booking_date, p_start_time, p_end_time, null
      ) then
        raise exception 'No se puede asignar la sala completa. Hay una reserva o un bloqueo que coincide con el turno.';
      end if;
      v_assigned_resource_id := v_teaching_id;
      v_assigned_seat_ids := null;
      v_label := v_room_display || ' (sala completa para docencia)';
    elsif v_seat_count > 1 then
      with picked as (
        select r.id, r.sort_order
        from public.resources r
        where r.room = v_target_room
          and r.active = true
          and r.id <> v_teaching_id
          and not public.has_resource_conflict(
            r.id, r.room, p_booking_date, p_start_time, p_end_time, null
          )
        order by r.sort_order asc
        limit v_seat_count
      )
      select array_agg(p.id order by p.sort_order asc)
      into v_assigned_seat_ids
      from picked p;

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
          r.id, r.room, p_booking_date, p_start_time, p_end_time, null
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
      v_target_room, v_target_room, p_booking_date, p_start_time, p_end_time, null
    ) then
      raise exception 'El % ya está ocupado o bloqueado en ese horario.', v_room_display;
    end if;
    v_assigned_resource_id := v_target_room;
    v_assigned_seat_ids := null;
    v_label := v_room_display;
  end if;

  insert into public.bookings (
    requester_name,
    requester_email,
    purpose,
    resource_id,
    seat_ids,
    booking_date,
    start_time,
    end_time,
    status,
    reviewed_at,
    reviewed_by,
    review_note,
    staff_notified_at,
    mail_status,
    mail_error
  )
  values (
    v_requester_name,
    v_requester_email,
    v_purpose,
    v_assigned_resource_id,
    v_assigned_seat_ids,
    p_booking_date,
    p_start_time,
    p_end_time,
    'APROBADA',
    now(),
    v_staff_email,
    v_note,
    now(),
    case when v_can_mail_ugr and coalesce(p_mark_mail_queued, true) then 'EN_COLA' else 'NO_APLICA' end,
    ''
  )
  returning * into v_created;

  return jsonb_build_object(
    'id', v_created.id,
    'status', v_created.status,
    'resource_id', v_created.resource_id,
    'seat_ids', v_created.seat_ids,
    'resource_label', v_label,
    'booking_date', v_created.booking_date,
    'start_time', v_created.start_time,
    'end_time', v_created.end_time,
    'requester_name', v_created.requester_name,
    'requester_email', v_created.requester_email,
    'purpose', v_created.purpose,
    'reviewed_by', v_created.reviewed_by,
    'reviewed_at', v_created.reviewed_at,
    'mail_status', v_created.mail_status
  );
end;
$$;

-- Garantizar que encuestas y recordatorios automáticos solo consideren reservas con correo UGR válido
create or replace function public.get_bookings_due_for_feedback(
  p_limit integer default 5
)
returns table (
  booking_id uuid,
  requester_name text,
  requester_email text,
  resource_id text,
  resource_label text,
  booking_date date,
  start_time time,
  end_time time
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cfg public.feedback_config;
  v_limit integer := greatest(1, least(coalesce(p_limit, 5), 20));
  v_now timestamptz := now();
begin
  select * into v_cfg
  from public.feedback_config
  where id = 1;

  if not found or not v_cfg.enabled then
    return;
  end if;

  return query
  with eligible as (
    select distinct on (lower(b.requester_email))
      b.id as booking_id,
      b.requester_name,
      lower(trim(b.requester_email)) as requester_email,
      b.resource_id,
      case
        when coalesce(cardinality(b.seat_ids), 0) > 1 then
          (case when r.room = 'CUANTITATIVO' then 'Laboratorio cuantitativo' else 'Laboratorio cualitativo 2' end)
          || ' (' || cardinality(b.seat_ids) || ' plazas)'
        else coalesce(r.label, b.resource_id)
      end as resource_label,
      b.booking_date,
      b.start_time,
      b.end_time,
      ((b.booking_date + b.end_time) at time zone 'Europe/Madrid') as ended_at
    from public.bookings b
    left join public.resources r on r.id = b.resource_id
    where b.status = 'APROBADA'
      and public.is_valid_ugr_email(b.requester_email)
      and ((b.booking_date + b.end_time) at time zone 'Europe/Madrid') >= v_cfg.enabled_since
      and ((b.booking_date + b.end_time) at time zone 'Europe/Madrid') <= (v_now - make_interval(mins => v_cfg.delay_minutes))
      and ((b.booking_date + b.end_time) at time zone 'Europe/Madrid') >= (v_now - make_interval(hours => v_cfg.lookback_hours))
      and not exists (
        select 1
        from public.bookings b2
        where lower(b2.requester_email) = lower(b.requester_email)
          and b2.status = 'APROBADA'
          and b2.booking_date = b.booking_date
          and (
            b2.end_time > b.end_time
            or (b2.end_time = b.end_time and b2.id > b.id)
          )
      )
      and not exists (
        select 1
        from public.feedback_email_log fl
        where fl.booking_id = b.id
      )
      and not exists (
        select 1
        from public.feedback_email_log fl
        where fl.requester_email = lower(trim(b.requester_email))
          and fl.sent_at >= (v_now - make_interval(days => v_cfg.cooldown_days))
      )
    order by lower(b.requester_email), b.booking_date desc, b.end_time desc, b.id desc
  )
  select
    e.booking_id,
    e.requester_name,
    e.requester_email,
    e.resource_id,
    e.resource_label,
    e.booking_date,
    e.start_time,
    e.end_time
  from eligible e
  order by e.ended_at asc
  limit v_limit;
end;
$$;

create or replace function public.get_bookings_due_for_reminder(
  p_target_date date,
  p_limit integer default 20
)
returns table (
  booking_id uuid,
  requester_name text,
  requester_email text,
  resource_id text,
  resource_label text,
  booking_date date,
  start_time time,
  end_time time,
  purpose text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cfg public.reminder_config;
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
  v_now timestamptz := now();
begin
  if p_target_date is null then
    return;
  end if;

  select * into v_cfg
  from public.reminder_config
  where id = 1;

  if not found or not v_cfg.enabled then
    return;
  end if;

  return query
  with candidate_bookings as (
    select
      b.id as cb_booking_id,
      b.requester_name as cb_requester_name,
      lower(trim(b.requester_email)) as cb_requester_email,
      b.resource_id as cb_resource_id,
      case
        when coalesce(cardinality(b.seat_ids), 0) > 1 then
          (case when r.room = 'CUANTITATIVO' then 'Laboratorio cuantitativo' else 'Laboratorio cualitativo 2' end)
          || ' (' || cardinality(b.seat_ids) || ' plazas)'
        else coalesce(r.label, b.resource_id)
      end as cb_resource_label,
      b.booking_date as cb_booking_date,
      b.start_time as cb_start_time,
      b.end_time as cb_end_time,
      coalesce(b.purpose, '') as cb_purpose
    from public.bookings b
    left join public.resources r on r.id = b.resource_id
    where b.status = 'APROBADA'
      and public.is_valid_ugr_email(b.requester_email)
      and b.booking_date = p_target_date
      and ((b.booking_date + b.start_time) at time zone 'Europe/Madrid') > v_now
      and (((b.booking_date + b.start_time) at time zone 'Europe/Madrid') - coalesce(b.reviewed_at, b.created_at))
          >= make_interval(hours => v_cfg.min_lead_hours)
      and not exists (
        select 1
        from public.reminder_email_log rl
        where rl.requester_email = lower(trim(b.requester_email))
          and rl.booking_date = b.booking_date
      )
      and not exists (
        select 1
        from public.bookings b_recent
        where lower(trim(b_recent.requester_email)) = lower(trim(b.requester_email))
          and b_recent.status = 'APROBADA'
          and b_recent.booking_date = b.booking_date
          and coalesce(b_recent.reviewed_at, b_recent.created_at) > (v_now - interval '24 hours')
      )
  ),
  limited_users as (
    select distinct cb_requester_email
    from candidate_bookings
    order by cb_requester_email
    limit v_limit
  )
  select
    cb.cb_booking_id,
    cb.cb_requester_name,
    cb.cb_requester_email,
    cb.cb_resource_id,
    cb.cb_resource_label,
    cb.cb_booking_date,
    cb.cb_start_time,
    cb.cb_end_time,
    cb.cb_purpose
  from candidate_bookings cb
  join limited_users lu on lu.cb_requester_email = cb.cb_requester_email
  order by cb.cb_requester_email, cb.cb_start_time asc, cb.cb_booking_id asc;
end;
$$;

revoke all on function public.get_bookings_due_for_feedback(integer) from public, anon, authenticated;
grant execute on function public.get_bookings_due_for_feedback(integer) to service_role;
revoke all on function public.get_bookings_due_for_reminder(date, integer) from public, anon, authenticated;
grant execute on function public.get_bookings_due_for_reminder(date, integer) to service_role;

notify pgrst, 'reload schema';
commit;
