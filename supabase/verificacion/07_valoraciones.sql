-- Verificación de la Spec 14a (US-14a.1, TASK-51). Ejecutar después de migrations/0012 y seed.sql.
-- Simula usuarios del evento demo (Ana, Luis y Pablo ATTENDEE, María VIP, Diego STAFF,
-- Carlos EXHIBITOR, Elena ADMIN organizadora, Irene ADMIN de otro evento y Hugo sin evento).
-- Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser true
-- en todas. `obtenido` es OK o el código de error de PostgreSQL (42501 RLS, 23505 duplicado,
-- 23514 CHECK).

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
  ev    CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
  ana   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000001';
  luis  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000002';
  pablo CONSTANT uuid := 'd1000000-0000-4000-8000-000000000004';
  maria CONSTANT uuid := 'd1000000-0000-4000-8000-000000000006';
  elena CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  carlos CONSTANT uuid := 'd1000000-0000-4000-8000-000000000010';
  irene CONSTANT uuid := 'd1000000-0000-4000-8000-000000000011';
  hugo  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  -- Estands del evento demo y de un evento de prueba de Irene
  st1   CONSTANT uuid := 'd3000000-0000-4000-8000-000000000001';
  st2   CONSTANT uuid := 'd3000000-0000-4000-8000-000000000002';
  st3   CONSTANT uuid := 'd3000000-0000-4000-8000-000000000003';
  st4   CONSTANT uuid := 'd3000000-0000-4000-8000-000000000004';
  ev2   CONSTANT uuid := 'e1400000-0000-4000-8000-000000000001';
  st_ev2 CONSTANT uuid := 'e1400000-0000-4000-8000-000000000002';

  res jsonb := '[]';
  n int := 0;
  v text;
  media_evento numeric;

  -- Inserta una valoración de stand con un id nuevo
  ins_sr CONSTANT text :=
    'INSERT INTO public.stand_ratings (id, user_id, stand_id, stars, created_at)
     VALUES (gen_random_uuid(), %L, %L, %s, now())';
  ins_er CONSTANT text :=
    'INSERT INTO public.event_ratings (id, evento_id, user_id, stars, comment, created_at)
     VALUES (gen_random_uuid(), %L, %L, %s, %L, now())';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo abierto, organizado por Elena, miembros activos.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos
      SET organizador_id = elena, abierto_at = COALESCE(abierto_at, now()),
          finalizado_at = NULL, deleted_at = NULL
      WHERE id = ev;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (luis, 'ATTENDEE'), (pablo, 'ATTENDEE'), (maria, 'VIP'),
                   (diego, 'STAFF'), (carlos, 'EXHIBITOR')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.stands SET deleted_at = NULL WHERE id IN (st1, st2, st3, st4);
    -- Evento abierto de Irene con un estand (para valorar «en otro evento»).
    INSERT INTO public.eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, codigo,
                                codigo_staff, organizador_id, aforo_global, abierto_at)
      VALUES (ev2, 'Verificación 14a', now(), now() + interval '1 day', 'Sala de pruebas',
              'V14A01', 'V14A02', irene, 100, now());
    INSERT INTO public.stands (id, name, map_x, map_y, evento_id, creado_por)
      VALUES (st_ev2, 'Stand de otro evento', 10, 10, ev2, irene);
    INSERT INTO public.event_ratings (id, evento_id, user_id, stars, comment, created_at)
      VALUES (gen_random_uuid(), ev2, hugo, 4, NULL, now());

    -- 1. Ana (ATTENDEE activa) valora un estand: se acepta.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins_sr, ana, st1, 4));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE activa valora un estand', 'esperado', 'OK', 'obtenido', v);

    v := pg_temp.intentar(format(ins_sr, ana, st1, 3));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Valorar dos veces el mismo estand', 'esperado', '23505', 'obtenido', v);

    v := pg_temp.intentar(format(ins_sr, luis, st2, 5));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Valorar en nombre de otro usuario', 'esperado', '42501', 'obtenido', v);

    v := pg_temp.intentar(format(ins_sr, ana, st_ev2, 5));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Valorar un estand de otro evento', 'esperado', '42501', 'obtenido', v);

    -- 2. evento_id lo fija el trigger aunque el cliente envíe otro.
    v := pg_temp.intentar(format(
      'INSERT INTO public.stand_ratings (id, user_id, stand_id, evento_id, stars, created_at)
       VALUES (gen_random_uuid(), %L, %L, %L, 5, now())', ana, st2, ev2));
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN v <> 'OK' THEN v
                WHEN (SELECT evento_id FROM public.stand_ratings WHERE user_id = ana AND stand_id = st2) = ev
                THEN 'OK' ELSE 'evento_id distinto' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'evento_id enviado distinto queda el del estand', 'esperado', 'OK', 'obtenido', v);

    -- 3. Roles y estados que no pueden valorar.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins_sr, diego, st2, 5));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF valora un estand', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format(ins_er, ev, diego, 5, NULL));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF valora el evento', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(NULL);
    UPDATE public.stands SET deleted_at = now() WHERE id = st3;
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins_sr, ana, st3, 5));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Valorar un estand borrado', 'esperado', '42501', 'obtenido', v);

    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET abierto_at = NULL WHERE id = ev;
    PERFORM pg_temp.como(maria);
    v := pg_temp.intentar(format(ins_sr, maria, st1, 2));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Valorar con el evento en preparación', 'esperado', '42501', 'obtenido', v);
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET abierto_at = now() - interval '2 hours' WHERE id = ev;

    -- Luis abandonó el evento antes de finalizarlo.
    UPDATE public.evento_miembros SET deleted_at = now() - interval '1 hour'
      WHERE evento_id = ev AND user_id = luis;
    PERFORM pg_temp.como(luis);
    v := pg_temp.intentar(format(ins_sr, luis, st1, 5));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Valorar tras abandonar el evento', 'esperado', '42501', 'obtenido', v);

    -- 4. VIP y EXHIBITOR sí pueden.
    PERFORM pg_temp.como(maria);
    v := pg_temp.intentar(format(ins_sr, maria, st1, 2));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'VIP valora un estand', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(carlos);
    v := pg_temp.intentar(format(ins_sr, carlos, st1, 5));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'EXHIBITOR valora un estand', 'esperado', 'OK', 'obtenido', v);

    -- 5. Valoración del evento.
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins_er, ev, ana, 5, ''));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Comentario vacío', 'esperado', '23514', 'obtenido', v);
    v := pg_temp.intentar(format(ins_er, ev, ana, 5, repeat('a', 501)));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Comentario de 501 caracteres', 'esperado', '23514', 'obtenido', v);
    v := pg_temp.intentar(format(ins_er, ev, ana, 5, repeat('a', 500)));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE valora el evento (500 caracteres)', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(ins_er, ev, ana, 4, NULL));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Valorar dos veces el evento', 'esperado', '23505', 'obtenido', v);
    v := pg_temp.intentar(format(ins_er, ev2, ana, 4, NULL));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Valorar otro evento', 'esperado', '42501', 'obtenido', v);

    -- 6. Inmutables: sin UPDATE ni DELETE.
    v := pg_temp.intentar(format('UPDATE public.stand_ratings SET stars = 1 WHERE user_id = %L', ana));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'UPDATE de stand_ratings', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('DELETE FROM public.stand_ratings WHERE user_id = %L', ana));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de stand_ratings', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('UPDATE public.event_ratings SET stars = 1 WHERE user_id = %L', ana));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'UPDATE de event_ratings', 'esperado', '42501', 'obtenido', v);
    v := pg_temp.intentar(format('DELETE FROM public.event_ratings WHERE user_id = %L', ana));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de event_ratings', 'esperado', '42501', 'obtenido', v);

    -- 7. Lectura: cada uno solo lo suyo.
    SELECT CASE WHEN (SELECT count(*) FROM public.stand_ratings WHERE user_id <> ana) = 0
                 AND (SELECT count(*) FROM public.stand_ratings) = 2
                 AND (SELECT count(*) FROM public.event_ratings WHERE user_id <> ana) = 0
                THEN 'OK' ELSE 've filas ajenas' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Asistente solo lee sus valoraciones', 'esperado', 'OK', 'obtenido', v);

    -- 8. RPC ranking_stands.
    SELECT CASE
      WHEN (SELECT count(*) FROM public.ranking_stands(ev)) <>
           (SELECT count(*) FROM public.stands WHERE evento_id = ev AND deleted_at IS NULL)
        THEN 'filas distintas a los estands'
      WHEN EXISTS (SELECT 1 FROM public.ranking_stands(ev) WHERE stand_id = st3)
        THEN 'incluye el estand borrado'
      WHEN (SELECT average_stars FROM public.ranking_stands(ev) WHERE stand_id = st1)
           <> (SELECT round(avg(stars), 2) FROM (VALUES (4), (2), (5)) t(stars))
        THEN 'media incorrecta'
      WHEN (SELECT rating_count FROM public.ranking_stands(ev) WHERE stand_id = st1) <> 3
        THEN 'recuento incorrecto'
      ELSE 'OK' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ranking_stands: una fila por estand vivo y media', 'esperado', 'OK', 'obtenido', v);

    -- Estand sin valoraciones: average NULL y bayesiana = media global del evento (C).
    -- C se calcula como postgres: Ana solo ve sus filas.
    PERFORM pg_temp.como(NULL);
    SELECT round(avg(sr.stars), 2) INTO media_evento
      FROM public.stand_ratings sr JOIN public.stands s ON s.id = sr.stand_id
      WHERE sr.evento_id = ev AND s.deleted_at IS NULL;
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN r.average_stars IS NULL AND r.rating_count = 0
                 AND r.bayesian_score = media_evento
                THEN 'OK' ELSE format('avg=%s score=%s C=%s', r.average_stars, r.bayesian_score, media_evento) END
      INTO v FROM public.ranking_stands(ev) r WHERE r.stand_id = st4;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ranking_stands: estand sin valoraciones', 'esperado', 'OK', 'obtenido', coalesce(v, 'sin fila'));

    PERFORM pg_temp.como(hugo);
    v := pg_temp.intentar(format('SELECT * FROM public.ranking_stands(%L)', ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ranking_stands a quien no es miembro', 'esperado', '42501', 'obtenido', v);

    -- 9. Insignia «Crítico de stands» en user_achievements.
    PERFORM pg_temp.como(NULL);
    v := pg_temp.intentar(format(
      'INSERT INTO public.user_achievements (id, user_id, evento_id, code, unlocked_at)
       VALUES (gen_random_uuid(), %L, %L, ''CRITICO_ORO'', now())', ana, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'user_achievements acepta CRITICO_ORO', 'esperado', 'OK', 'obtenido', v);
    v := pg_temp.intentar(format(
      'INSERT INTO public.user_achievements (id, user_id, evento_id, code, unlocked_at)
       VALUES (gen_random_uuid(), %L, %L, ''CODIGO_RARO'', now())', ana, ev));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'user_achievements rechaza un código desconocido', 'esperado', '23514', 'obtenido', v);

    -- 10. Tras finalizar el evento, quien era miembro aún puede subir lo valorado sin red.
    PERFORM pg_temp.como(elena);
    PERFORM public.finalizar_evento(ev);
    PERFORM pg_temp.como(pablo);
    v := pg_temp.intentar(format(ins_er, ev, pablo, 3, 'Buen evento'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE dado de baja al finalizar valora', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(luis);
    v := pg_temp.intentar(format(ins_er, ev, luis, 3, NULL));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Quien abandonó antes de finalizar sigue sin poder', 'esperado', '42501', 'obtenido', v);

    -- 11. El organizador lee todas las valoraciones de su evento y ninguna de otro.
    PERFORM pg_temp.como(elena);
    SELECT CASE WHEN (SELECT count(*) FROM public.event_ratings WHERE evento_id = ev) = 2
                 AND (SELECT count(*) FROM public.event_ratings WHERE evento_id <> ev) = 0
                THEN 'OK' ELSE 'lectura incorrecta' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ADMIN organizador lee las valoraciones de su evento', 'esperado', 'OK', 'obtenido', v);
    SELECT CASE WHEN (SELECT count(*) FROM public.stand_ratings) = 0 THEN 'OK' ELSE 've valoraciones de estands' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ADMIN no lee valoraciones individuales de estands', 'esperado', 'OK', 'obtenido', v);

    -- Deshace todo lo anterior (los resultados quedan en `res`).
    RAISE EXCEPTION 'fin_verificacion_14a';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_14a' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.valoraciones', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.valoraciones')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
