-- Verificación de la Spec 13 (retos de los stands). Ejecutar después de migrations/0013 y seed.sql.
-- Simula usuarios del evento demo (Ana y Luis ATTENDEE, Diego STAFF, Carlos EXHIBITOR dueño de
-- los estands 1 y 2, Elena ADMIN organizadora, Irene ADMIN de otro evento y Hugo sin evento).
-- Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser true
-- en todas. `obtenido` es OK, el código de error de PostgreSQL (42501 RLS o privilegio,
-- 23505 duplicado, 23514 CHECK) o una descripción del fallo.

-- Ejecuta una sentencia y devuelve 'OK' o el SQLSTATE del error (sin abortar la verificación).
CREATE OR REPLACE FUNCTION pg_temp.intentar(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN 'OK';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END;
$$;

-- Actúa como un usuario autenticado de la app (o vuelve a postgres con NULL).
CREATE OR REPLACE FUNCTION pg_temp.como(p_user_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_user_id IS NULL THEN
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims', '', true);
  ELSE
    EXECUTE 'RESET ROLE';
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_user_id, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
  END IF;
END;
$$;

DO $$
DECLARE
  -- Evento demo y personas
  ev     CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
  ana    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000001';
  luis   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000002';
  elena  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  carlos CONSTANT uuid := 'd1000000-0000-4000-8000-000000000010';
  irene  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000011';
  hugo   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  -- Estands del evento demo (Carlos es dueño de st1 y st2) y un evento de prueba de Irene
  st1    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000001';
  st2    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000002';
  st3    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000003';
  st4    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000004';
  ev2    CONSTANT uuid := 'e1300000-0000-4000-8000-000000000001';
  st_ev2 CONSTANT uuid := 'e1300000-0000-4000-8000-000000000002';
  -- Retos e intentos de la verificación
  r1     CONSTANT uuid := 'e1300000-0000-4000-8000-000000000101';
  r2     CONSTANT uuid := 'e1300000-0000-4000-8000-000000000102';
  r3     CONSTANT uuid := 'e1300000-0000-4000-8000-000000000103';
  i1     CONSTANT uuid := 'e1300000-0000-4000-8000-000000000201';

  preguntas CONSTANT text :=
    '[{"enunciado":"¿Qué vende el stand?","opciones":["Robots","Libros"],"correcta":0}]';

  res jsonb := '[]';
  n int := 0;
  v text;

  ins_cuest CONSTANT text :=
    'INSERT INTO public.stand_retos (id, evento_id, stand_id, tipo, preguntas_json, aciertos_minimos)
     VALUES (%L, %L, %L, ''CUESTIONARIO'', %L::jsonb, %s)';
  ins_mini CONSTANT text :=
    'INSERT INTO public.stand_retos (id, evento_id, stand_id, tipo, minijuego_id, puntuacion_minima)
     VALUES (%L, %L, %L, ''MINIJUEGO'', ''serpentina'', %s)';
  ins_int CONSTANT text :=
    'INSERT INTO public.reto_intentos (id, reto_id, stand_id, evento_id, user_id, resultado, aciertos)
     VALUES (%L, %L, %L, %L, %L, %L, 0)';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo abierto de Elena, miembros activos y sin retos.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos
      SET organizador_id = elena, abierto_at = COALESCE(abierto_at, now()),
          finalizado_at = NULL, deleted_at = NULL
      WHERE id = ev;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (luis, 'ATTENDEE'), (diego, 'STAFF'), (carlos, 'EXHIBITOR'))
        AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.stands SET deleted_at = NULL WHERE id IN (st1, st2, st3, st4);
    UPDATE public.stands SET owner_id = carlos WHERE id IN (st1, st2);
    UPDATE public.stands SET owner_id = NULL WHERE id IN (st3, st4);
    UPDATE public.stand_retos SET deleted_at = now() WHERE deleted_at IS NULL;
    INSERT INTO public.eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, codigo,
                                codigo_staff, organizador_id, aforo_global, abierto_at)
      VALUES (ev2, 'Verificación 13', now(), now() + interval '1 day', 'Sala de pruebas',
              'V13R01', 'V13R02', irene, 100, now());
    INSERT INTO public.stands (id, name, map_x, map_y, evento_id, creado_por)
      VALUES (st_ev2, 'Stand de otro evento', 10, 10, ev2, irene);

    -- 1. Quién crea retos.
    PERFORM pg_temp.como(carlos);
    v := pg_temp.intentar(format(ins_cuest, r1, ev, st1, preguntas, 1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'EXHIBITOR crea el reto de su stand', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(ins_cuest, gen_random_uuid(), ev, st3, preguntas, 1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'EXHIBITOR crea el reto de un stand ajeno', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins_mini, gen_random_uuid(), ev, st3, 50));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE crea un reto', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(irene);
    v := pg_temp.intentar(format(ins_mini, gen_random_uuid(), ev, st3, 50));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ADMIN de otro evento crea un reto', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins_mini, r2, ev, st3, 50));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF crea el reto de cualquier stand', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(ins_mini, gen_random_uuid(), ev, st1, 50));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Segundo reto activo en el mismo stand', 'esperado', '23505', 'obtenido', v);

    -- 2. CHECK de coherencia por tipo.
    v := pg_temp.intentar(format(ins_cuest, gen_random_uuid(), ev, st4, preguntas, 2));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'aciertos_minimos mayor que el número de preguntas', 'esperado', '23514', 'obtenido', v);
    v := pg_temp.intentar(format(ins_cuest, gen_random_uuid(), ev, st4, '[]', 1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Cuestionario sin preguntas', 'esperado', '23514', 'obtenido', v);
    v := pg_temp.intentar(format(
      'INSERT INTO public.stand_retos (id, evento_id, stand_id, tipo, minijuego_id, puntuacion_minima, preguntas_json)
       VALUES (%L, %L, %L, ''MINIJUEGO'', ''caida'', 10, %L::jsonb)', gen_random_uuid(), ev, st4, preguntas));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Minijuego con preguntas', 'esperado', '23514', 'obtenido', v);
    v := pg_temp.intentar(format(ins_mini, gen_random_uuid(), ev, st4, 0));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Minijuego con puntuación mínima 0', 'esperado', '23514', 'obtenido', v);

    -- 3. Campos que fija el servidor.
    PERFORM pg_temp.como(carlos);
    v := pg_temp.intentar(format(
      'INSERT INTO public.stand_retos (id, evento_id, stand_id, tipo, minijuego_id, puntuacion_minima, creado_por)
       VALUES (%L, %L, %L, ''MINIJUEGO'', ''caida'', 10, %L)', r3, ev2, st2, elena));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT evento_id = ev AND creado_por = carlos FROM public.stand_retos WHERE id = r3)
                THEN 'OK' ELSE 'evento_id o creado_por del cliente' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'evento_id y creado_por los fija el servidor', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(carlos);
    v := pg_temp.intentar(format('UPDATE public.stand_retos SET stand_id = %L, creado_por = %L WHERE id = %L', st4, elena, r3));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT stand_id = st2 AND creado_por = carlos FROM public.stand_retos WHERE id = r3)
                THEN 'OK' ELSE 'stand_id o creado_por cambiados' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un UPDATE no cambia el stand ni el autor', 'esperado', 'OK', 'obtenido', v);

    -- 4. Quién edita.
    PERFORM pg_temp.como(elena);
    PERFORM pg_temp.intentar(format('UPDATE public.stand_retos SET puntuacion_minima = 80 WHERE id = %L', r2));
    PERFORM pg_temp.como(carlos);
    PERFORM pg_temp.intentar(format('UPDATE public.stand_retos SET puntuacion_minima = 999 WHERE id = %L', r2));
    PERFORM pg_temp.como(NULL);
    SELECT CASE (SELECT puntuacion_minima FROM public.stand_retos WHERE id = r2)
             WHEN 80 THEN 'OK' WHEN 999 THEN 'EXHIBITOR editó un reto ajeno' ELSE 'ADMIN no pudo editar' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ADMIN organizador edita; EXHIBITOR no edita un reto ajeno', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(carlos);
    v := pg_temp.intentar(format('DELETE FROM public.stand_retos WHERE id = %L', r1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de un reto', 'esperado', '42501', 'obtenido', v);

    -- 5. Quién lee los retos.
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN (SELECT count(*) FROM public.stand_retos WHERE id IN (r1, r2, r3)) = 3
                THEN 'OK' ELSE 'no ve los retos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE del evento lee los retos', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(hugo);
    SELECT CASE WHEN (SELECT count(*) FROM public.stand_retos) = 0 THEN 'OK' ELSE 've retos ajenos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Usuario sin evento no lee retos', 'esperado', 'OK', 'obtenido', v);

    -- 6. Intentos.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins_int, i1, r1, st4, ev2, ana, 'FALLADO'));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT stand_id = st1 AND evento_id = ev FROM public.reto_intentos WHERE id = i1)
                THEN 'OK' ELSE 'stand_id o evento_id del cliente' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE registra un intento; stand y evento salen del reto', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins_int || ' ON CONFLICT (id) DO NOTHING', i1, r1, st1, ev, ana, 'SUPERADO'));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT count(*) = 1 AND bool_and(resultado = 'FALLADO') FROM public.reto_intentos WHERE id = i1)
                THEN 'OK' ELSE 'intento duplicado o cambiado' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Subir dos veces el mismo intento no lo duplica', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins_int, gen_random_uuid(), r1, st1, ev, luis, 'SUPERADO'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Registrar un intento en nombre de otro', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('UPDATE public.reto_intentos SET resultado = ''SUPERADO'' WHERE id = %L', i1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'UPDATE de un intento', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('DELETE FROM public.reto_intentos WHERE id = %L', i1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de un intento', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format(ins_int, gen_random_uuid(), r1, st1, ev, hugo, 'FALLADO'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Usuario sin evento registra un intento', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(luis);
    SELECT CASE WHEN (SELECT count(*) FROM public.reto_intentos) = 0 THEN 'OK' ELSE 've intentos ajenos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE no lee los intentos de otros', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(diego);
    SELECT CASE WHEN (SELECT count(*) FROM public.reto_intentos WHERE id = i1) = 1 THEN 'OK' ELSE 'no ve los intentos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF lee los intentos del evento', 'esperado', 'OK', 'obtenido', v);

    -- 7. Quitar el reto (borrado lógico) permite crear otro en el mismo stand.
    PERFORM pg_temp.como(carlos);
    PERFORM pg_temp.intentar(format('UPDATE public.stand_retos SET deleted_at = now() WHERE id = %L', r1));
    v := pg_temp.intentar(format(ins_mini, gen_random_uuid(), ev, st1, 30));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'EXHIBITOR quita su reto y crea otro', 'esperado', 'OK', 'obtenido', v);

    -- 8. Con el evento finalizado nadie edita retos.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET finalizado_at = now() WHERE id = ev;
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins_mini, gen_random_uuid(), ev, st4, 30));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF crea un reto con el evento finalizado', 'esperado', '42501', 'obtenido', v);

    -- Deshace todo lo anterior (los resultados quedan en `res`).
    RAISE EXCEPTION 'fin_verificacion_13';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_13' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.retos', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.retos')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
