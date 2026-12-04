-- Spec 14a / TASK-51 (US-14a.1): valoraciones de stands y del evento protegidas en el servidor.
-- - stand_ratings.evento_id lo fija un trigger a partir del stand (el cliente no lo envía).
-- - Nueva tabla event_ratings (una valoración por persona y evento, comentario opcional).
-- - Solo valora un ATTENDEE/VIP/EXHIBITOR del evento abierto, activo o dado de baja al finalizarlo.
-- - Cada uno lee solo sus valoraciones; el ADMIN organizador lee las event_ratings de su evento.
-- - La media de cada stand se sirve con la RPC ranking_stands, sin exponer quién votó qué.
-- - Las valoraciones son inmutables: sin UPDATE ni DELETE.
-- Se puede ejecutar más de una vez sin errores.
BEGIN;

-- 1. evento_id en stand_ratings: siempre el del stand.
ALTER TABLE public.stand_ratings
  ADD COLUMN IF NOT EXISTS evento_id UUID REFERENCES public.eventos(id);

UPDATE public.stand_ratings r
SET evento_id = s.evento_id
FROM public.stands s
WHERE s.id = r.stand_id AND r.evento_id IS DISTINCT FROM s.evento_id;

-- Las filas cuyo stand no tiene evento (anteriores a la Spec 09b) no cuentan en ningún ranking.
DELETE FROM public.stand_ratings WHERE evento_id IS NULL;
ALTER TABLE public.stand_ratings ALTER COLUMN evento_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stand_ratings_evento ON public.stand_ratings(evento_id);

CREATE OR REPLACE FUNCTION public.fijar_evento_stand_rating() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT s.evento_id INTO NEW.evento_id FROM public.stands s WHERE s.id = NEW.stand_id;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_evento_stand_rating() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_stand_ratings_evento ON public.stand_ratings;
CREATE TRIGGER trg_stand_ratings_evento BEFORE INSERT ON public.stand_ratings
FOR EACH ROW EXECUTE FUNCTION public.fijar_evento_stand_rating();

-- 2. Valoración del evento.
CREATE TABLE IF NOT EXISTS public.event_ratings (
  id UUID PRIMARY KEY,
  evento_id UUID NOT NULL REFERENCES public.eventos(id),
  user_id UUID NOT NULL REFERENCES public.users(id),
  stars SMALLINT NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT event_ratings_evento_user_key UNIQUE (evento_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_event_ratings_user ON public.event_ratings(user_id);
ALTER TABLE public.event_ratings ENABLE ROW LEVEL SECURITY;

-- 3. ¿Puede auth.uid() valorar en este evento? Miembro asistente del evento abierto, activo o
--    dado de baja por finalizar_evento (que pone deleted_at = finalizado_at = now()).
CREATE OR REPLACE FUNCTION public.puede_valorar_evento(p_evento_id UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.evento_miembros m
    JOIN public.eventos e ON e.id = m.evento_id
    WHERE m.evento_id = p_evento_id
      AND m.user_id = auth.uid()
      AND m.rol IN ('ATTENDEE', 'VIP', 'EXHIBITOR')
      AND e.deleted_at IS NULL
      AND e.abierto_at IS NOT NULL
      AND (m.deleted_at IS NULL
           OR (e.finalizado_at IS NOT NULL AND m.deleted_at >= e.finalizado_at))
  );
$$;
REVOKE EXECUTE ON FUNCTION public.puede_valorar_evento(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.puede_valorar_evento(UUID) TO authenticated;

-- 4. RLS. Sin UPDATE ni DELETE (inmutables).
DROP POLICY IF EXISTS stand_ratings_select ON public.stand_ratings;
DROP POLICY IF EXISTS stand_ratings_insert ON public.stand_ratings;
CREATE POLICY stand_ratings_select ON public.stand_ratings FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY stand_ratings_insert ON public.stand_ratings FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.stands s
                WHERE s.id = stand_id
                  AND s.deleted_at IS NULL
                  AND public.puede_valorar_evento(s.evento_id))
  );

DROP POLICY IF EXISTS event_ratings_select ON public.event_ratings;
DROP POLICY IF EXISTS event_ratings_insert ON public.event_ratings;
CREATE POLICY event_ratings_select ON public.event_ratings FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.es_organizador(evento_id));
CREATE POLICY event_ratings_insert ON public.event_ratings FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.puede_valorar_evento(evento_id));

REVOKE UPDATE, DELETE, TRUNCATE ON public.stand_ratings, public.event_ratings
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.stand_ratings, public.event_ratings TO authenticated;

-- 5. Media de cada stand para los miembros activos y el organizador. Media bayesiana con
--    m = 5 y C = media de todas las valoraciones del evento; sin user_id ni filas individuales.
CREATE OR REPLACE FUNCTION public.ranking_stands(p_evento_id UUID)
RETURNS TABLE (evento_id UUID, stand_id UUID, bayesian_score NUMERIC, average_stars NUMERIC,
               rating_count INTEGER, stamp_count INTEGER)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  IF NOT (public.es_organizador(p_evento_id) OR public.es_miembro(p_evento_id)) THEN
    RAISE EXCEPTION 'no_autorizado' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH r AS (
    SELECT sr.stand_id AS sid, sr.stars
    FROM public.stand_ratings sr
    JOIN public.stands s ON s.id = sr.stand_id AND s.deleted_at IS NULL
    WHERE sr.evento_id = p_evento_id
  ), c AS (
    SELECT COALESCE(AVG(r.stars), 0) AS media FROM r
  )
  SELECT p_evento_id,
         s.id,
         ROUND((COUNT(r.stars) * COALESCE(AVG(r.stars), 0) + 5 * c.media) / (COUNT(r.stars) + 5), 2),
         ROUND(AVG(r.stars), 2),
         COUNT(r.stars)::INTEGER,
         (SELECT COUNT(*)::INTEGER FROM public.user_stamps us WHERE us.stand_id = s.id)
  FROM public.stands s
  CROSS JOIN c
  LEFT JOIN r ON r.sid = s.id
  WHERE s.evento_id = p_evento_id AND s.deleted_at IS NULL
  GROUP BY s.id, c.media;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ranking_stands(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ranking_stands(UUID) TO authenticated;

-- 6. Insignia «Crítico de stands» (Spec 14b). EXPERT_CRITIC se conserva solo para filas
--    históricas. Se quita cualquier CHECK previo sobre `code`, se llame como se llame
--    (0011 lo dejó como user_achievements_code_task40_check).
DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.user_achievements'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%code%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_achievements DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;
END;
$$;
ALTER TABLE public.user_achievements ADD CONSTRAINT user_achievements_code_check
  CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SPEEDRUNNER',
                  'CRITICO_BRONCE', 'CRITICO_PLATA', 'CRITICO_ORO'));

COMMIT;
