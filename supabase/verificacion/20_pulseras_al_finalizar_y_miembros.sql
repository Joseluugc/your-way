-- Verificación de la 0025 (Spec 15, TASK-66): pulseras liberadas al finalizar, privacidad de
-- `users` y miembros de los eventos gestionados. Ejecutar después de migrations/0025 y seed.sql.
-- Simula usuarios del evento demo (Ana y Luis ATTENDEE, Diego STAFF, Elena ADMIN organizadora),
-- a Nora, que se une durante la prueba, y a Hugo, miembro de un segundo evento creado para la
-- prueba. Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser
-- true en todas. `obtenido` es OK, el código de error de PostgreSQL (42501 RLS o permiso) o una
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
  luis     CONSTANT uuid := 'd1000000-0000-4000-8000-000000000002';
  elena    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  pablo    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000004';
  hugo     CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  nora     CONSTANT uuid := 'd1000000-0000-4000-8000-000000000013';
  p_ana    CONSTANT uuid := 'd4000000-0000-4000-8000-000000000001';
  p_luis   CONSTANT uuid := 'd4000000-0000-4000-8000-000000000002';
  uid_ana  CONSTANT text := '04:A1:00:00:00:01';
  uid_luis CONSTANT text := '04:A1:00:00:00:02';
  otro_ev  CONSTANT uuid := 'e2000000-0000-4000-8000-000000000001';
  res jsonb := '[]';
  n int := 0;
  v text;
  pulsera CONSTANT text :=
    'INSERT INTO public.nfc_tags (id, uid, type, user_id, evento_id)
     VALUES (%L, %L, ''USER_WRISTBAND'', %L, %L)';
  lead CONSTANT text :=
    'INSERT INTO public.leads (id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at)
     VALUES (%L, %L, %L, %L, %L, %L)';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo activo, Ana, Luis y Diego miembros con su pulsera
    -- activa; Pablo dejó el evento; Nora fuera; un segundo evento con Hugo como único miembro.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL,
                              abierto_at = COALESCE(abierto_at, now())
      WHERE id = ev;
    UPDATE public.evento_miembros SET deleted_at = now()
      WHERE user_id IN (nora, pablo) AND deleted_at IS NULL;
    -- Hugo nunca ha estado en el evento demo (se borra su historial, que se deshace al final).
    DELETE FROM public.evento_miembros WHERE user_id = hugo;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (luis, 'ATTENDEE'), (diego, 'STAFF')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.nfc_tags SET deleted_at = now()
      WHERE type = 'USER_WRISTBAND' AND user_id IN (nora, hugo) AND deleted_at IS NULL;
    UPDATE public.nfc_tags SET deleted_at = NULL, evento_id = ev WHERE id IN (p_ana, p_luis);
    DELETE FROM public.leads WHERE scanner_user_id IN (ana, luis, nora, hugo);
    INSERT INTO public.eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, aforo_global)
      VALUES (otro_ev, 'Verificación 20', now(), now() + interval '1 day', 'Sala', 10);
    INSERT INTO public.evento_miembros (evento_id, user_id, rol) VALUES (otro_ev, hugo, 'ATTENDEE');

    -- 1. Nadie lee la empresa ni el LinkedIn desde la API.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar('SELECT company FROM public.users LIMIT 1');
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee users.company', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar('SELECT linkedin_url FROM public.users LIMIT 1');
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee users.linkedin_url', 'esperado', '42501', 'obtenido', v);

    -- 2. Filas de `users` visibles: la propia, las del evento y la del organizador.
    SELECT CASE WHEN count(*) = 1 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.users WHERE id = ana;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee su propia fila', 'esperado', 'OK', 'obtenido', v);
    SELECT CASE WHEN count(*) = 1 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.users WHERE id = luis;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee a otro miembro de su evento', 'esperado', 'OK', 'obtenido', v);
    SELECT CASE WHEN count(*) = 1 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.users WHERE id = elena;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee al organizador de su evento', 'esperado', 'OK', 'obtenido', v);
    SELECT CASE WHEN count(*) = 0 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.users WHERE id = hugo;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee a alguien que nunca estuvo en su evento', 'esperado', 'OK', 'obtenido', v);
    -- Quien dejó el evento se sigue viendo (puede ser el dueño de un estand del mapa).
    SELECT CASE WHEN count(*) = 1 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.users WHERE id = pablo;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE lee a un antiguo miembro de su evento', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(elena);
    SELECT CASE WHEN count(*) = 1 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.users WHERE id = diego;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El organizador lee a un miembro', 'esperado', 'OK', 'obtenido', v);

    -- 3. Miembros de los eventos gestionados (US-15.7).
    PERFORM pg_temp.como(diego);
    SELECT CASE WHEN EXISTS (SELECT 1 FROM public.miembros_de_eventos_gestionados() g
                             WHERE g.evento_id = ev AND g.user_id = ana AND g.rol = 'ATTENDEE'
                               AND g.name IS NOT NULL AND g.email IS NOT NULL)
                THEN 'OK' ELSE 'no aparece Ana' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF baja los miembros con su rol', 'esperado', 'OK', 'obtenido', v);
    SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.miembros_de_eventos_gestionados() g
                                 WHERE g.user_id = hugo OR g.evento_id <> ev)
                THEN 'OK' ELSE 'da miembros de otro evento' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF no baja miembros de otro evento', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(elena);
    SELECT CASE WHEN EXISTS (SELECT 1 FROM public.miembros_de_eventos_gestionados() g
                             WHERE g.evento_id = ev AND g.user_id = diego AND g.rol = 'STAFF')
                THEN 'OK' ELSE 'no aparece Diego' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El ADMIN organizador baja los miembros', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN count(*) = 0 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.miembros_de_eventos_gestionados();
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE no baja los miembros', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(hugo);
    SELECT CASE WHEN count(*) = 0 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.miembros_de_eventos_gestionados();
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE de otro evento no baja miembros', 'esperado', 'OK', 'obtenido', v);

    -- 4. Una pulsera liberada se vincula con otra cuenta en el mismo evento (US-15.3).
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format('UPDATE public.nfc_tags SET deleted_at = now() WHERE id = %L', p_ana));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Ana libera su pulsera', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(NULL);
    INSERT INTO public.evento_miembros (evento_id, user_id, rol) VALUES (ev, nora, 'ATTENDEE')
      ON CONFLICT (evento_id, user_id) DO UPDATE SET deleted_at = NULL, rol = 'ATTENDEE';
    PERFORM pg_temp.como(nora);
    v := pg_temp.intentar(format(pulsera, gen_random_uuid(), uid_ana, nora, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Otra cuenta vincula la pulsera liberada en el mismo evento', 'esperado', 'OK', 'obtenido', v);

    -- 5. La pulsera de un evento se vincula también en otro (unicidad por evento).
    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format(pulsera, gen_random_uuid(), uid_luis, hugo, otro_ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Una pulsera activa en un evento se vincula en otro', 'esperado', 'OK', 'obtenido', v);

    -- 6. El organizador finaliza: no queda ninguna pulsera activa del evento.
    PERFORM pg_temp.como(elena);
    v := pg_temp.intentar(format('SELECT public.finalizar_evento(%L)', ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El organizador finaliza el evento', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN count(*) = 0 THEN 'OK' ELSE count(*)::text || ' pulseras activas' END INTO v
      FROM public.nfc_tags WHERE type = 'USER_WRISTBAND' AND evento_id = ev AND deleted_at IS NULL;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'finalizar_evento libera todas las pulseras', 'esperado', 'OK', 'obtenido', v);
    SELECT CASE WHEN count(*) = 1 THEN 'OK' ELSE count(*)::text || ' pulseras activas' END INTO v
      FROM public.nfc_tags WHERE type = 'USER_WRISTBAND' AND evento_id = otro_ev AND deleted_at IS NULL;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'finalizar_evento no toca las pulseras de otro evento', 'esperado', 'OK', 'obtenido', v);
    SELECT CASE WHEN count(*) = 0 THEN 'OK' ELSE count(*)::text || ' pegatinas liberadas' END INTO v
      FROM public.nfc_tags WHERE type <> 'USER_WRISTBAND' AND evento_id = ev
        AND deleted_at IS NOT NULL AND deleted_at >= (SELECT finalizado_at FROM public.eventos WHERE id = ev);
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'finalizar_evento no libera las pegatinas', 'esperado', 'OK', 'obtenido', v);

    -- 7. El registro que queda en una pulsera liberada no crea leads válidos.
    PERFORM pg_temp.como(luis);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, luis, nora, uid_ana, now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Lead con una pulsera liberada al finalizar', 'esperado', '42501', 'obtenido', v);

    -- 8. Con el evento finalizado nadie lo gestiona: no se bajan sus miembros.
    PERFORM pg_temp.como(elena);
    SELECT CASE WHEN count(*) = 0 THEN 'OK' ELSE count(*)::text || ' filas' END INTO v
      FROM public.miembros_de_eventos_gestionados() g WHERE g.evento_id = ev;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un evento finalizado no da miembros', 'esperado', 'OK', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_20';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_20' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.pulseras_finalizar', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.pulseras_finalizar')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
