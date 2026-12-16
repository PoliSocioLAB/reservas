begin;

-- Soporte de bloqueos recurrentes (series de fechas vinculadas por series_id).
-- Cada fecha sigue siendo una fila normal en public.blocks, de modo que disponibilidad,
-- conflictos y calendario de conserjería funcionan sin cambios adicionales.

alter table public.blocks
  add column if not exists series_id uuid;

create index if not exists idx_blocks_series_id
  on public.blocks (series_id)
  where series_id is not null;

create or replace function public.create_recurring_blocks(
  p_target text,
  p_seat_count integer default 10,
  p_dates date[] default array[]::date[],
  p_start time default null,
  p_end time default null,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_staff_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_target text := upper(trim(coalesce(p_target, '')));
  v_is_pooled boolean;
  v_seat_count integer;
  v_seat_regex text;
  v_reason text;
  v_input_dates date[];
  v_valid_dates date[] := array[]::date[];
  v_skipped_holidays date[] := array[]::date[];
  v_created_ids uuid[] := array[]::uuid[];
  v_series_id uuid := null;
  v_d date;
  v_seat_ids text[];
  v_id uuid;
  v_is_series_request boolean;
begin
  if not public.is_staff() then
    raise exception 'Acceso reservado al personal autorizado.' using errcode = '42501';
  end if;

  if v_target not in ('RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO') then
    raise exception 'El laboratorio seleccionado no es válido.';
  end if;

  if p_start is null or p_end is null or p_end <= p_start then
    raise exception 'La hora de fin debe ser posterior a la hora de inicio.';
  end if;

  select array_agg(distinct d order by d)
  into v_input_dates
  from unnest(coalesce(p_dates, array[]::date[])) as d
  where d is not null;

  if coalesce(cardinality(v_input_dates), 0) = 0 then
    raise exception 'Selecciona al menos una fecha para el bloqueo.';
  end if;

  if cardinality(v_input_dates) > 60 then
    raise exception 'Puedes crear como máximo 60 bloqueos en una misma serie.';
  end if;

  v_is_pooled := v_target in ('CUALITATIVO2', 'CUANTITATIVO');
  v_seat_count := case when v_is_pooled then coalesce(p_seat_count, 10) else 10 end;
  if v_seat_count < 1 or v_seat_count > 10 then
    raise exception 'El número de plazas debe estar entre 1 y 10.';
  end if;

  v_seat_regex := case
    when v_target = 'CUANTITATIVO' then '^Q(0[1-9]|10)$'
    else '^C(0[1-9]|10)$'
  end;

  v_reason := left(
    trim(regexp_replace(coalesce(p_reason, ''), E'[\\r\\n\\x00-\\x1F\\x7F]+', ' ', 'g')),
    300
  );

  v_is_series_request := cardinality(v_input_dates) > 1;

  foreach v_d in array v_input_dates loop
    if v_is_series_request and public.get_active_holiday(v_d) is not null then
      v_skipped_holidays := array_append(v_skipped_holidays, v_d);
    else
      v_valid_dates := array_append(v_valid_dates, v_d);
    end if;
  end loop;

  if coalesce(cardinality(v_valid_dates), 0) = 0 then
    raise exception 'Todas las fechas seleccionadas coinciden con festivos activos.';
  end if;

  if cardinality(v_valid_dates) > 1 then
    v_series_id := gen_random_uuid();
  end if;

  foreach v_d in array v_valid_dates loop
    if v_is_pooled and v_seat_count < 10 then
      perform pg_advisory_xact_lock(
        hashtext('polisociolab:room:' || v_target || ':' || v_d::text)
      );

      select array_agg(available.id order by available.sort_order asc, available.id asc)
      into v_seat_ids
      from (
        select r.id, r.sort_order
        from public.resources r
        where r.room = v_target
          and r.id ~ v_seat_regex
          and r.active
          and not public.has_resource_conflict(r.id, r.room, v_d, p_start, p_end)
        order by r.sort_order desc, r.id desc
        limit v_seat_count
      ) available;

      if coalesce(cardinality(v_seat_ids), 0) < v_seat_count then
        raise exception 'Solo hay % plazas libres el % durante esa franja.',
          coalesce(cardinality(v_seat_ids), 0),
          to_char(v_d, 'DD/MM/YYYY');
      end if;

      insert into public.blocks (
        target, seat_ids, block_date, start_time, end_time, reason, created_by, series_id
      )
      values (
        v_target, v_seat_ids, v_d, p_start, p_end, v_reason, v_staff_email, v_series_id
      )
      returning id into v_id;
    else
      insert into public.blocks (
        target, block_date, start_time, end_time, reason, created_by, series_id
      )
      values (
        v_target, v_d, p_start, p_end, v_reason, v_staff_email, v_series_id
      )
      returning id into v_id;
    end if;

    v_created_ids := array_append(v_created_ids, v_id);
  end loop;

  return jsonb_build_object(
    'series_id', v_series_id,
    'created_count', cardinality(v_created_ids),
    'created_ids', v_created_ids,
    'created_dates', v_valid_dates,
    'skipped_holidays', v_skipped_holidays
  );
end;
$$;

revoke all on function public.create_recurring_blocks(
  text, integer, date[], time, time, text
) from public, anon;
grant execute on function public.create_recurring_blocks(
  text, integer, date[], time, time, text
) to authenticated;

notify pgrst, 'reload schema';
commit;
