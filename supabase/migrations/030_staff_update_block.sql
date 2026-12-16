begin;

-- Permite al personal autorizado editar un bloqueo individual o una serie recurrente
-- (laboratorio, plazas parciales/sala completa, fecha en edición individual, horario y motivo)
-- de forma atómica y sin colisionar con las plazas que ya ocupa el propio bloqueo.

create or replace function public.staff_update_block(
  p_block_id uuid,
  p_target text,
  p_seat_count integer default 10,
  p_block_date date default null,
  p_start time default null,
  p_end time default null,
  p_reason text default '',
  p_scope text default 'single'
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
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

  if v_scope = 'single' and p_block_date is null then
    raise exception 'Indica una fecha válida para el bloqueo.';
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
                (other_bl.target in (r.id, v_target) and (
                  other_bl.seat_ids is null
                  or r.id = any(other_bl.seat_ids)
                ))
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
    'scope', v_scope
  );
end;
$$;

revoke all on function public.staff_update_block(
  uuid, text, integer, date, time, time, text, text
) from public, anon;
grant execute on function public.staff_update_block(
  uuid, text, integer, date, time, time, text, text
) to authenticated;

notify pgrst, 'reload schema';
commit;
