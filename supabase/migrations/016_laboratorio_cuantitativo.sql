begin;

-- Añade el Laboratorio cuantitativo (Aula 29) como espacio con aforo compartido de 10 plazas (Q01..Q10)
-- y modalidad de sala completa para docencia (CUANTITATIVO_DOCENCIA), en paridad con Cualitativo 2.

-- 1. Ampliar restricciones CHECK de room en resources y opening_hours
do $$
declare
  v_con record;
begin
  for v_con in
    select conname, conrelid::regclass as tbl
    from pg_constraint
    where conrelid in ('public.resources'::regclass, 'public.opening_hours'::regclass)
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%CUALITATIVO2%'
  loop
    execute format('alter table %s drop constraint if exists %I', v_con.tbl, v_con.conname);
  end loop;
end;
$$;

alter table public.resources
  add constraint resources_room_check
  check (room in ('RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO'));

alter table public.opening_hours
  add constraint opening_hours_room_check
  check (room in ('RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO'));

-- 2. Recursos del Laboratorio cuantitativo (10 puestos Q01..Q10 + sala completa docente) y horarios L-V 08:00-21:00
insert into public.resources (id, room, label, sort_order) values
  ('CUANTITATIVO_DOCENCIA', 'CUANTITATIVO', 'Laboratorio cuantitativo (sala completa para docencia)', 30),
  ('Q01', 'CUANTITATIVO', 'Laboratorio cuantitativo', 31),
  ('Q02', 'CUANTITATIVO', 'Laboratorio cuantitativo', 32),
  ('Q03', 'CUANTITATIVO', 'Laboratorio cuantitativo', 33),
  ('Q04', 'CUANTITATIVO', 'Laboratorio cuantitativo', 34),
  ('Q05', 'CUANTITATIVO', 'Laboratorio cuantitativo', 35),
  ('Q06', 'CUANTITATIVO', 'Laboratorio cuantitativo', 36),
  ('Q07', 'CUANTITATIVO', 'Laboratorio cuantitativo', 37),
  ('Q08', 'CUANTITATIVO', 'Laboratorio cuantitativo', 38),
  ('Q09', 'CUANTITATIVO', 'Laboratorio cuantitativo', 39),
  ('Q10', 'CUANTITATIVO', 'Laboratorio cuantitativo', 40)
on conflict (id) do nothing;

insert into public.opening_hours (room, iso_day, open_time, close_time, slot_minutes)
select 'CUANTITATIVO', d.iso_day, time '08:00', time '21:00', 60
from generate_series(1, 5) as d(iso_day)
on conflict (room, iso_day, open_time) do nothing;

-- 3. Restricción GiST anti-solape para sala completa docente de Cuantitativo + ampliación de checks multi-plaza
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.bookings'::regclass and conname = 'bookings_no_cuantitativo_teaching_overlap'
  ) then
    alter table public.bookings add constraint bookings_no_cuantitativo_teaching_overlap
      exclude using gist (
        booking_date with =,
        int4range(public.time_to_minutes(start_time), public.time_to_minutes(end_time), '[)') with &&,
        (case
          when resource_id = 'CUANTITATIVO_DOCENCIA' then int4range(1, 11, '[)')
          else int4range(
            substring(resource_id from '^Q([0-9]{2})$')::integer,
            substring(resource_id from '^Q([0-9]{2})$')::integer + 1,
            '[)'
          )
        end) with &&
      )
      where (status = 'APROBADA' and (resource_id = 'CUANTITATIVO_DOCENCIA' or resource_id ~ '^Q(0[1-9]|10)$'));
  end if;
end;
$$;

alter table public.bookings drop constraint if exists bookings_multi_seats_valid;
alter table public.bookings
  add constraint bookings_multi_seats_valid check (
    seat_ids is null or (
      array_ndims(seat_ids) = 1
      and cardinality(seat_ids) between 2 and 9
      and seat_ids[1] = resource_id
      and (
        (
          resource_id ~ '^C(0[1-9]|10)$'
          and seat_ids <@ array['C01','C02','C03','C04','C05','C06','C07','C08','C09','C10']
        )
        or (
          resource_id ~ '^Q(0[1-9]|10)$'
          and seat_ids <@ array['Q01','Q02','Q03','Q04','Q05','Q06','Q07','Q08','Q09','Q10']
        )
      )
    )
  );

alter table public.blocks drop constraint if exists blocks_partial_seats_valid;
alter table public.blocks
  add constraint blocks_partial_seats_valid check (
    seat_ids is null or (
      array_ndims(seat_ids) = 1
      and cardinality(seat_ids) between 1 and 9
      and (
        (
          target = 'CUALITATIVO2'
          and seat_ids <@ array['C01','C02','C03','C04','C05','C06','C07','C08','C09','C10']
        )
        or (
          target = 'CUANTITATIVO'
          and seat_ids <@ array['Q01','Q02','Q03','Q04','Q05','Q06','Q07','Q08','Q09','Q10']
        )
      )
    )
  );

-- 4. Comprobación de conflictos y triggers generalizados a Cualitativo 2 y Cuantitativo
create or replace function public.has_resource_conflict(
  p_resource_id text,
  p_room text,
  p_date date,
  p_start time,
  p_end time,
  p_ignore_booking_id uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.bookings b
    where b.status = 'APROBADA'
      and (
        b.resource_id = p_resource_id
        or (b.seat_ids is not null and p_resource_id = any(b.seat_ids))
        or (p_room = 'CUALITATIVO2' and (
          b.resource_id = 'CUALITATIVO2_DOCENCIA'
          or (
            p_resource_id = 'CUALITATIVO2_DOCENCIA'
            and (b.resource_id ~ '^C(0[1-9]|10)$' or (b.seat_ids is not null and b.resource_id ~ '^C(0[1-9]|10)$'))
          )
        ))
        or (p_room = 'CUANTITATIVO' and (
          b.resource_id = 'CUANTITATIVO_DOCENCIA'
          or (
            p_resource_id = 'CUANTITATIVO_DOCENCIA'
            and (b.resource_id ~ '^Q(0[1-9]|10)$' or (b.seat_ids is not null and b.resource_id ~ '^Q(0[1-9]|10)$'))
          )
        ))
      )
      and b.booking_date = p_date
      and b.start_time < p_end
      and p_start < b.end_time
      and (p_ignore_booking_id is null or b.id <> p_ignore_booking_id)
  )
  or exists (
    select 1
    from public.blocks bl
    where bl.block_date = p_date
      and bl.start_time < p_end
      and p_start < bl.end_time
      and (
        (bl.target in (p_resource_id, p_room) and (
          bl.seat_ids is null
          or p_resource_id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA')
          or p_resource_id = any(bl.seat_ids)
        ))
        or (p_resource_id = 'CUALITATIVO2_DOCENCIA' and bl.target ~ '^C(0[1-9]|10)$')
        or (p_resource_id = 'CUANTITATIVO_DOCENCIA' and bl.target ~ '^Q(0[1-9]|10)$')
      )
  );
$$;

revoke all on function public.has_resource_conflict(text, text, date, time, time, uuid) from public, anon, authenticated;

create or replace function public.check_cualitativo2_booking_seats()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_seat text;
  v_room text;
begin
  if new.resource_id = 'CUALITATIVO2_DOCENCIA' or new.resource_id ~ '^C(0[1-9]|10)$' then
    v_room := 'CUALITATIVO2';
  elsif new.resource_id = 'CUANTITATIVO_DOCENCIA' or new.resource_id ~ '^Q(0[1-9]|10)$' then
    v_room := 'CUANTITATIVO';
  end if;

  if v_room is not null then
    perform pg_advisory_xact_lock(
      hashtext('polisociolab:room:' || v_room || ':' || new.booking_date::text)
    );
  end if;

  if new.seat_ids is not null and (
    select count(distinct s) <> cardinality(new.seat_ids)
    from unnest(new.seat_ids) as seats(s)
  ) then
    raise exception 'La reserva debe asignar plazas diferentes.';
  end if;

  if new.status = 'APROBADA' and new.seat_ids is not null and v_room is not null then
    foreach v_seat in array new.seat_ids loop
      if public.has_resource_conflict(
        v_seat, v_room, new.booking_date, new.start_time, new.end_time, new.id
      ) then
        raise exception 'Al menos una de las plazas solicitadas ya está ocupada o bloqueada en ese horario.';
      end if;
    end loop;
  end if;

  return new;
end;
$$;

revoke all on function public.check_cualitativo2_booking_seats() from public, anon, authenticated;

create or replace function public.lock_cualitativo2_block()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.target = 'CUALITATIVO2' or new.target ~ '^C(0[1-9]|10)$' then
    perform pg_advisory_xact_lock(hashtext('polisociolab:room:CUALITATIVO2:' || new.block_date::text));
  elsif new.target = 'CUANTITATIVO' or new.target ~ '^Q(0[1-9]|10)$' then
    perform pg_advisory_xact_lock(hashtext('polisociolab:room:CUANTITATIVO:' || new.block_date::text));
  end if;

  if new.seat_ids is not null and (
    select count(distinct seat) <> cardinality(new.seat_ids)
    from unnest(new.seat_ids) as seats(seat)
  ) then
    raise exception 'El bloqueo debe usar plazas diferentes.';
  end if;
  return new;
end;
$$;

revoke all on function public.lock_cualitativo2_block() from public, anon, authenticated;

-- 5. Bloqueo parcial de plazas genérico (Cualitativo 2 y Cuantitativo)
create or replace function public.create_room_seat_block(
  p_room text,
  p_count integer,
  p_date date,
  p_start time,
  p_end time,
  p_reason text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seat_regex text;
  v_seat_ids text[];
  v_id uuid;
begin
  if not public.is_staff() then
    raise exception 'Solo el personal autorizado puede crear bloqueos.' using errcode = '42501';
  end if;

  if p_room = 'CUALITATIVO2' then
    v_seat_regex := '^C(0[1-9]|10)$';
  elsif p_room = 'CUANTITATIVO' then
    v_seat_regex := '^Q(0[1-9]|10)$';
  else
    raise exception 'Los bloqueos parciales de plazas solo aplican a Cualitativo 2 y Cuantitativo.';
  end if;

  if p_count is null or p_count not between 1 and 9 then
    raise exception 'Selecciona entre 1 y 9 plazas para un bloqueo parcial.';
  end if;

  if p_date is null or p_start is null or p_end is null or p_end <= p_start then
    raise exception 'Indica una fecha y una hora de fin posterior a la de inicio.';
  end if;

  perform pg_advisory_xact_lock(hashtext('polisociolab:room:' || p_room || ':' || p_date::text));

  select array_agg(available.id order by available.sort_order, available.id)
  into v_seat_ids
  from (
    select r.id, r.sort_order
    from public.resources r
    where r.room = p_room
      and r.id ~ v_seat_regex
      and r.active
      and not public.has_resource_conflict(r.id, r.room, p_date, p_start, p_end)
    order by r.sort_order desc, r.id desc
    limit p_count
  ) available;

  if coalesce(cardinality(v_seat_ids), 0) < p_count then
    raise exception 'Solo hay % plazas libres durante toda la franja elegida.', coalesce(cardinality(v_seat_ids), 0);
  end if;

  insert into public.blocks (target, seat_ids, block_date, start_time, end_time, reason)
  values (p_room, v_seat_ids, p_date, p_start, p_end, coalesce(p_reason, ''))
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.create_room_seat_block(text, integer, date, time, time, text) from public, anon;
grant execute on function public.create_room_seat_block(text, integer, date, time, time, text) to authenticated;

create or replace function public.create_cualitativo2_seat_block(
  p_count integer,
  p_date date,
  p_start time,
  p_end time,
  p_reason text default ''
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select public.create_room_seat_block('CUALITATIVO2', p_count, p_date, p_start, p_end, p_reason);
$$;

revoke all on function public.create_cualitativo2_seat_block(integer, date, time, time, text) from public, anon;
grant execute on function public.create_cualitativo2_seat_block(integer, date, time, time, text) to authenticated;

-- 6. Disponibilidad pública (incluye festivos, cierre de Navidad y sala completa docente en ambos labs de 10 plazas)
create or replace function public.get_public_availability(p_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_now_madrid timestamp := timezone('Europe/Madrid', now());
  v_today date := v_now_madrid::date;
  v_now_time time := v_now_madrid::time;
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
      where v_date > v_today or start_time > v_now_time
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

-- 7. Solicitud de reserva (soporta aforo compartido de 10 plazas y docencia en Cualitativo 2 y Cuantitativo)
drop function if exists public.submit_booking_request(text, text, text, date, time, integer, text);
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
  v_now_madrid timestamp := timezone('Europe/Madrid', now());
  v_today date := v_now_madrid::date;
  v_now_time time := v_now_madrid::time;
  v_last_date date := v_today + 60;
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

  if p_date = v_today and p_start_time <= v_now_time then
    raise exception 'Ese turno ya ha comenzado.';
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

-- 8. Resolución de solicitudes (reasignación automática de plazas libres en Cualitativo 2 y Cuantitativo)
create or replace function public.resolve_booking(
  p_booking_id uuid,
  p_decision text,
  p_note text default ''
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
  v_resource public.resources;
  v_is_pooled_room boolean;
  v_teaching_id text;
  v_room_display text;
  v_assigned_resource_id text;
  v_assigned_seat_ids text[];
  v_requested_seats integer;
  v_has_multi_conflict boolean := false;
  v_seat text;
  v_label text;
begin
  if not public.is_staff() then
    raise exception 'Acceso reservado al personal autorizado.';
  end if;

  if p_decision not in ('APROBADA', 'RECHAZADA', 'CANCELADA') then
    raise exception 'Decisión no válida.';
  end if;

  select * into v_booking
  from public.bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'No se encontró la solicitud.';
  end if;

  select * into v_resource
  from public.resources
  where id = v_booking.resource_id;

  v_is_pooled_room := v_resource.room in ('CUALITATIVO2', 'CUANTITATIVO');
  v_teaching_id := case
    when v_resource.room = 'CUALITATIVO2' then 'CUALITATIVO2_DOCENCIA'
    when v_resource.room = 'CUANTITATIVO' then 'CUANTITATIVO_DOCENCIA'
    else null
  end;
  v_room_display := case
    when v_resource.room = 'CUALITATIVO2' then 'Laboratorio cualitativo 2'
    when v_resource.room = 'CUANTITATIVO' then 'Laboratorio cuantitativo'
    else v_resource.label
  end;

  v_assigned_resource_id := v_booking.resource_id;
  v_assigned_seat_ids := v_booking.seat_ids;

  if p_decision in ('APROBADA', 'RECHAZADA') and v_booking.status <> 'PENDIENTE' then
    raise exception 'Esta solicitud ya fue resuelta (%).', v_booking.status;
  end if;

  if p_decision = 'CANCELADA' and v_booking.status <> 'APROBADA' then
    raise exception 'Solo se pueden cancelar reservas previamente aprobadas.';
  end if;

  if p_decision = 'APROBADA' then
    perform pg_advisory_xact_lock(
      hashtext('polisociolab:room:' || v_resource.room || ':' || v_booking.booking_date::text)
    );

    if v_resource.id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA') and not v_resource.active then
      raise exception 'La solicitud de sala completa está deshabilitada.';
    end if;

    if v_booking.booking_date < v_today
       or (v_booking.booking_date = v_today and v_booking.start_time <= v_now_time) then
      raise exception 'El turno ya ha comenzado y no se puede aprobar.';
    end if;

    if not public.range_within_opening_hours(
      v_resource.room, v_booking.booking_date, v_booking.start_time, v_booking.end_time
    ) then
      raise exception 'El turno ya no figura en el horario de apertura.';
    end if;

    if v_booking.seat_ids is not null and v_is_pooled_room then
      v_requested_seats := cardinality(v_booking.seat_ids);
      foreach v_seat in array v_booking.seat_ids loop
        if public.has_resource_conflict(
          v_seat, v_resource.room, v_booking.booking_date,
          v_booking.start_time, v_booking.end_time, v_booking.id
        ) then
          v_has_multi_conflict := true;
          exit;
        end if;
      end loop;

      if v_has_multi_conflict then
        select array_agg(avail.id order by avail.sort_order)
        into v_assigned_seat_ids
        from (
          select r.id, r.sort_order
          from public.resources r
          where r.room = v_resource.room
            and r.active = true
            and r.id <> v_teaching_id
            and not public.has_resource_conflict(
              r.id, r.room, v_booking.booking_date,
              v_booking.start_time, v_booking.end_time, v_booking.id
            )
          order by r.sort_order asc
          limit v_requested_seats
        ) avail;

        if coalesce(cardinality(v_assigned_seat_ids), 0) < v_requested_seats then
          raise exception 'Solo quedan % plazas libres en ese horario; no se pueden aprobar las % plazas solicitadas.',
            coalesce(cardinality(v_assigned_seat_ids), 0),
            v_requested_seats;
        end if;

        v_assigned_resource_id := v_assigned_seat_ids[1];
      end if;
    elsif public.has_resource_conflict(
      v_assigned_resource_id, v_resource.room, v_booking.booking_date,
      v_booking.start_time, v_booking.end_time, v_booking.id
    ) then
      if v_resource.id in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA') then
        raise exception 'No se puede aprobar la sala completa. Hay una reserva o un bloqueo que coincide con el turno.';
      elsif v_is_pooled_room then
        select r.id into v_assigned_resource_id
        from public.resources r
        where r.room = v_resource.room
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
      else
        raise exception 'El laboratorio ya está ocupado o bloqueado en ese horario.';
      end if;
    end if;
  end if;

  update public.bookings
  set resource_id = v_assigned_resource_id,
      seat_ids = v_assigned_seat_ids,
      status = p_decision,
      reviewed_at = now(),
      reviewed_by = v_staff_email,
      review_note = v_clean_note,
      mail_status = 'EN_COLA',
      mail_error = ''
  where id = v_booking.id
  returning * into v_booking;

  v_label := case
    when v_booking.seat_ids is not null then
      v_room_display || ' (' || cardinality(v_booking.seat_ids) || ' plazas)'
    else v_resource.label
  end;

  return jsonb_build_object(
    'id', v_booking.id,
    'status', v_booking.status,
    'resource_label', v_label,
    'requester_email', v_booking.requester_email,
    'mail_status', v_booking.mail_status
  );
end;
$$;

revoke all on function public.resolve_booking(uuid, text, text) from public, anon;
grant execute on function public.resolve_booking(uuid, text, text) to authenticated;

-- 9. Mis reservas (soporta CUANTITATIVO_DOCENCIA como 10 plazas)
create or replace function public.get_my_bookings()
returns table (
  id uuid,
  resource_id text,
  seat_count integer,
  booking_date date,
  start_time time,
  end_time time,
  status text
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
    b.status
  from public.bookings b
  where (select public.is_verified_go_ugr_user())
    and lower(b.requester_email) = (select lower(auth.jwt() ->> 'email'));
$$;

revoke all on function public.get_my_bookings() from public, anon;
grant execute on function public.get_my_bookings() to authenticated;

-- 10. Estado del sistema (incluye Laboratorio cuantitativo)
create or replace function public.get_admin_system_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  madrid_now timestamp := now() at time zone 'Europe/Madrid';
  local_day date := madrid_now::date;
  local_time time := madrid_now::time;
  holiday text;
  rooms jsonb;
  mail jsonb;
begin
  if not public.is_staff() then
    raise exception 'Se requiere una cuenta autorizada de personal.' using errcode = '42501';
  end if;

  holiday := public.get_active_holiday(local_day);

  with room_names(room, position) as (
    values ('RADIO', 1), ('CUALITATIVO1', 2), ('CUALITATIVO2', 3), ('CUANTITATIVO', 4)
  ), seat_state as (
    select r.room,
      exists (
        select 1 from public.blocks bl
        where bl.block_date = local_day and local_time >= bl.start_time and local_time < bl.end_time
          and bl.target in (r.id, r.room)
          and (bl.seat_ids is null or r.id = any(bl.seat_ids))
      ) as blocked,
      exists (
        select 1 from public.bookings b
        where b.status = 'APROBADA' and b.booking_date = local_day
          and local_time >= b.start_time and local_time < b.end_time
          and (b.resource_id = r.id or r.id = any(b.seat_ids))
      ) as booked,
      exists (
        select 1 from public.bookings b
        where (
            (r.room = 'CUALITATIVO2' and b.resource_id = 'CUALITATIVO2_DOCENCIA')
            or (r.room = 'CUANTITATIVO' and b.resource_id = 'CUANTITATIVO_DOCENCIA')
          )
          and b.status = 'APROBADA' and b.booking_date = local_day
          and local_time >= b.start_time and local_time < b.end_time
      ) as teaching
    from public.resources r
    where r.active and r.id not in ('CUALITATIVO2_DOCENCIA', 'CUANTITATIVO_DOCENCIA')
  )
  select jsonb_agg(jsonb_build_object(
    'room', rm.room,
    'open', holiday is null and exists (
      select 1 from public.opening_hours oh
      where oh.room = rm.room and oh.iso_day = extract(isodow from local_day)
        and local_time >= oh.open_time and local_time < oh.close_time
    ),
    'total', counts.total, 'free', counts.free, 'blocked', counts.blocked,
    'booked', counts.booked, 'teaching', counts.teaching
  ) order by rm.position) into rooms
  from room_names rm
  cross join lateral (
    select count(*) as total,
      count(*) filter (where not blocked and not booked and not teaching) as free,
      count(*) filter (where blocked) as blocked,
      count(*) filter (where not blocked and (booked or teaching)) as booked,
      coalesce(bool_or(teaching), false) as teaching
    from seat_state s where s.room = rm.room
  ) counts;

  select jsonb_build_object(
    'sent', coalesce(sum(m.sent), 0),
    'failed', coalesce(sum(m.failed), 0)
  ) into mail
  from public.mail_daily_totals m where m.day = local_day;

  return jsonb_build_object(
    'checked_at', now(), 'holiday', holiday, 'rooms', rooms, 'mail', mail,
    'database_bytes', (select sum(pg_database_size(datname)) from pg_database)
  );
end;
$$;

revoke all on function public.get_admin_system_status() from public, anon;
grant execute on function public.get_admin_system_status() to authenticated;

notify pgrst, 'reload schema';
commit;
