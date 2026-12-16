begin;

-- Permite bloquear el Laboratorio cuantitativo (sala completa CUANTITATIVO o puestos Q01..Q10),
-- que faltaban en la restricción blocks_target_valid heredada de 007_security_hardening.sql.

alter table public.blocks
  drop constraint if exists blocks_target_valid;

alter table public.blocks
  add constraint blocks_target_valid
  check (
    target in (
      'RADIO', 'CUALITATIVO1', 'CUALITATIVO2', 'CUANTITATIVO',
      'C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09', 'C10',
      'Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08', 'Q09', 'Q10'
    )
  );

notify pgrst, 'reload schema';
commit;
