-- Verificación de la Spec 17 (un reto por tipo y estand). Ejecutar después de migrations/0022 y
-- seed.sql. Simula a Diego (STAFF del evento demo). Todos los cambios se deshacen al terminar.
-- Resultado: una fila por caso; `ok` debe ser true en todas. `obtenido` es OK, el código de error
-- de PostgreSQL (23505 duplicado) o una descripción del fallo.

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
  diego  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  st     CONSTANT uuid := 'd3000000-0000-4000-8000-000000000004';
  res    jsonb := '[]'::jsonb;
  n      int := 0;
  v      text;
BEGIN
  BEGIN
    -- 1. El índice antiguo ya no existe y el nuevo sí.
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'stand_retos_stand_key')
        THEN 'sigue stand_retos_stand_key'
      WHEN NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'stand_retos_stand_tipo_key')
        THEN 'falta stand_retos_stand_tipo_key'
      ELSE 'OK' END INTO v;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Índice único por estand y tipo', 'esperado', 'OK', 'obtenido', v);

    -- 2. El logro «Invitado VIP» está borrado.
    SELECT CASE WHEN deleted_at IS NOT NULL THEN 'OK' ELSE 'sigue activo' END INTO v
      FROM public.event_achievements WHERE id = 'd8000000-0000-4000-8000-000000000002';
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Logro «Invitado VIP» borrado', 'esperado', 'OK', 'obtenido', COALESCE(v, 'no existe'));

    -- Deja el estand de prueba sin retos activos.
    PERFORM pg_temp.como(NULL);
    UPDATE public.stand_retos SET deleted_at = now() WHERE stand_id = st AND deleted_at IS NULL;

    -- 3. El STAFF crea un cuestionario en el estand.
    PERFORM pg_temp.como(diego);
    v := pg_temp.intentar(format(
      $q$INSERT INTO public.stand_retos (id, evento_id, stand_id, tipo, preguntas_json, aciertos_minimos)
         VALUES (gen_random_uuid(), %L, %L, 'CUESTIONARIO',
                 '[{"enunciado":"¿Sí?","opciones":["Sí","No"],"correcta":0}]'::jsonb, 1)$q$, ev, st));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Crear un cuestionario', 'esperado', 'OK', 'obtenido', v);

    -- 4. Y un minijuego en el mismo estand.
    v := pg_temp.intentar(format(
      $q$INSERT INTO public.stand_retos (id, evento_id, stand_id, tipo, minijuego_id, puntuacion_minima)
         VALUES (gen_random_uuid(), %L, %L, 'MINIJUEGO', 'serpentina', 10)$q$, ev, st));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Crear un minijuego en el mismo estand', 'esperado', 'OK', 'obtenido', v);

    -- 5. Un segundo cuestionario activo en el estand se rechaza.
    v := pg_temp.intentar(format(
      $q$INSERT INTO public.stand_retos (id, evento_id, stand_id, tipo, preguntas_json, aciertos_minimos)
         VALUES (gen_random_uuid(), %L, %L, 'CUESTIONARIO',
                 '[{"enunciado":"¿No?","opciones":["Sí","No"],"correcta":1}]'::jsonb, 1)$q$, ev, st));
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Segundo cuestionario del mismo estand', 'esperado', '23505', 'obtenido', v);

    PERFORM pg_temp.como(NULL);
    RAISE EXCEPTION 'fin_verificacion_17_retos';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_17_retos' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.retos_por_tipo', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.retos_por_tipo')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
