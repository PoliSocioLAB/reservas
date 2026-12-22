begin;

-- Días de cierre para la agenda pública (https://polisociolab.github.io/agenda/).
-- Devuelve solo fechas: ni el motivo, ni quién registró el cierre, ni nada de las reservas.
-- La tabla public.holidays sigue sin acceso anónimo.
--
-- Entre "from" y "to" (los años con festivos oficiales cargados) la lista es completa: un día que
-- no aparece está abierto. Fuera de ese periodo solo salen los cierres registrados a mano, y la
-- agenda aplica las reglas generales.
create or replace function public.get_public_closure_dates()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with loaded as (
    select
      greatest(
        date_trunc('year', min(h.holiday_date))::date,
        make_date(extract(year from current_date)::integer - 2, 1, 1)
      ) as from_date,
      least(
        make_date(extract(year from max(h.holiday_date))::integer, 12, 31),
        make_date(extract(year from current_date)::integer + 2, 12, 31)
      ) as to_date
    from public.holidays h
    where h.scope = 'NACIONAL'
    having count(*) > 0
  ),
  closures as (
    select d::date as closure_date
    from loaded l
    cross join lateral generate_series(l.from_date::timestamp, l.to_date::timestamp, interval '1 day') as d
    where public.get_active_holiday(d::date) is not null
    union
    select h.holiday_date
    from public.holidays h
    where h.active = true
  )
  select jsonb_build_object(
    'from', (select l.from_date from loaded l),
    'to', (select l.to_date from loaded l),
    'dates', coalesce((select jsonb_agg(c.closure_date order by c.closure_date) from closures c), '[]'::jsonb)
  );
$$;

revoke all on function public.get_public_closure_dates() from public;
grant execute on function public.get_public_closure_dates() to anon, authenticated;

notify pgrst, 'reload schema';
commit;
