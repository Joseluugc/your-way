BEGIN;

-- Solo los eventos que ya existían al añadir la columna se marcan abiertos.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'eventos' AND column_name = 'abierto_at'
  ) THEN
    ALTER TABLE public.eventos ADD COLUMN abierto_at TIMESTAMPTZ;
    UPDATE public.eventos
    SET abierto_at = COALESCE(updated_at, now())
    WHERE abierto_at IS NULL;
  END IF;
END;
$$;

ALTER TABLE public.zones ADD COLUMN IF NOT EXISTS area_json JSONB;
ALTER TABLE public.zones
  ADD COLUMN IF NOT EXISTS creado_por UUID REFERENCES public.users(id) DEFAULT auth.uid();
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.zones'::regclass
      AND conname = 'zones_area_json_points_check'
  ) THEN
    ALTER TABLE public.zones
      ADD CONSTRAINT zones_area_json_points_check
      CHECK (
        CASE
          WHEN area_json IS NULL THEN true
          WHEN jsonb_typeof(area_json) <> 'array' THEN false
          ELSE jsonb_array_length(area_json) BETWEEN 3 AND 20
        END
      );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.puede_gestionar_evento(p_evento_id UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.eventos e
    WHERE e.id = p_evento_id
      AND e.deleted_at IS NULL
      AND e.finalizado_at IS NULL
      AND (
        (public.is_admin() AND e.organizador_id = auth.uid())
        OR EXISTS (
          SELECT 1
          FROM public.evento_miembros m
          WHERE m.evento_id = e.id
            AND m.user_id = auth.uid()
            AND m.rol = 'STAFF'
            AND m.deleted_at IS NULL
        )
      )
  );
$$;
REVOKE EXECUTE ON FUNCTION public.puede_gestionar_evento(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.puede_gestionar_evento(UUID) TO authenticated;

DROP POLICY IF EXISTS zones_select ON public.zones;
DROP POLICY IF EXISTS zones_insert ON public.zones;
DROP POLICY IF EXISTS zones_update ON public.zones;
CREATE POLICY zones_select ON public.zones FOR SELECT TO authenticated
  USING (evento_id IS NOT NULL AND (public.es_organizador(evento_id) OR public.es_miembro(evento_id)));
CREATE POLICY zones_insert ON public.zones FOR INSERT TO authenticated
  WITH CHECK (evento_id IS NOT NULL AND public.puede_gestionar_evento(evento_id));
CREATE POLICY zones_update ON public.zones FOR UPDATE TO authenticated
  USING (evento_id IS NOT NULL AND public.puede_gestionar_evento(evento_id))
  WITH CHECK (evento_id IS NOT NULL AND public.puede_gestionar_evento(evento_id));

CREATE OR REPLACE FUNCTION public.abrir_evento(p_evento_id UUID) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_evento public.eventos%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  SELECT * INTO v_evento
  FROM public.eventos
  WHERE id = p_evento_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  IF NOT (public.is_admin() AND v_evento.organizador_id = auth.uid()) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;
  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;
  IF v_evento.abierto_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'ya_abierto', 'abierto_at', v_evento.abierto_at);
  END IF;

  UPDATE public.eventos
  SET abierto_at = now()
  WHERE id = p_evento_id
  RETURNING * INTO v_evento;

  RETURN jsonb_build_object(
    'resultado', 'abierto',
    'evento_id', v_evento.id,
    'abierto_at', v_evento.abierto_at
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.abrir_evento(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.abrir_evento(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.unirse_a_evento(p_codigo text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_codigo text := upper(regexp_replace(coalesce(p_codigo, ''), '[[:space:]-]', '', 'g'));
  v_evento public.eventos%ROWTYPE;
  v_rol    public.user_role;
  v_actual public.user_role;
  v_ocupacion bigint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Necesitas iniciar sesión para unirte a un evento' USING ERRCODE = '42501';
  END IF;

  IF public.is_admin() THEN
    RETURN jsonb_build_object('resultado', 'es_admin');
  END IF;

  SELECT * INTO v_evento
  FROM public.eventos
  WHERE deleted_at IS NULL AND (codigo = v_codigo OR codigo_staff = v_codigo)
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;
  IF v_evento.codigo = v_codigo AND v_evento.abierto_at IS NULL THEN
    RETURN jsonb_build_object('resultado', 'en_preparacion');
  END IF;

  SELECT rol INTO v_actual
  FROM public.evento_miembros
  WHERE evento_id = v_evento.id AND user_id = v_uid AND deleted_at IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'resultado', 'ya_miembro', 'evento_id', v_evento.id, 'titulo', v_evento.titulo, 'rol', v_actual
    );
  END IF;

  SELECT COUNT(*) INTO v_ocupacion
  FROM public.evento_miembros
  WHERE evento_id = v_evento.id AND deleted_at IS NULL;
  IF v_ocupacion >= v_evento.aforo_global THEN
    RETURN jsonb_build_object('resultado', 'aforo_completo', 'codigo', 'EVENTO_AFORO_COMPLETO');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.evento_miembros WHERE user_id = v_uid AND deleted_at IS NULL
  ) THEN
    RETURN jsonb_build_object('resultado', 'en_otro_evento');
  END IF;

  v_rol := CASE WHEN v_evento.codigo_staff = v_codigo THEN 'STAFF' ELSE 'ATTENDEE' END;
  BEGIN
    INSERT INTO public.evento_miembros (evento_id, user_id, rol)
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

REVOKE EXECUTE ON FUNCTION public.unirse_a_evento(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unirse_a_evento(text) TO authenticated;

COMMIT;