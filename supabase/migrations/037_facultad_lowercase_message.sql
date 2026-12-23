begin;

-- «facultad» va en minúscula cuando no forma parte de la denominación completa (norma RAE).
-- Cambia solo esa palabra en el mensaje de submit_booking_request; el resto de la función,
-- sus permisos y su comportamiento quedan igual.
do $$
declare
  v_fn regprocedure := 'public.submit_booking_request(text,text,text,date,time,integer,text,integer)'::regprocedure;
begin
  execute replace(
    pg_get_functiondef(v_fn),
    'Espera a que la Facultad resuelva',
    'Espera a que la facultad resuelva'
  );
end;
$$;

commit;
