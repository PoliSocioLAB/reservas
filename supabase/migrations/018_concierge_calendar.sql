begin;

-- ============================================================================
-- 018_concierge_calendar.sql
-- Acceso de solo lectura con usuario y contraseña independiente de Google OAuth
-- para que conserjería consulte la ocupación de laboratorios en calendario.html.
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Cuentas de conserjería (almacenamiento exclusivo con hash bcrypt vía pgcrypto)
create table if not exists public.concierge_accounts (
  username text primary key check (
    username = lower(trim(username))
    and length(username) between 3 and 40
    and username ~ '^[a-z0-9._-]+$'
  ),
  display_name text not null check (length(trim(display_name)) between 2 and 80),
  password_hash text not null check (length(password_hash) >= 50),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz
);

alter table public.concierge_accounts enable row level security;

-- Bloqueo absoluto a clientes anon/authenticated: solo service_role (Edge Function) puede operar.
revoke all on table public.concierge_accounts from public, anon, authenticated;

-- 2. Control anti fuerza bruta (ventana deslizante de 15 minutos por usuario + IP hash)
create table if not exists public.concierge_login_attempts (
  id bigint generated always as identity primary key,
  username text not null,
  ip_hash text not null,
  attempted_at timestamptz not null default now()
);

create index if not exists idx_concierge_login_attempts_lookup
  on public.concierge_login_attempts (username, ip_hash, attempted_at desc);

alter table public.concierge_login_attempts enable row level security;
revoke all on table public.concierge_login_attempts from public, anon, authenticated;

-- 3. Utilidad administrativa (solo postgres / service_role) para crear o rotar claves con bcrypt
create or replace function public.upsert_concierge_account(
  p_username text,
  p_display_name text,
  p_password text,
  p_active boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user text := lower(trim(coalesce(p_username, '')));
  v_name text := trim(coalesce(p_display_name, ''));
  v_pass text := coalesce(p_password, '');
  v_hash text;
begin
  if v_user !~ '^[a-z0-9._-]{3,40}$' then
    raise exception 'El nombre de usuario debe tener entre 3 y 40 caracteres (letras minúsculas, números, punto, guion o guion bajo).';
  end if;

  if length(v_name) < 2 or length(v_name) > 80 then
    raise exception 'El nombre visible debe tener entre 2 y 80 caracteres.';
  end if;

  if length(v_pass) < 10 or octet_length(v_pass) > 72 then
    raise exception 'La contraseña de conserjería debe tener al menos 10 caracteres y como máximo 72 bytes.';
  end if;

  v_hash := crypt(v_pass, gen_salt('bf', 12));

  insert into public.concierge_accounts (username, display_name, password_hash, active, updated_at)
  values (v_user, v_name, v_hash, coalesce(p_active, true), now())
  on conflict (username) do update
    set display_name = excluded.display_name,
        password_hash = excluded.password_hash,
        active = excluded.active,
        updated_at = now();

  return jsonb_build_object(
    'username', v_user,
    'display_name', v_name,
    'active', coalesce(p_active, true)
  );
end;
$$;

revoke all on function public.upsert_concierge_account(text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.upsert_concierge_account(text, text, text, boolean)
  to service_role;

-- 4. Verificación de inicio de sesión con tiempo constante frente a usuarios inexistentes
create or replace function public.verify_concierge_login(
  p_username text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user text := lower(trim(coalesce(p_username, '')));
  v_pass text := coalesce(p_password, '');
  v_acc public.concierge_accounts;
  -- Hash bcrypt ficticio para igualar el coste temporal cuando el usuario no existe
  v_dummy_hash constant text := '$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW';
  v_matched boolean := false;
begin
  if v_user = '' or v_pass = '' or octet_length(v_pass) > 72 then
    return jsonb_build_object('ok', false);
  end if;

  select * into v_acc
  from public.concierge_accounts
  where username = v_user
    and active = true;

  if not found then
    perform crypt(v_pass, v_dummy_hash);
    return jsonb_build_object('ok', false);
  end if;

  v_matched := (crypt(v_pass, v_acc.password_hash) = v_acc.password_hash);
  if not v_matched then
    return jsonb_build_object('ok', false);
  end if;

  update public.concierge_accounts
  set last_login_at = now()
  where username = v_acc.username;

  return jsonb_build_object(
    'ok', true,
    'username', v_acc.username,
    'display_name', v_acc.display_name
  );
end;
$$;

revoke all on function public.verify_concierge_login(text, text)
  from public, anon, authenticated;
grant execute on function public.verify_concierge_login(text, text)
  to service_role;

-- 5. Registro y comprobación de rate limit (máx. 5 fallos / 15 min)
create or replace function public.check_concierge_rate_limit(
  p_username text,
  p_ip_hash text,
  p_window_minutes integer default 15,
  p_max_attempts integer default 5
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recent integer;
begin
  -- Limpieza oportunista de intentos antiguos (> 24 h)
  delete from public.concierge_login_attempts
  where attempted_at < now() - interval '24 hours';

  select count(*)::integer into v_recent
  from public.concierge_login_attempts
  where (
      username = lower(trim(coalesce(p_username, '')))
      or ip_hash = coalesce(p_ip_hash, '')
    )
    and attempted_at >= now() - make_interval(mins => greatest(1, p_window_minutes));

  return v_recent < greatest(1, p_max_attempts);
end;
$$;

revoke all on function public.check_concierge_rate_limit(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.check_concierge_rate_limit(text, text, integer, integer)
  to service_role;

-- 6. Consulta de solo lectura y mínima exposición de datos para el calendario de conserjería
--    Excluye reservas RECHAZADA/CANCELADA, errores de correo y notas internas de revisión.
create or replace function public.get_concierge_calendar_range(
  p_from_date date,
  p_to_date date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_from date := coalesce(p_from_date, (timezone('Europe/Madrid', now()))::date);
  v_to date := coalesce(p_to_date, v_from + 7);
  v_bookings jsonb;
  v_blocks jsonb;
  v_holidays jsonb;

begin
  if v_to < v_from then
    v_to := v_from;
  end if;

  if (v_to - v_from) > 93 then
    raise exception 'El rango máximo de consulta del calendario es de 93 días.';
  end if;

  select coalesce(jsonb_agg(row_data order by booking_date, start_time, resource_id), '[]'::jsonb)
  into v_bookings
  from (
    select
      b.booking_date,
      b.start_time,
      b.resource_id,
      jsonb_build_object(
        'id', b.id,
        'resource_id', b.resource_id,
        'room', r.room,
        'seat_ids', b.seat_ids,
        'booking_date', b.booking_date,
        'start_time', to_char(b.start_time, 'HH24:MI'),
        'end_time', to_char(b.end_time, 'HH24:MI'),
        'status', b.status,
        'requester_name', b.requester_name
      ) as row_data
    from public.bookings b
    join public.resources r on r.id = b.resource_id
    where b.booking_date between v_from and v_to
      and b.status = 'APROBADA'
  ) sub;

  select coalesce(jsonb_agg(row_data order by block_date, start_time, target), '[]'::jsonb)
  into v_blocks
  from (
    select
      bl.block_date,
      bl.start_time,
      bl.target,
      jsonb_build_object(
        'id', bl.id,
        'target', bl.target,
        'block_date', bl.block_date,
        'start_time', to_char(bl.start_time, 'HH24:MI'),
        'end_time', to_char(bl.end_time, 'HH24:MI'),
        'seat_ids', bl.seat_ids
      ) as row_data
    from public.blocks bl
    where bl.block_date between v_from and v_to
  ) sub;

  select coalesce(jsonb_agg(row_data order by holiday_date), '[]'::jsonb)
  into v_holidays
  from (
    select
      h.holiday_date,
      jsonb_build_object(
        'holiday_date', h.holiday_date,
        'name', h.name,
        'scope', h.scope
      ) as row_data
    from public.holidays h
    where h.active = true
      and h.holiday_date between v_from and v_to
  ) sub;

  return jsonb_build_object(
    'from_date', v_from,
    'to_date', v_to,

    'bookings', v_bookings,
    'blocks', v_blocks,
    'holidays', v_holidays
  );
end;
$$;

revoke all on function public.get_concierge_calendar_range(date, date)
  from public, anon, authenticated;
grant execute on function public.get_concierge_calendar_range(date, date)
  to service_role;

commit;
