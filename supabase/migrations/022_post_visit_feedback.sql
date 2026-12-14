begin;

-- Encuesta orgánica post-uso (UCIP UGR):
-- 1) Configuración interna (solo service_role) con marca temporal de activación
--    para no enviar jamás correos retroactivos por reservas anteriores al despliegue.
-- 2) Registro de envíos por usuario y reserva para aplicar enfriamiento (30 días) e idempotencia.
-- 3) Consulta de reservas APROBADA finalizadas hace >= delay_minutes (último turno del día del usuario).

create table if not exists public.feedback_config (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default true,
  enabled_since timestamptz not null default now(),
  delay_minutes integer not null default 90 check (delay_minutes between 15 and 1440),
  cooldown_days integer not null default 30 check (cooldown_days between 1 and 365),
  lookback_hours integer not null default 72 check (lookback_hours between 4 and 168)
);

insert into public.feedback_config (id) values (1) on conflict (id) do nothing;

alter table public.feedback_config enable row level security;
revoke all on public.feedback_config from public, anon, authenticated;
grant select, update on public.feedback_config to service_role;

create table if not exists public.feedback_email_log (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.bookings(id) on delete cascade,
  requester_email text not null check (requester_email = lower(trim(requester_email))),
  sent_at timestamptz not null default now()
);

create index if not exists idx_feedback_email_log_user_recent
  on public.feedback_email_log (requester_email, sent_at desc);

alter table public.feedback_email_log enable row level security;
revoke all on public.feedback_email_log from public, anon, authenticated;
grant select, insert, delete on public.feedback_email_log to service_role;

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
      and ((b.booking_date + b.end_time) at time zone 'Europe/Madrid') >= v_cfg.enabled_since
      and ((b.booking_date + b.end_time) at time zone 'Europe/Madrid') <= (v_now - make_interval(mins => v_cfg.delay_minutes))
      and ((b.booking_date + b.end_time) at time zone 'Europe/Madrid') >= (v_now - make_interval(hours => v_cfg.lookback_hours))
      -- Esperar a que termine la última reserva aprobada del usuario en ese mismo día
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
      -- No repetir por la misma reserva ni dentro de la ventana de enfriamiento por persona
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

revoke all on function public.get_bookings_due_for_feedback(integer) from public, anon, authenticated;
grant execute on function public.get_bookings_due_for_feedback(integer) to service_role;

notify pgrst, 'reload schema';
commit;
