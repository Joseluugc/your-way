BEGIN;

ALTER TABLE public.stands
  ADD COLUMN IF NOT EXISTS creado_por UUID REFERENCES public.users(id) DEFAULT auth.uid(),
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE public.zones
  ADD COLUMN IF NOT EXISTS creado_por UUID REFERENCES public.users(id) DEFAULT auth.uid(),
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.proteger_borrado_mapa() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
      OR NEW.creado_por IS DISTINCT FROM OLD.creado_por)
     AND current_user <> pg_get_userbyid(
       (SELECT relowner FROM pg_class WHERE oid = TG_RELID)
     )
     AND current_user <> 'service_role' THEN
    RAISE EXCEPTION 'deleted_at y creado_por solo se modifican mediante las RPC de borrado'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stands_proteger_borrado_mapa ON public.stands;
CREATE TRIGGER trg_stands_proteger_borrado_mapa
BEFORE UPDATE ON public.stands
FOR EACH ROW EXECUTE FUNCTION public.proteger_borrado_mapa();

DROP TRIGGER IF EXISTS trg_zones_proteger_borrado_mapa ON public.zones;
CREATE TRIGGER trg_zones_proteger_borrado_mapa
BEFORE UPDATE ON public.zones
FOR EACH ROW EXECUTE FUNCTION public.proteger_borrado_mapa();

REVOKE UPDATE ON TABLE public.stands, public.zones FROM PUBLIC, anon, authenticated;
GRANT UPDATE (id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por)
  ON public.stands TO authenticated;
GRANT UPDATE (id, name, max_capacity, current_capacity, required_role, evento_id, map_x, map_y, area_json, creado_por)
  ON public.zones TO authenticated;

DROP POLICY IF EXISTS stands_insert ON public.stands;
CREATE POLICY stands_insert ON public.stands FOR INSERT TO authenticated
  WITH CHECK (
    evento_id IS NOT NULL
    AND deleted_at IS NULL
    AND creado_por IS NOT DISTINCT FROM auth.uid()
    AND public.puede_gestionar_evento(evento_id)
  );
DROP POLICY IF EXISTS zones_insert ON public.zones;
CREATE POLICY zones_insert ON public.zones FOR INSERT TO authenticated
  WITH CHECK (
    evento_id IS NOT NULL
    AND deleted_at IS NULL
    AND creado_por IS NOT DISTINCT FROM auth.uid()
    AND public.puede_gestionar_evento(evento_id)
  );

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

REVOKE EXECUTE ON FUNCTION public.borrar_stand(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.borrar_sala(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.borrar_stand(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.borrar_sala(UUID) TO authenticated;

DELETE FROM public.user_achievements WHERE code = 'SECTOR_EXPLORER';
DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.user_achievements'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%SECTOR_EXPLORER%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_achievements DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_achievements'::regclass
      AND conname = 'user_achievements_code_task40_check'
  ) THEN
    ALTER TABLE public.user_achievements
      ADD CONSTRAINT user_achievements_code_task40_check
      CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SPEEDRUNNER'));
  END IF;
END;
$$;

COMMIT;
