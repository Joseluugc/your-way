-- Verificación de US-12.1 y US-12.2. Ejecutar después de migrations/0010 y los seeds.
-- Requiere los usuarios de seed_auth.sql. Todos los cambios se revierten al finalizar.
BEGIN;

DO $$
DECLARE
  v_unirse text;
  v_abrir text;
  v_zones_insert text;
  v_zones_update text;
BEGIN
  SELECT pg_get_functiondef('public.unirse_a_evento(text)'::regprocedure) INTO v_unirse;
  SELECT pg_get_functiondef('public.abrir_evento(uuid)'::regprocedure) INTO v_abrir;
  SELECT with_check INTO v_zones_insert
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'zones' AND policyname = 'zones_insert';
  SELECT concat_ws(' ', qual, with_check) INTO v_zones_update
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'zones' AND policyname = 'zones_update';

  IF v_unirse NOT ILIKE '%FOR UPDATE%' OR v_unirse NOT ILIKE '%abierto_at IS NULL%' THEN
    RAISE EXCEPTION 'unirse_a_evento debe bloquear el evento y comprobar la preparación';
  END IF;
  IF v_abrir NOT ILIKE '%FOR UPDATE%' OR v_abrir NOT ILIKE '%is_admin()%' THEN
    RAISE EXCEPTION 'abrir_evento debe bloquear el evento y comprobar al ADMIN organizador';
  END IF;
  IF v_zones_insert IS NULL OR v_zones_insert NOT ILIKE '%puede_gestionar_evento%' THEN
    RAISE EXCEPTION 'zones_insert no restringe la escritura a STAFF/organizador';
  END IF;
  IF v_zones_update IS NULL OR v_zones_update NOT ILIKE '%puede_gestionar_evento%' THEN
    RAISE EXCEPTION 'zones_update no restringe la escritura a STAFF/organizador';
  END IF;
END;
$$;

-- Evento de demo a preparación (solo para la transacción de verificación).
UPDATE public.eventos
SET abierto_at = NULL
WHERE id = '00000000-0000-4000-8000-000000000001';

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_resultado jsonb;
  v_filas integer;
BEGIN
  v_resultado := public.unirse_a_evento('YWDEMO');
  IF v_resultado->>'resultado' <> 'en_preparacion' THEN
    RAISE EXCEPTION 'El código de asistentes debe rechazarse durante la preparación: %', v_resultado;
  END IF;
  UPDATE public.zones SET name = name
  WHERE id = 'd2000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  IF v_filas <> 0 THEN
    RAISE EXCEPTION 'Un ATTENDEE pudo modificar una sala';
  END IF;
END;
$$;

-- Diego es STAFF activo del evento demo: puede escribir una sala y entrar con el código staff.
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000009","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_resultado jsonb;
  v_filas integer;
BEGIN
  v_resultado := public.unirse_a_evento('YWSTAF');
  IF v_resultado->>'resultado' NOT IN ('ya_miembro', 'unido') THEN
    RAISE EXCEPTION 'El código de STAFF debe funcionar durante la preparación: %', v_resultado;
  END IF;
  UPDATE public.zones SET name = name
  WHERE id = 'd2000000-0000-4000-8000-000000000001';
  GET DIAGNOSTICS v_filas = ROW_COUNT;
  IF v_filas <> 1 THEN
    RAISE EXCEPTION 'El STAFF activo no pudo modificar una sala';
  END IF;
END;
$$;

-- Elena (ADMIN organizadora) abre el evento una sola vez.
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000008","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_resultado jsonb;
BEGIN
  v_resultado := public.abrir_evento('00000000-0000-4000-8000-000000000001');
  IF v_resultado->>'resultado' <> 'abierto' THEN
    RAISE EXCEPTION 'El ADMIN organizador no pudo abrir el evento: %', v_resultado;
  END IF;
  v_resultado := public.abrir_evento('00000000-0000-4000-8000-000000000001');
  IF v_resultado->>'resultado' <> 'ya_abierto' THEN
    RAISE EXCEPTION 'La segunda apertura debe devolver ya_abierto: %', v_resultado;
  END IF;
END;
$$;

-- STAFF no puede usar la RPC de apertura, aunque sí prepare salas.
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000009","role":"authenticated"}',
  true
);
DO $$
DECLARE
  v_resultado jsonb;
BEGIN
  v_resultado := public.abrir_evento('00000000-0000-4000-8000-000000000001');
  IF v_resultado->>'resultado' <> 'no_autorizado' THEN
    RAISE EXCEPTION 'Un STAFF no puede abrir el evento: %', v_resultado;
  END IF;
END;
$$;

ROLLBACK;
