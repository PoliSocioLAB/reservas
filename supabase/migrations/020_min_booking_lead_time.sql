begin;

-- Exige al menos 1 hora de antelación (hora de Europe/Madrid) para mostrar
-- turnos reservables en el portal y para aceptar nuevas solicitudes de reserva.

-- 1. Disponibilidad pública: solo devuelve turnos que comiencen en >= 1 hora
create or replace function public.get_public_availability(p_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_now_madrid timestamp := timezone('Europe/Madrid', v_now);
  v_today date := v_now_madrid::date;
  v_min_slot_start timestamptz := v_now + interval '1 hour';
  v_last_date date := v_today + 60;
  v_date date := coalesce(p_date, v_today);
  v_iso_day smallint;
  v_holiday_name text;
  v_holidays jsonb;
  v_slots jsonb;
  v_can_request_whole_room boolean;
begin
  if not public.is_verified_go_ugr_user() then
    raise exception 'Inicia sesión con tu cuenta institucional de Google (@go.ugr.es) para consultar la disponibilidad.';
  end if;

  if v_date < v_today or v_date > v_last_date then
    raise exception 'Selecciona una fecha dentro de los próximos 60 días.';
  end if;

  v_can_request_whole_room := public.can_request_teaching_room();
  v_iso_day := extract(isodow from v_date)::smallint;
  v_holiday_name := public.get_active_holiday(v_date);

  with window_dates as (
    select gs::date as d
    from generate_series(v_today - 7, v_last_date + 31, interval '1 day') as gs
  ),
  effective_holidays as (
    select
      wd.d as holiday_date,
      public.get_active_holiday(wd.d) as name
    from window_dates wd
  )
  select coalesce(
    jsonb_object_agg(to_char(eh.holiday_date, 'YYYY-MM-DD'), eh.name),
    '{}'::jsonb
  )
  into v_holidays
  from effective_holidays eh
  where eh.name is not null;

  if v_holiday_name is not null then
    v_slots := '[]'::jsonb;
  else
    with generated_slots as (
      select
        oh.room,
        (time '00:00' + make_interval(mins => gs.m)) as start_time,
        (time '00:00' + make_interval(mins => gs.m + oh.slot_minutes)) as end_time
      from public.opening_hours oh
      cross join lateral generate_series(
        public.time_to_minutes(oh.open_time),
        public.time_to_minutes(oh.close_time) - oh.slot_minutes,
        oh.slot_minutes
      ) as gs(m)
      where oh.iso_day = v_iso_day
    ),
    open_slots as (
      select *
      from generated_slots
      where ((v_date + start_time) at time zone 'Europe/Madrid') >= v_min_slot_start
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'room', s.room,
          'date', to_char(v_date, 'YYYY-MM-DD'),
          'start', to_char(s.start_time, 'HH24:MI'),
          'end', to_char(s.end_time, 'HH24:MI'),
          'available', rs.available,
          'booked_count', rs.booked_count,
          'blocked_count', rs.blocked_count,
          'whole_room_available', case
            when v_can_request_whole_room and s.room = 'CUALITATIVO2'
              then not public.has_resource_conflict(
                'CUALITATIVO2_DOCENCIA', s.room, v_date, s.start_time, s.end_time
              )
            when v_can_request_whole_room and s.room = 'CUANTITATIVO'
              then not public.has_resource_conflict(
                'CUANTITATIVO_DOCENCIA', s.room, v_date, s.start_time, s.end_time
              )
            else false
          end
        )
        order by s.start_time, s.room
      ),
      '[]'::jsonb
    )
    into v_slots
    from open_slots s
    cross join lateral (
      with resource_states as (
        select
          r.id,
          r.sort_order,
          exists (
            select 1
            from public.blocks bl
            where bl.block_date = v_date
              and bl.start_time < s.end_time
              and s.start_time < bl.end_time
              and bl.target in (r.id, r.room)
              and (bl.seat_ids is null or r.id = any(bl.seat_ids))
          ) as is_blocked,
          exists (
            select 1
            from public.bookings b
            where b.status = 'APROBADA'
              and (
                b.resource_id = r.id
                or (b.seat_ids is not null and r.id = any(b.seat_ids))
                or (r.room = 'CUALITATIVO2' and b.resource_id = 'CUALITATIVO2_DOCENCIA')
                or (r.room = 'CUANTITATIVO' and b.resource_id = 'CUANTITATIVO_DOCENCIA')
              )
              and b.booking_date = v_date
              and b.start_time < s.end_time
              and s.start_time < b.end_time
          ) as is_booked
        from public.resources r
        where r.active = true
          and r.room = s.room
          and r.id not in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA')
      )
      select
        coalesce(
          jsonb_agg(id order by sort_order) filter (where not is_blocked and not is_booked),
          '[]'::jsonb
        ) as available,
        count(*) filter (where not is_blocked and is_booked)::integer as booked_count,
        count(*) filter (where is_blocked)::integer as blocked_count
      from resource_states
    ) rs;
  end if;

  return jsonb_build_object(
    'date', to_char(v_date, 'YYYY-MM-DD'),
    'today', to_char(v_today, 'YYYY-MM-DD'),
    'last_date', to_char(v_last_date, 'YYYY-MM-DD'),
    'can_request_whole_room', v_can_request_whole_room,
    'holiday_name', v_holiday_name,
    'holidays', v_holidays,
    'slots', v_slots
  );
end;
$$;

revoke all on function public.get_public_availability(date) from public, anon;
grant execute on function public.get_public_availability(date) to authenticated;

-- 2. Solicitud de reserva: rechaza cualquier turno con menos de 1 hora de antelación
create or replace function public.submit_booking_request(
  p_name text,
  p_email text,
  p_resource_id text,
  p_date date,
  p_start_time time,
  p_hours integer default 1,
  p_purpose text default '',
  p_seat_count integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_now timestamptz := now();
  v_now_madrid timestamp := timezone('Europe/Madrid', v_now);
  v_today date := v_now_madrid::date;
  v_last_date date := v_today + 60;
  v_slot_start timestamptz;
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_google_name text;
  v_name text;
  v_purpose text := left(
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
  v_room text;
  v_is_pooled_room boolean;
  v_teaching_id text;
  v_room_display text;
  v_seat_count integer := coalesce(p_seat_count, 1);
  v_effective_resource_id text := p_resource_id;
  v_seat_ids text[] := null;
  v_resource record;
  v_resource_label text;
  v_end_minutes integer;
  v_end_time time;
  v_pending_count integer;
  v_daily_count integer;
  v_created public.bookings;
begin
  if not public.is_verified_go_ugr_user() then
    raise exception 'Debes iniciar sesión con tu cuenta de Google (@go.ugr.es) para solicitar una reserva.';
  end if;

  if not public.is_valid_go_ugr_email(v_email) then
    raise exception 'Solo se permiten reservas con cuentas institucionales @go.ugr.es.';
  end if;

  perform pg_advisory_xact_lock(hashtext('polisociolab:booking:' || v_email));

  select left(
    trim(
      regexp_replace(
        coalesce(i.identity_data ->> 'full_name', i.identity_data ->> 'name', ''),
        E'[\\x00-\\x1F\\x7F]+',
        ' ',
        'g'
      )
    ),
    120
  )
  into v_google_name
  from auth.identities i
  where i.user_id = auth.uid()
    and i.provider = 'google'
    and lower(coalesce(i.identity_data ->> 'email', i.email, '')) = v_email
  order by i.updated_at desc nulls last
  limit 1;

  if length(coalesce(v_google_name, '')) >= 2 then
    v_name := v_google_name;
  else
    v_name := left(split_part(v_email, '@', 1), 120);
  end if;

  if length(v_name) < 2 then
    raise exception 'No se pudo obtener tu nombre desde la cuenta @go.ugr.es.';
  end if;

  if length(v_purpose) < 3 then
    raise exception 'Indica brevemente el motivo o la asignatura de la reserva.';
  end if;

  if p_hours is null or p_hours < 1 or p_hours > 6 then
    raise exception 'La duración debe estar entre 1 y 6 horas.';
  end if;

  if v_seat_count < 1 or v_seat_count > 10 then
    raise exception 'El número de plazas debe estar entre 1 y 10.';
  end if;

  if p_date is null or p_date < v_today or p_date > v_last_date then
    raise exception 'Selecciona una fecha dentro de los próximos 60 días.';
  end if;

  if p_start_time is null or extract(second from p_start_time) <> 0 then
    raise exception 'La hora de inicio seleccionada no es válida.';
  end if;

  v_slot_start := (p_date + p_start_time) at time zone 'Europe/Madrid';

  if v_slot_start <= v_now then
    raise exception 'Ese turno ya ha comenzado.';
  end if;

  if v_slot_start < v_now + interval '1 hour' then
    raise exception 'Las reservas deben solicitarse con al menos 1 hora de antelación.';
  end if;

  v_end_minutes := public.time_to_minutes(p_start_time) + (p_hours * 60);
  if v_end_minutes > 24 * 60 - 1 then
    raise exception 'La duración seleccionada supera el horario de cierre.';
  end if;
  v_end_time := time '00:00' + make_interval(mins => v_end_minutes);

  if p_resource_id in ('CUALITATIVO2', 'CUANTITATIVO') then
    v_room := p_resource_id;
  else
    select room into v_room
    from public.resources
    where id = p_resource_id and active = true;
  end if;

  if v_room is null then
    raise exception 'El espacio seleccionado no es válido.';
  end if;

  v_is_pooled_room := v_room in ('CUALITATIVO2', 'CUANTITATIVO');
  v_teaching_id := case
    when v_room = 'CUALITATIVO2' then 'CUALITATIVO2_DOCENCIA'
    when v_room = 'CUANTITATIVO' then 'CUANTITATIVO_DOCENCIA'
    else null
  end;
  v_room_display := case
    when v_room = 'CUALITATIVO2' then 'Laboratorio cualitativo 2'
    when v_room = 'CUANTITATIVO' then 'Laboratorio cuantitativo'
    when v_room = 'CUALITATIVO1' then 'Laboratorio cualitativo 1'
    else 'Laboratorio de radio'
  end;

  if not v_is_pooled_room and v_seat_count > 1 then
    raise exception 'La selección de varias plazas solo está disponible en los laboratorios de aforo compartido.';
  end if;

  if (v_effective_resource_id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA') or v_seat_count > 1)
     and not public.can_request_teaching_room() then
    raise exception 'La reserva de varias plazas o de la sala completa está reservada al personal de la UGR.';
  end if;

  if v_is_pooled_room and v_seat_count = 10 then
    v_effective_resource_id := v_teaching_id;
  end if;

  if not public.range_within_opening_hours(v_room, p_date, p_start_time, v_end_time) then
    raise exception 'El horario o la duración seleccionada está fuera del horario de apertura del laboratorio.';
  end if;

  if v_is_pooled_room then
    perform pg_advisory_xact_lock(hashtext('polisociolab:room:' || v_room || ':' || p_date::text));
  end if;

  if v_is_pooled_room and v_effective_resource_id <> v_teaching_id then
    if v_seat_count > 1 then
      select array_agg(chosen.id order by chosen.sort_order)
      into v_seat_ids
      from (
        select r.id, r.sort_order
        from public.resources r
        where r.room = v_room
          and r.active = true
          and r.id <> v_teaching_id
          and not public.has_resource_conflict(r.id, r.room, p_date, p_start_time, v_end_time)
        order by (
          select count(*)
          from public.bookings b
          where (b.resource_id = r.id or (b.seat_ids is not null and r.id = any(b.seat_ids)))
            and b.status = 'PENDIENTE'
            and b.booking_date = p_date
            and b.start_time < v_end_time
            and p_start_time < b.end_time
        ) asc, r.sort_order asc
        limit v_seat_count
      ) chosen;

      if coalesce(cardinality(v_seat_ids), 0) < v_seat_count then
        raise exception 'Solo hay % plazas libres durante todo el horario seleccionado.', coalesce(cardinality(v_seat_ids), 0);
      end if;

      select * into v_resource
      from public.resources
      where id = v_seat_ids[1];
      v_resource_label := v_room_display || ' (' || v_seat_count || ' plazas)';
    else
      select r.* into v_resource
      from public.resources r
      where r.room = v_room
        and r.active = true
        and r.id <> v_teaching_id
        and not public.has_resource_conflict(r.id, r.room, p_date, p_start_time, v_end_time)
      order by (
        select count(*)
        from public.bookings b
        where (b.resource_id = r.id or (b.seat_ids is not null and r.id = any(b.seat_ids)))
          and b.status = 'PENDIENTE'
          and b.booking_date = p_date
          and b.start_time < v_end_time
          and p_start_time < b.end_time
      ) asc, r.sort_order asc
      limit 1;

      if not found then
        raise exception 'El % ya ha alcanzado su aforo máximo de 10 plazas en parte de ese horario.', v_room_display;
      end if;
      v_resource_label := v_resource.label;
    end if;
  else
    select * into v_resource
    from public.resources
    where id = v_effective_resource_id and active = true;

    if not found then
      raise exception 'El espacio seleccionado no está disponible.';
    end if;

    if public.has_resource_conflict(v_resource.id, v_resource.room, p_date, p_start_time, v_end_time) then
      if v_effective_resource_id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA') then
        raise exception 'La sala completa ya no está disponible en todo el horario seleccionado.';
      end if;
      raise exception 'El laboratorio ya está ocupado o bloqueado en parte de ese horario.';
    end if;
    v_resource_label := v_resource.label;
  end if;

  if exists (
    select 1
    from public.bookings b
    where lower(b.requester_email) = v_email
      and b.status in ('PENDIENTE', 'APROBADA')
      and b.booking_date = p_date
      and b.start_time < v_end_time
      and p_start_time < b.end_time
  ) then
    raise exception 'Ya tienes una solicitud pendiente o aprobada que coincide con ese horario.';
  end if;

  select count(*) into v_pending_count
  from public.bookings
  where lower(requester_email) = v_email
    and status = 'PENDIENTE'
    and booking_date >= v_today;

  if v_pending_count >= 10 then
    raise exception 'Has alcanzado el máximo de solicitudes pendientes simultáneas. Espera a que la Facultad resuelva las actuales.';
  end if;

  select count(*) into v_daily_count
  from public.bookings
  where lower(requester_email) = v_email
    and created_at >= now() - interval '24 hours';

  if v_daily_count >= 20 then
    raise exception 'Has alcanzado el límite diario de solicitudes. Inténtalo de nuevo mañana.';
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
    status
  )
  values (
    v_name,
    v_email,
    v_purpose,
    v_resource.id,
    v_seat_ids,
    p_date,
    p_start_time,
    v_end_time,
    'PENDIENTE'
  )
  returning * into v_created;

  return jsonb_build_object(
    'id', v_created.id,
    'resource_id', v_created.resource_id,
    'resource_label', v_resource_label,
    'seat_count', case
      when v_created.resource_id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA') then 10
      else coalesce(cardinality(v_created.seat_ids), 1)
    end,
    'requester_name', v_created.requester_name,
    'requester_email', v_created.requester_email,
    'date', to_char(v_created.booking_date, 'YYYY-MM-DD'),
    'start', to_char(v_created.start_time, 'HH24:MI'),
    'end', to_char(v_created.end_time, 'HH24:MI'),
    'status', v_created.status
  );
end;
$$;

revoke all on function public.submit_booking_request(text, text, text, date, time, integer, text, integer) from public, anon;
grant execute on function public.submit_booking_request(text, text, text, date, time, integer, text, integer) to authenticated;

commit;
