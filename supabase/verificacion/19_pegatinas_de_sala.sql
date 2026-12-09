-- Verificación de la Spec 17 (pegatinas NFC de las salas). Ejecutar después de migrations/0024 y
-- seed.sql. Simula a Ana (ATTENDEE), Diego (STAFF) y Elena (ADMIN organizadora) del evento demo.
-- Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser true en
-- todas. `obtenido` es OK, el código de error de PostgreSQL (42501 RLS, 23505 duplicado) o una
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
  sala     CONSTANT uuid := 'd2000000-0000-4000-8000-000000000001';
  logro    CONSTANT uuid := 'e1800000-0000-4000-8000-000000000001';
  t_diego  CONSTANT uuid := 'e1800000-0000-4000-8000-000000000101';
  t_otra   CONSTANT uuid := 'e1800000-0000-4000-8000-000000000102';
  t_ana    CONSTANT uuid := 'e1800000-0000-4000-8000-000000000103';

  res jsonb := '[]';
  n int := 0;
  v text;
  punto CONSTANT text :=
    'INSERT INTO public.nfc_tags (id, uid, type, zone_id) VALUES (%L, %L, ''ZONE_CHECKPOINT'', %L)';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo en preparación con sus miembros; la sala 1 sin
    -- pegatina y con un logro.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL,
      abierto_at = NULL WHERE id = ev;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (diego, 'STAFF')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.nfc_tags SET deleted_at = now()
      WHERE type = 'ZONE_CHECKPOINT' AND zone_id = sala AND deleted_at IS NULL;
    INSERT INTO public.event_achievements (id, evento_id, zone_id, nombre)
      VALUES (logro, ev, sala, 'Verificación 18');

    -- 1. El índice existe.
    SELECT CASE WHEN to_regclass('public.nfc_tags_punto_por_zona') IS NOT NULL THEN 'OK' ELSE 'falta' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Existe nfc_tags_punto_por_zona', 'esperado', 'OK', 'obtenido', v);

    -- 2. El STAFF asigna una pegatina a una sala de su evento.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(punto, t_diego, '04E1800000000001', sala));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF asigna la pegatina de una sala', 'esperado', 'OK', 'obtenido', v);

    -- 3. El servidor le pone el evento de la sala.
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN evento_id = ev THEN 'OK' ELSE coalesce(evento_id::text, 'NULL') END INTO v
      FROM public.nfc_tags WHERE id = t_diego;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'La pegatina de sala lleva el evento de la sala', 'esperado', 'OK', 'obtenido', coalesce(v, 'no existe'));

    -- 4. Una segunda pegatina activa para la misma sala choca con el índice.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(punto, t_otra, '04E1800000000002', sala));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Una sala no tiene dos pegatinas activas', 'esperado', '23505', 'obtenido', v);

    -- 5. Un ATTENDEE no puede asignar pegatinas.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(punto, t_ana, '04E1800000000003', sala));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE no asigna pegatinas', 'esperado', '42501', 'obtenido', v);

    -- 6. El ATTENDEE lee la pegatina de la sala.
    SELECT CASE WHEN count(*) = 1 THEN 'OK' ELSE count(*)::text END INTO v
      FROM public.nfc_tags WHERE id = t_diego;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee la pegatina de la sala', 'esperado', 'OK', 'obtenido', v);

    -- 7. El ATTENDEE se guarda el logro de la sala (al escanear la pegatina). Como la app, envía
    -- id y unlocked_at, que no tienen valor por defecto.
    v := pg_temp.intentar(format(
      'INSERT INTO public.user_achievements (id, user_id, evento_id, achievement_id, unlocked_at)
       VALUES (gen_random_uuid(), %L, %L, %L, now())',
      ana, ev, logro));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE se guarda su logro de sala', 'esperado', 'OK', 'obtenido', v);

    -- 8. borrar_sala libera la pegatina de la sala.
    PERFORM pg_temp.como(elena);
    SELECT public.borrar_sala(sala) ->> 'resultado' INTO v;
    IF v = 'borrado' THEN
      PERFORM pg_temp.como(NULL);
      SELECT CASE WHEN deleted_at IS NOT NULL THEN 'OK' ELSE 'sigue activa' END INTO v
        FROM public.nfc_tags WHERE id = t_diego;
    END IF;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'borrar_sala libera la pegatina', 'esperado', 'OK', 'obtenido', v);

    -- 9. Ninguna sala VIP tiene pegatina activa.
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN count(*) = 0 THEN 'OK' ELSE count(*)::text END INTO v
      FROM public.nfc_tags t JOIN public.zones z ON z.id = t.zone_id
      WHERE t.type = 'ZONE_CHECKPOINT' AND t.deleted_at IS NULL AND z.required_role = 'VIP';
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Las salas VIP no tienen pegatina', 'esperado', 'OK', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_19_pegatinas_sala';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_19_pegatinas_sala' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.pegatinas_sala', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.pegatinas_sala')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
