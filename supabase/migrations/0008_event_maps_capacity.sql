-- Spec 11: private map storage and atomic global-capacity enforcement.
BEGIN;

INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'event-maps',
  'event-maps',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS event_maps_select ON storage.objects;
CREATE POLICY event_maps_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1
    FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.deleted_at IS NULL
      AND (
        (evento.organizador_id = auth.uid() AND public.is_admin())
        OR public.es_miembro(evento.id)
      )
  )
);

DROP POLICY IF EXISTS event_maps_insert ON storage.objects;
CREATE POLICY event_maps_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1
    FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.organizador_id = auth.uid()
      AND evento.deleted_at IS NULL
      AND evento.finalizado_at IS NULL
      AND public.is_admin()
  )
);

DROP POLICY IF EXISTS event_maps_update ON storage.objects;
CREATE POLICY event_maps_update ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1
    FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.organizador_id = auth.uid()
      AND evento.deleted_at IS NULL
      AND evento.finalizado_at IS NULL
      AND public.is_admin()
  )
)
WITH CHECK (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1
    FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.organizador_id = auth.uid()
      AND evento.deleted_at IS NULL
      AND evento.finalizado_at IS NULL
      AND public.is_admin()
  )
);

DROP POLICY IF EXISTS event_maps_delete ON storage.objects;
CREATE POLICY event_maps_delete ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1
    FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.organizador_id = auth.uid()
      AND evento.deleted_at IS NULL
      AND evento.finalizado_at IS NULL
      AND public.is_admin()
  )
);

-- A remote update of event data, including mapa_path, is restricted to its ADMIN organizer.
DROP POLICY IF EXISTS eventos_update ON public.eventos;
CREATE POLICY eventos_update ON public.eventos FOR UPDATE TO authenticated
  USING (public.is_admin() AND organizador_id = auth.uid())
  WITH CHECK (public.is_admin() AND organizador_id = auth.uid());

CREATE OR REPLACE FUNCTION public.unirse_a_evento(p_codigo text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_codigo text := upper(regexp_replace(coalesce(p_codigo, ''), '[[:space:]-]', '', 'g'));
  v_evento eventos%ROWTYPE;
  v_rol    user_role;
  v_actual user_role;
  v_ocupacion bigint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Necesitas iniciar sesión para unirte a un evento' USING ERRCODE = '42501';
  END IF;

  IF is_admin() THEN
    RETURN jsonb_build_object('resultado', 'es_admin');
  END IF;

  SELECT * INTO v_evento
  FROM eventos
  WHERE deleted_at IS NULL AND (codigo = v_codigo OR codigo_staff = v_codigo)
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;

  SELECT rol INTO v_actual FROM evento_miembros
  WHERE evento_id = v_evento.id AND user_id = v_uid AND deleted_at IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'resultado', 'ya_miembro', 'evento_id', v_evento.id, 'titulo', v_evento.titulo, 'rol', v_actual
    );
  END IF;

  SELECT COUNT(*) INTO v_ocupacion
  FROM evento_miembros
  WHERE evento_id = v_evento.id AND deleted_at IS NULL;
  IF v_ocupacion >= v_evento.aforo_global THEN
    RETURN jsonb_build_object(
      'resultado', 'aforo_completo',
      'codigo', 'EVENTO_AFORO_COMPLETO'
    );
  END IF;

  IF EXISTS (SELECT 1 FROM evento_miembros WHERE user_id = v_uid AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('resultado', 'en_otro_evento');
  END IF;

  v_rol := CASE WHEN v_evento.codigo_staff = v_codigo THEN 'STAFF' ELSE 'ATTENDEE' END;

  BEGIN
    INSERT INTO evento_miembros (evento_id, user_id, rol)
    VALUES (v_evento.id, v_uid, v_rol)
    ON CONFLICT (evento_id, user_id) DO UPDATE SET deleted_at = NULL, rol = EXCLUDED.rol;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('resultado', 'en_otro_evento');
  END;

  RETURN jsonb_build_object(
    'resultado', 'unido', 'evento_id', v_evento.id, 'titulo', v_evento.titulo, 'rol', v_rol
  );
END;
$$;

COMMIT;
