-- Verificación de US-12.3/TASK-40. Ejecutar después de migrations/0011 y seed_auth.sql.
-- Requiere el STAFF Diego (…0009), la ATTENDEE Ana (…0001) y la ADMIN Elena (…0008).
-- Todos los cambios se revierten al finalizar.
BEGIN;

DO $$
DECLARE
  v_trigger text;
  v_stand_rpc text;
  v_zone_rpc text;
BEGIN
  SELECT pg_get_functiondef('public.proteger_borrado_mapa()'::regprocedure) INTO v_trigger;
  SELECT pg_get_functiondef('public.borrar_stand(uuid)'::regprocedure) INTO v_stand_rpc;
  SELECT pg_get_functiondef('public.borrar_sala(uuid)'::regprocedure) INTO v_zone_rpc;

  IF v_trigger NOT ILIKE '%current_user%' THEN
    RAISE EXCEPTION 'El trigger debe impedir cambios directos a creado_por/deleted_at desde roles cliente';
  END IF;
  IF v_stand_rpc NOT ILIKE '%FOR UPDATE%' OR v_stand_rpc NOT ILIKE '%creado_por%' THEN
    RAISE EXCEPTION 'borrar_stand debe bloquear las filas y validar autoría';
  END IF;
  IF v_zone_rpc NOT ILIKE '%FOR UPDATE%' OR v_zone_rpc NOT ILIKE '%zone_id = NULL%' THEN
    RAISE EXCEPTION 'borrar_sala debe bloquear las filas y desvincular stands';
  END IF;
END;
$$;

UPDATE public.eventos
SET abierto_at = NULL, finalizado_at = NULL, deleted_at = NULL
WHERE id = '00000000-0000-4000-8000-000000000001';
UPDATE public.evento_miembros
SET rol = 'STAFF'
WHERE evento_id = '00000000-0000-4000-8000-000000000001'
  AND user_id = 'd1000000-0000-4000-8000-000000000010'
  AND deleted_at IS NULL;

INSERT INTO public.stands (id, name, map_x, map_y, evento_id, creado_por)
VALUES
  ('650e8400-e29b-41d4-a716-999999999901', 'TASK-40 staff stand', 20, 20,
   '00000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000009'),
  ('650e8400-e29b-41d4-a716-999999999902', 'TASK-40 admin stand', 30, 30,
   '00000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000009'),
  ('650e8400-e29b-41d4-a716-999999999903', 'TASK-40 open stand', 40, 40,
   '00000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000009'),
  ('650e8400-e29b-41d4-a716-999999999906', 'TASK-40 other staff stand', 60, 60,
   '00000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000009');

INSERT INTO public.zones (id, name, max_capacity, evento_id, creado_por)
VALUES (
  '650e8400-e29b-41d4-a716-999999999904',
  'TASK-40 sala',
  20,
  '00000000-0000-4000-8000-000000000001',
  'd1000000-0000-4000-8000-000000000009'
);
INSERT INTO public.stands (id, name, map_x, map_y, evento_id, zone_id, creado_por)
VALUES (
  '650e8400-e29b-41d4-a716-999999999905',
  'TASK-40 stand de sala',
  50,
  50,
  '00000000-0000-4000-8000-000000000001',
  '650e8400-e29b-41d4-a716-999999999904',
  'd1000000-0000-4000-8000-000000000009'
);

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_result jsonb;
BEGIN
  BEGIN
    UPDATE public.stands SET deleted_at = now()
    WHERE id = '650e8400-e29b-41d4-a716-999999999901';
    RAISE EXCEPTION 'REST modificó deleted_at directamente';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  v_result := public.borrar_stand('650e8400-e29b-41d4-a716-999999999901');
  IF v_result->>'resultado' <> 'no_autorizado' THEN
    RAISE EXCEPTION 'ATTENDEE pudo borrar un stand: %', v_result;
  END IF;
END;
$$;

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000010","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.borrar_stand('650e8400-e29b-41d4-a716-999999999906');
  IF v_result->>'resultado' <> 'no_autorizado' THEN
    RAISE EXCEPTION 'Un STAFF no creador pudo borrar el stand: %', v_result;
  END IF;
END;
$$;

SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000009","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_result jsonb;
BEGIN
  BEGIN
    UPDATE public.stands SET creado_por = 'd1000000-0000-4000-8000-000000000008'
    WHERE id = '650e8400-e29b-41d4-a716-999999999901';
    RAISE EXCEPTION 'REST modificó creado_por directamente';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  v_result := public.borrar_stand('650e8400-e29b-41d4-a716-999999999901');
  IF v_result->>'resultado' <> 'borrado' THEN
    RAISE EXCEPTION 'El STAFF creador no pudo borrar su stand: %', v_result;
  END IF;

  v_result := public.borrar_sala('650e8400-e29b-41d4-a716-999999999904');
  IF v_result->>'resultado' <> 'borrado' THEN
    RAISE EXCEPTION 'El STAFF creador no pudo borrar su sala: %', v_result;
  END IF;
  IF (SELECT zone_id FROM public.stands
      WHERE id = '650e8400-e29b-41d4-a716-999999999905') IS NOT NULL THEN
    RAISE EXCEPTION 'Los stands de una sala borrada deben quedar sueltos';
  END IF;
END;
$$;

RESET ROLE;
UPDATE public.eventos
SET abierto_at = now()
WHERE id = '00000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000009","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.borrar_stand('650e8400-e29b-41d4-a716-999999999903');
  IF v_result->>'resultado' <> 'evento_abierto' THEN
    RAISE EXCEPTION 'El borrado debe rechazarse después de abrir el evento: %', v_result;
  END IF;
END;
$$;

RESET ROLE;
UPDATE public.eventos
SET abierto_at = NULL
WHERE id = '00000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000008","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.borrar_stand('650e8400-e29b-41d4-a716-999999999902');
  IF v_result->>'resultado' <> 'borrado' THEN
    RAISE EXCEPTION 'El ADMIN organizador no pudo borrar un stand ajeno: %', v_result;
  END IF;
END;
$$;

ROLLBACK;
