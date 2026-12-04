-- Operational metrics: keep only aggregate mail counts, without message or recipient data.
create table if not exists public.mail_daily_totals (
  day date primary key,
  sent integer not null default 0,
  failed integer not null default 0
);
alter table public.mail_daily_totals enable row level security;
revoke all on public.mail_daily_totals from public, anon, authenticated;

create or replace function public.record_mail_outcome(p_sent boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.mail_daily_totals (day, sent, failed)
  values (
    (now() at time zone 'Europe/Madrid')::date,
    case when p_sent then 1 else 0 end,
    case when p_sent then 0 else 1 end
  )
  on conflict (day) do update set
    sent = public.mail_daily_totals.sent + excluded.sent,
    failed = public.mail_daily_totals.failed + excluded.failed;
$$;
revoke all on function public.record_mail_outcome(boolean) from public, anon, authenticated;
grant execute on function public.record_mail_outcome(boolean) to service_role;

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
    values ('RADIO', 1), ('CUALITATIVO1', 2), ('CUALITATIVO2', 3)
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
        where r.room = 'CUALITATIVO2' and b.resource_id = 'CUALITATIVO2_DOCENCIA'
          and b.status = 'APROBADA' and b.booking_date = local_day
          and local_time >= b.start_time and local_time < b.end_time
      ) as teaching
    from public.resources r
    where r.active and r.id <> 'CUALITATIVO2_DOCENCIA'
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
