begin;

-- Avisos de nuevas solicitudes con la Facultad cerrada (fines de semana, festivos y vacaciones).
-- Por defecto nadie los recibe. Cada persona del personal puede activarlos para sí en el panel.
-- Las solicitudes recibidas durante el cierre siguen pendientes y entran en el resumen
-- del siguiente día laborable.
alter table public.staff_users
  add column if not exists notify_during_closures boolean not null default false;

-- Cambia solo la preferencia de quien llama; staff_users sigue sin escritura directa.
create or replace function public.set_my_closure_alerts(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
begin
  if not public.is_staff() then
    raise exception 'Acceso reservado al personal autorizado.' using errcode = '42501';
  end if;

  update public.staff_users
  set notify_during_closures = coalesce(p_enabled, false)
  where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  returning notify_during_closures into v_enabled;

  return v_enabled;
end;
$$;

revoke all on function public.set_my_closure_alerts(boolean) from public, anon;
grant execute on function public.set_my_closure_alerts(boolean) to authenticated;

-- Consulta interna de notify-new-request: si la Facultad está cerrada ese día (hora de Madrid)
-- y quién ha pedido recibir avisos durante los cierres.
create or replace function public.get_new_request_alert_policy(
  p_date date default (timezone('Europe/Madrid', now()))::date
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'closed', extract(isodow from p_date) > 5 or public.get_active_holiday(p_date) is not null,
    'closure_recipients', coalesce(
      (
        select jsonb_agg(lower(s.email) order by lower(s.email))
        from public.staff_users s
        where s.notify_during_closures
      ),
      '[]'::jsonb
    )
  );
$$;

revoke all on function public.get_new_request_alert_policy(date) from public, anon, authenticated;
grant execute on function public.get_new_request_alert_policy(date) to service_role;

notify pgrst, 'reload schema';
commit;
