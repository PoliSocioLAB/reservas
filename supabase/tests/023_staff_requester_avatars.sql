-- Prueba aislada en transacción revertida: verifica privilegios y restricción is_staff()
-- de public.get_requester_avatars().
begin;

do $$
declare
  v_def text;
begin
  select pg_get_functiondef('public.get_requester_avatars()'::regprocedure) into strict v_def;

  if v_def not ilike '%is_staff()%' then
    raise exception 'get_requester_avatars debe comprobar public.is_staff()';
  end if;

  if v_def not ilike '%googleusercontent%' then
    raise exception 'get_requester_avatars debe restringir URLs a googleusercontent.com';
  end if;

  if has_function_privilege('anon', 'public.get_requester_avatars()', 'execute') then
    raise exception 'get_requester_avatars no debe ser ejecutable por anon';
  end if;

  if not has_function_privilege('authenticated', 'public.get_requester_avatars()', 'execute') then
    raise exception 'get_requester_avatars debe ser ejecutable por authenticated';
  end if;
end;
$$;

rollback;
