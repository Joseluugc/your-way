-- Verificación de la Spec 16 (etiquetas NFC de los estands). Ejecutar después de migrations/0021 y
-- seed.sql. Simula usuarios del evento demo (Ana ATTENDEE, Diego STAFF, Carlos EXHIBITOR, Elena
-- ADMIN organizadora) y a Hugo, STAFF de un segundo evento creado para la prueba.
-- Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser true
-- en todas. `obtenido` es OK, el código de error de PostgreSQL (42501 RLS, 23505 duplicado) o una
-- descripción del fallo.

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
  st3      CONSTANT uuid := 'd3000000-0000-4000-8000-000000000003';
  st4      CONSTANT uuid := 'd3000000-0000-4000-8000-000000000004';
  p_ana    CONSTANT uuid := 'd4000000-0000-4000-8000-000000000001';
  otro_ev  CONSTANT uuid := 'e1600000-0000-4000-8000-000000000001';
  otro_st  CONSTANT uuid := 'e1600000-0000-4000-8000-000000000002';
  t_diego  CONSTANT uuid := 'e1600000-0000-4000-8000-000000000101';
  t_elena  CONSTANT uuid := 'e1600000-0000-4000-8000-000000000102';
  t_otro   CONSTANT uuid := 'e1600000-0000-4000-8000-000000000103';

  res jsonb := '[]';
  n int := 0;
  v text;
  punto CONSTANT text :=
    'INSERT INTO public.nfc_tags (id, uid, type, stand_id) VALUES (%L, %L, ''STAND_POINT'', %L)';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo activo con sus miembros; los estands 3 y 4 sin
    -- pegatina; la pulsera de Ana activa; un segundo evento con un estand y Hugo como STAFF.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL
      WHERE id = ev;
    UPDATE public.evento_miembros SET deleted_at = now() WHERE user_id = hugo AND deleted_at IS NULL;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (diego, 'STAFF'), (carlos, 'EXHIBITOR')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.nfc_tags SET deleted_at = now()
      WHERE type = 'STAND_POINT' AND stand_id IN (st3, st4) AND deleted_at IS NULL;
    UPDATE public.nfc_tags SET deleted_at = NULL, evento_id = ev WHERE id = p_ana;
    INSERT INTO public.eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, aforo_global)
      VALUES (otro_ev, 'Verificación 16', now(), now() + interval '1 day', 'Sala', 10);
    INSERT INTO public.evento_miembros (evento_id, user_id, rol) VALUES (otro_ev, hugo, 'STAFF');
    INSERT INTO public.stands (id, name, evento_id, map_x, map_y) VALUES (otro_st, 'Estand 16', otro_ev, 50, 50);

    -- 1. El STAFF asigna una pegatina a un estand de su evento.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(punto, t_diego, '04E1600000000001', st3));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF asigna una pegatina', 'esperado', 'OK', 'obtenido', v);

    -- 2. El servidor le pone el evento del estand.
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN evento_id = ev THEN 'OK' ELSE coalesce(evento_id::text, 'null') END INTO v
      FROM public.nfc_tags WHERE id = t_diego;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'evento_id lo fija el trigger', 'esperado', 'OK', 'obtenido', coalesce(v, 'no existe'));

    -- 3. Una segunda pegatina activa en el mismo estand.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(punto, gen_random_uuid(), '04E1600000000002', st3));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Segunda pegatina activa del mismo estand', 'esperado', '23505', 'obtenido', v);

    -- 4. Un UID que ya es una pulsera del evento.
    v := pg_temp.intentar(format(punto, gen_random_uuid(), '04:A1:00:00:00:01', st4));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'UID que ya es una pulsera del evento', 'esperado', '23505', 'obtenido', v);

    -- 5. El STAFF libera la pegatina.
    v := pg_temp.intentar(format('UPDATE public.nfc_tags SET deleted_at = now() WHERE id = %L', t_diego));
    IF v = 'OK' THEN
      PERFORM pg_temp.como(NULL);
      SELECT CASE WHEN deleted_at IS NOT NULL THEN 'OK' ELSE 'sigue activa' END INTO v
        FROM public.nfc_tags WHERE id = t_diego;
    END IF;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF libera la pegatina', 'esperado', 'OK', 'obtenido', v);

    -- 6. El ADMIN organizador asigna una pegatina.
    PERFORM pg_temp.como(elena);
    v := pg_temp.intentar(format(punto, t_elena, '04E1600000000003', st4));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El ADMIN organizador asigna una pegatina', 'esperado', 'OK', 'obtenido', v);

    -- 7 y 8. Ni el ATTENDEE ni el EXHIBITOR pueden asignar.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(punto, gen_random_uuid(), '04E1600000000004', st3));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE asigna una pegatina', 'esperado', '42501', 'obtenido', v);
    PERFORM pg_temp.como(carlos);
    v := pg_temp.intentar(format(punto, gen_random_uuid(), '04E1600000000005', st3));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un EXHIBITOR asigna una pegatina', 'esperado', '42501', 'obtenido', v);

    -- 9. El STAFF de otro evento no asigna en este.
    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format(punto, gen_random_uuid(), '04E1600000000006', st3));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF de otro evento asigna aquí', 'esperado', '42501', 'obtenido', v);

    -- 10. El mismo UID se puede usar en otro evento.
    v := pg_temp.intentar(format(punto, t_otro, '04E1600000000003', otro_st));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'La misma pegatina en otro evento', 'esperado', 'OK', 'obtenido', v);

    -- 11. Un miembro lee las pegatinas de su evento, pero no las de otro.
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN EXISTS (SELECT 1 FROM public.nfc_tags WHERE id = t_elena)
                 AND NOT EXISTS (SELECT 1 FROM public.nfc_tags WHERE id = t_otro)
                THEN 'OK' ELSE 'lectura incorrecta' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee solo las pegatinas de su evento', 'esperado', 'OK', 'obtenido', v);

    -- 12. borrar_stand libera la pegatina del estand (con el evento en preparación).
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET abierto_at = NULL WHERE id = ev;
    PERFORM pg_temp.como(elena);
    SELECT public.borrar_stand(st4) ->> 'resultado' INTO v;
    IF v = 'borrado' THEN
      PERFORM pg_temp.como(NULL);
      SELECT CASE WHEN deleted_at IS NOT NULL THEN 'OK' ELSE 'sigue activa' END INTO v
        FROM public.nfc_tags WHERE id = t_elena;
    END IF;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'borrar_stand libera la pegatina', 'esperado', 'OK', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_16_etiquetas';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_16_etiquetas' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.etiquetas', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.etiquetas')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
