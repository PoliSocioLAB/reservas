begin;

-- Recordatorio orgánico de reservas aprobadas con antelación:
-- 1) Configuración interna (solo service_role) con umbral mínimo de antelación desde la aprobación
--    (por defecto 48 h) para no duplicar correos en reservas recién aprobadas.
-- 2) Registro único por (usuario, fecha de reserva) para agrupar turnos del mismo día e impedir duplicados.
-- 3) Consulta de reservas APROBADA para el día objetivo que cumplan el criterio orgánico.

create table if not exists public.reminder_config (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default true,
  min_lead_hours integer not null default 48 check (min_lead_hours between 12 and 336)
);

insert into public.reminder_config (id) values (1) on conflict (id) do nothing;

alter table public.reminder_config enable row level security;
revoke all on public.reminder_config from public, anon, authenticated;
grant select, update on public.reminder_config to service_role;

create table if not exists public.reminder_email_log (
  id uuid primary key default gen_random_uuid(),
  requester_email text not null check (requester_email = lower(trim(requester_email))),
  booking_date date not null,
  booking_ids uuid[] not null default '{}',
  sent_at timestamptz not null default now(),
  unique (requester_email, booking_date)
);

create index if not exists idx_reminder_email_log_date
  on public.reminder_email_log (booking_date desc);

alter table public.reminder_email_log enable row level security;
revoke all on public.reminder_email_log from public, anon, authenticated;
grant select, insert, delete on public.reminder_email_log to service_role;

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
      and b.booking_date = p_target_date
      -- Solo reservas futuras respecto al instante actual
      and ((b.booking_date + b.start_time) at time zone 'Europe/Madrid') > v_now
      -- Criterio orgánico: aprobada al menos min_lead_hours (48 h) antes del inicio del turno
      and (((b.booking_date + b.start_time) at time zone 'Europe/Madrid') - coalesce(b.reviewed_at, b.created_at))
          >= make_interval(hours => v_cfg.min_lead_hours)
      -- No repetir si ya se envió recordatorio a esta persona para este día
      and not exists (
        select 1
        from public.reminder_email_log rl
        where rl.requester_email = lower(trim(b.requester_email))
          and rl.booking_date = b.booking_date
      )
      -- Evitar duplicar avisos si esta persona recibió otra aprobación para el mismo día en las últimas 24 h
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

revoke all on function public.get_bookings_due_for_reminder(date, integer) from public, anon, authenticated;
grant execute on function public.get_bookings_due_for_reminder(date, integer) to service_role;

notify pgrst, 'reload schema';
commit;
