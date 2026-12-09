-- Spec 17: pegatinas NFC de las salas (ZONE_CHECKPOINT).
--
-- La 0018 ya admite el tipo ZONE_CHECKPOINT con zone_id, deja al STAFF y al ADMIN organizador
-- (puede_gestionar_evento) insertarlo y liberarlo, y fijar_evento_nfc_tag pone el evento de la
-- sala. La 0015 ya deja a un miembro guardarse su propio logro de sala (puede_dar_logro). Esta
-- migración añade:
--   · nfc_tags_punto_por_zona: como mucho una pegatina activa por sala (si ya había varias, se
--     conserva la más antigua). Asignar otra desde otro móvil sin liberar la anterior da 23505.
--   · Las salas VIP no tienen pegatina: se liberan las que tuvieran.
--   · borrar_sala (0011/0014) libera también la pegatina de la sala borrada.
--
-- Aplicar después de la 0023. Verificación: verificacion/19_pegatinas_de_sala.sql.

BEGIN;

UPDATE public.nfc_tags AS t
SET deleted_at = now()
WHERE t.type = 'ZONE_CHECKPOINT' AND t.deleted_at IS NULL AND EXISTS (
  SELECT 1 FROM public.nfc_tags AS o
  WHERE o.type = 'ZONE_CHECKPOINT' AND o.deleted_at IS NULL AND o.zone_id = t.zone_id
    AND (o.created_at, o.id) < (t.created_at, t.id)
);

UPDATE public.nfc_tags AS t
SET deleted_at = now()
FROM public.zones AS z
WHERE t.type = 'ZONE_CHECKPOINT' AND t.deleted_at IS NULL AND z.id = t.zone_id
  AND z.required_role = 'VIP';

CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_punto_por_zona
  ON public.nfc_tags (zone_id)
  WHERE type = 'ZONE_CHECKPOINT' AND deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.borrar_sala(p_zone_id UUID) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_zone public.zones%ROWTYPE;
  v_evento public.eventos%ROWTYPE;
  v_deleted_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  SELECT * INTO v_zone
  FROM public.zones
  WHERE id = p_zone_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  SELECT * INTO v_evento
  FROM public.eventos
  WHERE id = v_zone.evento_id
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
      v_zone.creado_por = auth.uid()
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
  UPDATE public.zones SET deleted_at = v_deleted_at WHERE id = p_zone_id;
  UPDATE public.stands SET zone_id = NULL WHERE zone_id = p_zone_id AND deleted_at IS NULL;

  -- Spec 17: la pegatina NFC de la sala borrada queda libre para otra sala del evento.
  UPDATE public.nfc_tags
  SET deleted_at = v_deleted_at
  WHERE type = 'ZONE_CHECKPOINT' AND zone_id = p_zone_id AND deleted_at IS NULL;

  IF to_regclass('public.event_achievements') IS NOT NULL THEN
    EXECUTE
      'UPDATE public.event_achievements
       SET deleted_at = $1
       WHERE zone_id = $2 AND deleted_at IS NULL'
      USING v_deleted_at, p_zone_id;
  END IF;

  RETURN jsonb_build_object('resultado', 'borrado', 'deleted_at', v_deleted_at);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.borrar_sala(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.borrar_sala(UUID) TO authenticated;

COMMIT;
