-- Spec 16: etiquetas NFC de los estands (STAND_POINT).
--
-- La RLS de la 0018 ya deja al STAFF y al ADMIN organizador (puede_gestionar_evento) insertar y
-- liberar los puntos fijos de su evento, y fijar_evento_nfc_tag pone el evento del estand. Esta
-- migración añade:
--   · nfc_tags_punto_por_stand: como mucho una pegatina activa por estand. Asignar otra desde
--     otro móvil sin liberar la anterior da 23505.
--   · borrar_stand (0011) libera también la pegatina del estand borrado, en la misma transacción,
--     para poder reutilizarla en otro estand del evento.
--
-- Aplicar después de la 0020. Verificación: verificacion/16_etiquetas_de_estand.sql.

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_punto_por_stand
  ON public.nfc_tags (stand_id)
  WHERE type = 'STAND_POINT' AND deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.borrar_stand(p_stand_id UUID) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_stand public.stands%ROWTYPE;
  v_evento public.eventos%ROWTYPE;
  v_deleted_at TIMESTAMPTZ;
  v_constraint RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  SELECT * INTO v_stand
  FROM public.stands
  WHERE id = p_stand_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  SELECT * INTO v_evento
  FROM public.eventos
  WHERE id = v_stand.evento_id
  FOR UPDATE;
  IF NOT FOUND OR v_evento.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;
  IF v_evento.abierto_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'evento_abierto');
  END IF;
  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;

  IF NOT (
    (public.is_admin() AND v_evento.organizador_id = auth.uid())
    OR (
      v_stand.creado_por = auth.uid()
      AND EXISTS (
        SELECT 1
        FROM public.evento_miembros m
        WHERE m.evento_id = v_evento.id
          AND m.user_id = auth.uid()
          AND m.rol = 'STAFF'
          AND m.deleted_at IS NULL
      )
    )
  ) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  v_deleted_at := now();
  UPDATE public.stands SET deleted_at = v_deleted_at WHERE id = p_stand_id;

  -- Spec 16: la pegatina NFC del estand queda libre para otro estand del evento.
  UPDATE public.nfc_tags
  SET deleted_at = v_deleted_at
  WHERE type = 'STAND_POINT' AND stand_id = p_stand_id AND deleted_at IS NULL;

  IF to_regclass('public.event_achievements') IS NOT NULL THEN
    EXECUTE
      'UPDATE public.event_achievements
       SET deleted_at = $1
       WHERE stand_id = $2 AND deleted_at IS NULL'
      USING v_deleted_at, p_stand_id;
  END IF;

  RETURN jsonb_build_object('resultado', 'borrado', 'deleted_at', v_deleted_at);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.borrar_stand(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.borrar_stand(UUID) TO authenticated;

COMMIT;
