begin;

-- Cierre recurrente por defecto de Semana Santa según el calendario académico de la UGR.
-- Regla deducida de los calendarios oficiales: vacaciones del lunes siguiente al Domingo de Ramos
-- al Lunes de Pascua, ambos incluidos (curso 2025-26: 30 mar-6 abr 2026; curso 2026-27: 22-29 mar 2027).
-- Igual que con Navidad, si el personal desactiva un día concreto en public.holidays (active = false),
-- ese día se abre excepcionalmente sin perder el resto del cierre.

-- Domingo de Pascua (algoritmo gregoriano de Meeus/Jones/Butcher), el mismo que usa sync-holidays.
create or replace function public.easter_sunday(p_year integer)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  a integer := p_year % 19;
  b integer := p_year / 100;
  c integer := p_year % 100;
  d integer := b / 4;
  e integer := b % 4;
  f integer := (b + 8) / 25;
  g integer := (b - f + 1) / 3;
  h integer := (19 * a + b - d - g + 15) % 30;
  i integer := c / 4;
  k integer := c % 4;
  l integer := (32 + 2 * e + 2 * i - h - k) % 7;
  m integer := (a + 11 * h + 22 * l) / 451;
begin
  return make_date(
    p_year,
    (h + l - 7 * m + 114) / 31,
    ((h + l - 7 * m + 114) % 31) + 1
  );
end;
$$;

revoke all on function public.easter_sunday(integer) from public, anon, authenticated;

-- Devuelve el nombre del cierre de Semana Santa para la fecha, o null si no le corresponde.
create or replace function public.default_easter_closure_name(p_date date)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_date between public.easter_sunday(extract(year from p_date)::integer) - 6
                    and public.easter_sunday(extract(year from p_date)::integer) - 1
      then 'Vacaciones de Semana Santa'
    when p_date = public.easter_sunday(extract(year from p_date)::integer) + 1
      then 'Lunes de Pascua (vacaciones UGR)'
    else null
  end;
$$;

revoke all on function public.default_easter_closure_name(date) from public, anon, authenticated;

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

  return null;
end;
$$;

revoke all on function public.get_active_holiday(date) from public, anon, authenticated;

-- Precarga visible en admin.html para Semana Santa 2027 y 2028 (sin pisar festivos ya registrados).
insert into public.holidays (holiday_date, name, scope, source, active)
values
  -- 2027 (Domingo de Pascua: 28 de marzo)
  ('2027-03-22', 'Vacaciones de Semana Santa', 'FACULTAD', 'API', true),
  ('2027-03-23', 'Vacaciones de Semana Santa', 'FACULTAD', 'API', true),
  ('2027-03-24', 'Vacaciones de Semana Santa', 'FACULTAD', 'API', true),
  ('2027-03-25', 'Jueves Santo', 'ANDALUCIA', 'API', true),
  ('2027-03-26', 'Viernes Santo', 'NACIONAL', 'API', true),
  ('2027-03-29', 'Lunes de Pascua (vacaciones UGR)', 'FACULTAD', 'API', true),
  -- 2028 (Domingo de Pascua: 16 de abril)
  ('2028-04-10', 'Vacaciones de Semana Santa', 'FACULTAD', 'API', true),
  ('2028-04-11', 'Vacaciones de Semana Santa', 'FACULTAD', 'API', true),
  ('2028-04-12', 'Vacaciones de Semana Santa', 'FACULTAD', 'API', true),
  ('2028-04-13', 'Jueves Santo', 'ANDALUCIA', 'API', true),
  ('2028-04-14', 'Viernes Santo', 'NACIONAL', 'API', true),
  ('2028-04-17', 'Lunes de Pascua (vacaciones UGR)', 'FACULTAD', 'API', true),
  -- Día de la Facultad del curso 2026-27 (fecha fijada cada año por el centro)
  ('2027-03-19', 'Día de la Facultad', 'FACULTAD', 'MANUAL', true)
on conflict (holiday_date) do nothing;

notify pgrst, 'reload schema';
commit;
