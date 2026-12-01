begin;

-- Calendario de festivos (España, Andalucía, Granada ciudad y Facultad/UGR).
-- Cualquier fecha con active = true cierra los laboratorios ese día en disponibilidad y reservas.
create table if not exists public.holidays (
  holiday_date date primary key,
  name text not null check (length(trim(name)) between 2 and 120),
  scope text not null default 'FACULTAD' check (scope in ('NACIONAL', 'ANDALUCIA', 'GRANADA', 'FACULTAD')),
  source text not null default 'MANUAL' check (source in ('API', 'MANUAL')),
  active boolean not null default true,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.holidays enable row level security;

drop policy if exists "holidays_select_authenticated" on public.holidays;
create policy "holidays_select_authenticated"
  on public.holidays
  for select
  to authenticated
  using (
    public.is_staff()
    or (public.is_verified_go_ugr_user() and active = true)
  );

drop policy if exists "holidays_staff_insert" on public.holidays;
create policy "holidays_staff_insert"
  on public.holidays
  for insert
  to authenticated
  with check (public.is_staff());

drop policy if exists "holidays_staff_update" on public.holidays;
create policy "holidays_staff_update"
  on public.holidays
  for update
  to authenticated
  using (public.is_staff())
  with check (public.is_staff());

drop policy if exists "holidays_staff_delete" on public.holidays;
create policy "holidays_staff_delete"
  on public.holidays
  for delete
  to authenticated
  using (public.is_staff());

create or replace function public.get_active_holiday(p_date date)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select h.name
  from public.holidays h
  where h.holiday_date = p_date
    and h.active = true
  limit 1;
$$;

revoke all on function public.get_active_holiday(date) from public, anon, authenticated;

-- Extiende range_within_opening_hours para excluir automáticamente días festivos activos.
create or replace function public.range_within_opening_hours(
  p_room text,
  p_date date,
  p_start time,
  p_end time
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.get_active_holiday(p_date) is null
    and exists (
      select 1
      from public.opening_hours oh
      where oh.room = p_room
        and oh.iso_day = extract(isodow from p_date)::smallint
        and p_start >= oh.open_time
        and p_end <= oh.close_time
    );
$$;

revoke all on function public.range_within_opening_hours(text, date, time, time) from public, anon, authenticated;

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

  select coalesce(
    jsonb_object_agg(to_char(h.holiday_date, 'YYYY-MM-DD'), h.name),
    '{}'::jsonb
  )
  into v_holidays
  from public.holidays h
  where h.active = true
    and h.holiday_date between (v_today - 7) and (v_last_date + 31);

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

-- Festivos iniciales 2026 y 2027 (España, Andalucía con traslados a lunes y Granada ciudad).
-- Se insertan con ON CONFLICT DO NOTHING para respetar cualquier edición manual posterior.
insert into public.holidays (holiday_date, name, scope, source, active)
values
  -- 2026
  ('2026-01-01', 'Año Nuevo', 'NACIONAL', 'API', true),
  ('2026-01-02', 'Día de la Toma de Granada', 'GRANADA', 'API', true),
  ('2026-01-06', 'Epifanía del Señor', 'NACIONAL', 'API', true),
  ('2026-02-28', 'Día de Andalucía', 'ANDALUCIA', 'API', true),
  ('2026-04-02', 'Jueves Santo', 'ANDALUCIA', 'API', true),
  ('2026-04-03', 'Viernes Santo', 'NACIONAL', 'API', true),
  ('2026-05-01', 'Fiesta del Trabajo', 'NACIONAL', 'API', true),
  ('2026-06-04', 'Corpus Christi (Granada)', 'GRANADA', 'API', true),
  ('2026-08-15', 'Asunción de la Virgen', 'NACIONAL', 'API', true),
  ('2026-10-12', 'Fiesta Nacional de España', 'NACIONAL', 'API', true),
  ('2026-11-01', 'Todos los Santos', 'NACIONAL', 'API', true),
  ('2026-11-02', 'Todos los Santos (traslado a lunes)', 'ANDALUCIA', 'API', true),
  ('2026-12-06', 'Día de la Constitución Española', 'NACIONAL', 'API', true),
  ('2026-12-07', 'Día de la Constitución (traslado a lunes)', 'ANDALUCIA', 'API', true),
  ('2026-12-08', 'Inmaculada Concepción', 'NACIONAL', 'API', true),
  ('2026-12-25', 'Navidad', 'NACIONAL', 'API', true),
  -- 2027
  ('2027-01-01', 'Año Nuevo', 'NACIONAL', 'API', true),
  ('2027-01-02', 'Día de la Toma de Granada', 'GRANADA', 'API', true),
  ('2027-01-06', 'Epifanía del Señor', 'NACIONAL', 'API', true),
  ('2027-02-28', 'Día de Andalucía', 'ANDALUCIA', 'API', true),
  ('2027-03-01', 'Día de Andalucía (traslado a lunes)', 'ANDALUCIA', 'API', true),
  ('2027-03-25', 'Jueves Santo', 'ANDALUCIA', 'API', true),
  ('2027-03-26', 'Viernes Santo', 'NACIONAL', 'API', true),
  ('2027-05-01', 'Fiesta del Trabajo', 'NACIONAL', 'API', true),
  ('2027-05-27', 'Corpus Christi (Granada)', 'GRANADA', 'API', true),
  ('2027-08-15', 'Asunción de la Virgen', 'NACIONAL', 'API', true),
  ('2027-10-12', 'Fiesta Nacional de España', 'NACIONAL', 'API', true),
  ('2027-11-01', 'Todos los Santos', 'NACIONAL', 'API', true),
  ('2027-12-06', 'Día de la Constitución Española', 'NACIONAL', 'API', true),
  ('2027-12-08', 'Inmaculada Concepción', 'NACIONAL', 'API', true),
  ('2027-12-25', 'Navidad', 'NACIONAL', 'API', true)
on conflict (holiday_date) do nothing;

notify pgrst, 'reload schema';
commit;
