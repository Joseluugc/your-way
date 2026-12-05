-- Verificación de la Spec 12, TASK-44 (tramos de premio y entrega a la salida). Ejecutar después
-- de migrations/0016 y seed.sql. Simula usuarios del evento demo (Ana, Luis y Lucía ATTENDEE,
-- Diego STAFF, Elena ADMIN organizadora y Hugo, que no es miembro).
-- Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser true
-- en todas. `obtenido` es OK, el código de error de PostgreSQL (42501 RLS o privilegio,
-- 23505 duplicado), el `resultado` de la RPC o una descripción del fallo.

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
  ev     CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
  ana    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000001';
  luis   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000002';
  lucia  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000003';
  elena  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000008';
  diego  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  hugo   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000012';
  st1    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000001';
  st2    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000002';
  st3    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000003';
  st4    CONSTANT uuid := 'd3000000-0000-4000-8000-000000000004';
  t0     CONSTANT uuid := 'e1600000-0000-4000-8000-000000000001';
  t50    CONSTANT uuid := 'e1600000-0000-4000-8000-000000000002';
  t100   CONSTANT uuid := 'e1600000-0000-4000-8000-000000000003';
  t_rep  CONSTANT uuid := 'e1600000-0000-4000-8000-000000000004';

  res jsonb := '[]';
  n int := 0;
  v text;
  r jsonb;
  ins CONSTANT text :=
    'INSERT INTO public.prize_tiers (id, evento_id, porcentaje_minimo, premio) VALUES (%L, %L, %s, %L)';
BEGIN
  BEGIN
    -- Preparación (como postgres): evento demo abierto, solo los 4 stands demo activos, sin
    -- tramos ni entregas, y Ana con 2 de los 4 stands sellados.
    PERFORM pg_temp.como(NULL);
    UPDATE public.eventos SET organizador_id = elena, finalizado_at = NULL, deleted_at = NULL,
           abierto_at = COALESCE(abierto_at, now()) WHERE id = ev;
    UPDATE public.evento_miembros m SET deleted_at = NULL, rol = x.rol::user_role
      FROM (VALUES (ana, 'ATTENDEE'), (luis, 'ATTENDEE'), (lucia, 'ATTENDEE'), (diego, 'STAFF')) AS x(uid, rol)
      WHERE m.evento_id = ev AND m.user_id = x.uid;
    UPDATE public.evento_miembros SET deleted_at = now() WHERE evento_id = ev AND user_id = hugo;
    UPDATE public.stands SET deleted_at = CASE WHEN id IN (st1, st2, st3, st4) THEN NULL ELSE now() END
      WHERE evento_id = ev;
    DELETE FROM public.prize_deliveries WHERE evento_id = ev;
    UPDATE public.prize_tiers SET deleted_at = now() WHERE evento_id = ev AND deleted_at IS NULL;
    DELETE FROM public.user_stamps WHERE evento_id = ev AND user_id IN (ana, luis, lucia);
    INSERT INTO public.user_stamps (id, user_id, stand_id, evento_id, scanned_at, applied_multiplier, trivia_result)
    VALUES (gen_random_uuid(), ana, st1, ev, now(), 1, 'SKIPPED'),
           (gen_random_uuid(), ana, st2, ev, now(), 1, 'SKIPPED');

    -- 1. Tramos: los gestiona el STAFF; un asistente no; sin porcentajes repetidos; sin DELETE.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins, t0, ev, 0, 'Pegatina'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF crea un tramo', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(elena);
    v := pg_temp.intentar(format(ins, t50, ev, 50, 'Taza'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ADMIN organizador crea un tramo', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(ins, t100, ev, 100, 'Camiseta'));
    v := pg_temp.intentar(format(ins, t_rep, ev, 50, 'Repetido'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Dos tramos activos con el mismo porcentaje', 'esperado', '23505', 'obtenido', v);
    PERFORM pg_temp.como(ana);
    v := pg_temp.intentar(format(ins, t_rep, ev, 75, 'Gorra'));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE crea un tramo', 'esperado', '42501', 'obtenido', v);
    SELECT CASE WHEN (SELECT count(*) FROM public.prize_tiers WHERE evento_id = ev AND deleted_at IS NULL) = 3
                THEN 'OK' ELSE 'no ve los tramos' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE lee los tramos de su evento', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format('DELETE FROM public.prize_tiers WHERE id = %L', t0));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'DELETE de un tramo', 'esperado', '42501', 'obtenido', v);

    -- 2. Entregas: nunca desde el cliente.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(
      'INSERT INTO public.prize_deliveries (evento_id, user_id, prize_tier_id, premio, porcentaje, entregado_por)
       VALUES (%L, %L, %L, %L, 100, %L)', ev, ana, t100, 'Camiseta', diego));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'INSERT directo en prize_deliveries', 'esperado', '42501', 'obtenido', v);

    -- 3. Consulta: solo STAFF/ADMIN; porcentaje y premio calculados en el servidor.
    PERFORM pg_temp.como(ana);
    r := public.consultar_premio(ev, ana);
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE consulta un premio', 'esperado', 'no_autorizado', 'obtenido', r->>'resultado');
    PERFORM pg_temp.como(diego);
    r := public.consultar_premio(ev, ana);
    SELECT CASE WHEN r->>'resultado' = 'consulta' AND (r->>'porcentaje')::int = 50 AND r->>'premio' = 'Taza'
                     AND (r->>'sellados')::int = 2 AND (r->>'total')::int = 4 AND r->'entrega' = 'null'::jsonb
                THEN 'OK' ELSE r::text END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Consulta: 2 de 4 stands = 50 %, le corresponde Taza', 'esperado', 'OK', 'obtenido', v);

    -- 4. Entrega única, aunque se pida dos veces.
    r := public.entregar_premio(ev, ana);
    SELECT CASE WHEN r->>'resultado' = 'entregado' AND r->>'premio' = 'Taza' AND (r->>'porcentaje')::int = 50
                THEN 'OK' ELSE r::text END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'STAFF entrega el premio del tramo más alto', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(elena);
    r := public.entregar_premio(ev, ana);
    SELECT CASE WHEN r->>'resultado' = 'ya_entregado' AND r->>'premio' = 'Taza' AND r ? 'entregado_at'
                THEN 'OK' ELSE r::text END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Segunda entrega a la misma persona', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(NULL);
    SELECT CASE WHEN (SELECT count(*) FROM public.prize_deliveries WHERE evento_id = ev AND user_id = ana) = 1
                THEN 'OK' ELSE 'filas repetidas' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Una sola fila en prize_deliveries', 'esperado', 'OK', 'obtenido', v);

    -- 5. Lectura de entregas: la propia persona sí, otro asistente no.
    PERFORM pg_temp.como(ana);
    SELECT CASE WHEN (SELECT count(*) FROM public.prize_deliveries WHERE user_id = ana) = 1
                THEN 'OK' ELSE 'no ve su entrega' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'ATTENDEE ve su propia entrega', 'esperado', 'OK', 'obtenido', v);
    PERFORM pg_temp.como(luis);
    SELECT CASE WHEN (SELECT count(*) FROM public.prize_deliveries WHERE user_id = ana) = 0
                THEN 'OK' ELSE 've entregas ajenas' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Otro asistente no ve entregas ajenas', 'esperado', 'OK', 'obtenido', v);

    -- 6. Otros resultados.
    PERFORM pg_temp.como(diego);
    r := public.entregar_premio(ev, hugo);
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Entregar a quien no es miembro', 'esperado', 'no_es_miembro', 'obtenido', r->>'resultado');
    r := public.entregar_premio(ev, luis);
    SELECT CASE WHEN r->>'resultado' = 'entregado' AND r->>'premio' = 'Pegatina' AND (r->>'porcentaje')::int = 0
                THEN 'OK' ELSE r::text END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Sin sellos con tramo del 0 %: Pegatina', 'esperado', 'OK', 'obtenido', v);
    UPDATE public.prize_tiers SET deleted_at = now() WHERE id = t0;
    r := public.entregar_premio(ev, lucia);
    SELECT CASE WHEN r->>'resultado' = 'sin_premio' AND (r->>'porcentaje')::int = 0
                THEN 'OK' ELSE r::text END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Sin tramo alcanzado: sin_premio', 'esperado', 'OK', 'obtenido', v);

    -- 7. Un stand borrado no cuenta: 2 de 3 = 66 % (floor).
    PERFORM pg_temp.como(NULL);
    UPDATE public.stands SET deleted_at = now() WHERE id = st4;
    PERFORM pg_temp.como(diego);
    r := public.consultar_premio(ev, ana);
    SELECT CASE WHEN (r->>'porcentaje')::int = 66 AND (r->>'total')::int = 3 AND r->'entrega'->>'premio' = 'Taza'
                THEN 'OK' ELSE r::text END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Stand borrado fuera del total; consulta muestra la entrega', 'esperado', 'OK', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_12_premios';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_12_premios' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.premios', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.premios')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
