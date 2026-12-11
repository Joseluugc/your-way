-- Verificación de la subida de entradas y salidas del control de puertas (Spec 05, US-5.2).
-- Ejecutar después de migrations/0022 y seed.sql. Simula usuarios del evento demo (Ana ATTENDEE,
-- Diego STAFF, Carlos EXHIBITOR, Elena ADMIN organizadora) y a Hugo, STAFF de un segundo evento
-- creado para la prueba. Todos los cambios se deshacen al terminar. Resultado: una fila por caso;
-- `ok` debe ser true en todas. `obtenido` es OK, el código de error de PostgreSQL (42501 RLS o
-- permiso) o una descripción del fallo.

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
  EXECUTE 'RESET ROLE';
  IF p_user_id IS NULL THEN
    PERFORM set_config('request.jwt.claims', '', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_user_id, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
  END IF;
END;
$$;

DO $$
DECLARE
  ev       CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
  ana      CONSTANT uuid := 'd1000000-0000-4000-8000-000000000001';
  elena    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  carlos   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000010';
  hugo     CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  sala     CONSTANT uuid := 'd2000000-0000-4000-8000-000000000001';
  otro_ev  CONSTANT uuid := 'e1700000-0000-4000-8000-000000000001';
  a_diego  CONSTANT uuid := 'e1700000-0000-4000-8000-000000000101';
  a_elena  CONSTANT uuid := 'e1700000-0000-4000-8000-000000000102';
  res jsonb := '[]';
  n int := 0;
  v text;
  primera record;
  acceso CONSTANT text :=
    'INSERT INTO public.access_logs (id, user_id, zone_id, action, "timestamp") '
    'VALUES (%L, %L, %L, %L, ''2026-12-08T10:00:00.000Z'')';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo activo con sus miembros; un segundo evento con
    -- Hugo como STAFF.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL
      WHERE id = ev;
    UPDATE public.evento_miembros SET deleted_at = now() WHERE user_id = hugo AND deleted_at IS NULL;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (diego, 'STAFF'), (carlos, 'EXHIBITOR')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    INSERT INTO public.eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, aforo_global)
      VALUES (otro_ev, 'Verificación 17', now(), now() + interval '1 day', 'Sala', 10);
    INSERT INTO public.evento_miembros (evento_id, user_id, rol) VALUES (otro_ev, hugo, 'STAFF');

    -- 1. El STAFF registra la entrada de un miembro.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(acceso, a_diego, ana, sala, 'ENTRY'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF registra una entrada', 'esperado', 'OK', 'obtenido', v);

    -- 2. El ADMIN organizador registra la salida.
    PERFORM pg_temp.como(elena);
    v := pg_temp.intentar(format(acceso, a_elena, ana, sala, 'EXIT'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El ADMIN organizador registra una salida', 'esperado', 'OK', 'obtenido', v);

    -- 3 y 4. Ni el ATTENDEE ni el EXHIBITOR registran accesos.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(acceso, gen_random_uuid(), ana, sala, 'ENTRY'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE registra su entrada', 'esperado', '42501', 'obtenido', v);
    PERFORM pg_temp.como(carlos);
    v := pg_temp.intentar(format(acceso, gen_random_uuid(), ana, sala, 'ENTRY'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un EXHIBITOR registra una entrada', 'esperado', '42501', 'obtenido', v);

    -- 5. El STAFF de otro evento no registra en este.
    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format(acceso, gen_random_uuid(), ana, sala, 'ENTRY'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF de otro evento registra aquí', 'esperado', '42501', 'obtenido', v);

    -- 6. No se registra a quien no es miembro del evento.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(acceso, gen_random_uuid(), hugo, sala, 'ENTRY'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Entrada de alguien que no es miembro', 'esperado', '42501', 'obtenido', v);

    -- 7 y 8. Los registros son inmutables: sin UPDATE ni DELETE.
    v := pg_temp.intentar(format('UPDATE public.access_logs SET action = ''EXIT'' WHERE id = %L', a_diego));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF cambia un registro', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('DELETE FROM public.access_logs WHERE id = %L', a_diego));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF borra un registro', 'esperado', '42501', 'obtenido', v);

    -- 9. El STAFF baja los accesos con la persona y la hora en UTC.
    SELECT CASE WHEN a.user_id = ana AND a."timestamp" = '2026-12-08T10:00:00.000Z' THEN 'OK'
                ELSE coalesce(a.user_id::text, 'null') || ' ' || coalesce(a."timestamp", 'null') END
      INTO v
      FROM public.accesos_de_evento(ev) a WHERE a.id = a_diego;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'accesos_de_evento da persona y hora UTC al STAFF', 'esperado', 'OK', 'obtenido', coalesce(v, 'no aparece'));

    -- 10. La página siguiente empieza después del cursor.
    SELECT a.id, a.updated_at INTO primera FROM public.accesos_de_evento(ev, NULL, NULL, 1) a;
    SELECT CASE WHEN NOT EXISTS (
                  SELECT 1 FROM public.accesos_de_evento(ev, primera.updated_at, primera.id) a
                  WHERE a.id = primera.id)
                THEN 'OK' ELSE 'repite la fila del cursor' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'accesos_de_evento sigue desde el cursor', 'esperado', 'OK', 'obtenido', v);

    -- 11. Un ATTENDEE no baja accesos con la persona.
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN count(*) = 0 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.accesos_de_evento(ev);
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'accesos_de_evento no da nada a un ATTENDEE', 'esperado', 'OK', 'obtenido', v);

    -- 12. Un ATTENDEE sigue sin poder leer user_id desde la API.
    v := pg_temp.intentar('SELECT user_id FROM public.access_logs LIMIT 1');
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee access_logs.user_id', 'esperado', '42501', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_17_accesos';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_17_accesos' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.accesos', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.accesos')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
