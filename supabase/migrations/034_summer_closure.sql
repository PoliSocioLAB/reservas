begin;

-- Cierre recurrente por defecto en verano: la UGR cierra sus centros del 1 al 31 de agosto
-- (el Rectorado declara inhábil todo el mes cada año). Finales de julio y principios de
-- septiembre son horario reducido, no cierre. Como en Navidad y Semana Santa, si el personal
-- desactiva un día concreto en public.holidays (active = false), ese día se abre excepcionalmente.
create or replace function public.is_default_summer_closure(p_date date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select extract(month from p_date) = 8;
$$;

revoke all on function public.is_default_summer_closure(date) from public, anon, authenticated;

create or replace function public.get_active_holiday(p_date date)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row record;
  v_easter text;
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

  v_easter := public.default_easter_closure_name(p_date);
  if v_easter is not null then
    return v_easter;
  end if;

  if public.is_default_summer_closure(p_date) then
    return 'Cierre de verano';
  end if;

  return null;
end;
$$;

revoke all on function public.get_active_holiday(date) from public, anon, authenticated;

-- Precarga visible en admin.html para agosto de 2027 (solo laborables, sin pisar festivos registrados).
insert into public.holidays (holiday_date, name, scope, source, active)
select d::date, 'Cierre de verano', 'FACULTAD', 'API', true
from generate_series('2027-08-01'::date, '2027-08-31'::date, interval '1 day') as d
where extract(isodow from d) between 1 and 5
on conflict (holiday_date) do nothing;

notify pgrst, 'reload schema';
commit;
