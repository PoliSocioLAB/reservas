begin;

-- Permite al personal autorizado consultar las fotos de perfil de Google
-- de quienes han solicitado reservas, restringido al dominio oficial
-- googleusercontent.com y exclusivo para cuentas en public.staff_users.
create or replace function public.get_requester_avatars()
returns table (
  email text,
  avatar_url text
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.is_staff() then
    raise exception 'Acceso reservado al personal autorizado.' using errcode = '42501';
  end if;

  return query
  with booking_emails as (
    select distinct lower(trim(b.requester_email)) as email
    from public.bookings b
  ),
  google_avatars as (
    select distinct on (lower(trim(coalesce(i.identity_data ->> 'email', i.email, ''))))
      lower(trim(coalesce(i.identity_data ->> 'email', i.email, ''))) as email,
      left(trim(coalesce(i.identity_data ->> 'avatar_url', i.identity_data ->> 'picture', '')), 500) as avatar_url
    from auth.identities i
    where i.provider = 'google'
    order by lower(trim(coalesce(i.identity_data ->> 'email', i.email, ''))), i.updated_at desc nulls last
  )
  select
    be.email,
    ga.avatar_url
  from booking_emails be
  join google_avatars ga on ga.email = be.email
  where ga.avatar_url ~* '^https://([a-z0-9-]+\.)*googleusercontent\.com/';
end;
$$;

revoke all on function public.get_requester_avatars() from public, anon;
grant execute on function public.get_requester_avatars() to authenticated;

notify pgrst, 'reload schema';
commit;
