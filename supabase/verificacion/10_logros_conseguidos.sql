-- Verificación de la Spec 12, TASK-42 (conseguir logros de stands y salas). Ejecutar después
-- de migrations/0015 y seed.sql. Simula usuarios del evento demo (Ana ATTENDEE, Diego STAFF,
-- Carlos EXHIBITOR, Elena ADMIN organizadora y Hugo, que no es miembro).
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
  ev     CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
  ana    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000001';
  elena  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  carlos CONSTANT uuid := 'd1000000-0000-4000-8000-000000000010';
  hugo   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  st1    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000001';
  sala1  CONSTANT uuid := 'd2000000-0000-4000-8000-000000000001';
  otro_ev CONSTANT uuid := 'e1500000-0000-4000-8000-000000000001';
  l_stand CONSTANT uuid := 'e1500000-0000-4000-8000-000000000101';
  l_sala  CONSTANT uuid := 'e1500000-0000-4000-8000-000000000102';
  u1     CONSTANT uuid := 'e1500000-0000-4000-8000-000000000201';

  res jsonb := '[]';
  n int := 0;
  v text;
  ins CONSTANT text :=
    'INSERT INTO public.user_achievements (id, user_id, evento_id, code, achievement_id, unlocked_at)
     VALUES (%L, %L, %L, %L, %L, now())';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo sin finalizar, miembros activos y dos logros.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL WHERE id = ev;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (diego, 'STAFF'), (carlos, 'EXHIBITOR')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.evento_miembros SET deleted_at = now() WHERE evento_id = ev AND user_id = hugo;
    UPDATE public.stands SET deleted_at = NULL WHERE id = st1;
    UPDATE public.zones SET deleted_at = NULL WHERE id = sala1;
    DELETE FROM public.user_achievements WHERE user_id IN (ana, carlos, hugo, diego);
    INSERT INTO public.event_achievements (id, evento_id, stand_id, nombre) VALUES (l_stand, ev, st1, 'Visitante');
    INSERT INTO public.event_achievements (id, evento_id, zone_id, nombre) VALUES (l_sala, ev, sala1, 'Explorador');

    -- 1. La propia persona sube el logro del stand que selló.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins, u1, ana, otro_ev, NULL, l_stand));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT evento_id = ev FROM public.user_achievements WHERE id = u1)
                THEN 'OK' ELSE 'evento_id del cliente' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE sube su logro de stand; evento_id lo fija el servidor', 'esperado', 'OK', 'obtenido', v);

    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), ana, ev, NULL, l_stand));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El mismo logro desde otro móvil (otro id)', 'esperado', '23505', 'obtenido', v);
    v := pg_temp.intentar(format(
      'INSERT INTO public.user_achievements (id, user_id, evento_id, achievement_id, unlocked_at)
       VALUES (%L, %L, %L, %L, now()) ON CONFLICT (id) DO NOTHING', u1, ana, ev, l_stand));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Repetir la subida (ON CONFLICT (id) DO NOTHING)', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), carlos, ev, NULL, l_stand));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE da un logro a otra persona', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), carlos, ev, 'EARLY_BIRD', NULL));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE da una insignia fija a otra persona', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), ana, ev, 'EARLY_BIRD', NULL));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE guarda su insignia fija', 'esperado', 'OK', 'obtenido', v);

    -- 2. El STAFF de la puerta guarda el logro de sala de quien entra.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), ana, ev, NULL, l_sala));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF da el logro de sala a un miembro', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), carlos, ev, NULL, l_stand));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF da un logro de stand a otra persona', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), hugo, ev, NULL, l_sala));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF da un logro de sala a quien no es miembro', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format(ins, gen_random_uuid(), hugo, ev, NULL, l_stand));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Quien no es miembro se da un logro', 'esperado', '42501', 'obtenido', v);

    -- 3. Lectura.
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN (SELECT count(*) FROM public.user_achievements WHERE user_id = ana) = 3
                 AND (SELECT count(*) FROM public.user_achievements WHERE user_id <> ana) = 0
                THEN 'OK' ELSE 'lectura incorrecta' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE lee solo sus logros', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(carlos);
    SELECT CASE WHEN (SELECT count(*) FROM public.user_achievements WHERE user_id = ana) = 0
                THEN 'OK' ELSE 've logros ajenos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Otro miembro no lee logros ajenos', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(diego);
    SELECT CASE WHEN (SELECT count(*) FROM public.user_achievements WHERE user_id = ana) = 3
                THEN 'OK' ELSE 'no ve los logros del evento' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF lee los logros del evento', 'esperado', 'OK', 'obtenido', v);

    -- 4. Inmutables.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format('UPDATE public.user_achievements SET unlocked_at = now() WHERE id = %L', u1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'UPDATE de un logro conseguido', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('DELETE FROM public.user_achievements WHERE id = %L', u1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de un logro conseguido', 'esperado', '42501', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_12_conseguidos';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_12_conseguidos' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.conseguidos', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.conseguidos')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
