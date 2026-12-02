-- Verificación de US-11.4 y US-11.6 en Supabase.
-- Requiere 0001-0008, seed.sql y seed_auth.sql. Todo se revierte al final.
BEGIN;

DO $$
DECLARE
  v_bucket storage.buckets%ROWTYPE;
  v_active bigint;
  v_admin_id uuid := 'd1000000-0000-4000-8000-000000000008';
  v_event_id uuid := '00000000-0000-4000-8000-000000000001';
  v_result jsonb;
BEGIN
  SELECT * INTO v_bucket FROM storage.buckets WHERE id = 'event-maps';
  IF NOT FOUND OR v_bucket.public
     OR v_bucket.file_size_limit <> 5242880
     OR v_bucket.allowed_mime_types <> ARRAY['image/jpeg', 'image/png', 'image/webp']::text[] THEN
    RAISE EXCEPTION 'Configuración de bucket event-maps incorrecta';
  END IF;

  IF (
    SELECT count(*) FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname IN ('event_maps_select', 'event_maps_insert', 'event_maps_update', 'event_maps_delete')
  ) <> 4 THEN
    RAISE EXCEPTION 'Faltan policies RLS de event-maps';
  END IF;

  SELECT count(*) INTO v_active FROM evento_miembros
  WHERE evento_id = v_event_id AND deleted_at IS NULL;
  IF NOT EXISTS (
    SELECT 1 FROM evento_miembros
    WHERE evento_id = v_event_id AND rol = 'STAFF' AND deleted_at IS NULL
  ) OR EXISTS (
    SELECT 1 FROM evento_miembros
    WHERE evento_id = v_event_id AND user_id = v_admin_id AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'El conteo de aforo debe incluir STAFF y excluir al ADMIN organizador';
  END IF;
  UPDATE eventos SET aforo_global = v_active WHERE id = v_event_id;
END;
$$;

-- Una persona ya miembro sigue obteniendo su rol aunque el evento esté lleno.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$
DECLARE v_result jsonb;
BEGIN
  v_result := public.unirse_a_evento('YWSTAF');
  IF v_result->>'resultado' <> 'ya_miembro' OR v_result->>'rol' <> 'ATTENDEE' THEN
    RAISE EXCEPTION 'Un miembro activo debe conservar su rol cuando el aforo está completo: %', v_result;
  END IF;
END;
$$;

-- Nora no es miembro; con el evento en su capacidad exacta debe recibir el error de negocio.
SELECT set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000013","role":"authenticated"}', true);
DO $$
DECLARE v_result jsonb;
BEGIN
  v_result := public.unirse_a_evento('YWDEMO');
  IF v_result->>'resultado' <> 'aforo_completo'
     OR v_result->>'codigo' <> 'EVENTO_AFORO_COMPLETO' THEN
    RAISE EXCEPTION 'Se esperaba EVENTO_AFORO_COMPLETO: %', v_result;
  END IF;
END;
$$;

-- La baja lógica no permite reingresar si el nuevo aforo ya está ocupado.
RESET ROLE;
UPDATE evento_miembros SET deleted_at = now()
WHERE evento_id = '00000000-0000-4000-8000-000000000001'
  AND user_id = 'd1000000-0000-4000-8000-000000000001';
UPDATE eventos SET aforo_global = (
  SELECT count(*) FROM evento_miembros
  WHERE evento_id = '00000000-0000-4000-8000-000000000001' AND deleted_at IS NULL
)
WHERE id = '00000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
DO $$
DECLARE v_result jsonb;
BEGIN
  v_result := public.unirse_a_evento('YWDEMO');
  IF v_result->>'resultado' <> 'aforo_completo'
     OR v_result->>'codigo' <> 'EVENTO_AFORO_COMPLETO' THEN
    RAISE EXCEPTION 'La reactivación con aforo completo debe rechazarse: %', v_result;
  END IF;
END;
$$;

-- RLS permite SELECT al miembro activo y lo deniega a otro ADMIN sin relación con el evento.
RESET ROLE;
INSERT INTO storage.objects (bucket_id, name, metadata)
VALUES (
  'event-maps',
  '00000000-0000-4000-8000-000000000001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg',
  '{"mimetype":"image/jpeg"}'::jsonb
);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000006","role":"authenticated"}', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM storage.objects
      WHERE bucket_id = 'event-maps'
        AND name = '00000000-0000-4000-8000-000000000001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg') <> 1 THEN
    RAISE EXCEPTION 'El miembro activo debe poder leer el plano';
  END IF;
END;
$$;
SELECT set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM storage.objects
      WHERE bucket_id = 'event-maps'
        AND name = '00000000-0000-4000-8000-000000000001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg') <> 0 THEN
    RAISE EXCEPTION 'Un ADMIN ajeno no debe poder leer el plano';
  END IF;
END;
$$;
SELECT set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000009","role":"authenticated"}', true);
DO $$
DECLARE v_rows bigint;
BEGIN
  BEGIN
    INSERT INTO storage.objects (bucket_id, name, metadata)
    VALUES (
      'event-maps',
      '00000000-0000-4000-8000-000000000001/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.png',
      '{"mimetype":"image/png"}'::jsonb
    );
    RAISE EXCEPTION 'STAFF pudo insertar un plano';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  UPDATE storage.objects SET metadata = '{"mimetype":"image/png"}'::jsonb
  WHERE bucket_id = 'event-maps'
    AND name = '00000000-0000-4000-8000-000000000001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN RAISE EXCEPTION 'STAFF pudo actualizar un plano'; END IF;

  DELETE FROM storage.objects
  WHERE bucket_id = 'event-maps'
    AND name = '00000000-0000-4000-8000-000000000001/ffffffff-ffff-4fff-8fff-ffffffffffff.jpg';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN RAISE EXCEPTION 'STAFF pudo borrar un plano'; END IF;
END;
$$;

-- El ADMIN organizador sí puede escribir en la ruta de su evento.
SELECT set_config('request.jwt.claims',
  '{"sub":"d1000000-0000-4000-8000-000000000008","role":"authenticated"}', true);
INSERT INTO storage.objects (bucket_id, name, metadata)
VALUES (
  'event-maps',
  '00000000-0000-4000-8000-000000000001/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee.png',
  '{"mimetype":"image/png"}'::jsonb
);

ROLLBACK;
