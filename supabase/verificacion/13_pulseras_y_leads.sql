-- Verificación de la Spec 15 (pulseras personales y contactos B2B). Ejecutar después de
-- migrations/0018 y seed.sql. Simula usuarios del evento demo (Ana, Luis, Lucía y Pablo ATTENDEE,
-- Diego STAFF, Carlos EXHIBITOR, Elena ADMIN organizadora) y a Hugo, miembro de un segundo evento
-- creado para la prueba.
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
  ev      CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
  ana     CONSTANT uuid := 'd1000000-0000-4000-8000-000000000001';
  luis    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000002';
  lucia   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000003';
  pablo   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000004';
  elena   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  carlos  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000010';
  hugo    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  st1     CONSTANT uuid := 'd3000000-0000-4000-8000-000000000001';
  -- Pulseras del seed (UID con ':'; en las pruebas se usan otros formatos del mismo UID).
  p_ana   CONSTANT uuid := 'd4000000-0000-4000-8000-000000000001';
  p_luis  CONSTANT uuid := 'd4000000-0000-4000-8000-000000000002';
  p_lucia CONSTANT uuid := 'd4000000-0000-4000-8000-000000000003';
  p_pablo CONSTANT uuid := 'd4000000-0000-4000-8000-000000000004';
  p_carlos CONSTANT uuid := 'd4000000-0000-4000-8000-000000000010';
  otro_ev CONSTANT uuid := 'e1800000-0000-4000-8000-000000000001';
  nueva   CONSTANT uuid := 'e1800000-0000-4000-8000-000000000101';
  punto   CONSTANT uuid := 'e1800000-0000-4000-8000-000000000102';
  lead1   CONSTANT uuid := 'e1800000-0000-4000-8000-000000000201';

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
    -- Preparación (como postgres): evento demo activo, miembros y pulseras activas, sin leads.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL
      WHERE id = ev;
    UPDATE public.evento_miembros SET deleted_at = now() WHERE user_id = hugo AND deleted_at IS NULL;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (luis, 'ATTENDEE'), (lucia, 'ATTENDEE'),
                   (diego, 'STAFF'), (carlos, 'EXHIBITOR')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    -- Pablo dejó el evento, pero su pulsera sigue activa (para probar al escaneado no miembro).
    UPDATE public.evento_miembros SET deleted_at = now() WHERE evento_id = ev AND user_id = pablo;
    UPDATE public.nfc_tags SET deleted_at = NULL, evento_id = ev
      WHERE id IN (p_ana, p_luis, p_pablo, p_carlos);
    -- Lucía, sin pulsera activa.
    UPDATE public.nfc_tags SET deleted_at = now() WHERE id = p_lucia;
    -- El estand 1 sin pegatina: desde la 0021 solo admite una activa (nfc_tags_punto_por_stand)
    -- y el seed ya le da una, así que el caso del STAFF chocaría con ella (23505).
    UPDATE public.nfc_tags SET deleted_at = now()
      WHERE stand_id = st1 AND type = 'STAND_POINT' AND deleted_at IS NULL;
    DELETE FROM public.leads WHERE scanner_user_id IN (ana, luis, hugo, diego, elena);
    -- Segundo evento con Hugo como miembro (para la unicidad por evento).
    INSERT INTO public.eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, aforo_global)
      VALUES (otro_ev, 'Verificación 13', now(), now() + interval '1 day', 'Sala', 10);
    INSERT INTO public.evento_miembros (evento_id, user_id, rol) VALUES (otro_ev, hugo, 'ATTENDEE');

    -- 1. Lectura de pulseras.
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN (SELECT count(*) FROM public.nfc_tags
                      WHERE evento_id = ev AND type = 'USER_WRISTBAND' AND user_id <> ana) >= 3
                THEN 'OK' ELSE 'no ve las pulseras del evento' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un miembro lee las pulseras de su evento', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(hugo);
    SELECT CASE WHEN (SELECT count(*) FROM public.nfc_tags WHERE evento_id = ev) = 0
                THEN 'OK' ELSE 've etiquetas de un evento ajeno' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Quien no es miembro no lee las etiquetas del evento', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(elena);
    SELECT CASE WHEN (SELECT count(*) FROM public.nfc_tags
                      WHERE evento_id = ev AND type = 'USER_WRISTBAND') >= 4
                THEN 'OK' ELSE 'no ve las pulseras' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El ADMIN organizador lee las pulseras de su evento', 'esperado', 'OK', 'obtenido', v);

    -- 2. Vincular y revincular la propia pulsera.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(pulsera, nueva, 'E1:80:00:00:00:01', ana, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Segunda pulsera activa del mismo miembro', 'esperado', '23505', 'obtenido', v);
    v := pg_temp.intentar(format('UPDATE public.nfc_tags SET deleted_at = now() WHERE id = %L', p_ana));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El miembro libera su pulsera (borrado lógico)', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(pulsera, nueva, 'E1:80:00:00:00:01', ana, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El miembro vincula su nueva pulsera', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(pulsera, gen_random_uuid(), 'E1:80:00:00:00:02', luis, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Vincular una pulsera a otro usuario', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(pulsera, gen_random_uuid(), 'E1:80:00:00:00:03', ana, otro_ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Vincular en un evento del que no se es miembro', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(lucia);
    v := pg_temp.intentar(format(pulsera, gen_random_uuid(), 'e1-80-00-00-00-01', lucia, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Vincular la pulsera de otro miembro del evento (mismo UID, otro formato)', 'esperado', '23505', 'obtenido', v);

    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format(pulsera, gen_random_uuid(), 'E1:80:00:00:00:04', hugo, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Quien no es miembro vincula una pulsera en el evento', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(pulsera, gen_random_uuid(), 'E180000000 01', hugo, otro_ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'La misma pulsera física se vincula en otro evento', 'esperado', 'OK', 'obtenido', v);

    -- 3. Una pulsera no se reasigna ni se reactiva, y no se borra.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format('UPDATE public.nfc_tags SET uid = %L WHERE id = %L', 'E1:80:00:00:00:99', nueva));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Cambiar el UID de la propia pulsera', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('UPDATE public.nfc_tags SET deleted_at = NULL WHERE id = %L', p_ana));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Reactivar una pulsera liberada', 'esperado', '42501', 'obtenido', v);
    PERFORM pg_temp.intentar(format('UPDATE public.nfc_tags SET deleted_at = now() WHERE id = %L', p_luis));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN (SELECT deleted_at IS NULL FROM public.nfc_tags WHERE id = p_luis)
                THEN 'OK' ELSE 'liberó una pulsera ajena' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Liberar la pulsera de otro miembro no la cambia', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format('DELETE FROM public.nfc_tags WHERE id = %L', nueva));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de una pulsera', 'esperado', '42501', 'obtenido', v);

    -- 4. Puntos fijos: solo quien gestiona el evento; el evento lo fija el trigger.
    v := pg_temp.intentar(format(
      'INSERT INTO public.nfc_tags (id, uid, type, stand_id) VALUES (%L, %L, ''STAND_POINT'', %L)',
      punto, 'E1:80:00:00:01:01', st1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un ATTENDEE crea un punto de estand', 'esperado', '42501', 'obtenido', v);
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(
      'INSERT INTO public.nfc_tags (id, uid, type, stand_id) VALUES (%L, %L, ''STAND_POINT'', %L)',
      punto, 'E1:80:00:00:01:01', st1));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT evento_id = ev FROM public.nfc_tags WHERE id = punto) THEN 'OK'
                ELSE 'evento_id incorrecto' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF crea un punto de estand; evento_id lo fija el servidor', 'esperado', 'OK', 'obtenido', v);

    -- 5. Leads: solo como quien escanea, miembros los dos y con la pulsera del escaneado.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(lead, lead1, ev, ana, luis, '04A100000002', now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un miembro guarda el contacto de otro con su pulsera', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, ana, luis, '04:A1:00:00:00:02', now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El mismo contacto otra vez en el evento (otro id)', 'esperado', '23505', 'obtenido', v);
    v := pg_temp.intentar(format(lead || ' ON CONFLICT (id) DO NOTHING', lead1, ev, ana, luis, '04A100000002', now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Repetir la subida (ON CONFLICT (id) DO NOTHING)', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, luis, carlos, '04:A1:00:00:00:0A', now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Crear un lead en nombre de otro (scanner_user_id ajeno)', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, ana, carlos, '04:A1:00:00:00:02', now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Lead con una pulsera que no es del escaneado', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, ana, pablo, '04:A1:00:00:00:04', now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Lead de alguien que ya no es miembro', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, ana, ana, 'E1:80:00:00:00:01', now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Guardarse a uno mismo', 'esperado', '23514', 'obtenido', v);

    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, hugo, luis, '04:A1:00:00:00:02', now()));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Quien no es miembro guarda un contacto del evento', 'esperado', '42501', 'obtenido', v);

    -- Pulsera de Ana liberada en el paso 2: vale para lecturas anteriores, no para las posteriores.
    PERFORM pg_temp.como(luis);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, luis, ana, '04:A1:00:00:00:01', now() + interval '1 minute'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Lead con una pulsera leída después de liberarla', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(lead, gen_random_uuid(), ev, luis, ana, '04:A1:00:00:00:01', now() - interval '1 hour'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Lead con una pulsera leída antes de liberarla', 'esperado', 'OK', 'obtenido', v);

    -- 6. Lectura de leads: cada uno, solo los suyos.
    SELECT CASE WHEN (SELECT count(*) FROM public.leads WHERE scanner_user_id = ana) = 0
                THEN 'OK' ELSE 'lee leads ajenos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Leer los leads de otro miembro', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN (SELECT count(*) FROM public.leads WHERE scanner_user_id = ana) = 1
                 AND (SELECT count(*) FROM public.leads) = 1
                THEN 'OK' ELSE 'no ve solo sus leads' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Cada miembro lee solo sus leads', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(diego);
    SELECT CASE WHEN (SELECT count(*) FROM public.leads WHERE evento_id = ev) = 0
                THEN 'OK' ELSE 'el STAFF lee leads ajenos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El STAFF no lee los leads de los miembros', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(elena);
    SELECT CASE WHEN (SELECT count(*) FROM public.leads WHERE evento_id = ev) = 0
                THEN 'OK' ELSE 'el organizador lee leads ajenos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'El organizador no lee los leads de los miembros', 'esperado', 'OK', 'obtenido', v);

    -- 7. Leads inmutables desde la API.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format('UPDATE public.leads SET deleted_at = now() WHERE id = %L', lead1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'UPDATE de un lead', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('DELETE FROM public.leads WHERE id = %L', lead1));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de un lead', 'esperado', '42501', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_13_pulseras';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_13_pulseras' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.pulseras', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.pulseras')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
