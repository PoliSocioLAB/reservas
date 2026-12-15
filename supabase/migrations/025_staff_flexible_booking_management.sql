begin;

-- Gestión flexible de reservas para el personal autorizado (panel de gestión y calendario):
-- 1) staff_update_booking: permite modificar solicitante (nombre y correo UGR), fecha, hora de inicio/fin
--    (incluso en intervalos de 30 min), laboratorio, número de plazas o sala completa, actividad y nota,
--    conservando los puestos asignados cuando siguen libres y manteniendo íntegras las reglas de solape.
-- 2) staff_create_booking: permite al personal crear una reserva aprobada directamente (p. ej. desde el calendario
--    al hacer clic en una franja libre o mediante «Nueva reserva»).
-- Ambas funciones exigen public.is_staff() y quedan revocadas para anon/public (conserjería sigue solo lectura).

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

  -- Validar estado destino y reapertura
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

  v_requester_email := lower(trim(coalesce(nullif(p_requester_email, ''), v_booking.requester_email)));
  if not public.is_valid_ugr_email(v_requester_email) then
    raise exception 'El correo debe pertenecer a la Universidad de Granada (@go.ugr.es, @correo.ugr.es o @ugr.es).';
  end if;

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
    if coalesce(p_mark_mail_queued, true) and length(v_note) < 5 then
      raise exception 'Escribe un mensaje para el solicitante (mínimo 5 caracteres) al reabrir una reserva cerrada.';
    end if;
  end if;

  -- Evitar dejar la reserva en el pasado (permite editar turnos en curso o mover turnos caducados a una fecha futura)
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

  -- Bloqueos de transacción ordenados deterministamente para evitar interbloqueos entre salas o fechas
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
    -- Mantener como PENDIENTE (asignación nominal de recurso y plazas)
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
        when v_final_status = 'APROBADA' and coalesce(p_mark_mail_queued, true) then 'EN_COLA'
        else mail_status
      end,
      mail_error = case
        when v_final_status = 'APROBADA' and coalesce(p_mark_mail_queued, true) then ''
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

revoke all on function public.staff_update_booking(
  uuid, text, integer, date, time, time, text, text, text, text, text, boolean, boolean
) from public, anon;
grant execute on function public.staff_update_booking(
  uuid, text, integer, date, time, time, text, text, text, text, text, boolean, boolean
) to authenticated;

create or replace function public.staff_create_booking(
  p_target_room text,
  p_booking_date date,
  p_start_time time,
  p_end_time time,
  p_requester_name text,
  p_requester_email text,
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
  if not public.is_valid_ugr_email(v_requester_email) then
    raise exception 'El correo debe pertenecer a la Universidad de Granada (@go.ugr.es, @correo.ugr.es o @ugr.es).';
  end if;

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
    case when coalesce(p_mark_mail_queued, true) then 'EN_COLA' else 'NO_APLICA' end,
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

revoke all on function public.staff_create_booking(
  text, date, time, time, text, text, integer, text, text, boolean
) from public, anon;
grant execute on function public.staff_create_booking(
  text, date, time, time, text, text, integer, text, text, boolean
) to authenticated;

notify pgrst, 'reload schema';
commit;
