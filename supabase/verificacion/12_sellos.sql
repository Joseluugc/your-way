-- Verificación de la Spec 12, TASK-44 (sellos en el servidor para el premio de salida). Ejecutar
-- después de migrations/0017 y seed.sql. Simula usuarios del evento demo (Ana ATTENDEE, Diego
-- STAFF, Carlos EXHIBITOR, Elena ADMIN organizadora y Hugo, que no es miembro).
-- Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser true
-- en todas. `obtenido` es OK, el código de error de PostgreSQL (42501 RLS o privilegio,
-- 23505 duplicado) o una descripción del fallo.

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
  ev     CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
  ana    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000001';
  elena  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  carlos CONSTANT uuid := 'd1000000-0000-4000-8000-000000000010';
  hugo   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  st1    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000001';
  st2    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000002';
  otro_ev CONSTANT uuid := 'e1700000-0000-4000-8000-000000000001';
  s1     CONSTANT uuid := 'e1700000-0000-4000-8000-000000000201';

  res jsonb := '[]';
  n int := 0;
  v text;
  consulta jsonb;
  ins CONSTANT text :=
    'INSERT INTO public.user_stamps (id, user_id, stand_id, evento_id, scanned_at,
       applied_multiplier, trivia_result)
     VALUES (%L, %L, %L, %L, now(), 1, ''SKIPPED'')';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo abierto, miembros activos y sin sellos previos.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL,
      abierto_at = COALESCE(abierto_at, now()) WHERE id = ev;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (diego, 'STAFF'), (carlos, 'EXHIBITOR')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.evento_miembros SET deleted_at = now() WHERE evento_id = ev AND user_id = hugo;
    UPDATE public.stands SET deleted_at = NULL WHERE id IN (st1, st2);
    DELETE FROM public.prize_deliveries WHERE evento_id = ev AND user_id = ana;
    DELETE FROM public.user_stamps WHERE user_id IN (ana, carlos, hugo, diego);

    -- 1. La propia persona sube su sello.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins, s1, ana, st1, otro_ev));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT evento_id = ev FROM public.user_stamps WHERE id = s1)
                THEN 'OK' ELSE 'evento_id del cliente' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE sube su sello; evento_id lo fija el servidor', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), ana, st1, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El mismo sello desde otro móvil (otro id)', 'esperado', '23505', 'obtenido', v);
    v := pg_temp.intentar(format(ins || ' ON CONFLICT (user_id, stand_id) DO NOTHING', s1, ana, st1, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Repetir la subida (ON CONFLICT (user_id, stand_id) DO NOTHING)', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), carlos, st2, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE crea un sello a otra persona', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), ana, st2, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF crea un sello a un asistente', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), hugo, st1, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Quien no es miembro se crea un sello', 'esperado', '42501', 'obtenido', v);

    -- 2. Lectura.
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN (SELECT count(*) FROM public.user_stamps WHERE user_id = ana) = 1
                THEN 'OK' ELSE 'no ve su sello' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE lee sus sellos', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(carlos);
    SELECT CASE WHEN (SELECT count(*) FROM public.user_stamps WHERE user_id = ana) = 0
                THEN 'OK' ELSE 've sellos ajenos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Otro miembro no lee sellos ajenos', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(diego);
    SELECT CASE WHEN (SELECT count(*) FROM public.user_stamps WHERE user_id = ana) = 1
                THEN 'OK' ELSE 'no ve los sellos del evento' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF lee los sellos del evento', 'esperado', 'OK', 'obtenido', v);

    -- 3. El premio de salida cuenta el sello subido.
    consulta := public.consultar_premio(ev, ana);
    SELECT CASE WHEN consulta->>'resultado' = 'consulta' AND (consulta->>'sellados')::int = 1
                THEN 'OK' ELSE consulta::text END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'consultar_premio cuenta el sello subido', 'esperado', 'OK', 'obtenido', v);

    -- 4. Inmutables.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format('UPDATE public.user_stamps SET scanned_at = now() WHERE id = %L', s1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'UPDATE de un sello', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('DELETE FROM public.user_stamps WHERE id = %L', s1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de un sello', 'esperado', '42501', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_12_sellos';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_12_sellos' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.sellos', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.sellos')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
