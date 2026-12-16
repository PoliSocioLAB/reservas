begin;

-- Amplía staff_update_block con soporte opcional de p_replace_dates para:
-- 1) Convertir un bloqueo puntual en una serie recurrente (se actualiza el original y se añaden las repeticiones bajo un mismo series_id).
-- 2) Reemplazar o ampliar las fechas de una serie existente (o reducirla a un solo día).

drop function if exists public.staff_update_block(
  uuid, text, integer, date, time, time, text, text
);

create or replace function public.staff_update_block(
  p_block_id uuid,
  p_target text,
  p_seat_count integer default 10,
  p_block_date date default null,
  p_start time default null,
  p_end time default null,
  p_reason text default '',
  p_scope text default 'single',
  p_replace_dates date[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_staff_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_origin public.blocks;
  v_target text := upper(trim(coalesce(p_target, '')));
  v_scope text := lower(trim(coalesce(p_scope, 'single')));
  v_is_pooled boolean;
  v_seat_count integer;
  v_seat_regex text;
  v_teaching_id text;
  v_reason text;
  v_bl public.blocks;
  v_effective_date date;
  v_prev_seats text[];
  v_seat_ids text[];
  v_updated_ids uuid[] := array[]::uuid[];
  v_next_series_id uuid;
  v_input_dates date[];
  v_valid_dates date[] := array[]::date[];
  v_skipped_holidays date[] := array[]::date[];
  v_replaced_ids uuid[];
  v_final_series_id uuid := null;
  v_d date;
  v_idx integer;
  v_new_id uuid;
  v_created_by text;
begin
  if not public.is_staff() then
    raise exception 'Acceso reservado al personal autorizado.' using errcode = '42501';
  end if;

  if v_scope not in ('single', 'following') then
    raise exception 'Alcance de edición no válido.';
  end if;

  if v_target not in ('RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO') then
    raise exception 'El laboratorio seleccionado no es válido.';
  end if;

  if p_start is null or p_end is null or p_end <= p_start then
    raise exception 'La hora de fin debe ser posterior a la hora de inicio.';
  end if;

  select * into v_origin
  from public.blocks
  where id = p_block_id
  for update;

  if not found then
    raise exception 'No se encontró el bloqueo seleccionado.';
  end if;

  if v_scope = 'following' and v_origin.series_id is null then
    v_scope := 'single';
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
  v_teaching_id := case
    when v_target = 'CUANTITATIVO' then 'CUANTITATIVO_DOCENCIA'
    else 'CUALITATIVO2_DOCENCIA'
  end;

  v_reason := left(
    trim(regexp_replace(coalesce(p_reason, ''), E'[\\r\\n\\x00-\\x1F\\x7F]+', ' ', 'g')),
    300
  );
  v_created_by := coalesce(nullif(trim(v_origin.created_by), ''), v_staff_email);

  -- Caso A: edición con cambio de recurrencia (añadir repetición a un bloqueo o rehacer fechas de serie)
  if p_replace_dates is not null then
    select array_agg(distinct d order by d)
    into v_input_dates
    from unnest(p_replace_dates) as d
    where d is not null;

    if coalesce(cardinality(v_input_dates), 0) = 0 then
      raise exception 'Selecciona al menos una fecha válida para el bloqueo.';
    end if;

    if cardinality(v_input_dates) > 60 then
      raise exception 'Puedes programar como máximo 60 bloqueos en una misma serie.';
    end if;

    foreach v_d in array v_input_dates loop
      if cardinality(v_input_dates) > 1 and public.get_active_holiday(v_d) is not null then
        v_skipped_holidays := array_append(v_skipped_holidays, v_d);
      else
        v_valid_dates := array_append(v_valid_dates, v_d);
      end if;
    end loop;

    if coalesce(cardinality(v_valid_dates), 0) = 0 then
      raise exception 'Todas las fechas seleccionadas coinciden con festivos activos.';
    end if;

    if v_scope = 'following' and v_origin.series_id is not null then
      select array_agg(id order by block_date asc, start_time asc, id asc)
      into v_replaced_ids
      from (
        select id, block_date, start_time
        from public.blocks
        where series_id = v_origin.series_id
          and block_date >= v_origin.block_date
        for update
      ) locked_rows;
    else
      v_replaced_ids := array[v_origin.id];
    end if;

    v_prev_seats := coalesce(
      v_origin.seat_ids,
      case
        when v_origin.target ~ v_seat_regex then array[v_origin.target]
        else array[]::text[]
      end
    );

    if cardinality(v_valid_dates) > 1 then
      v_final_series_id := coalesce(v_origin.series_id, gen_random_uuid());
    else
      v_final_series_id := null;
    end if;

    -- Retirar el resto de filas que se van a sustituir (mantenemos v_origin.id para la primera fecha)
    delete from public.blocks
    where id = any(v_replaced_ids)
      and id <> v_origin.id;

    for v_idx in 1..cardinality(v_valid_dates) loop
      v_d := v_valid_dates[v_idx];
      v_seat_ids := null;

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
            and not exists (
              select 1
              from public.bookings b
              where b.status = 'APROBADA'
                and b.booking_date = v_d
                and b.start_time < p_end
                and p_start < b.end_time
                and (
                  b.resource_id = r.id
                  or b.resource_id = v_teaching_id
                  or (b.seat_ids is not null and r.id = any(b.seat_ids))
                )
            )
            and not exists (
              select 1
              from public.blocks other_bl
              where other_bl.id <> v_origin.id
                and other_bl.block_date = v_d
                and other_bl.start_time < p_end
                and p_start < other_bl.end_time
                and (
                  other_bl.target in (r.id, v_target) and (
                    other_bl.seat_ids is null
                    or r.id = any(other_bl.seat_ids)
                  )
                )
            )
          order by (r.id = any(v_prev_seats)) desc, r.sort_order desc, r.id desc
          limit v_seat_count
        ) available;

        if coalesce(cardinality(v_seat_ids), 0) < v_seat_count then
          raise exception 'Solo hay % plazas libres el % durante esa franja.',
            coalesce(cardinality(v_seat_ids), 0),
            to_char(v_d, 'DD/MM/YYYY');
        end if;
      end if;

      if v_idx = 1 then
        update public.blocks
        set target = v_target,
            seat_ids = v_seat_ids,
            block_date = v_d,
            start_time = p_start,
            end_time = p_end,
            reason = v_reason,
            series_id = v_final_series_id
        where id = v_origin.id;
        v_updated_ids := array_append(v_updated_ids, v_origin.id);
      else
        insert into public.blocks (
          target, seat_ids, block_date, start_time, end_time, reason, created_by, series_id
        )
        values (
          v_target, v_seat_ids, v_d, p_start, p_end, v_reason, v_created_by, v_final_series_id
        )
        returning id into v_new_id;
        v_updated_ids := array_append(v_updated_ids, v_new_id);
      end if;
    end loop;

    return jsonb_build_object(
      'updated_count', coalesce(cardinality(v_updated_ids), 0),
      'updated_ids', v_updated_ids,
      'series_id', v_final_series_id,
      'skipped_holidays', v_skipped_holidays,
      'scope', v_scope
    );
  end if;

  -- Caso B: edición sin cambiar las fechas de recurrencia
  if v_scope = 'single' and p_block_date is null then
    raise exception 'Indica una fecha válida para el bloqueo.';
  end if;

  for v_bl in
    select *
    from public.blocks
    where (v_scope = 'single' and id = v_origin.id)
       or (v_scope = 'following' and series_id = v_origin.series_id and block_date >= v_origin.block_date)
    order by block_date asc, start_time asc, id asc
    for update
  loop
    v_effective_date := case
      when v_scope = 'single' then coalesce(p_block_date, v_bl.block_date)
      else v_bl.block_date
    end;

    v_next_series_id := case
      when v_scope = 'single' and v_effective_date <> v_bl.block_date then null
      else v_bl.series_id
    end;

    if v_is_pooled and v_seat_count < 10 then
      perform pg_advisory_xact_lock(
        hashtext('polisociolab:room:' || v_target || ':' || v_effective_date::text)
      );

      v_prev_seats := coalesce(
        v_bl.seat_ids,
        case
          when v_bl.target ~ v_seat_regex then array[v_bl.target]
          else array[]::text[]
        end
      );

      select array_agg(available.id order by available.sort_order asc, available.id asc)
      into v_seat_ids
      from (
        select r.id, r.sort_order
        from public.resources r
        where r.room = v_target
          and r.id ~ v_seat_regex
          and r.active
          and not exists (
            select 1
            from public.bookings b
            where b.status = 'APROBADA'
              and b.booking_date = v_effective_date
              and b.start_time < p_end
              and p_start < b.end_time
              and (
                b.resource_id = r.id
                or b.resource_id = v_teaching_id
                or (b.seat_ids is not null and r.id = any(b.seat_ids))
              )
          )
          and not exists (
            select 1
            from public.blocks other_bl
            where other_bl.id <> v_bl.id
              and other_bl.block_date = v_effective_date
              and other_bl.start_time < p_end
              and p_start < other_bl.end_time
              and (
                other_bl.target in (r.id, v_target) and (
                  other_bl.seat_ids is null
                  or r.id = any(other_bl.seat_ids)
                )
              )
          )
        order by (r.id = any(v_prev_seats)) desc, r.sort_order desc, r.id desc
        limit v_seat_count
      ) available;

      if coalesce(cardinality(v_seat_ids), 0) < v_seat_count then
        raise exception 'Solo hay % plazas libres el % durante esa franja.',
          coalesce(cardinality(v_seat_ids), 0),
          to_char(v_effective_date, 'DD/MM/YYYY');
      end if;

      update public.blocks
      set target = v_target,
          seat_ids = v_seat_ids,
          block_date = v_effective_date,
          start_time = p_start,
          end_time = p_end,
          reason = v_reason,
          series_id = v_next_series_id
      where id = v_bl.id;
    else
      update public.blocks
      set target = v_target,
          seat_ids = null,
          block_date = v_effective_date,
          start_time = p_start,
          end_time = p_end,
          reason = v_reason,
          series_id = v_next_series_id
      where id = v_bl.id;
    end if;

    v_updated_ids := array_append(v_updated_ids, v_bl.id);
  end loop;

  return jsonb_build_object(
    'updated_count', coalesce(cardinality(v_updated_ids), 0),
    'updated_ids', v_updated_ids,
    'series_id', v_origin.series_id,
    'skipped_holidays', array[]::date[],
    'scope', v_scope
  );
end;
$$;

revoke all on function public.staff_update_block(
  uuid, text, integer, date, time, time, text, text, date[]
) from public, anon;
grant execute on function public.staff_update_block(
  uuid, text, integer, date, time, time, text, text, date[]
) to authenticated;

notify pgrst, 'reload schema';
commit;
