-- Spec 12 / TASK-44: tramos de premio y entrega a la salida.
-- - prize_tiers: tramos por evento (porcentaje mínimo 0–100 único entre los activos y texto del
--   premio). Los crean y editan el STAFF del evento y el ADMIN organizador
--   (puede_gestionar_evento), en cualquier fase. Quitar uno = deleted_at (sin DELETE).
-- - prize_deliveries: una entrega por persona y evento. Solo la escribe entregar_premio.
-- - consultar_premio: porcentaje y premio que corresponden, sin entregar (pantalla de salida).
-- - entregar_premio: recalcula el porcentaje en el servidor y entrega el tramo más alto alcanzado.
-- Se puede ejecutar más de una vez sin errores.
BEGIN;

-- 1. Tramos de premio.
CREATE TABLE IF NOT EXISTS public.prize_tiers (
  id                UUID PRIMARY KEY,
  evento_id         UUID NOT NULL REFERENCES public.eventos(id) ON DELETE CASCADE,
  porcentaje_minimo SMALLINT NOT NULL CHECK (porcentaje_minimo BETWEEN 0 AND 100),
  premio            VARCHAR(100) NOT NULL CHECK (length(trim(premio)) > 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS prize_tiers_evento_porcentaje_key
  ON public.prize_tiers (evento_id, porcentaje_minimo) WHERE deleted_at IS NULL;
ALTER TABLE public.prize_tiers ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_prize_tiers_updated_at ON public.prize_tiers;
CREATE TRIGGER trg_prize_tiers_updated_at BEFORE UPDATE ON public.prize_tiers
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Un tramo no cambia de evento ni de fecha de creación.
CREATE OR REPLACE FUNCTION public.fijar_campos_prize_tier() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.evento_id := OLD.evento_id;
  NEW.created_at := OLD.created_at;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_campos_prize_tier() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prize_tiers_campos ON public.prize_tiers;
CREATE TRIGGER trg_prize_tiers_campos BEFORE UPDATE ON public.prize_tiers
FOR EACH ROW EXECUTE FUNCTION public.fijar_campos_prize_tier();

DROP POLICY IF EXISTS prize_tiers_select ON public.prize_tiers;
DROP POLICY IF EXISTS prize_tiers_insert ON public.prize_tiers;
DROP POLICY IF EXISTS prize_tiers_update ON public.prize_tiers;
CREATE POLICY prize_tiers_select ON public.prize_tiers FOR SELECT TO authenticated
  USING (public.es_organizador(evento_id) OR public.es_miembro(evento_id));
CREATE POLICY prize_tiers_insert ON public.prize_tiers FOR INSERT TO authenticated
  WITH CHECK (public.puede_gestionar_evento(evento_id));
CREATE POLICY prize_tiers_update ON public.prize_tiers FOR UPDATE TO authenticated
  USING (public.puede_gestionar_evento(evento_id))
  WITH CHECK (public.puede_gestionar_evento(evento_id));

REVOKE DELETE, TRUNCATE ON public.prize_tiers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.prize_tiers TO authenticated;

-- 2. Entregas: una por persona y evento.
CREATE TABLE IF NOT EXISTS public.prize_deliveries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evento_id      UUID NOT NULL REFERENCES public.eventos(id),
  user_id        UUID NOT NULL REFERENCES public.users(id),
  prize_tier_id  UUID NOT NULL REFERENCES public.prize_tiers(id),
  premio         VARCHAR(100) NOT NULL,   -- copia del texto en el momento de la entrega
  porcentaje     SMALLINT NOT NULL CHECK (porcentaje BETWEEN 0 AND 100),
  entregado_por  UUID NOT NULL REFERENCES public.users(id),
  entregado_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT prize_deliveries_evento_user_key UNIQUE (evento_id, user_id)
);
ALTER TABLE public.prize_deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS prize_deliveries_select ON public.prize_deliveries;
CREATE POLICY prize_deliveries_select ON public.prize_deliveries FOR SELECT TO authenticated
  USING (public.puede_gestionar_evento(evento_id) OR user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prize_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.prize_deliveries TO authenticated;

-- 3. Progreso de una persona en el evento: stands activos sellados sobre stands activos, con
--    floor (el 100 % solo con todos sellados), y el tramo más alto alcanzado. Sin stands no hay
--    tramo. Uso interno de las RPC: no se concede a los clientes.
CREATE OR REPLACE FUNCTION public.progreso_premio(p_evento_id uuid, p_user_id uuid)
RETURNS TABLE (sellados integer, total integer, porcentaje integer, tramo_id uuid, premio text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH conteo AS (
    SELECT
      (SELECT count(*)::integer FROM public.stands s
       WHERE s.evento_id = p_evento_id AND s.deleted_at IS NULL) AS total,
      (SELECT count(DISTINCT us.stand_id)::integer
       FROM public.user_stamps us
       JOIN public.stands s ON s.id = us.stand_id
       WHERE us.user_id = p_user_id AND s.evento_id = p_evento_id AND s.deleted_at IS NULL) AS sellados
  ), progreso AS (
    SELECT sellados, total,
           CASE WHEN total = 0 THEN 0 ELSE (sellados * 100) / total END AS porcentaje
    FROM conteo
  )
  SELECT p.sellados, p.total, p.porcentaje, t.id, t.premio::text
  FROM progreso p
  LEFT JOIN LATERAL (
    SELECT pt.id, pt.premio
    FROM public.prize_tiers pt
    WHERE pt.evento_id = p_evento_id AND pt.deleted_at IS NULL
      AND p.total > 0 AND pt.porcentaje_minimo <= p.porcentaje
    ORDER BY pt.porcentaje_minimo DESC
    LIMIT 1
  ) t ON true;
$$;
REVOKE EXECUTE ON FUNCTION public.progreso_premio(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Miembro activo del evento (SECURITY DEFINER: lee evento_miembros de otra persona).
CREATE OR REPLACE FUNCTION public.es_miembro_activo(p_evento_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.evento_miembros m
    WHERE m.evento_id = p_evento_id AND m.user_id = p_user_id AND m.deleted_at IS NULL
  );
$$;
REVOKE EXECUTE ON FUNCTION public.es_miembro_activo(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 4. Consulta sin entregar: lo que ve el STAFF al escanear la pulsera.
CREATE OR REPLACE FUNCTION public.consultar_premio(p_evento_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_progreso record;
  v_entrega public.prize_deliveries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.puede_gestionar_evento(p_evento_id) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;
  IF NOT public.es_miembro_activo(p_evento_id, p_user_id) THEN
    RETURN jsonb_build_object('resultado', 'no_es_miembro');
  END IF;

  SELECT * INTO v_progreso FROM public.progreso_premio(p_evento_id, p_user_id);
  SELECT * INTO v_entrega FROM public.prize_deliveries
  WHERE evento_id = p_evento_id AND user_id = p_user_id;

  RETURN jsonb_build_object(
    'resultado', 'consulta',
    'sellados', v_progreso.sellados,
    'total', v_progreso.total,
    'porcentaje', v_progreso.porcentaje,
    'premio', v_progreso.premio,
    'entrega', CASE WHEN v_entrega.id IS NULL THEN NULL ELSE jsonb_build_object(
      'premio', v_entrega.premio,
      'porcentaje', v_entrega.porcentaje,
      'entregado_at', v_entrega.entregado_at
    ) END
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.consultar_premio(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consultar_premio(uuid, uuid) TO authenticated;

-- 5. Entrega: una sola por persona y evento, aunque dos móviles la pidan a la vez
--    (ON CONFLICT sobre prize_deliveries_evento_user_key).
CREATE OR REPLACE FUNCTION public.entregar_premio(p_evento_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_progreso record;
  v_entrega public.prize_deliveries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.puede_gestionar_evento(p_evento_id) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;
  IF NOT public.es_miembro_activo(p_evento_id, p_user_id) THEN
    RETURN jsonb_build_object('resultado', 'no_es_miembro');
  END IF;

  SELECT * INTO v_progreso FROM public.progreso_premio(p_evento_id, p_user_id);

  IF v_progreso.tramo_id IS NOT NULL THEN
    INSERT INTO public.prize_deliveries
      (evento_id, user_id, prize_tier_id, premio, porcentaje, entregado_por)
    VALUES
      (p_evento_id, p_user_id, v_progreso.tramo_id, v_progreso.premio, v_progreso.porcentaje, auth.uid())
    ON CONFLICT (evento_id, user_id) DO NOTHING
    RETURNING * INTO v_entrega;
    IF v_entrega.id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'resultado', 'entregado',
        'premio', v_entrega.premio,
        'porcentaje', v_entrega.porcentaje
      );
    END IF;
  END IF;

  -- Ya entregado (también si ahora no le correspondería nada: se entregó antes).
  SELECT * INTO v_entrega FROM public.prize_deliveries
  WHERE evento_id = p_evento_id AND user_id = p_user_id;
  IF v_entrega.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'resultado', 'ya_entregado',
      'premio', v_entrega.premio,
      'porcentaje', v_entrega.porcentaje,
      'entregado_at', v_entrega.entregado_at
    );
  END IF;

  RETURN jsonb_build_object('resultado', 'sin_premio', 'porcentaje', v_progreso.porcentaje);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.entregar_premio(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.entregar_premio(uuid, uuid) TO authenticated;

COMMIT;
