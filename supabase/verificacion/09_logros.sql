-- Verificación de la Spec 12, TASK-41 (logros configurables de stands y salas). Ejecutar después
-- de migrations/0014 y seed.sql. Simula usuarios del evento demo (Ana ATTENDEE, Diego STAFF,
-- Carlos EXHIBITOR, Elena ADMIN organizadora, Irene ADMIN de otro evento y Hugo sin evento).
-- Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser true
-- en todas. `obtenido` es OK, el código de error de PostgreSQL (42501 RLS o privilegio,
-- 23505 duplicado, 23514 CHECK, 22001 texto demasiado largo) o una descripción del fallo.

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
  elena  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  carlos CONSTANT uuid := 'd1000000-0000-4000-8000-000000000010';
  irene  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000011';
  hugo   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  -- Estands y sala del evento demo; evento de Irene en preparación con un stand
  st1    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000001';
  st2    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000002';
  sala1  CONSTANT uuid := 'd2000000-0000-4000-8000-000000000001';
  ev2    CONSTANT uuid := 'e1400000-0000-4000-8000-000000000001';
  st_ev2 CONSTANT uuid := 'e1400000-0000-4000-8000-000000000002';
  -- Logros de la verificación
  l1     CONSTANT uuid := 'e1400000-0000-4000-8000-000000000101';
  l2     CONSTANT uuid := 'e1400000-0000-4000-8000-000000000102';
  l3     CONSTANT uuid := 'e1400000-0000-4000-8000-000000000103';
  l4     CONSTANT uuid := 'e1400000-0000-4000-8000-000000000104';

  res jsonb := '[]';
  n int := 0;
  v text;

  ins_stand CONSTANT text :=
    'INSERT INTO public.event_achievements (id, evento_id, stand_id, nombre) VALUES (%L, %L, %L, %L)';
  ins_sala CONSTANT text :=
    'INSERT INTO public.event_achievements (id, evento_id, zone_id, nombre) VALUES (%L, %L, %L, %L)';
  ins_conseguido CONSTANT text :=
    'INSERT INTO public.user_achievements (id, user_id, evento_id, code, achievement_id, unlocked_at)
     VALUES (gen_random_uuid(), %L, %L, %L, %L, now())';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo de Elena sin finalizar, miembros activos.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos
      SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL
      WHERE id = ev;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (diego, 'STAFF'), (carlos, 'EXHIBITOR')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.stands SET deleted_at = NULL WHERE id IN (st1, st2);
    UPDATE public.zones SET deleted_at = NULL WHERE id = sala1;
    INSERT INTO public.eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, codigo,
                                codigo_staff, organizador_id, aforo_global)
      VALUES (ev2, 'Verificación 12 logros', now(), now() + interval '1 day', 'Sala de pruebas',
              'V12L01', 'V12L02', irene, 100);
    INSERT INTO public.stands (id, name, map_x, map_y, evento_id, creado_por)
      VALUES (st_ev2, 'Stand de otro evento', 10, 10, ev2, irene);

    -- 1. Quién crea logros.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins_stand, l1, ev, st1, 'Visitante'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF crea un logro de stand', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(elena);
    v := pg_temp.intentar(format(ins_sala, l2, ev, sala1, 'Explorador'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ADMIN organizador crea un logro de sala', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(carlos);
    v := pg_temp.intentar(format(ins_stand, gen_random_uuid(), ev, st1, 'X'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'EXHIBITOR crea un logro', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins_stand, gen_random_uuid(), ev, st1, 'X'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE crea un logro', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(irene);
    v := pg_temp.intentar(format(ins_stand, gen_random_uuid(), ev, st1, 'X'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ADMIN de otro evento crea un logro', 'esperado', '42501', 'obtenido', v);

    -- 2. CHECK y longitudes.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(
      'INSERT INTO public.event_achievements (id, evento_id, stand_id, zone_id, nombre)
       VALUES (%L, %L, %L, %L, ''X'')', gen_random_uuid(), ev, st1, sala1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Logro de un stand y una sala a la vez', 'esperado', '23514', 'obtenido', v);
    v := pg_temp.intentar(format(ins_stand, gen_random_uuid(), ev, st1, '   '));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Logro sin nombre', 'esperado', '23514', 'obtenido', v);
    v := pg_temp.intentar(format(ins_stand, gen_random_uuid(), ev, st1, repeat('n', 61)));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Nombre de más de 60 caracteres', 'esperado', '22001', 'obtenido', v);

    -- 3. Campos que fija el servidor.
    v := pg_temp.intentar(format(ins_stand, l3, ev2, st2, 'Curioso'));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT evento_id = ev FROM public.event_achievements WHERE id = l3)
                THEN 'OK' ELSE 'evento_id del cliente' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'evento_id lo fija el servidor a partir del stand', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins_stand, gen_random_uuid(), ev, st_ev2, 'X'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF crea un logro en un stand de otro evento', 'esperado', '42501', 'obtenido', v);

    v := pg_temp.intentar(format('UPDATE public.event_achievements SET stand_id = %L, nombre = ''Muy curioso'' WHERE id = %L', st1, l3));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT stand_id = st2 AND nombre = 'Muy curioso' FROM public.event_achievements WHERE id = l3)
                THEN 'OK' ELSE 'stand_id cambiado o nombre sin editar' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF edita el nombre; un UPDATE no cambia el stand', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format('DELETE FROM public.event_achievements WHERE id = %L', l1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de un logro', 'esperado', '42501', 'obtenido', v);

    -- 4. Quién lee los logros.
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN (SELECT count(*) FROM public.event_achievements WHERE id IN (l1, l2, l3)) = 3
                THEN 'OK' ELSE 'no ve los logros' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE del evento lee los logros', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(hugo);
    SELECT CASE WHEN (SELECT count(*) FROM public.event_achievements) = 0 THEN 'OK' ELSE 've logros ajenos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Usuario sin evento no lee logros', 'esperado', 'OK', 'obtenido', v);

    -- 5. user_achievements: insignia fija o logro configurable, y este una vez por persona.
    PERFORM pg_temp.como(NULL);
    v := pg_temp.intentar(format(ins_conseguido, ana, ev, NULL, l1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Se guarda un logro configurable conseguido', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(ins_conseguido, ana, ev, NULL, l1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El mismo logro dos veces para la misma persona', 'esperado', '23505', 'obtenido', v);
    v := pg_temp.intentar(format(ins_conseguido, ana, ev, 'EARLY_BIRD', l2));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Fila con code y achievement_id a la vez', 'esperado', '23514', 'obtenido', v);
    v := pg_temp.intentar(format(ins_conseguido, ana, ev, NULL, NULL));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Fila sin code ni achievement_id', 'esperado', '23514', 'obtenido', v);

    -- 6. borrar_stand quita los logros del stand (evento de Irene, en preparación).
    PERFORM pg_temp.como(irene);
    v := pg_temp.intentar(format(ins_stand, l4, ev2, st_ev2, 'Pionero'));
    IF v = 'OK' THEN
      v := public.borrar_stand(st_ev2) ->> 'resultado';
    END IF;
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'borrado' THEN v
                WHEN (SELECT deleted_at IS NOT NULL FROM public.event_achievements WHERE id = l4)
                THEN 'OK' ELSE 'el logro sigue activo' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'borrar_stand quita los logros del stand', 'esperado', 'OK', 'obtenido', v);

    -- 7. Con el evento finalizado nadie crea logros.
    UPDATE public.eventos SET finalizado_at = now() WHERE id = ev;
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins_stand, gen_random_uuid(), ev, st1, 'Tarde'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF crea un logro con el evento finalizado', 'esperado', '42501', 'obtenido', v);

    -- Deshace todo lo anterior (los resultados quedan en `res`).
    RAISE EXCEPTION 'fin_verificacion_12_logros';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_12_logros' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.logros', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.logros')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
