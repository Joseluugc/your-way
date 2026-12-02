-- Verificación de la Spec 09b en Supabase (ejecutar en el SQL Editor tras 0007, seed.sql y
-- seed_auth.sql). Todo ocurre dentro de una transacción que se deshace al final: no deja datos.
--
-- Simula peticiones de la app como usuarios concretos (rol authenticated + claims del JWT).
-- Cada SELECT devuelve una fila con lo esperado en el comentario.

begin;

-- Estructura y seed (como postgres).
select
  (select codigo || ' · ' || codigo_staff from eventos
    where id = '00000000-0000-4000-8000-000000000001') as codigos_demo,             -- YWDEMO · YWSTAF
  (select organizador_id from eventos
    where id = '00000000-0000-4000-8000-000000000001') as organizador_demo,         -- …0008 (Elena)
  (select string_agg(rol::text || '=' || n, ' · ' order by rol::text)
     from (select rol, count(*) n from evento_miembros
           where evento_id = '00000000-0000-4000-8000-000000000001' and deleted_at is null
           group by rol) r) as miembros_demo,                 -- ATTENDEE=5 · EXHIBITOR=1 · STAFF=1 · VIP=2
  exists (select 1 from pg_proc where proname = 'is_staff') as queda_is_staff;      -- false

-- Nora (USER sin evento) no ve YWDEMO ni sus estands.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000013","role":"authenticated"}', true);
select (select count(*) from eventos) as eventos_nora,                             -- 0
       (select count(*) from stands) as estands_nora;                              -- 0

-- Nora no puede insertarse en evento_miembros ni crear eventos (fallan por RLS).
do $$
begin
  begin
    insert into evento_miembros (evento_id, user_id)
    values ('00000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000013');
    raise notice 'MAL: Nora se insertó en evento_miembros';
  exception when insufficient_privilege then
    raise notice 'OK: evento_miembros sin INSERT para USER';
  end;
  begin
    insert into eventos (titulo, fecha_inicio, fecha_fin, ubicacion, organizador_id, aforo_global)
    values ('X', now(), now() + interval '1 hour', 'X', 'd1000000-0000-4000-8000-000000000013', 100);
    raise notice 'MAL: un USER creó un evento';
  exception when insufficient_privilege then
    raise notice 'OK: un USER no crea eventos';
  end;
end;
$$;

-- Nora se une con el código de asistentes escrito con espacios y en minúsculas.
select unirse_a_evento(' ywdemo ') as nora_unirse;          -- unido · ATTENDEE
select unirse_a_evento('YWSTAF') as nora_otra_vez;          -- ya_miembro · ATTENDEE (no sube a STAFF)
select (select count(*) from eventos) as eventos_nora_tras_unirse,                 -- 1
       (select count(*) from stands) as estands_nora_tras_unirse;                  -- 4
select unirse_a_evento('ZZZZZZ') as nora_codigo_inexistente; -- no_existe

-- Nora abandona: deja de ver el evento.
select abandonar_evento();
select (select count(*) from eventos) as eventos_nora_tras_abandonar;              -- 0

-- Ana (ATTENDEE de YWDEMO) no puede cambiarse el rol.
select set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
with cambio as (
  update evento_miembros set rol = 'STAFF'
  where user_id = 'd1000000-0000-4000-8000-000000000001' returning 1
)
select count(*) as filas_cambiadas_por_ana from cambio;                            -- 0

-- Irene (ADMIN sin evento): no ve YWDEMO, no se une y solo puede tener un evento activo.
select set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select (select count(*) from eventos) as eventos_irene,                            -- 0
       unirse_a_evento('YWDEMO') as irene_unirse;                                  -- es_admin
insert into eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, codigo, codigo_staff, organizador_id, aforo_global)
values ('aaaaaaaa-0000-4000-8000-000000000001', 'Prueba Irene', now(), now() + interval '1 hour',
        'Sala', 'PRB234', 'PRB567', 'd1000000-0000-4000-8000-000000000011', 100);
do $$
begin
  insert into eventos (titulo, fecha_inicio, fecha_fin, ubicacion, organizador_id, aforo_global)
  values ('Segundo', now(), now() + interval '1 hour', 'Sala', 'd1000000-0000-4000-8000-000000000011', 100);
  raise notice 'MAL: Irene tiene dos eventos activos';
exception when unique_violation then
  raise notice 'OK: un evento activo por ADMIN';
end;
$$;

-- Hugo se une como staff al evento de Irene; Irene lo ve, lo pasa a VIP y finaliza.
select set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000012","role":"authenticated"}', true);
select unirse_a_evento('prb567') as hugo_unirse;            -- unido · STAFF
select unirse_a_evento('YWDEMO') as hugo_otro_evento;       -- en_otro_evento

select set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
update evento_miembros set rol = 'VIP' where user_id = 'd1000000-0000-4000-8000-000000000012';
select (select rol from evento_miembros
        where user_id = 'd1000000-0000-4000-8000-000000000012' and deleted_at is null) as rol_hugo; -- VIP
select finalizar_evento('aaaaaaaa-0000-4000-8000-000000000001');
select (select count(*) from evento_miembros
        where evento_id = 'aaaaaaaa-0000-4000-8000-000000000001' and deleted_at is null) as miembros_tras_finalizar; -- 0

select set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000012","role":"authenticated"}', true);
select unirse_a_evento('PRB234') as hugo_evento_finalizado; -- finalizado

rollback;
