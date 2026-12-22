-- Ejecutar después de la migración 035. Todo se deshace al terminar.
begin;
do $$
declare
  v_year integer := extract(year from current_date)::integer;
  v_christmas date := make_date(v_year, 12, 28);
  v_manual date := make_date(v_year, 11, 17);
  v_result jsonb;
begin
  delete from public.holidays where holiday_date in (v_christmas, v_manual);
  insert into public.holidays (holiday_date, name, active) values (v_manual, 'Motivo interno', true);
  v_result := public.get_public_closure_dates();
  if not v_result->'dates' ? v_christmas::text then raise exception 'Falta el cierre de Navidad'; end if;
  if not v_result->'dates' ? v_manual::text then raise exception 'Falta el cierre manual'; end if;
  if v_result::text like '%Motivo interno%' then raise exception 'Se publica el motivo'; end if;

  insert into public.holidays (holiday_date, name, active) values (v_christmas, 'Apertura excepcional', false);
  delete from public.holidays where holiday_date = v_manual;
  v_result := public.get_public_closure_dates();
  if v_result->'dates' ? v_christmas::text then raise exception 'Un cierre desactivado sigue saliendo'; end if;
  if v_result->'dates' ? v_manual::text then raise exception 'Un cierre borrado sigue saliendo'; end if;

  if has_table_privilege('anon', 'public.holidays', 'select')
     and exists (select 1 from pg_policies where tablename = 'holidays' and ('anon' = any(roles) or 'public' = any(roles))) then
    raise exception 'La tabla de festivos es legible sin sesión';
  end if;
  if not has_function_privilege('anon', 'public.get_public_closure_dates()', 'execute') then
    raise exception 'La agenda no puede consultar los cierres';
  end if;
end;
$$;
rollback;
