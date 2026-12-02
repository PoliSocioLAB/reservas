begin;

-- Cierre recurrente por defecto todos los años del 24 de diciembre al 6 de enero (ambos incluidos).
-- Si el personal desactiva explícitamente un día concreto en public.holidays (active = false),
-- ese día podrá abrirse excepcionalmente sin perder el cierre del resto de fechas.
create or replace function public.is_default_christmas_closure(p_date date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (extract(month from p_date) = 12 and extract(day from p_date) >= 24)
      or (extract(month from p_date) = 1 and extract(day from p_date) <= 6);
$$;

revoke all on function public.is_default_christmas_closure(date) from public, anon, authenticated;

create or replace function public.get_active_holiday(p_date date)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row record;
begin
  select h.name, h.active
  into v_row
  from public.holidays h
  where h.holiday_date = p_date
  limit 1;

  if found then
    return case when v_row.active then v_row.name else null end;
  end if;

  if public.is_default_christmas_closure(p_date) then
    return 'Vacaciones de Navidad';
  end if;

  return null;
end;
$$;

revoke all on function public.get_active_holiday(date) from public, anon, authenticated;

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
              )
              and b.booking_date = v_date
              and b.start_time < s.end_time
              and s.start_time < b.end_time
          ) as is_booked
        from public.resources r
        where r.active = true
          and r.room = s.room
          and r.id <> 'CUALITATIVO2_DOCENCIA'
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

-- Precarga visible en admin.html para las Navidades de 2026 y 2027 (sin pisar festivos oficiales).
insert into public.holidays (holiday_date, name, scope, source, active)
select d::date, 'Vacaciones de Navidad', 'FACULTAD', 'API', true
from (
  select generate_series('2026-12-24'::date, '2027-01-06'::date, interval '1 day') as d
  union all
  select generate_series('2027-12-24'::date, '2028-01-06'::date, interval '1 day') as d
) x
on conflict (holiday_date) do nothing;

notify pgrst, 'reload schema';
commit;
